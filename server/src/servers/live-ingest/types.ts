import type { PlainTransport, Producer } from 'mediasoup/types'

/** 素材类型：本地文件 / 网络直链（点播或直播型）/ 内置 lavfi 保底源 */
export type IngestSourceKind = 'file' | 'url' | 'lavfi'

/**
 * 注入器状态机（计划 247 §6）：
 * idle → starting → ingesting；真人推流 → deferred；ffmpeg 反复失败 → error；stop → stopped
 */
export type IngestState = 'idle' | 'starting' | 'ingesting' | 'deferred' | 'error' | 'stopped'

export type IngestConfig = {
  /** 常驻专用房间 ID（不复用真人房间） */
  roomId: string
  /** 素材：本地路径 / http(s)/rtmp/rtsp/srt/udp 直链；空 = lavfi 保底 */
  source: string
  sourceKind: IngestSourceKind
  /** 注入视频轨的 appData.type，必须是前端认识的 camera / screen-video */
  videoType: string
  /** 注入音频轨的 appData.type，必须是 microphone / screen-audio */
  audioType: string
  intervalMs: number
  /** file 源是否 -stream_loop -1 */
  loop: boolean
  pushAudio: boolean
  /** -b:v / -maxrate（bps） */
  maxBitrate: number
  /** 房间有真人视频推流时自动撤流让位 */
  deferToReal: boolean
  ffmpegBin: string
  /** 在线点播型是否 -stream_loop -1（计划 248） */
  onlineLoop: boolean
  /** http(s) 拉流 I/O 超时 → -rw_timeout（计划 248） */
  connectTimeoutMs: number
}

/** 一路注入轨道：transport 与 producer 由注入器创建，登记进 RoomRuntime */
export type IngestTrack = {
  kind: 'audio' | 'video'
  type: string
  transport: PlainTransport
  producer: Producer
  producerId: string
  /** PlainTransport 本地 RTP 端口（ffmpeg 推送目的端） */
  localPort: number
  payloadType: number
  ssrc: number
}

export type IngestTrackStatus = {
  kind: 'audio' | 'video'
  type: string
  producerId: string
  localPort: number
  payloadType: number
  ssrc: number
  closed: boolean
}

export type IngestStatus = {
  roomId: string
  state: IngestState
  source: string
  sourceKind: IngestSourceKind
  pid?: number
  tracks: IngestTrackStatus[]
  failures: number
  restarts: number
  audioDegraded: boolean
  /** ffmpeg 已编码素材时间 / 已耗墙钟，1 = 实时；明显小于 1 说明源被拖慢（观众端会黑屏只有声音） */
  realtimeRatio?: number
  lastError?: string
  lastErrorLogs?: string[]
  startedAt?: string
  updatedAt: string
}
