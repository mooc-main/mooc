# 契约：HTTP 接口清单

> 类型：**contracts / 现状快照**。最后核对：2026-12-06。
> **每一行的来源路径都必须真实存在**——`scripts/docs-check.mjs` 会校验反引号里的路径。
> 本表只列**已实现**的接口。计划中的接口写在 `docs/notes/*` 且 `status: proposed`，禁止出现在这里。
> 鉴权列含义：`公开`=命中 `server/src/routers/index.ts` 白名单；`登录`=需有效 JWT；`管理员`=需过 `checkPromssion`。

## 1. Express 主后端 `server/`（基址 `/api`，挂载点见 `server/src/routers/index.ts`）

### auth — `server/src/routers/auth.ts`
| 方法 路径 | 鉴权 | 说明 |
|---|---|---|
| `POST /api/auth/regist` | 公开 | 建用户，**role 硬编码 `student`**；重名 403 |
| `POST /api/auth/login` | 公开 | 口令 `md5` 比对；成功写 cookie `authorization`(24h/httpOnly) 且 JWT `exp` 为 24h；失败 **405** |
| `GET /api/auth/logout` | 公开 | 清 cookie |

### user — `server/src/routers/user.ts`
| 方法 路径 | 鉴权 |
|---|---|
| `GET /api/user/selfinfo` | 登录（读 `req.userId`） |
| `GET /api/user/list` | 登录 |
| `POST /api/user/add` | 管理员 |
| `POST /api/user/edit` | 管理员 |
| `DELETE /api/user/delete` | 管理员 |
| `GET /api/user/list/type` | 登录 |

### role — `server/src/routers/role.ts`
`GET /api/role/list` · `POST /api/role/add`† · `POST /api/role/edit`† · `POST /api/role/delete`† · `GET /api/role/info`　（†=管理员；注意删除是 **POST** 不是 DELETE）

### permission — `server/src/routers/permission.ts`
`POST /api/permission/add`† · `POST /api/permission/edit`† · `DELETE /api/permission/delete`† · `GET /api/permission/list`　（†=管理员）

### course — `server/src/routers/course/index.ts`
| 方法 路径 | 说明 |
|---|---|
| `GET /api/course/list` | 分页列表 |
| `GET /api/course/:id` | 详情 |
| `POST /api/course/add` | 读 `req.userId` |
| `POST /api/course/edit` | — |
| `DELETE /api/course/delete` | — |
| `GET /api/course/status/list` | 见下方 `/status` 子路由 |

子路由挂载（`server/src/routers/course/index.ts`）：`router.use('/status', statusRouter)`、`router.use('/chapter', chapterRouter)`

### course/chapter — `server/src/routers/course/chapter.ts`（前缀 `/api/course/chapter`）
`GET /tree/:courseId` · `GET /:id` · `POST /add` · `POST /edit` · `DELETE /delete`

### course/status — `server/src/routers/course/status.ts`（前缀 `/api/course/status`，**整段需管理员**）
`GET /list` · `GET /detail/:id` · `POST /add` · `POST /edit` · `DELETE /delete` · `GET /all`

### information — `server/src/routers/information.ts`
分类：`GET /api/information/type/list` · `POST /type/add` · `POST /type/edit` · `POST /type/delete` · `POST /type/batchAdd`
资料：`GET /api/information/list` · `POST /add` · `POST /edit` · `POST /delete` · `POST /batchAdd`
（`/api/information`，均为「登录」级——**不在** `permissionAuth.ts` 的硬编码清单里）

### live — `server/src/routers/live.ts`
`GET /api/live/list` · `POST /api/live/add` · `POST /api/live/edit` · `POST /api/live/delete` · `GET /api/live/:id`
（直播元数据 CRUD；媒体信令走 Socket.IO，见 `docs/contracts/events.md`）

### qiniu — `server/src/routers/qiniu.ts`
`GET /api/qiniu/token` — 七牛直传凭证（客户端直传，文件不过服务端）

## 2. Next.js API 路由 `web/src/app/api/`

