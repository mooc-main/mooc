---
id: "0002"
title: 直播媒体端口分段与 HLS 真就绪判据
status: implemented
area: server/live-media
date: 2026-10-14
deciders: [chaiyi]
supersedes: []
superseded_by: null
links:
  code:
    - server/src/servers/mediasoup/manager.ts
    - server/src/servers/mediasoup/transcoder.ts
    - server/src/utils/visiblePort.ts
    - server/src/servers/live-room/room-runtime.ts
  docs:
    - docs/architecture/live.md
    - server/AGENTS.md
---

## 决策

1. **UDP 端口分两段，互不重叠**
   - mediasoup worker RTC：`20000–39999`（`manager.ts` 的 `RTC_MIN_PORT`/`RTC_MAX_PORT`）。
   - ffmpeg HLS 旁路收流：`40000–49000`（`transcoder.ts` 的 `UDP_PORT_MIN`/`UDP_PORT_MAX`，仅绑 `127.0.0.1`）。
   - 认领方式：`reserveUdpPortBlock()` 串行原子占段（`server/src/utils/visiblePort.ts`）。
2. **禁止用 bind 方式探测 UDP 端口可用性**：`isUdpPortListening()` 改用「ICMP 不可达 + close 事件等待」。
3. **HLS 就绪的唯一判据是 `watchPlaylist` 轮询本代 `segmentCount() > 0`**；
   超时（`READY_POLL_TIMEOUT_MS`）**只告警一次并降频继续观察**，不终止、不返回假就绪。
4. **单一写者**：`stop()` 为 async 且必须确认进程退出（SIGTERM → 2s → SIGKILL → 10s）；`spawn` 前清空房间目录；`-hls_flags` 去 `append_list`、加 `temp_file`。
5. **播放地址恒定**（`playlistHref` 不带 `?v=`），防缓存交给 HTTP 头：`.m3u8` `no-cache`、`.ts` `no-store`（`server/src/app.ts` 的 `/hls` 静态中间件）。

## 为什么

均来自线上事故，不是理论偏好：

- **两段必须错开**：worker 的 PortManager 与 ffmpeg 抢同一端口会 `EADDRINUSE` 死循环并把 worker 打死（`worker.on('died')` 历史上直接 `process.exit(1)`，整服务重启）。
- **禁用 bind 探测**：旧实现每探一个端口建一个 socket 且不释放，探测 socket 泄漏把 20000–39999 整段占死，此后所有房间都无法推流。
- **真就绪而非假就绪**：旧实现用 `existsSync` / stderr 首行 / stderr 出现 `Opening` 判就绪。
  - stderr 首行早于 ffmpeg 真正 bind，导致 `plainTransport.connect()` 太早，RTP 全部打丢，10s `listen_timeout` 后进程退出 → HLS 恒不可用。
  - `existsSync`/`Opening` 会被上一代残留文件命中，出现 418ms「假就绪」，观众拿到的是**旧直播内容循环播放几秒**。
- **首片可能晚于窗口**：实测首片 38s > 原 20s 观察窗口，超时即终止会把状态永久卡在 `starting`，而 ffmpeg 实际在正常出片。
- **单一写者 / 清目录**：僵尸 ffmpeg 进程向旧 playlist 续写是「循环播放旧片」的第三个根因。

## 备选方案（已否决）

1. **保留 `?v=` 查询串做缓存穿透** — 否决：地址变化会打断播放器，且与第三方应用硬编码取 URL 的方式冲突；改由 `Cache-Control` 精确控制。
2. **一次性 setInterval 限时观察** — 否决：见上，超时窗口一到状态永久卡死。改为自续 `setTimeout` + 超时后降频 1s 终身观察。
3. **plainTransport 显式指定 port** — 否决：与 worker PortManager 抢坑。保持 `comedia: false` + 确认 bind 后显式 `connect()`。

## 失效条件

- 换成媒体网关（LL-HLS / WebRTC 直分发）或 ffmpeg 不再本机回环收流 → 分段与占段机制一并作废，本 note 转 `archived`。
- 引入进程内 HLS 转码（去掉子进程） → 第 4 条红线失效。

## 关联

现状细节（分层、事件、参数）只在 `docs/architecture/live.md` 描述；本文件只留原因。
