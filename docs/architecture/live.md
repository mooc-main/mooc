# 直播模块架构（现状基线）

> 类型：**architecture / 现状**。本文只描述「系统现在是怎么工作的」与「改前必读红线」。
> 迁移自原 `.agent/docs/直播模块架构与实现参考.md`（2026-10-14 生成）。
> 端口段划分与 HLS 就绪判据**为什么**这样定，见 `docs/notes/0002-live-media-port-and-readiness.md`（本文不复述理由）。
>
> 章节状态标注：§1 / §3 / §5 / §6 = **现状**；§2「原实现」与 §4「本次改动」= **历史记录**（重构前基线与当次迭代流水账），
> 保留仅为对照，**不作为当前代码的事实来源**；改直播模块时只需读 §1 / §3 / §5。

---

## 1. 系统总览

```
console(主播/推流端 SPA) ──┐
                            ├──> @mooc/live-service(浏览器 SDK 三层 hook)
web(学员端 观众 SSR) ──────┘        │
                                    ├─ Socket.IO /ws/live  信令 ──> server RoomRuntime ──> mediasoup worker/router ──> WebRTC Transport/Producer/Consumer
                                    ├─ Socket.IO /ws/chat  聊天 ──> Redis List
第三方应用(仓库外) ── socket ──────┘        │
   └─ hlsStream 事件取 URL ────────────────┤
                                            └─ HLS 旁路：HlsPipeline ──> PlainTransport + ffmpeg 子进程 ──> server/tmp/hls/{roomId}/ ──> Express /hls 静态(免鉴权)
元数据 CRUD：console ──> Express /api/live ──> @mooc/db-shared Live 模型
              web    ──> Next.js API 路由(/api/live/*) ──> 直连 Mongoose（绕过 Express，双通道现状）
```

- 端口：Express/Socket.IO 同 HTTP server `3004`；mediasoup worker RTC 段 **20000–39999**；ffmpeg 收流段 **40000–49000**（两段必须错开，见红线）。
- 关键环境变量：`WEBRTC_TRANSPORT_IP`（对外宣告地址）、`SOCKETIO_HOST`(console) / `NEXT_PUBLIC_SOCKETIO_HOST`(web)。
- 上线网络要求：防火墙放行 UDP 20000–39999（WebRTC）与 40000–49000（ffmpeg 本机回环，仅 127.0.0.1 可不暴露公网）。

---

## 2. 原实现（git HEAD 基线）

### 2.1 server 三件套

| 文件 | 职责 | 关键问题 |
|---|---|---|
| `server/src/servers/mediasoup/index.ts`（已删） | 模块级 `mediasoupRouters: Map<roomId, Router>` + `weakData: Map<roomId, Map>`（内含 transportsMap/recvTransportsMap/rtpCapabilitiesMap 为 **WeakMap(socket)**、producerMap/consumerMap/plainTransportMap） | worker 未设 rtcMin/MaxPort；`worker.on('died') → process.exit(1)`；SIGINT/SIGTERM 处理器在 `createMediasoupRouter()` 内注册（每次建 router 重复挂）；无房间抽象、无生命周期管理 |
| `server/src/servers/ffmpeg/index.ts`（已删） | 全局 `ffmpegMap(roomId→child)` + `startFFmpeg({onStart,onOpening,onExit})` | **`onStart` 挂在 stderr 第一行**→ plainTransport.connect 时机早于 ffmpeg bind 端口，RTP 全部打丢，10s listen_timeout 后退出（HLS 恒不可用的根因一）；**`onOpening`（stderr 出现 "Opening"）+ existsSync 判就绪**→ 陈旧文件假就绪 418ms（根因二）；`-hls_flags delete_segments+append_list` 且不清目录→ 僵尸进程向旧 playlist 续写、内容循环播放几秒旧片（根因三）；无 SIGTERM/SIGKILL 升级，杀不干净 |
| `server/src/servers/websocket/live.ts`（HEAD 版） | 单函数内联所有事件：`getRtpCapabilities/getReport/transportConnected/produce/getConsumer/closeProducer/getProduces/disconnect` | 无统一 ack 信封，失败路径 `cb({error})` 或直接**不回调**（getConsumer 条件不满足时静默，前端 Promise 永久挂起）；`disconnect` 监听器注册在 `produce` 回调**内部**，重复推流会累积；producer 关闭即全房 close（无按 socket 归属）；无 HLS 状态机、无重启、无指标 |

