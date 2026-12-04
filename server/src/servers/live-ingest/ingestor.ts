import { logger } from '@mooc/db-shared/index.ts'
import fs from 'node:fs'
import path from 'node:path'
import type { PlainTransport, Router } from 'mediasoup/types'
import { liveRoomManager } from '../live-room/room-manager.ts'
import type { RoomRuntime } from '../live-room/room-runtime.ts'
import { isVodUrl } from './config.ts'
import { IngestFfmpeg, looksLikeMissingAudioStream, summarizeLogs, type FfmpegExitInfo } from './ffmpeg-source.ts'
import {
  AUDIO_PAYLOAD_TYPE,
  AUDIO_SSRC,
  buildAudioRtpParameters,
  buildVideoRtpParameters,
  VIDEO_PAYLOAD_TYPE,
  VIDEO_SSRC,
} from './rtp-params.ts'
import type { IngestConfig, IngestState, IngestStatus, IngestTrack } from './types.ts'

/** 意外退出后的退避重启阶梯，超过长度即放弃（照 HLS 语义） */
const RESTART_BACKOFF_MS = [1000, 3000, 9000]
/** 存活不足该时长即退出 = 参数/源本身有问题；带音频时优先降级为纯视频 */
const FAST_EXIT_MS = 3000
/** error 态下的观察日志最小间隔，避免 5s 一条刷屏 */
const ERROR_LOG_THROTTLE_MS = 60_000

type IngestSession = {
  ffmpeg: IngestFfmpeg
  tracks: IngestTrack[]
}


async function closeTransportQuietly(transport: PlainTransport, extra: Record<string, unknown>) {
  if (transport.closed) {
    return
  }
  try {
    await transport.close()
  } catch (error) {
    logger.warn({
      message: 'live ingest transport close failed',
      error: (error as Error).message,
      ...extra,
    })
  }
}

/**
 * 常驻推流注入器
 *
 * 每个 tick 做**幂等的健康检查 + 修复**，不做一次性长流程：
 * 缺素材 → 记错跳过；真人推流 → 撤流让位；会话健康 → 直接返回；
 * 会话残缺（ffmpeg 掉了 / producer 关了）→ 整代重建。
 *
 * 注入链路：router.createPlainTransport(comedia) → transport.produce(钉死 PT/SSRC)
 * → room.addIngestedProducer（自带 newProduce 广播）→ 复用 HLS 旁路与观众消费路径。
 */
export class IngestSupervisor {
  private state: IngestState = 'idle'
  private session: IngestSession | null = null
  private busy = false
  private stopping = false
  private failures = 0
  private restarts = 0
  private nextRetryAt = 0
  /** 退避阶梯用尽：停止再制造新的 transport，除非真人让位后清零或重启进程 */
  private gaveUp = false
  private audioDegraded = false
  private lastError?: string
  private lastErrorLogs: string[] = []
  private startedAt?: string
  private updatedAt = new Date().toISOString()
  private lastErrorLogAt = 0

  constructor(private readonly config: IngestConfig) {}

  /** 互斥：tick 与退出回调都可能触发重建，同一时刻只允许一条 */
  async tick(): Promise<void> {
    if (this.busy || this.stopping) {
      return
    }
    this.busy = true
    try {
      await this.tickInner()
    } catch (error) {
      logger.error({
        message: 'live ingest tick failed',
        roomId: this.config.roomId,
        error: (error as Error).message,
      })
      this.noteFailure(`tick failed: ${(error as Error).message}`)
    } finally {
      this.busy = false
    }
  }

