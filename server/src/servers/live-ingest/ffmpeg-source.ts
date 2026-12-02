import { logger } from '@mooc/db-shared/index.ts'
import { type ChildProcess, spawn } from 'child_process'
import path from 'node:path'
import { isVodUrl } from './config.ts'
import { AUDIO_PAYLOAD_TYPE, AUDIO_SSRC, VIDEO_PAYLOAD_TYPE, VIDEO_SSRC } from './rtp-params.ts'
import type { IngestConfig } from './types.ts'

/** ffmpeg 推送目的端：一路 PlainTransport 对应一个 127.0.0.1 端口 */
export type FfmpegTarget = {
  port: number
  payloadType?: number
  ssrc?: number
}

export type FfmpegTargets = {
  video: FfmpegTarget
  audio?: FfmpegTarget
}

export type FfmpegExitInfo = {
  code: number | null
  signal: NodeJS.Signals | null
  /** 由 stop() 触发的退出：看门狗据此区分「意外退出要重启」与「正常收尾」 */
  intentional: boolean
  uptimeMs: number
  logs: string[]
}

/** 输出分辨率/帧率：与 HLS 旁路观感一致，且 PlainTransport 无带宽估计，必须固定 */
const VIDEO_SIZE = '1280x720'
const VIDEO_FPS = 30
const VIDEO_GOP = 60
const AUDIO_KBITRATE = '128k'
const AUDIO_SAMPLE_RATE = 48000
const AUDIO_CHANNELS = 2

/** 进度行无诊断价值且会淹没日志（照 ffmpeg-process.ts 的做法） */
const PROGRESS_LINE = /^\s*frame=\s*\d+/
/** 同形日志行的去重窗口（进度行的数字已被归一化后再比对） */
const LOG_DEDUPE_MS = 2000
const LOG_TAIL_SIZE = 20
/** SIGTERM 有界等待，超时升级 SIGKILL */
const STOP_TERM_WAIT_MS = 10_000
const STOP_KILL_WAIT_MS = 10_000
/** http(s) 拉流的重连最大延迟 */
const RECONNECT_DELAY_MAX_S = 5

/** 把进度行里的数字抹平，使 `frame= 123` 与 `frame= 456` 视为同一行用于去重 */
function normalizeLogKey(line: string) {
  return line.replace(/\d+/g, '#')
}

/**
 * 仅 http/https 前缀追加协议层重连参数（计划 248 §8：
 * rtmp/rtsp/srt 传这些私有选项会 unknown option 直接失败），且必须放在 `-i` 之前。
 */
function httpRetryArgs(config: IngestConfig, source: string): string[] {
  const lower = source.trim().toLowerCase()
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    return []
  }
  return [
    '-reconnect',
    '1',
    '-reconnect_streamed',
    '1',
    '-reconnect_delay_max',
    String(RECONNECT_DELAY_MAX_S),
    '-rw_timeout',
    String(config.connectTimeoutMs * 1000),
  ]
}

/** 输入侧参数：按素材类型分流（计划 247 §5 + 248 §3） */
function buildInputs(config: IngestConfig): string[] {
  if (config.sourceKind === 'lavfi') {
    const inputs = ['-re', '-f', 'lavfi', '-i', `testsrc2=size=${VIDEO_SIZE}:rate=${VIDEO_FPS}`]
    if (config.pushAudio) {
      inputs.push('-f', 'lavfi', '-i', `sine=frequency=1000:sample_rate=${AUDIO_SAMPLE_RATE}`)
    }
    return inputs
  }

  if (config.sourceKind === 'file') {
    const source = path.resolve(process.cwd(), config.source)
    const inputs: string[] = []
    if (config.loop) {
      inputs.push('-stream_loop', '-1')
    }
    inputs.push('-re', '-i', source)
    return inputs
  }

  // url：一律 -re（直播型无害，点播型防快进）；仅点播型 + onlineLoop 才循环
  const inputs: string[] = ['-re']
  const vod = isVodUrl(config.source)
  if (vod && config.onlineLoop) {
    inputs.push('-stream_loop', '-1')
  }
  inputs.push(...httpRetryArgs(config, config.source), '-i', config.source)
  return inputs
}

