# AGENTS.md — `@mooc/live-service`（浏览器直播 SDK）

覆盖范围：`packages/live-service/**`。全局规则见仓库根 `AGENTS.md`。

## 定位与边界

- 职责：浏览器侧直播能力——`useMediaStream` / `useMediasoup` / `useSocketIo` 三层 hook + 信令辅助函数。
- 消费方：`console/`（推流端）、`web/`（观众端）。**这是两端唯一的直播实现**（历史上三份重复副本已收敛到本包）。
- 依赖：mediasoup-client、socket.io-client。源码优先消费，无构建步骤。

## 必须遵守（局部红线）

1. **所有信令调用走 `requestWs`**（统一 ack 信封 + 10s 超时 + `WsRequestError` 透传 code）。
   不要绕过它直接 `socket.emit` 再手写 Promise——历史上正是这样导致 Promise 永久挂起。
2. **音频轨不指定 codec，视频轨锁 H264**；router 无 H264 时不抛错、回退默认协商。改这里会复现 `no matching codec found`。
3. 信令事件名与 `server/` 必须逐字一致——见 `docs/contracts/events.md`，**改任一侧同批改另一侧**（T2）。
4. socket 命名空间固定 `/ws/live`（聊天为 `/ws/chat`），host 来自 `getEnvSocketHost()`（`SOCKETIO_HOST` / `NEXT_PUBLIC_SOCKETIO_HOST`）。**不要硬编码地址**（旧实现硬编码过 `localhost:3000`）。
5. 播放地址恒定，防缓存靠服务端 `Cache-Control`，**客户端不要加 `?v=` 时间戳**。
6. 新增导出必须同步 `docs/contracts/shared-types.md`（T2）。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm --filter @mooc/live-service lint` | ESLint |

## 文档指针

- 事件契约与 ack 信封 → `docs/contracts/events.md`
- 直播整体架构、HLS 旁路、红线来源 → `docs/architecture/live.md`、`docs/notes/0002-live-media-port-and-readiness.md`