  private async tickInner(): Promise<void> {
    const { roomId } = this.config

    // 1. 本地素材缺失：不产生僵尸 transport，等文件出现再说
    if (this.config.sourceKind === 'file' && !fs.existsSync(path.resolve(process.cwd(), this.config.source))) {
      this.noteFailure(`source file not found: ${this.config.source}`)
      if (this.session) {
        await this.teardown('source-missing')
      }
      return
    }

    const room = liveRoomManager.getOrCreate(roomId)

    // 2. 让位真人讲师：注入的 virtual producer 与真人同房间会变成双画面，必须整代撤掉
    if (this.config.deferToReal && room.hasRealVideoProducer()) {
      if (this.state !== 'deferred') {
        logger.info({ message: 'live ingest deferring to real publisher', roomId })
      }
      if (this.session) {
        await this.teardown('defer-to-real')
      }
      this.setState('deferred')
      return
    }
    if (this.state === 'deferred') {
      logger.info({ message: 'live ingest resumed after real publisher left', roomId })
      this.failures = 0
      this.restarts = 0
      this.gaveUp = false
      this.nextRetryAt = 0
      this.setState('idle')
    }

    // 3. 会话健康即返回；存活足够久说明上一轮失败已恢复，清零退避计数
    if (this.session) {
      const alive = this.session.ffmpeg.isAlive()
      const tracksHealthy = this.session.tracks.every((track) => !track.producer.closed)
      if (alive && tracksHealthy) {
        if (this.session.ffmpeg.uptimeMs() >= FAST_EXIT_MS) {
          this.failures = 0
          this.restarts = 0
          this.gaveUp = false
        }
        // 进程活着但源被拖慢/卡住不会命中上面任何一条判据，单独评一次吞吐
        this.session.ffmpeg.evaluateStall()
        return
      }
      logger.warn({
        message: 'live ingest session degraded',
        roomId,
        ffmpegAlive: alive,
        closedTracks: this.session.tracks.filter((track) => track.producer.closed).map((track) => track.kind),
      })
      await this.teardown('session-degraded')
    }

    // 4. 退避窗口内直接跳过本轮
    if (Date.now() < this.nextRetryAt) {
      return
    }
    // 5. 阶梯用尽：只留低频观察日志，不再制造新的 transport
    if (this.gaveUp) {
      this.throttledErrorLog()
      return
    }

    const router = await room.ensureRouter()
    if (!router) {
      this.noteFailure('router unavailable after ensureRouter')
      return
    }
    await this.inject(room, router)
  }

  /** 建立一整代注入会话：先建轨道（要拿到目的端口），再起 ffmpeg */
  private async inject(room: RoomRuntime, router: Router): Promise<void> {
    const { roomId } = this.config
    this.setState('starting')
    const tracks: IngestTrack[] = []

    try {
      const videoTrack = await this.injectTrack(router, room, 'video', this.config.videoType)
      tracks.push(videoTrack)

      let audioTrack: IngestTrack | undefined
      if (this.config.pushAudio && !this.audioDegraded) {
        audioTrack = await this.injectTrack(router, room, 'audio', this.config.audioType)
        tracks.push(audioTrack)
      }

      const ffmpeg = new IngestFfmpeg(
        this.config,
        {
          video: { port: videoTrack.localPort, payloadType: videoTrack.payloadType, ssrc: videoTrack.ssrc },
          audio: audioTrack
            ? { port: audioTrack.localPort, payloadType: audioTrack.payloadType, ssrc: audioTrack.ssrc }
            : undefined,
        },
        (info) => {
          this.handleFfmpegExit(ffmpeg, info)
        },
      )
      const session: IngestSession = { ffmpeg, tracks }
      this.session = session
      ffmpeg.start()

      this.startedAt = new Date().toISOString()
      this.setState('ingesting')
      logger.info({
        message: 'live ingest started',
        roomId,
        pid: ffmpeg.pid,
        tracks: tracks.map((track) => track.kind).join(','),
        ports: tracks.map((track) => `${track.kind}:${track.localPort}`).join(','),
        sourceKind: this.config.sourceKind,
        vod: this.config.sourceKind === 'url' ? isVodUrl(this.config.source) : undefined,
      })
    } catch (error) {
      const message = (error as Error).message
      logger.error({ message: 'live ingest inject failed', roomId, error: message, tracks: tracks.length })
      this.session = null
      await this.releaseTracks(tracks, 'inject-failed')
      this.noteFailure(`inject failed: ${message}`)
    }
  }