/** 输出侧参数：每个 `-f rtp` 输出只承载一条流，故视频/音频各一个输出 */
function buildOutputs(config: IngestConfig, targets: FfmpegTargets): string[] {
  const outputs: string[] = []
  const videoSsrc = targets.video.ssrc ?? VIDEO_SSRC

  outputs.push(
    '-map',
    '0:v:0',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-tune',
    'zerolatency',
    '-profile:v',
    'main',
    '-level:v',
    '5.0',
    '-pix_fmt',
    'yuv420p',
    '-vf',
    `scale=${VIDEO_SIZE}`,
    '-r',
    String(VIDEO_FPS),
    '-g',
    String(VIDEO_GOP),
    '-b:v',
    String(config.maxBitrate),
    '-maxrate',
    String(config.maxBitrate),
    '-bufsize',
    String(config.maxBitrate * 2),
    '-f',
    'rtp',
    '-payload_type',
    String(targets.video.payloadType ?? VIDEO_PAYLOAD_TYPE),
    '-ssrc',
    String(videoSsrc),
    '-cname',
    `live-ingest-${config.roomId}-video`,
    '-rtpflags',
    'skip_rtcp',
    `rtp://127.0.0.1:${targets.video.port}`,
  )

  if (targets.audio) {
    // lavfi 的 sine 是第二个输入；文件/在线源取自带音轨
    const audioMap = config.sourceKind === 'lavfi' ? '1:a:0' : '0:a:0'
    outputs.push(
      '-map',
      audioMap,
      '-c:a',
      'libopus',
      '-b:a',
      AUDIO_KBITRATE,
      '-ar',
      String(AUDIO_SAMPLE_RATE),
      '-ac',
      String(AUDIO_CHANNELS),
      '-f',
      'rtp',
      '-payload_type',
      String(targets.audio.payloadType ?? AUDIO_PAYLOAD_TYPE),
      '-ssrc',
      String(targets.audio.ssrc ?? AUDIO_SSRC),
      '-cname',
      `live-ingest-${config.roomId}-audio`,
      '-rtpflags',
      'skip_rtcp',
      `rtp://127.0.0.1:${targets.audio.port}`,
    )
  }

  return outputs
}

/**
 * 常驻注入用的单个 ffmpeg 进程。
 *
 * 与 HLS 侧 FFmpegProcess 的区别：那边是「ffmpeg 收流写盘」，需要 bind 端口 + 解析 SDP；
 * 这边是「ffmpeg 推流进 PlainTransport」，目的端口由 mediasoup worker 分配后直接写在命令行里，
 * 因此无需端口预留、无需 SDP 交换、也不占用 ffmpeg 预留段（40000–49000）。
 */
export class IngestFfmpeg {
  private child?: ChildProcess
  private exited = false
  private intentionalStop = false
  private startedAt = 0
  private readonly lastLogAt = new Map<string, number>()
  private readonly logs: string[] = []

  constructor(
    private readonly config: IngestConfig,
    private readonly targets: FfmpegTargets,
    private readonly onExit: (info: FfmpegExitInfo) => void,
  ) {}

  get pid() {
    return this.child?.pid
  }

  isAlive() {
    if (!this.child || this.exited) {
      return false
    }
    return this.child.exitCode === null && this.child.signalCode === null
  }

  /** 已运行时长；未启动返回 0 */
  uptimeMs() {
    return this.startedAt ? Date.now() - this.startedAt : 0
  }

  args(): string[] {
    return [...buildInputs(this.config), ...buildOutputs(this.config, this.targets)]
  }

