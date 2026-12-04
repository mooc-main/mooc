# 契约：实时事件与流式协议（Socket.IO + SSE）

> 类型：**contracts / 现状快照**。最后核对：2026-12-02。
> 🔴 **本文件是跨仓库边界的唯一权威**：服务端事件名与 `@mooc/live-service` 客户端事件名**必须逐字相同**，
> 改一侧不改另一侧 = 静默失效（前端 Promise 永久挂起或收不到推送）。
> 端口分段与 HLS 就绪判据的**原因** → `docs/notes/0002-live-media-port-and-readiness.md`。

## 1. Socket.IO `/ws/live`（信令）

服务端定义：`server/src/servers/websocket/live.ts`（命名空间在 `live.ts` 内 `ioServer.of('/ws/live')`）
客户端定义：`packages/live-service/src/services/socketio.ts`
连接握手：`query.roomId` **必须非空**，否则服务端 `logger.warn` 后 `socket.disconnect(true)`。**无鉴权**。

### 1.1 请求/应答事件（服务端 `onWithAck` 注册，客户端 `requestWs` 调用）

| 事件名 | 入参（payload） | 服务端位置 | 客户端封装 |
|---|---|---|---|
| `getRtpCapabilities` | — | `live.ts` | `getRouterRtpCapabilities()` |
| `getReport` | `{ direction?: 'send'\|'recv' }` | `live.ts` | `getReport(socket, direction)` |
| `transportConnected` | `{ transportId?, recvTransportId?, dtlsParameters? }` | `live.ts` | `socketio.ts` 内直接 emit |
| `produce` | `{ kind?: 'audio'\|'video', rtpParameters?, appData? }` | `live.ts` | `live-hook.ts` 内 `sendTransport.on('produce')` 转出 |
| `getConsumer` | `{ producerId?, rtpCapabilities? }` | `live.ts` | `getConsumer()` |
| `closeProducer` | `{ producerId?, appData? }` | `live.ts` | `live-hook.ts` emit |
| `getProduces` | — | `live.ts` | `getProduces()` |
| `hlsStream` | `{ waitMs? }` | `live.ts`（`HLS_WAIT_DEFAULT_MS=3000`、`HLS_WAIT_MAX_MS=8000`） | 仓库外第三方应用也消费此事件，**改形状需外呼确认** |
| `closeLive` | — | `live.ts` | `socketio.ts` emit |

### 1.2 服务端 → 客户端推送

| 事件 | 载荷 | 范围 | 出处 |
|---|---|---|---|
| `connected` | `{ message, socketId }` | 单播 | `live.ts` |
| `newProduce` | `{ producer, type }` 概要 | `liveIo.to(roomId)` | `live.ts` |
| `liveRoomInfo` | `{ personCount, historyPersonCount }` | `liveIo.to(roomId)` | `live.ts`（`recordUser` 与 `disconnect` 后各推一次） |
| `producerClosed` | `{ producerId, appData }`；一处为 `{}` | `room.broadcast` | `server/src/servers/live-room/room-runtime.ts` |
| `liveEnded` | `{ roomId }` | `room.broadcast` | `server/src/servers/live-room/room-runtime.ts` |

> ⚠️ 不一致事实：客户端 `socketio.ts` 监听 `producerClosed` / `liveEnded`，
> 而这两个事件**不经过 `live.ts`**，是从 `room-runtime.ts` 经注入的 `setBroadcast` 发出的。
> 新增广播事件时必须同时接上 `room.setBroadcast`，不要只在 `live.ts` 里 emit。

### 1.3 客户端 → 服务端（单向，无 ack）

`recordUser`（`{ id? }`，写 Redis `${roomId}:userIds` 集合）· `disconnect`（Socket.IO 内建）

### 1.4 ack 信封（两侧同名类型，**手工同步**）

```ts
type WsAckCode = 'INVALID_PARAMS' | 'UNAVAILABLE' | 'NOT_FOUND' | 'ALREADY_CLOSED' | 'INTERNAL_ERROR'
type WsAck<T>  = { success: boolean; data?: T; error?: string; code?: WsAckCode }
```
服务端：`server/src/servers/websocket/ws-ack.ts`（`export type WsAckCode` / `WsAck`）
客户端：`packages/live-service/src/services/socketio.ts`（`export type WsAck<T>`，**无 `WsAckCode` 导出**）

