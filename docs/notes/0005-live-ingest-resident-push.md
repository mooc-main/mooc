---
id: "0005"
title: 常驻自动推流走 server 进程内 timer + ffmpeg 推 RTP
status: proposed
area: server/live-ingest
date: 2026-12-02
deciders: []
supersedes: []
superseded_by: null
links:
  code:
    - server/src/servers/live-ingest/index.ts
    - server/src/servers/live-ingest/config.ts
    - server/src/servers/live-ingest/ingestor.ts
    - server/src/servers/live-ingest/ffmpeg-source.ts
    - server/vite.config.mts
    - server/src/servers/live-ingest/rtp-params.ts
    - server/src/servers/live-room/room-runtime.ts
    - server/src/servers/websocket/index.ts
  docs:
    - docs/architecture/live.md
    - docs/architecture/runtime.md
---

> **status: proposed** —— 代码已落地并冒烟通过，但选型尚未由用户确认。
> 确认后置 `implemented` 并填 `deciders`；在此之前 `docs/architecture/**` 只登记「存在这个模块」的事实，不搬本文的理由。

## 背景

需要一个 7×24 有画面的直播间，没有真人讲师在场也要能推流。此前讨论过三条路线（计划 247）：

- **v1 服务端改写既有推流链路**：让 `RoomRuntime.produce()` 支持非 socket 来源。用户否决——不想动核心直播代码。
- **v2 无头 Chrome 当主播**：起一个浏览器实例进房间按真实 WebRTC 推流。用户否决——「纯服务端」不该依赖浏览器。
- **v3 进程内 timer 服务**（本文）：取两者的结合点，不新增进程、不新增 workspace 包、不引入浏览器。

约束是硬性的：注入的两路 producer 必须与讲师真推的流在 server 侧**完全同构**（同 router、同 `producers` 表、同 HLS 管道、同 `newProduce/producerClosed` 广播），否则观众端、HLS、`hlsStream` 契约三处都要跟着改。

## 方案对比

| 决策点 | 选定 | 否决项与原因 |
|---|---|---|
| 注入位置 | server 进程内 timer（照 `server/src/servers/live-room/room-manager.ts` 的 `startRoomMetricsReporter` 范式，`timer.unref()`） | 独立服务 / 新 workspace 包：多一套部署与生命周期，且拿不到 `RoomRuntime` 私有表，只能靠 IPC 回注，反而更侵入 |
| 送流方式 | `createPlainTransport(comedia:true)` + 进程内 ffmpeg **推** RTP | 复用 HLS 侧「ffmpeg 收流」形态：那条路要显式 `connect()` 且要预留 40000–49000 端口段；注入方向相反，交给 comedia 学习远端可省掉时序耦合，也不占 ffmpeg 预留段 |
| 端口 | **不指定 port**，worker 在 20000–39999 自选 | 显式指定端口会与 worker PortManager 抢坑，`uv_udp_bind()` EADDRINUSE 且无回退 → 死循环（与 0002 同源教训） |
| 轨道数 | **每轨一条 PlainTransport**（视频 + 音频共 2 条） | 单 transport 承载双轨：ffmpeg `-f rtp` 每个输出只允许 1 条流，且 comedia 只学习**一个**远端 tuple，第二条学不到源。实测改判 |
| PT/SSRC | 我方**钉死**（96/111 + 固定 SSRC），`rtpParameters` 手工声明 | 解析 ffmpeg 产出的 SDP 取真值：`-f rtp` 无 `a=ssrc:` 行、h264 的 `fmtp` 不含 `profile-level-id`，解析出来还得猜，不如自己声明 |
| 视频参数 | `-profile:v main -level:v 5.0`（SPS `4d4032`） | baseline/high：与 `server/src/servers/mediasoup/manager.ts` MEDIA_CODECS 声明的 `profile-level-id:'4d0032'` 在 `ortc.matchCodecs` 严格匹配下不过 |
| RTCP | 统一 `-rtpflags skip_rtcp` | 让 ffmpeg 发 RTCP：默认发往 RTP 端口 +1，而 `rtcpMux:true` 下 mediasoup 不监听该端口，纯丢包 |
| 注入流的 `appData.type` | 必须落在前端白名单（video: `camera`/`screen-video`；audio: `microphone`/`screen-audio`） | 自定义类型（如 `ingest`）：`packages/live-service/src/services/socketio.ts` 的 `addTrackToStream` 认不出会**静默丢轨**，画面黑且无报错 |
| 真人冲突处理 | `deferToReal`：**teardown 注入流**并置 `deferred`，真人停推后下一 tick 自动重注 | 只是 pause / 保留 producer：注入流与真人同房间并存 → 观众端双画面、HLS 混流 |
| 断线连坐 | `RoomRuntime.closeAllProducers()` 跳过 `virtual` 记录 | 沿用原语义：讲师断线一次就把常驻流一起停掉，且原语义广播**不带 producerId** 的 `producerClosed`，前端会 `removeAllConsumer` 把注入流误杀。因此剩余仍有注入流时改为逐路带 id 广播 |
| 音频降级判据 | 只在 ffmpeg 明确输出 `matches no streams` 时才降级为纯视频 | 「秒退即降级」：`kill -9`、网络抖动同样是秒退，误判会让音频**永久**消失（冒烟实测踩过，故改） |

## 结论