  start(): void {
    const args = this.args()
    const child = spawn(this.config.ffmpegBin, args)
    this.child = child
    this.startedAt = Date.now()

    logger.info({
      message: 'live ingest ffmpeg spawning',
      roomId: this.config.roomId,
      pid: child.pid,
      sourceKind: this.config.sourceKind,
      videoPort: this.targets.video.port,
      audioPort: this.targets.audio?.port,
      cmd: `${this.config.ffmpegBin} ${args.join(' ')}`,
    })

    child.stdin?.on('error', () => {
      // ffmpeg 提前退出时写 stdin 会 EPIPE，必须吃掉，否则 uncaught exception 打挂 server
    })
    child.stdin?.end()

    child.stderr?.on('data', (data: Buffer) => {
      for (const line of data.toString().split(/[\r\n]+/)) {
        this.handleStderrLine(line.trim())
      }
    })

    child.on('error', (error) => {
      logger.error({
        message: 'live ingest ffmpeg spawn error',
        roomId: this.config.roomId,
        pid: child.pid,
        error: error.message,
      })
      this.notifyExit({ code: null, signal: null, intentional: this.intentionalStop })
    })

    child.on('close', (code, signal) => {
      this.notifyExit({ code, signal, intentional: this.intentionalStop })
    })
  }

  /** 幂等停止；返回即代表进程已确认退出（或已确认无法确认并记录 error） */
  async stop(): Promise<void> {
    const child = this.child
    if (!child || this.exited) {
      return
    }
    this.intentionalStop = true
    child.kill('SIGTERM')
    if (await this.waitExit(child, STOP_TERM_WAIT_MS)) {
      return
    }
    logger.warn({
      message: 'live ingest ffmpeg ignored SIGTERM, escalating to SIGKILL',
      roomId: this.config.roomId,
      pid: child.pid,
    })
    child.kill('SIGKILL')
    if (!(await this.waitExit(child, STOP_KILL_WAIT_MS))) {
      logger.error({
        message: 'live ingest ffmpeg still alive after SIGKILL',
        roomId: this.config.roomId,
        pid: child.pid,
      })
    }
  }

  private waitExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
    if (this.exited) {
      return Promise.resolve(true)
    }
    return new Promise((resolve) => {
      const onClose = () => {
        clearTimeout(timer)
        resolve(true)
      }
      const timer = setTimeout(() => {
        child.removeListener('close', onClose)
        resolve(false)
      }, timeoutMs)
      child.once('close', onClose)
    })
  }

  private notifyExit(base: { code: number | null; signal: NodeJS.Signals | null; intentional: boolean }) {
    if (this.exited) {
      return
    }
    this.exited = true
    this.onExit({ ...base, uptimeMs: this.uptimeMs(), logs: [...this.logs] })
  }

  private handleStderrLine(line: string) {
    if (!line || PROGRESS_LINE.test(line)) {
      return
    }
    const now = Date.now()
    const key = normalizeLogKey(line)
    const last = this.lastLogAt.get(key)
    if (last !== undefined && now - last < LOG_DEDUPE_MS) {
      return
    }
    this.lastLogAt.set(key, now)
    this.logs.push(line)
    if (this.logs.length > LOG_TAIL_SIZE) {
      this.logs.shift()
    }
    logger.info({
      message: 'live ingest ffmpeg stderr',
      roomId: this.config.roomId,
      pid: this.child?.pid,
      line,
    })
  }
}

/**
 * 「源里没有这条流」的特征输出：`-map 0:a:0` 匹配不到音轨时 ffmpeg 会明确报这一行。
 * 只认这个证据，不用「退出得快」当依据 —— 外部 kill / 机器抖动同样快，
 * 误判会把音频轨永久降级掉（冒烟实测踩过）。
 */
export function looksLikeMissingAudioStream(logs: string[]): boolean {
  return logs.some((line) => /matches no streams|does not contain any stream/i.test(line))
}

/** 供 ingestor 记录失败原因时截取尾部日志摘要 */
export function summarizeLogs(logs: string[], max = 3): string {
  return logs.slice(-max).join(' | ')
}
