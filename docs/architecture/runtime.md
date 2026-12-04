# 架构：进程、端口与数据通路

> 类型：**architecture / 现状**。最后核对：2026-12-02。
> 依据：`server/src/server.ts`、`server/src/app.ts`、`web/package.json`、`web/nodemon.json`、`web/server.mjs`、`console/vite.config.*`、`agents/main.py`。
> 鉴权细节 → `docs/architecture/auth.md`；直播细节 → `docs/architecture/live.md`；AI 学习细节 → `docs/architecture/ai-learn.md`。

## 进程拓扑

| 进程 | 启动命令 | 默认端口 | 来源 |
|---|---|---|---|
| Express 主后端（含 Socket.IO + mediasoup） | `pnpm server:dev` → `tsx watch --include './src/*' ./src/server.ts` | `process.env.PORT`（开发 **3004**） | `server/package.json`、`server/.env` |
| 学员端 Next.js dev | `pnpm web:dev` → `NODE_OPTIONS='--inspect' PORT=3001 next dev` | **3001** | `web/package.json` |
| 学员端 Express 外壳 | `pnpm --filter web dev:server` → `nodemon` → `node ./server.mjs` | `PROXY_PORT`，默认 **3002** | `web/nodemon.json`、`web/server.mjs` |
| 学员端生产 | `pnpm web:start` → `next start --port 3008` | **3008**（硬编码） | `web/package.json` |
| 管理端 Vite dev | `pnpm console:dev` → `vite` | Vite 默认 | `console/package.json` |
| 管理端生产预览 | `pnpm console:start` → `vite preview` | Vite 默认 | `console/package.json` |
| AI 学习后端 | `cd agents && uv run uvicorn main:app --reload` | **8000** | `agents/AGENTS.md` |

`pnpm build`（根）用 `&` **并行**跑三个 build，不是 `&&` —— 任一失败不会让整体退出码变红。已知行为，勿「顺手修正」而不告知。

## 请求通路

```
浏览器(console / web)
   ├─ 管理端 API   console ──Vite proxy /api──> :3004 Express ──> MongoDB / Redis
   ├─ 学员端 API   web ──> Next API 路由 ──┬─> 直连 Mongoose（@mooc/db-shared，绕过 Express）★
   │                                      └─> 转发 :3004 Express
   ├─ AI 学习      web ──> /api/ai-learn/*（Next 代理）──> agents:8000 FastAPI ──> PostgreSQL
   ├─ 直播信令     console|web ──Socket.IO──> :3004  /ws/live  /ws/chat
   ├─ 媒体         浏览器 <──WebRTC UDP 20000–39999── mediasoup worker
   └─ HLS 播放     播放器 <──HTTP──> :3004/hls（静态、免鉴权）  <── ffmpeg 写 tmp/hls/{roomId}/
```

★ **双通道现状**（不是设计目标，是既有事实）：`web/src/app/api/**` 直接用 `@mooc/db-shared` 的 Mongoose 模型读写库，
与 `server/src/routers/**` 是两套并行入口。新增接口时**必须先决定走哪一侧**并同批更新 `docs/contracts/http-api.md`。

## `server/src/app.ts` 中间件顺序（改动即改语义）

1. `express.json()`
2. `cookieParser()`
3. CORS 头（`Access-Control-Allow-Origin: *`，非 `cors` 中间件）
4. 白名单判断 `isWhiteList(req.url)` → 命中则**跳过鉴权**，否则 `authenticateToken`
5. `checkPromssion`（注意拼写：`Promssion`，既有代码如此）
6. `/hls` 静态（`tmp/hls`，带 `Cache-Control` 定制）
7. `registRouters(app)` 注册 8 个 `/api/*` 路由
8. 404 → `{error:'not found'}`
9. `errorHandler`

`/hls` 在第 4 步白名单里，因此静态目录**不经过**任何鉴权。

## 环境变量清单（按实际读取，不含值）