  /**
   * 单轨一路 PlainTransport。
   *
   * 不合并成一条 transport 的原因（计划 247 §4 实测）：
   * ffmpeg `-f rtp` 每个输出只承载一条流、且 `comedia` 只会学习一个远端 tuple，
   * 音视频若共用 transport 则第二条的源学不到。
   * 端口不显式指定，交给 worker PortManager 在 20000–39999 分配（避开 ffmpeg 预留段）。
   */
  private async injectTrack(
    router: Router,
    room: RoomRuntime,
    kind: 'audio' | 'video',
    type: string,
  ): Promise<IngestTrack> {
    const { roomId } = this.config
    const transport = await router.createPlainTransport({
      listenInfo: { ip: '127.0.0.1', protocol: 'udp' },
      rtcpMux: true,
      comedia: true,
      appData: { roomId, ingest: true, kind },
    })

    // PlainTransportImpl 构造时即写入 tuple，返回后立刻可读，无需等事件
    const localPort = transport.tuple?.localPort ?? 0
    if (!localPort) {
      await closeTransportQuietly(transport, { roomId, kind })
      throw new Error(`plain transport has no local rtp port (${kind})`)
    }

    const cname = `live-ingest-${roomId}-${kind}`
    const rtpParameters = kind === 'video' ? buildVideoRtpParameters(cname) : buildAudioRtpParameters(cname)
    const payloadType = kind === 'video' ? VIDEO_PAYLOAD_TYPE : AUDIO_PAYLOAD_TYPE
    const ssrc = kind === 'video' ? VIDEO_SSRC : AUDIO_SSRC

    let producer
    try {
      producer = await transport.produce({ kind, rtpParameters, appData: { type } })
    } catch (error) {
      await closeTransportQuietly(transport, { roomId, kind })
      throw new Error(`produce failed (${kind}): ${(error as Error).message}`)
    }

    const record = room.addIngestedProducer({ producer, type })
    logger.info({
      message: 'live ingest track ready',
      roomId,
      kind,
      type,
      producerId: record.producerId,
      localPort,
      payloadType,
      ssrc,
    })

    return { kind, type, transport, producer, producerId: record.producerId, localPort, payloadType, ssrc }
  }

  private handleFfmpegExit(ffmpeg: IngestFfmpeg, info: FfmpegExitInfo): void {
    const { roomId } = this.config
    const session = this.session?.ffmpeg === ffmpeg ? this.session : null
    // 生命周期到此为止：先把引用摘掉，避免 tick 与退出回调同时重建同一代
    if (session && this.session === session) {
      this.session = null
    }
    if (this.stopping || info.intentional || !session) {
      return
    }

    const summary = summarizeLogs(info.logs)
    logger.error({
      message: 'live ingest ffmpeg exited',
      roomId,
      code: info.code,
      signal: info.signal,
      uptimeMs: info.uptimeMs,
      logs: info.logs,
    })

    // 只有 ffmpeg 明确说「这条流匹配不到」才降级为纯视频：
    // 外部 kill / 网络抖动同样是秒退，误判会让音频永久消失（冒烟实测踩过）。
    if (session.tracks.some((track) => track.kind === 'audio') && looksLikeMissingAudioStream(info.logs)) {
      this.audioDegraded = true
      logger.warn({
        message: 'live ingest degraded to video-only',
        roomId,
        reason: 'source has no audio stream for -map 0:a:0',
      })
    }

    void this.releaseTracks(session.tracks, 'ffmpeg-exited').then(() => {
      this.noteFailure(`ffmpeg exited code=${info.code} signal=${info.signal} logs=${summary}`, info.logs)
    })
  }