### 2.2 前端三份重复副本

同一套 `useSocketIo/useMediasoup/useMediaStream` 逻辑存在三份：

- `web/src/services/live/{socketio,live-hook}.tsx`（已删，`io('http://localhost:3000/ws/live')` 硬编码）
- `console/src/pages/live/console/services/{socketio,live-hook,consumer-id}.ts`（已删）
- `packages/live-service/src/services/*`（保留，成为唯一实现）

原 `sendTransport.on('produce')` 只传 `{transportId, recvTransportId, kind, rtpParameters, appData, rtpCapabilities}` 且无错误通道；音频轨也强塞 `codec: getCodec()`（video/H264）导致 `ortc.reduceCodecs "no matching codec found"`。

---

## 3. 现架构（重构后，当前工作区）

### 3.1 server 分层

```
websocket/index.ts     Socket.IO 创建（无鉴权，live 仅校验 query.roomId 非空）；
                       configure({onWorkerDied: closeAll})；SIGINT/SIGTERM 生命周期；30s metrics 上报
                       （含 `live room media stats`：逐 producer/consumer 的 byteCount/bitrate/pliCount
                       与逐 session 的 iceState/dtlsState/iceSelectedTuple，仅在有推流或消费关系时输出）
        ├─ /ws/live  websocket/live.ts     信令网关：只做 payload 解析→调 RoomRuntime→统一 ack
        ├─ /ws/chat  （聊天，Redis List 历史）
websocket/ws-ack.ts    WsAck 信封 {success,data?,error?,code?}；onWithAck 保证"传了回调必被调用"、
                       异常转失败信封、code 白名单透传、回调位置归一化
live-room/types.ts     RoomState / RoomBroadcastEvent / SessionRecord(hasPublished) / RoomMetrics / HlsProducerItem
live-room/room-runtime.ts   RoomRuntime：sessions/producers/producerConsumers 三张表；
                       transport 按方向复用（先 closeQuietly 旧的同方向）、produce/consume/closeProducer/
                       removeSession(hasPublished→closeAllProducers)/closeAll(先广播 liveEnded)/getMetrics；
                       注入流入口 addIngestedProducer/removeIngestedProducer/hasRealVideoProducer，
                       ProducerRecord.virtual=true 的记录不绑会话、closeAllProducers 跳过它们
live-room/room-manager.ts   LiveRoomManager 单例：getOrCreate(closed 则重建)、close/closeAll、
                       startRoomMetricsReporter(unref)；⚠️ 无空闲回收
mediasoup/manager.ts   MediasoupManager：单 worker 懒创建（rtcMinPort 20000/rtcMaxPort 39999）、
                       died→回调 closeAll；MEDIA_CODECS（opus + H264×2 + VP8 + VP9）；按 roomId 管 router
mediasoup/transcoder.ts createPlainTransport：串行 reserveUdpPortBlock(40000–49000)→
                       plainTransport 不指定端口(worker 自选)+rtcpMux:false+comedia:false→
                       consume({paused:true}) 等管道 connect 后 resume；closePlainTransportList 幂等+释放段
media-pipeline/hls-pipeline.ts   房间级 HLS 状态机（见 3.2）
media-pipeline/ffmpeg-process.ts 进程+目录+日志封装（见 3.2）
live-ingest/index.ts   常驻自动推流的对外入口 startLiveIngest/stopLiveIngest/getLiveIngestStatus；
                       进程内 setInterval + timer.unref()，随 server 启停（挂在 websocket/index.ts）
live-ingest/config.ts  LIVE_INGEST_* → IngestConfig；未启用或房间 ID 空返回 null（调用方不注册 timer）；
                       resolveSourceKind() 判 file/url/lavfi，isVodUrl() 判在线点播型；
                       env 逐键静态快照 + 运行期回落（动态 process.env[key] 在 dist 恒 undefined，见 runtime.md）
live-ingest/ingestor.ts IngestSupervisor：tick 幂等健康检查 + 修复（缺素材跳过、真人推流撤流置 deferred、
                       会话残缺整代重建）；每轨一条 createPlainTransport(comedia:true) → produce →
                       addIngestedProducer；退避 1s/3s/9s 用尽进 error 并停止重试
live-ingest/ffmpeg-source.ts IngestFfmpeg：把素材转成 RTP 推给 PlainTransport 本地端口（每轨一个 -f rtp 输出）；
                       SIGTERM→10s→SIGKILL 有界停止、stderr 去重 tail 20 随退出信息落日志；
                       视频 -g 30（1 秒素材时间一个关键帧）；-progress pipe:1 读 out_time_us 算吞吐比
                       （已编码素材时间/墙钟，预热 10s 后低于 0.5 每 30s 告警一次 live ingest source starved）
live-ingest/rtp-params.ts 钉死 PT/SSRC 的 rtpParameters 构造（video 96 / audio 111、opus channels:2、
                       h264 profile-level-id 4d0032、headerExtensions 留空）
live-ingest/types.ts   IngestConfig / IngestState(idle→starting→ingesting|deferred|error→stopped) / IngestTrack / IngestStatus（含 realtimeRatio 吞吐比）
utils/visiblePort.ts   UDP 端口三工具：isUdpPortListening(ICMP 探测)/reserveUdpPortBlock(原子认领段+进程内
                       reservedPorts 表)/waitForUdpPortBound(等其他进程 bind)；红线：禁用 bind 探测
app.ts                 /hls 静态挂 tmp/hls，whiteList 免鉴权；setHeaders：.m3u8 no-cache / 其他(.ts) no-store
```