🔴 **全部 `await connectDB()` 后直接用 `@mooc/db-shared` 的 Mongoose 模型读写库**，不经 Express。
证据：每个 route 文件都 `import ... from "@mooc/db-shared"` + `from "@mooc/db-shared/src/utils/database/actions"`（深路径导入，现状如此）。

| 方法 路径 | 数据来源 | 文件 |
|---|---|---|
| `GET /api/course/home` | Mongoose（Course/Live/User） | `web/src/app/api/course/home/route.ts` |
| `POST /api/course/center` | Mongoose | `web/src/app/api/course/center/route.ts` |
| `GET /api/course/[id]` | Mongoose | `web/src/app/api/course/[id]/route.ts` |
| `GET /api/course/[id]/chapter` | Mongoose | `web/src/app/api/course/[id]/chapter/route.ts` |
| `POST /api/live/center` | Mongoose | `web/src/app/api/live/center/route.ts` |
| `GET /api/live/[id]` | Mongoose | `web/src/app/api/live/[id]/route.ts` |
| `POST /api/auth/login` | Mongoose（重复实现 Express 登录，失败 **401**） | `web/src/app/api/auth/login/route.ts` |
| `GET /api/auth/logout` | 纯清 cookie | `web/src/app/api/auth/logout/route.ts`（`export function GET`，非 async） |
| `GET /api/auth/user` | 读 `userId` 头 → Mongoose | `web/src/app/api/auth/user/route.ts` |
| `POST /api/auth/user/service` | body.token → `parseToken` → Mongoose；token 无效/过期返回 **401** | `web/src/app/api/auth/user/service/route.ts` |
| `GET/POST/PUT/PATCH/DELETE /api/ai-learn/[...path]` | **反向代理** → `AGENTS_API_URL` | `web/src/app/api/ai-learn/[...path]/route.ts` |

> ⚠️ 一致性缺口：web 侧接口**不经过** `checkPromssion`，也没有 `startsWith` 白名单概念；
> 同一个「课程列表」在 `GET /api/course/list`（Express，带权限）与 `POST /api/course/center`（Next，无权限）行为不同。
> 新增接口前先决定走哪一侧，并**在本表标注数据来源**。

## 3. FastAPI `agents/`（仅供 `web` 代理调用，**不得直接暴露公网**）

鉴权方式统一为内部头 `X-User-Id` + `X-Internal-Secret`（`agents/router/common/auth.py`）。

### `agents/router/mastery_chat.py`（`prefix='/api/mastery_chat'`）
| 方法 路径 | 说明 |
|---|---|
| `POST /api/mastery_chat`（`''` 与 `/` 两条注册） | **SSE** 流式对话。请求体 `ChatRequest`：`user_input` 必填；`type`（默认 `mastery_chat`）、`display_input`、`target_node_id`、`target_id` 可选 |

### `agents/router/targets.py`（`prefix='/api/targets'`）
| 方法 路径 | 说明 |
|---|---|
| `GET /api/targets?limit=6` | `limit` 约束 `ge=1, le=20`，默认 6 → `List[TargetSummaryResponse]` |
| `GET /api/targets/{target_id}` | → `TargetResponse`；不存在 → 404 `NOT_FOUND_ERROR` |
| `GET /api/targets/{target_id}/nodes` | → `List[TargetNodeResponse]` |
| `GET /api/targets/nodes/{node_id}/latest-display` | → `NodeDisplayResponse`（`node_id` / `result` / `version`） |
| `GET /api/targets/{target_id}/messages` | → `List[MessageResponse]` |

> 注意路由顺序事实：`/nodes/{node_id}/latest-display` 声明在 `/{target_id}/nodes` **之后**，
> 但因段数不同不冲突；新增 `/api/targets/{slug}` 形式的路由时要避开被 `/{target_id}` 抢先匹配。

## 4. 变更本表的责任（T2）

改 `server/src/routers/**`、`web/src/app/api/**`、`agents/router/**` 的**任何**路由增删改，
必须**在同一次任务内**更新本表对应行（含来源路径），然后 `pnpm docs:check`。
纯实现细节改动（不改路径/方法/鉴权/载荷形态）不需要。