  /** 主动停止：先停进程（避免向已关的 transport 继续发包），再摘记录，最后关 transport */
  async stop(): Promise<void> {
    this.stopping = true
    await this.teardown('stop')
    this.setState('stopped')
    logger.info({ message: 'live ingest stopped', roomId: this.config.roomId })
  }

  private async teardown(reason: string): Promise<void> {
    const session = this.session
    if (!session) {
      return
    }
    this.session = null
    await session.ffmpeg.stop()
    await this.releaseTracks(session.tracks, reason)
  }

  /** 摘除全部 producer/transport（幂等；房间可能已被回收，此时只关自己这边的资源） */
  private async releaseTracks(tracks: IngestTrack[], reason: string): Promise<void> {
    const { roomId } = this.config
    if (!tracks.length) {
      return
    }
    const room = liveRoomManager.get(roomId)
    for (const track of tracks) {
      if (room) {
        try {
          room.removeIngestedProducer(track.producerId)
        } catch (error) {
          logger.warn({
            message: 'live ingest producer unregister failed',
            roomId,
            producerId: track.producerId,
            error: (error as Error).message,
          })
        }
      } else if (!track.producer.closed) {
        try {
          track.producer.close()
        } catch {
          // 房间已销毁，producer 随之失效
        }
      }
      await closeTransportQuietly(track.transport, { roomId, kind: track.kind, producerId: track.producerId })
    }
    logger.info({
      message: 'live ingest torn down',
      roomId,
      reason,
      tracks: tracks.length,
    })
    tracks.length = 0
  }

  private noteFailure(message: string, logs: string[] = []) {
    this.failures += 1
    this.lastError = message
    this.lastErrorLogs = logs
    if (this.failures > RESTART_BACKOFF_MS.length) {
      this.gaveUp = true
      this.setState('error')
      logger.error({
        message: 'live ingest giving up after repeated failures',
        roomId: this.config.roomId,
        failures: this.failures,
        lastError: message,
      })
      this.lastErrorLogAt = 0
      this.throttledErrorLog()
      return
    }
    const waitMs = RESTART_BACKOFF_MS[this.failures - 1]
    this.restarts += 1
    this.nextRetryAt = Date.now() + waitMs
    // ingesting/starting 态下失败 = 上一代没起来；退回 error 等下一轮退避
    if (this.state === 'ingesting' || this.state === 'starting') {
      this.setState('error')
    }
    logger.warn({
      message: 'live ingest failure, will retry',
      roomId: this.config.roomId,
      failures: this.failures,
      retryInMs: waitMs,
      lastError: message,
    })
  }

  private throttledErrorLog() {
    const now = Date.now()
    if (now - this.lastErrorLogAt < ERROR_LOG_THROTTLE_MS) {
      return
    }
    this.lastErrorLogAt = now
    logger.error({
      message: 'live ingest stalled',
      roomId: this.config.roomId,
      state: this.state,
      lastError: this.lastError,
      hint: 'fix LIVE_INGEST_* config / source, then restart the server',
    })
  }

  private setState(state: IngestState) {
    this.state = state
    this.updatedAt = new Date().toISOString()
  }

  status(): IngestStatus {
    return {
      roomId: this.config.roomId,
      state: this.state,
      source: this.config.source,
      sourceKind: this.config.sourceKind,
      pid: this.session?.ffmpeg.pid,
      tracks: (this.session?.tracks ?? []).map((track) => ({
        kind: track.kind,
        type: track.type,
        producerId: track.producerId,
        localPort: track.localPort,
        payloadType: track.payloadType,
        ssrc: track.ssrc,
        closed: track.producer.closed,
      })),
      failures: this.failures,
      restarts: this.restarts,
      audioDegraded: this.audioDegraded,
      realtimeRatio: this.session ? +this.session.ffmpeg.realtimeRatio().toFixed(3) : undefined,
      lastError: this.lastError,
      lastErrorLogs: this.lastErrorLogs.length ? this.lastErrorLogs : undefined,
      startedAt: this.startedAt,
      updatedAt: this.updatedAt,
    }
  }
}