### 3.2 HLS 旁路（本次迭代的最终形态）

**状态机**：`idle → starting → running → stopping → idle`；所有启停进**同一条串行队列** `enqueue`（防并发重建泄漏 transport）。

**run() 时序**（关键不变式的执行顺序）：
1. `await teardown(false)` —— 上一代进程**确认退出**后继续（单一写者，不变量 1）；
2. 取 router + `pickHlsProducers`（策略：麦克风+screen-* 优先，无共享回退 camera）；
3. `createPlainTransport` → `consumer.resume()`；
4. `new FFmpegProcess` + `start()`（**spawn 前 rmSync+mkdirSync 清空输出目录**）；
5. **`watchPlaylist(process)` —— 就绪唯一入口**（真就绪，不变量 2）；
6. `await bindPortsAndConnect`：`waitForUdpPortBound` 确认 ffmpeg 已 bind SDP 声明端口 → 才 `plainTransport.connect()`（comedia:false 不 connect 永不发流；connect 重试 3×500ms）；
7. 异常：`stop()` 当前进程防僵尸 → 清 transport → `scheduleRestart`（退避 1s/3s/9s，超限停 error 并 give up 日志）。

**watchPlaylist（3.26 方案 A 后）**：`segmentCount()>0`（本代 playlist 出现 `#EXTINF`）→ `markRunning` → `onReadyChange(true)`。20s 未出片**只告警一次**，降频 1s/次**贯穿进程始终继续观察**，直到出片或进程退出/teardown。背景：屏幕共享首片实测 15s～38s+，一次性窗口会永久丢失真就绪信号（3.26 缺陷即源于此）。

**isReady** = `state==='running' && process.isAlive()`；url 仅在 ready 时给出（恒定地址，不变量 3：`/hls/{roomId}/playlist_live.m3u8`，无 `?v`，防缓存交给 HTTP 头）。

**FFmpegProcess**：
- `stop()` async：SIGTERM→等 2s→warn 升级 SIGKILL→最多等 10s；返回即代表已退出。
- stderr 逐行 logger.info：过滤 `frame=` 进度行、相同行 2s 去重、tail 20 随退出信息落日志（`onExit` 携带 code/signal/intentional/logs）。
- 输入选项（必须在 `-i` 前）：`-protocol_whitelist file,udp,rtp,pipe`、`-listen_timeout 30`、`-reorder_queue_size 2000`、`-probesize 50000000`、`-analyzeduration 5000000`、`-f sdp -i pipe:0`（SDP 经 stdin 写入，EPIPE 必须吃掉）。
- 输出：`libx264 + aac`、`-tune zerolatency -preset ultrafast`、两级 scale 取偶（1280:720 decrease → trunc 偶数，修奇数高度崩溃）、`-pix_fmt yuv420p -fps_mode cfr`、`-af aresample=48000:async=1:first_pts=0`（Opus DTX 静音缺口，first_pts=0 防 36s 硬补）、`-hls_time 4 -hls_list_size 15 -hls_flags delete_segments+temp_file+omit_endlist`（**无 append_list**；temp_file 原子落盘；编号每代从 000 重开）。
- **不加** `-use_wallclock_as_timestamps`（对 `-f sdp` 是 no-op）、**不用** `setpts=PTS-STARTPTS`（静音空洞下人为制造偏移）。

