# AGENTS.md — `server/`（Express 主后端）

覆盖范围：`server/**`。全局规则见仓库根 `AGENTS.md`。

## 定位与边界

- 职责：REST API、认证鉴权、七牛上传 token、直播元数据、Socket.IO 信令、mediasoup SFU、HLS 旁路转码。
- **不做**：AI 学习对话（在 `agents/`）；学员端页面（在 `web/`）。
- 入口 `server/src/server.ts`（建 HTTP server → 连 DB → 起 WebSocket）；装配在 `server/src/app.ts`；端口 3004（开发）。
- 依赖 `@mooc/db-shared`。构建走 Vite（`vite build` 输出 ESM，入口名 `server.mjs`）。

## 必须遵守（局部红线）

1. **中间件顺序不可打乱**（`server/src/app.ts`）：`json`/`cookieParser` → CORS → **白名单跳过认证** → `authenticateToken` → `checkPromssion` → `/hls` 静态 → 路由 → 404 → `errorHandler`。
   白名单只有：`/api/auth/regist`、`/api/auth/login`、`/api/auth/logout`、`/hls`（`isWhiteList` 用 `startsWith` 前缀匹配，新增项要格外小心前缀过宽）。
2. **权限校验是服务端硬编码 URL 列表**（`server/src/services/permission.ts` + 中间件），不是完整 RBAC。改成动态 RBAC 属 **T3**，需先出 note。
3. **mediasoup worker RTC 段 20000–39999 与 ffmpeg 预留段 40000–49999 必须错开**；改任一侧同步防火墙。禁止 bind 探测 UDP 端口。详见 `docs/notes/0002-live-media-port-and-readiness.md`。
4. **HLS 就绪唯一判据是 playlist 的 segmentCount**；不得恢复 `existsSync` / stderr `"Opening"` 假就绪通道。`/hls` 免鉴权，靠 `Cache-Control` 防缓存（m3u8 `no-cache` / ts `no-store`），**不要加 `?v=`**。
5. **`/ws/live` 仅校验 `query.roomId` 非空，`/hls` 与 `/ws/*` 均无鉴权**——已知并接受，不要顺手加鉴权。
6. Socket.IO 事件处理**一律经 `ws-ack.ts` 的 `onWithAck`**，保证客户端传了 ack 就一定被回调（历史上失败路径不回调导致前端 Promise 永久挂起）。
7. `tsx watch` 改 `server/**` 会热重载**清空房间态**——复测直播必须重开屏幕共享。
8. `server/tsconfig.json` 已 exclude `tmp`（分片二进制勿入编译）。日志 `server/logs/` 为 **UTC**（本地 +8）。
9. ESM 项目：内部 import 写**带 `.ts` 后缀**的路径（如 `./app.ts`），这是本项目惯例，不是错误。
10. **`dist/` 读不到未内联的环境变量**：rollup 只替换静态 `process.env.X`，动态 `process.env[key]` 在产物里是空对象。新增 env 键必须①写进 `server/.env.production`（键要列全，缺项会从构建机 `.env` 抄进产物）②在读取处用静态成员访问。构建期内联的取舍见 `docs/notes/0005` 后果 1。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm server:dev` | `tsx watch` 开发（仓库根执行） |
| `pnpm server:build` / `pnpm server:start` | 构建 / 运行 `dist/server.mjs` |
| `pnpm server:lint` | ESLint（`--ext .ts,.tsx`） |

环境变量清单见 `docs/architecture/runtime.md`；部署值在 `server/.env.production`，`vite build` 时内联进 `dist`（改值须重新 build）。

## 本目录文档指针

- 直播架构现状与演进 → `docs/architecture/live.md`
- 运行时进程/端口/数据流 → `docs/architecture/runtime.md`
- 认证与权限现状 → `docs/architecture/auth.md`
- REST 接口清单 → `docs/contracts/http-api.md`
- Socket.IO 事件契约 → `docs/contracts/events.md`