在 `server/src/servers/live-ingest/` 内实现常驻注入：进程内 timer 做幂等健康检查，缺流即重建；
既有文件只做**加法式**改动（`ProducerRecord.virtual`、`add/removeIngestedProducer`、`closeAllProducers` 豁免、启停挂载点），
`console/`、`web/`、`packages/*`、`server/src/servers/mediasoup/manager.ts`、`server/src/servers/media-pipeline/*` 零改动，零新增依赖。

## 后果与红线

1. **`LIVE_INGEST_*` 走构建期内联**（2026-12-03 重写本条：原记「开关只在 dev 生效」，那是同一个 bug 的表象）。
   真实机制是 rollup **只替换 `process.env.X` 的静态成员访问**，动态写法 `process.env[key]` 会被换成 `define_process_env_default[key]`，而产物里那个对象是 `{}`——实测旧产物 `server/dist/servers/live-ingest/config.mjs` 全文零个 `process.env` 字样，13 个键恒为未设置，于是 `readIngestConfig()` 直接返回 `null`，连 timer 都不注册（现象：dist 下自动推流整体静默消失，dev 正常）。
   现在的形状：`server/vite.config.mts` 按 `LIVE_INGEST_` 前缀把 env 整批内联，`config.ts` 用**逐键静态快照**读；未内联或值为空的键退回运行期 env（经 `globalThis.process.env` 取，绕开 define 替换）。
   **代价（部署必读）**：值定在 build 那一刻——改 `.env.production` 必须重新 `pnpm server:build`；已内联的非空值会盖掉服务器上的运行期环境变量（实测 `LIVE_INGEST_MAX_BITRATE=4500000` 对已内联的 `3000000` 无效）；`.env.production` 缺的键会从构建机的 `server/.env` 抄进产物（`loadEnv` 优先级 `.env` < `.env.local` < `.env.production` < `.env.production.local` < shell），所以那 13 个键必须列全。`live ingest config loaded` 日志的 `inlinedKeys` 就是「哪些值来自产物」的判据。
2. **默认必须惰性**：`LIVE_INGEST_ENABLED` 不为真 → 连 timer 都不注册，房间数、worker、ffmpeg 进程数一律不变。这是"敢在既有直播服务里加常驻任务"的前提。
3. **注入流是 virtual，不参与会话生命周期**：任何新增的按会话清理逻辑都必须先想清楚是否要豁免 `virtual`，否则会把常驻流连坐停掉。
4. **退避阶梯用尽即放弃**（`error` 态只打低频日志，不再制造 transport），直到真人让位循环清零或进程重启。这是刻意取舍：宁可停流，不要在配置错误的源上无限重建、把 worker 端口段刷穿。
5. **teardown 顺序是硬的**：先确认 ffmpeg 退出，再摘 producer，最后关 transport。反过来会让 ffmpeg 继续向已关的端口灌包，并把 `producerClosed` 时序打乱。
6. **在线点播源不能当常驻源**。循环点要重新建连取 moov（实测 2~4s/轮），而素材站点更可能把吞吐直接压到远低于实时：`samplelib.com/mp4/sample-30s.mp4` 实测 4 分钟墙钟只推进 3.4s 素材（≈1.3% 实时，ffmpeg 自报 `Resumed reading … after a lag of …`，注入侧哨兵落 `live ingest source starved`）。叠加下一条关键帧门控，观众端症状是"只有声音、画面全黑"而不是"卡顿"。默认源因此定为内置 lavfi（本机生成，实测 1.0x 实时）；要真实内容就先把素材落到本地文件再指过去。
7. **mediasoup 的视频 consumer 在转出第一个完整关键帧之前，不向浏览器转发任何视频包**（音频轨无此门控，`paused:false` 也一样）。于是观众端首帧等待 = 一个 GOP，且分母是**素材时间**：源被拖慢到 1.3% 实时时，原 `-g 60`@30fps 的 2 秒 GOP 按墙钟放大成数分钟，`consumer.byteCount` 长时间恒为 0——**排障时应先看 `live room media stats` 的 consumer byteCount，而不是先怀疑前端或 codec 协商**。注入侧据此把 GOP 收到 1 秒素材时间。
8. 已知未解决：在线**直播型**源（rtmp/m3u8）路径未回归验证；HLS 侧 `server/src/servers/media-pipeline/ffmpeg-process.ts` 的 `generateRtpSdp` 对 opus `a=rtpmap` 不写通道数（缺省=单声道），注入的立体声到 HLS 会变 mono —— 属既有 HLS 行为，影响所有源，不在本次范围。

## 失效条件
- 后果 1 的内联形状依赖 vite 7 `define` 对 `process.env.X` 点号路径的静态替换语义。升级 vite/rollup 后必须重新核对产物：`grep -c 'process\.env' server/dist/servers/live-ingest/config.mjs` 应为 0，且 `baked` 对象里每个键都是字面量。
- 吞吐哨兵依赖 ffmpeg `-progress` 的 `out_time_us` 字段名。若上游改名，只会让 `live ingest source starved` 静默不报（推流本身不受影响），需重新实测。
- 若将来要求「多个常驻房间 / 播放列表轮播 / 免重启换源」，当前单实例 timer + 单 roomId 的形状要重做（届时另立 note 取代本文）。
- 若 mediasoup 升级改变了 `matchCodecs` 的严格匹配或 PlainTransport 的 tuple 语义，本文钉死的 PT/SSRC 与 profile 结论需重新实测。
- 若 `server` 改为多实例部署，进程内 timer 会在每个实例各起一份 → 必须先引入单主约束，否则同一房间会被多路注入打架。