**live.ts hlsStream 事件**（第三方契约）：payload `{waitMs?}`（clamp 到 3000/上限 8000）；未 ready 先 `ensureRunning()`；仅"确有 producer 可转码"才 `waitUntilReady`；**始终返回可诊断信封** `{ready, state, url, roomId, retryAfterMs, error?}`，`retryAfterMs` 按状态给（starting/idle 2000、stopping 3000、error 5000）。**调用方是仓库外第三方应用**，console/web 不调用。

### 3.3 信令事件清单（/ws/live）

| 方向 | 事件 | 说明 |
|---|---|---|
| req-res | `getRtpCapabilities` / `getReport({direction})` / `transportConnected` / `produce` / `getConsumer` / `closeProducer` / `getProduces` / `hlsStream` / `closeLive` | 全部走 `onWithAck`，ack 为 `{success,data?,error?,code?}` |
| 服务端→房间广播 | `newProduce {producerId,kind,appData}`（**含推流者自己**，前端需自过滤）、`producerClosed {producerId,appData}` 或 `{}`(整房清空)、`liveEnded {roomId}`、`ffmpegReady` / `ffmpegStoped`、`liveRoomInfo {personCount,historyPersonCount}` | 由 RoomRuntime emitter 注入 `liveIo.to(roomId)` |
| 连接时 emit | `connected {message,socketId}` | |
| fire-and-forget | `recordUser`（sAdd 到 Redis `{roomId}:userIds`）、`disconnect`（leave→removeSession→广播） | |

### 3.4 前端 SDK（packages/live-service，唯一实现）

- **useMediaStream**（容器层）：三个常驻 `MediaStream`（remote/micro/camera）+ 三个 video/audio ref 的 srcObject 绑定。
- **useMediasoup**（轨道/生产消费层）：`targetMicrophone/targetShareScreen/targetCamera` 开关（screen 拆 screen-video/screen-audio 两个 producer）；`producerControl` **仅视频轨锁 H264+encodings，音频不指定 codec**；`producer.on('@close')`→ emit `closeProducer`；consumersMap/producersMap 管理，`removeConsumer` 只关 client 侧。
- **useSocketIo**（信令编排层）：连接 `io(`${host}/ws/live`, {query:{roomId}})`；时序= connected/liveRoomInfo 监听→ getRtpCapabilities→ `device.load`→ send/recv transport 建立→ newProduce/producerClosed/liveEnded 监听→ **观众且 status==='live' 时 getProduces 自动补消费存量 producer**；`requestWs` Promise 化 + 10s 超时 + 信封解包（非信封向后兼容）；`sendTransport.on('produce')` 走 requestWs 且有 `errcb`（失败不再永久挂起）；`liveEnded`→ removeAllConsumer + close 双 transport + `getDetail()`(web 端 router.refresh)。
- **consumer-id.ts**：localStorage `consumerId` 游客 UUID，供 `recordUser` 统计看过人数。

### 3.5 页面消费与元数据通道

- console：`/live/list`（管理 CRUD）→ `/live/:id` 控制台（`console/src/pages/live/console/index.tsx` 状态机 scheduled/live/ended/paused，`startLive/closeLive` 调 `/api/live` + ref 控制 `console/src/pages/live/console/components/live.tsx`（推流 UI，消费 `@mooc/live-service`）与 `console/src/pages/live/console/components/chat.tsx`（/ws/chat））。
- web：`(content-page)/live/[id]/page.tsx`（SSR 取 liveInfo + `web/src/modules/live/live.tsx` 观众播放 + `web/src/modules/live/chat.tsx`）、`(content-page)/live/center`、`(mobile-page)/m-live/[id]`；元数据走 Next API `web/src/app/api/live/[id]、/center`（直连 Mongoose）。
- server `/api/live`：直播实体 CRUD（@mooc/db-shared `Live` 模型：title/instructor/status/startTime/endTime 等）。