客户端 `requestWs` 额外保证：先等 `connect`（上限 10s，未连上抛 `NOT_CONNECTED`，不把握手时间算进 ack 超时）→ 10s ack 超时 + ack 位回传 `Error` 判为失败（`NOT_DELIVERED`）+ 非信封响应向后兼容 + 失败抛 `WsRequestError`（`code` 透传）。
`WsRequestError` 只在客户端存在（服务端不抛）。
🔴 改信封形状 = 同时改上面两个文件 + 本表 = **T2**。

## 2. Socket.IO `/ws/chat`（聊天）

服务端：`server/src/servers/websocket/chat.ts`　**同样无鉴权，仅按 roomId 分房**

| 方向 | 事件 | 说明 |
|---|---|---|
| 客户端→服务端 | `messageSend` | 转发给房间内其他客户端 → 广播 `message` |
| 客户端→服务端 | `messageAll` | 拉历史（Redis List）→ 单播 `messageList` |
| 客户端→服务端 | `closeLive` | 广播 `closeLive` |
| 服务端→客户端 | `message` · `messageList` · `closeLive` | 消费方：`console/src/pages/live/console/components/chat.tsx`、`web/src/modules/live/chat.tsx` |

> 注意：`/ws/chat` 与 `/ws/live` **各有独立的 `closeLive` 监听**，语义不同（前者广播聊天关闭，后者关媒体房间）。

## 3. SSE `POST /api/mastery_chat`

枚举权威定义：`agents/services/schemas/public.py` 的 `class SSEType`（**7 个值**）
实际发射：`agents/services/mastery_chat.py` + `agents/router/mastery_chat.py`
前端消费：`web/src/services/ai-learn/api.ts`

| event | 载荷形式 | 是否真的发出 | 载荷 |
|---|---|---|---|
| `meta` | `data`(JSON) | ✅ | `{ target_id, is_new, request_id }` |
| `thinking` | **`raw_data`**（裸文本增量） | ✅ | HTML/Markdown 文本片段 |
| `generated` | `data`（裸文本增量） | ✅ | 生成的 HTML 片段 |
| `question` | `data`(JSON) | ✅ | `{ question, options }` |
| `end` | `data=""` | ✅ | 空串，流终止信号 |
| `error` | `data`(JSON) | ✅ 仅异常路径 | `{ success:false, code, message, details }` |
| `token` | — | ❌ **枚举里有，代码中从未 yield** | 前端 `api.ts` 的 switch 也**没有** `token` 分支 |

> 🔴 三个必须知道的坑：
> 1. `thinking` 用 `raw_data`、`generated` 用 `data` —— **两者序列化路径不同**，改动 `ServerSentEvent` 构造时极易把其中一个变成 JSON 转义串。
> 2. `SSEType.TOKEN` 是**死枚举值**，不要依据它推断存在 token 级流式；`SSEType.THINKING` 承担了逐字输出。
> 3. 旧文档写「SSE 只有 4 种类型」是错的，实际枚举 7 个、发射 6 个。

## 4. HLS 播放（HTTP，非事件）

| 项 | 值 | 出处 |
|---|---|---|
| 静态挂载 | `/hls` → `join(process.cwd(),'tmp','hls')`，**白名单免鉴权** | `server/src/app.ts` |
| 目录布局 | `server/tmp/hls/{roomId}/` | `server/src/servers/media-pipeline/hls-pipeline.ts` |
| 缓存策略 | `.m3u8` → `no-cache`；其余（`.ts`）→ `no-store` | `server/src/app.ts` 的 `setHeaders` |
| 状态机 | `HlsState = 'idle'\|'starting'\|'running'\|'stopping'\|'error'\|'closed'` | `server/src/servers/media-pipeline/hls-pipeline.ts` |
| 就绪判据 | **仅** `watchPlaylist` 轮询本代 `segmentCount() > 0` | 同上（红线，见 note 0002） |

## 5. 维护规则

- 本表**只写代码里真实存在**的事件名与字段；未实现的想法写进 `status: proposed` 的 note。
- 事件**改名**属 T2（两侧同步 + 本表）；**废弃**属 T3（需 note 记录，因为老客户端可能仍在场）。
- `@mooc/ai-ui` 的 `ChatBox` 只消费上层抽象，不直接碰 Socket.IO / SSE —— 见 `docs/contracts/shared-types.md`。