| 变量 | 读取方 | 用途 |
|---|---|---|
| `PORT` | server | HTTP 监听 |
| `MONGO_URI` | server / db-shared | Mongo 连接 |
| `NEXT_PUBLIC_MONGO_URI` | web | BFF 直连 Mongo |
| `WEBRTC_TRANSPORT_IP` | server | mediasoup 对外宣告地址（部署必改） |
| `QINNIU_ASSESSKEY` / `QINNIU_SECRETKEY` / `QINIU_URL` | server | 七牛上传（`ASSESS` 拼写为既有 typo） |
| `NEXT_PUBLIC_API_HOST` / `NEXT_PUBLIC_SOCKETIO_HOST` | web | 后端与信令地址 |
| `NEXT_PUBLIC_CONSOLE_URL` | web | 跳转管理端 |
| `NEXT_PUBLIC_AI_LEARN_API` | web（客户端） | ai-learn 前端请求前缀 |
| `AGENTS_API_URL` / `INTERNAL_API_SECRET` | web 代理（服务端） | 上游 FastAPI 地址 + 内部密钥 |
| `PRIVATE_KEY_PATH` / `PUBLIC_KEY_PATH` | web | 相对 `process.cwd()` 的 PEM 路径 |
| `SOCKETIO_HOST` | console | 经 `vite.config` 的 `define` 注入 `process.env.SOCKETIO_HOST`，**不是** Vite 自动注入 |
| `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL_NAME` / `POSTGRES_URL` / `INTERNAL_API_SECRET` | agents | 见 `agents/config/settings.py` |
| `LIVE_INGEST_ENABLED` | server | 常驻自动推流总开关；非真值不注册 timer |
| `LIVE_INGEST_ROOM_ID` | server | 注入的专用房间 ID（空则保持惰性） |
| `LIVE_INGEST_SOURCE` | server | 素材：本地路径 / `http(s)`/`rtmp(s)`/`rtsp`/`udp`/`srt` 直链；空 → lavfi 彩条保底 |
| `LIVE_INGEST_VIDEO_TYPE` / `LIVE_INGEST_AUDIO_TYPE` | server | 注入轨的 `appData.type`，白名单外回退默认值（见 `live.md` 3.1） |
| `LIVE_INGEST_INTERVAL_MS` / `LIVE_INGEST_LOOP` / `LIVE_INGEST_ONLINE_LOOP` / `LIVE_INGEST_PUSH_AUDIO` / `LIVE_INGEST_DEFER_TO_REAL` | server | tick 周期 / file 循环 / 在线点播型循环 / 是否推音频 / 有真人视频推流时让位 |
| `LIVE_INGEST_MAX_BITRATE` / `LIVE_INGEST_CONNECT_TIMEOUT_MS` | server | `-b:v`/`-maxrate`(bps) / 拉流 I/O 超时 → `-rw_timeout` |
| `LIVE_INGEST_FFMPEG` | server | 注入侧 ffmpeg 可执行名 |

`LIVE_INGEST_*` 两侧都生效：dev 由 dotenv 读 `server/.env`；`pnpm server:build` 时 `server/vite.config.mts`
按前缀内联进 `dist`。内联值优先于运行期环境变量、空值才退回运行期，改值要重新 build。理由见 `docs/notes/0005-live-ingest-resident-push.md` 后果 1。
其余 server 变量不内联：dev 与 dist 都读 `server/.env`，部署机上须为生产值。

## 无鉴权的入口（现状，非疏漏）

- `/hls/*`（Express 白名单）
- `/ws/live`、`/ws/chat`（`server/src/servers/websocket/index.ts` 创建 Socket.IO 时未挂鉴权；live 仅校验 `query.roomId` 非空）
- `agents/` 只对 `web/` 代理开放（`X-Internal-Secret`），**不应**直接暴露公网

## 开发环境坑

- `tsx watch` 改 `server/**` 任意文件都会重启 → **mediasoup 房间态全清**，复测必须重开屏幕共享。
- `server/logs/combined.log` 是 **UTC**，本地时间 +8。
- `web` 的 `reactStrictMode: false`：依赖 effect 双调用做初始化的写法在这里不会触发。
- `server/tsconfig.json` 排除 `tmp`（HLS 分片是二进制，别进编译）。
