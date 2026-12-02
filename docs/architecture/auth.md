# 架构：认证与授权（现状）

> 类型：**architecture / 现状**。最后核对：2026-12-02。
> 依据：`server/src/middleware/jwt/index.ts`、`server/src/middleware/permissionAuth.ts`、`server/src/services/permission.ts`、
> `server/src/routers/index.ts`、`web/src/middleware.ts`、`web/src/middlewares/jwt/index.ts`、`agents/router/common/auth.py`。

## 令牌

| 项 | 值 | 出处 |
|---|---|---|
| 算法 | **RS256**（非对称） | `server/src/middleware/jwt/index.ts` |
| 载荷 | `{ data: <userId>, exp: now + 60*60*12 }` | 同上（`generateToken`） |
| 有效期 | **12 小时**，无 refresh 机制 | 同上 |
| 载体 | Cookie 名 **`authorization`** | `req.cookies.authorization` |
| 兜底 | web 侧还接受 `Authorization` 头 | `web/src/middlewares/jwt/index.ts` |
| 密钥文件 | `server/src/middleware/jwt/pem/{private,public}_key.pem`、`web/src/middlewares/jwt/pem/…` | **两组 PEM 均被 git 跟踪** |

> 🔴 **已知安全问题（未处理）**：私钥随仓库分发。根 `.gitignore` 里的 `pem` 规则**晚于**这两次提交，因此对已跟踪文件无效。
> 文档里必须写「已知问题」，**禁止写成「已修复」**。轮换密钥属 T3，需用户决策（会让所有在线会话失效）。

## Express 侧校验链

```
isWhiteList(req.url)  ──命中──> 直接 next()（不鉴权）
        │未命中
        v
authenticateToken  ──无 token──> 401 {message:'暂无权限'}
        │            ──verify 失败/过期──> 403 {message:'请重新登陆'}
        └──成功──> req.userId = payload.data
        v
checkPromssion  ──url 不在 needPromissionUrls──> 放行
        │
        ├─ !req.userId ──> 401
        └─ isSystemAdmin(req.userId) ──> 放行 / 否则 403
```

### 白名单（`server/src/routers/index.ts`，匹配方式是 `url.startsWith(v)`）

```
/api/auth/regist
/api/auth/login
/api/auth/logout
/hls
```

> ⚠️ **`startsWith` 陷阱**：任何以这 4 个串为前缀的 URL 都免鉴权。新增路由时若命名成
> `/api/auth/loginXxx` 或 `/hlsAnything`，会**静默绕过登录校验**。这是硬约束，不是风格问题。

### 权限清单（`server/src/middleware/permissionAuth.ts`，服务端硬编码）

```
/api/user/add  /api/user/edit  /api/user/delete
/api/role/add  /api/role/edit  /api/role/delete
/api/permission/add  /api/permission/edit  /api/permission/delete
/api/course/status        ← startsWith，覆盖 /api/course/status/*
```

- **这是现状，不是 bug**：权限模型在 DB 里有 `Role`/`Permission` 三张表（RBAC 的数据面存在），
  但**服务端只查这份硬编码列表 + `isSystemAdmin`**，没有按角色逐接口判定。
- 判定粒度：菜单/按钮级在前端，API 级就是上面这份列表。
- 改这份列表 = 改安全边界 → **T3，必须用户确认**，并同批更新本页与 `server/AGENTS.md`。

## Next.js 侧（`web/src/middleware.ts`）

```
runtime: 'nodejs'
matcher: ['/api/auth/user', '/api/auth/logout', '/api/ai-learn/:path*']
```

中间件做三件事：设 CORS 头 → `OPTIONS` 直接返回 204 → 调 `authenticateToken(request)`；
成功后**把解析出的 userId 写入请求头 `userId`**，供 API 路由读取（`request.headers.get('userId')`）。

> 新增需要鉴权的 web 路由，**必须同时改 matcher 数组**，否则中间件不会跑，路由会拿到空 `userId`。

## AI 学习服务的内部鉴权

`agents/` 不认 JWT。它只信任 `web` 代理注入的两个头（`agents/router/common/auth.py`，两个路由都用 `CurrentUserId`）：

| 头 | 值来源 | 校验 |
|---|---|---|
| `X-Internal-Secret` | `web` 读 `INTERNAL_API_SECRET` 注入 | 与 `settings.INTERNAL_API_SECRET`（默认 `dev-internal-secret`）做 `secrets.compare_digest`；不匹配 → 401；未配置 → 500 |
| `X-User-Id` | `web` 中间件解析 JWT 后注入 | 缺失 → 401 |

→ **`agents/` 绝不能直接暴露给浏览器/公网**，否则任何人可伪造 `X-User-Id` 读写任意用户的学习数据。
→ 生产部署**必须覆盖** `INTERNAL_API_SECRET` 默认值，且 web 与 agents 两侧一致。

## 口令存储

`password` 字段存的是 **`md5(明文)`**，无 salt、无 bcrypt/argon2。
出处：`server/src/routers/auth.ts`（`md5` 来自 `server/src/utils/index.ts`）、
`web/src/app/api/auth/login/route.ts`（`md5` 来自 `@/utils/md5`，两份 md5 实现）。
🔴 已知安全问题，与私钥入库同级。**不要在文档里写成已加密/已加固**；改造属 T3。

## 登录接口（两套并行实现，双通道现状）

| 端 | 路径 | 行为 | 差异 |
|---|---|---|---|
| Express | `POST /api/auth/login` | 查 `User{username,password:md5}` → `generateToken` → `_res.cookie` | 失败 **405**；取 `userInfo.id` |
| Express | `POST /api/auth/regist` | 查重名（403）→ `createDoc`，**硬编码 `role:student`** | — |
| Express | `GET /api/auth/logout` | 清 cookie | — |
| Next | `POST /api/auth/login` | 同上逻辑，`connectDB()` + `mdaction.findOneDoc(User,…)` 直连 Mongo | 失败 **401**；取 `userInfo.toObject()?._id`；`response.cookies.set` |
| Next | `GET /api/auth/logout` | `cookies.set('authorization', null, {maxAge:0})` | 只清 cookie，不通知 Express |
| Next | `GET /api/auth/user` | 读中间件注入的 `userId` 头 → 查库 | 无 token 即 403 |
| Next | `POST /api/auth/user/service` | 由 body 里的 `token` 直接 `parseToken` 换用户信息 | **不经 middleware matcher**，等于任何持 token 者可查用户 |

两侧 cookie 均为 `maxAge: 24*60*60*1000`（24h）+ `httpOnly: true`，
但 JWT 自身 `exp` 是 **12h** —— cookie 存活期是令牌的两倍，属既有不一致（不是笔误，改动会让「已登录但 403」的行为变化，需用户确认）。