### 3.6 房间生命周期时序（一次完整直播）

```
主播 join → getRtpCapabilities/device.load → getReport(send/recv) → transportConnected(上报 rtpCapabilities)
→ targetShareScreen → sendTransport.produce ×2(screen-video/screen-audio) → server produce
   → RoomRuntime: hasPublished=true, state=live → 广播 newProduce(含自己) → hls.scheduleSync(200ms 防抖)
→ 观众 join → connected→recordUser → 存量 getProduces 补消费 / 增量 newProduce→getConsumer→recvTransport.consume
→ HlsPipeline.run(): teardown→plain×N(先 paused)→ffmpeg spawn→watchPlaylist→bind 确认→connect→resume
   → 出首片 → running → 广播 ffmpegReady；第三方 socket 发 hlsStream → ready:true + 恒定 url → curl /hls/...
常驻注入（无主播在场）→ live-ingest tick → plain×2 + produce×2 → addIngestedProducer(virtual)
   → state=live + newProduce 广播 + hls.scheduleSync → 后续与真人直播同链路
注入期真人上桌 → tick 检到 hasRealVideoProducer → stop ffmpeg → removeIngestedProducer×N → close transport
   → state=deferred；真人停推后下一 tick 重新注入
主播断线/关页 → disconnect → removeSession → hasPublished→closeAllProducers(广播 producerClosed {})
点"结束直播" → closeLive → manager.close → 广播 liveEnded → hls.dispose(teardown(true) 删产物) → router close
```

---

## 4. 本次改动清单（相对 git HEAD，全部未提交）

### 4.1 结构级（模块重构）
| 变更 | 文件 | 说明 |
|---|---|---|
| 删除 | `server/src/servers/mediasoup/index.ts`、`server/src/servers/ffmpeg/index.ts` | 全局散表 → 被 manager/transcoder/media-pipeline 取代 |
| 新增 | `server/src/servers/live-room/`（room-runtime/room-manager/types） | 房间一等公民：session/producer/consumer 归属、生命周期、指标 |
| 新增 | `server/src/servers/mediasoup/manager.ts` | 单 worker 懒建、RTC 端口段、died→closeAll、router per roomId |
| 新增 | `server/src/servers/websocket/ws-ack.ts` | 统一 ack 信封；onWithAck 防挂起 |
| 重写 | `server/src/servers/websocket/live.ts`（-404/+~230） | 内联散逻辑 → 纯协议适配层；新增 hlsStream/closeLive/getProduces 信封化 |
| 重写 | `server/src/servers/websocket/index.ts` | 生命周期信号、worker died 挂钩、metrics reporter |
| 删除 | `web/src/services/live/*`、`console/src/pages/live/console/services/*` | 三份副本收敛到 live-service（`web/tsconfig.json`、console 引用同步改 `@mooc/live-service`） |

### 4.2 HLS 旁路修复迭代（3.23→3.26，历史记录）
- **connect 时机**：stderr 首行 → `waitForUdpPortBound` 确认 bind 后显式 `connect()`（comedia:false）。
- **假就绪→真就绪**：existsSync/onOpening → `watchPlaylist` 轮询本代 `segmentCount()>0` 唯一入口（3.25 不变量 2）。
- **单一写者**：stop 改 async 且确认退出（SIGTERM→2s→SIGKILL→10s）；spawn 前清目录；`-hls_flags` 去 `append_list` + 加 `temp_file`（3.25 不变量 1）。
- **恒定地址**：`playlistHref` 去 `?v`；`app.ts` /hls `setHeaders`：`.m3u8` no-cache、`.ts` no-store（3.25 不变量 3）。
- **就绪观察终身化（3.26 方案 A）**：watchPlaylist 由一次性 20s setInterval 改为自续 setTimeout；超时仅告警一次（`hls playlist not written in time, keep watching`）后降频 1s 持续观察。修复"断/恢复共享后 ack 恒 `ready:false,url:null` 而 ffmpeg 实际在出片"的缺陷（首片 38s > 20s 窗口，状态永久卡 starting）。
- **端口体系**：bind 探测（泄漏事故源）→ ICMP listening 探测 + close 等 'close' 事件；`reserveUdpPortBlock` 串行原子认领；分段 mediasoup 20000-39999 / ffmpeg 40000-49000。
- **转码参数**：奇数高度两级 scale 取偶 + `-pix_fmt yuv420p`；`-analyzeduration 5000000`（5 秒，勿多）；`async=1:first_pts=0`；`-fps_mode cfr`；`-listen_timeout 30`。

### 4.3 前端配套（packages/live-service，socketio.ts +105 / live-hook.ts +32）
- `requestWs` 信封化 + 10s 超时 + `WsRequestError`（code 透传）；非信封向后兼容。
- `sendTransport.on('produce')` 失败走 `errcb`，上层 Promise 不再挂起。
- **音频轨不指定 codec**（修 "no matching codec found"），仅视频锁 H264；router 无 H264 时不抛错回退默认协商。
- `newProduce` 消费加 try/catch 日志；`parseConsumer` 空值防御；`getEnvSocketHost()` 双端环境变量。
- ts 杂项：`server/tsconfig.json` exclude tmp（分片二进制勿入编译）、房间 appData 类型标注。

---

## 5. 红线（改前必读，均源自线上事故）

1. **两个 UDP 端口段必须错开**：worker `rtcMin/MaxPort(20000-39999)` vs ffmpeg 预留段(40000-49000)；调整任何一侧都要同步防火墙放行段。
2. **绝不用 bind 方式探测 UDP 端口可用性**（`isUdpPortListening` 用 ICMP 不可达 + close 事件等待；历史：探测 socket 泄漏把整段端口占死）。
3. **plainTransport 不显式指定 port**（worker PortManager 抢坑 EADDRINUSE 死循环）；**comedia:false 必须显式 connect**，且 connect 必须在确认 ffmpeg bind 之后。
4. **就绪唯一入口是 watchPlaylist 的 segmentCount**；不得恢复 existsSync/stderr "Opening"/onOpening 假就绪通道；`READY_POLL_TIMEOUT_MS` 到点只告警不终止。
5. **spawn 前必须清目录 + teardown 必须 await stop()**（单一写者）；不得恢复 `append_list`。
6. **播放地址恒定**，防缓存靠 `Cache-Control` 头（m3u8 no-cache / ts no-store），不得加回 `?v=`。
7. **producer 增删一律经 `hls.scheduleSync()`**（防抖 200ms），不要绕过队列直接启停管道。
8. ffmpeg `-analyzeduration` 保持 5000000；音频不设 codec、视频锁 H264；`-use_wallclock_as_timestamps` 与 `setpts=PTS-STARTPTS` 均不要加。
9. `/hls` 与 `/ws/*` 目前**无鉴权**（含任意 roomId 可建房间/取流，已知情、暂按需求不做）。
10. 开发调试：`tsx watch` 改 `server/**` 会热重载清空房间态——复测必须重开屏幕共享；`server/logs/combined.log` 为 UTC（本地 +8）。

## 6. 已知遗留 / 后续方向

- 房间**无空闲回收**（最后客户端离开后 RoomRuntime 常驻）；3.1 观众订阅判据由"账号≠instructorId"改"本会话是否推流者"未做；业务态(live/ended 由 DB status)与媒体态(有无 producer)脱节未处理。
- 不变量 4（停顿看门狗：3×hls_time 无新片重启）押后；静止画面期不出片的行为靠播放器停在最后一帧。
- 3.22 `hlsStream` ack 信封对第三方旧解析的兼容字段（A/B/C）未决策。
- E″ 音画同步复测押后（用户指示声音保持现状）。
- 零自动化测试；`hlsStream` 契约变更只能靠日志与第三方联调回归。
- 计划文档缺失：本文引用的 5 份仓库根目录计划文档（直播观众订阅与 HLS 旁路修复计划 / 直播架构重构计划 / 直播循环播放方案 / 直播推流音频偏码修复计划 / 直播长期演进架构计划）**从未提交进 git，本地也不存在**，过程记录已丢失。
  端口划分与就绪判据的可复用结论已固化进 `docs/notes/0002-live-media-port-and-readiness.md`。
