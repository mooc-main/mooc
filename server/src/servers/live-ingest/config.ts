import { logger } from '@mooc/db-shared/index.ts'
import fs from 'node:fs'
import path from 'node:path'
import type { IngestConfig, IngestSourceKind } from './types.ts'

/** 前端 addTrackToStream 只认这四类，白名单外静默丢轨（packages/live-service/src/services/socketio.ts） */
const VIDEO_TYPES = ['camera', 'screen-video']
const AUDIO_TYPES = ['microphone', 'screen-audio']

const URL_PREFIXES = ['http://', 'https://', 'rtmp://', 'rtmps://', 'rtsp://', 'udp://', 'srt://']

/** 点播型在线源后缀（计划 248 §3）：命中才补 -stream_loop，直播型（m3u8 等）不补 */
const VOD_EXTENSIONS = [
  '.mp4',
  '.m4v',
  '.mkv',
  '.mov',
  '.flv',
  '.ts',
  '.webm',
  '.avi',
  '.wmv',
  '.mpeg',
  '.mpg',
]

const DEFAULT_INTERVAL_MS = 5000
const MIN_INTERVAL_MS = 1000
const DEFAULT_MAX_BITRATE = 3_000_000
const DEFAULT_CONNECT_TIMEOUT_MS = 15_000

/**
 * `LIVE_INGEST_*` 必须以字面量形式访问（`process.env.LIVE_INGEST_ENABLED`），
 * 不能写成 `process.env[key]`：`server/vite.config.mts` 的 `define` 只替换静态表达式，
 * 动态取值在 `dist/server.mjs` 里会退化成空对象下标访问，构建产物永远读不到 `.env.production`。
 * 因此下列 helper 接收已经取好的 `raw`（`key` 仅 readFlag / readInt 用于日志定位）。
 */
function readString(raw: string | undefined, fallback = ''): string {
  if (typeof raw !== 'string') {
    return fallback
  }
  const trimmed = raw.trim()
  return trimmed.length ? trimmed : fallback
}

/** 未设置即 true；显式 'false' / '0' / 'off' 才为 false */
function readFlag(raw: string | undefined, key: string, fallback: boolean): boolean {
  if (typeof raw !== 'string' || !raw.trim()) {
    return fallback
  }
  const value = raw.trim().toLowerCase()
  if (['false', '0', 'off', 'no'].includes(value)) {
    return false
  }
  if (['true', '1', 'on', 'yes'].includes(value)) {
    return true
  }
  logger.warn({ message: 'live ingest config: unrecognized flag, using default', key, raw: value, default: fallback })
  return fallback
}

function readInt(raw: string | undefined, key: string, fallback: number, min: number): number {
  if (!raw?.trim()) {
    return fallback
  }
  const parsed = Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(parsed) || parsed < min) {
    logger.warn({ message: 'live ingest config: invalid number, using default', key, raw, default: fallback })
    return fallback
  }
  return parsed
}

/**
 * 剥掉 query / hash 后按后缀判断是否点播型直链。
 * 带签名的 CDN 直链（`…mp4?sign=xxx`）必须能命中，否则不会循环播放。
 */
export function isVodUrl(url: string): boolean {
  const pathname = url.split('?')[0].split('#')[0].toLowerCase()
  return VOD_EXTENSIONS.some((ext) => pathname.endsWith(ext))
}

/** 素材类型判定：空 → lavfi 保底；协议前缀 → url；其余按本地文件 */
export function resolveSourceKind(source: string): IngestSourceKind {
  const normalized = source.trim().toLowerCase()
  if (!normalized) {
    return 'lavfi'
  }
  if (URL_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return 'url'
  }
  return 'file'
}

function readVideoType(): string {
  const value = readString(process.env.LIVE_INGEST_VIDEO_TYPE, 'camera')
  if (!VIDEO_TYPES.includes(value)) {
    logger.warn({
      message: 'live ingest config: video type not supported by player, falling back',
      value,
      fallback: 'camera',
      whitelist: VIDEO_TYPES,
    })
    return 'camera'
  }
  return value
}

function readAudioType(): string {
  const value = readString(process.env.LIVE_INGEST_AUDIO_TYPE, 'microphone')
  if (!AUDIO_TYPES.includes(value)) {
    logger.warn({
      message: 'live ingest config: audio type not supported by player, falling back',
      value,
      fallback: 'microphone',
      whitelist: AUDIO_TYPES,
    })
    return 'microphone'
  }
  return value
}

/**
 * 读取 `LIVE_INGEST_*` 配置。
 *
 * 返回 `null` = 完全惰性（不注册 timer，行为与未引入本功能时一致）：
 * - `LIVE_INGEST_ENABLED` 未显式打开（默认 false）；
 * - 打开了但 `LIVE_INGEST_ROOM_ID` 为空 —— 只 warn，不猜房间。
 *
 * 缺配置即取安全默认值，键表见计划 247 §7 / 248 §3。
 */
export function readIngestConfig(): IngestConfig | null {
  if (!readFlag(process.env.LIVE_INGEST_ENABLED, 'LIVE_INGEST_ENABLED', false)) {
    logger.info({ message: 'live ingest disabled', reason: 'LIVE_INGEST_ENABLED not true' })
    return null
  }

  const roomId = readString(process.env.LIVE_INGEST_ROOM_ID)
  if (!roomId) {
    logger.warn({ message: 'live ingest enabled but LIVE_INGEST_ROOM_ID is empty, staying idle' })
    return null
  }

  const source = readString(process.env.LIVE_INGEST_SOURCE)
  const sourceKind = resolveSourceKind(source)
  const intervalMs = readInt(process.env.LIVE_INGEST_INTERVAL_MS, 'LIVE_INGEST_INTERVAL_MS', DEFAULT_INTERVAL_MS, MIN_INTERVAL_MS)
  const maxBitrate = readInt(process.env.LIVE_INGEST_MAX_BITRATE, 'LIVE_INGEST_MAX_BITRATE', DEFAULT_MAX_BITRATE, 100_000)
  const connectTimeoutMs = readInt(process.env.LIVE_INGEST_CONNECT_TIMEOUT_MS, 'LIVE_INGEST_CONNECT_TIMEOUT_MS', DEFAULT_CONNECT_TIMEOUT_MS, 1_000)
  const loop = readFlag(process.env.LIVE_INGEST_LOOP, 'LIVE_INGEST_LOOP', true)
  const onlineLoop = readFlag(process.env.LIVE_INGEST_ONLINE_LOOP, 'LIVE_INGEST_ONLINE_LOOP', true)
  const pushAudio = readFlag(process.env.LIVE_INGEST_PUSH_AUDIO, 'LIVE_INGEST_PUSH_AUDIO', true)
  const deferToReal = readFlag(process.env.LIVE_INGEST_DEFER_TO_REAL, 'LIVE_INGEST_DEFER_TO_REAL', true)
  const ffmpegBin = readString(process.env.LIVE_INGEST_FFMPEG, 'ffmpeg')

  const config: IngestConfig = {
    roomId,
    source,
    sourceKind,
    videoType: readVideoType(),
    audioType: readAudioType(),
    intervalMs: Math.max(intervalMs, MIN_INTERVAL_MS),
    loop,
    pushAudio,
    maxBitrate,
    deferToReal,
    ffmpegBin,
    onlineLoop,
    connectTimeoutMs,
  }

  if (sourceKind === 'file') {
    const absPath = path.resolve(process.cwd(), config.source)
    if (!fs.existsSync(absPath)) {
      logger.warn({
        message: 'live ingest source file not found, watcher will retry until it appears',
        source: config.source,
        resolved: absPath,
      })
    }
  }

  logger.info({
    message: 'live ingest config loaded',
    roomId: config.roomId,
    sourceKind: config.sourceKind,
    source: config.source || '(lavfi testsrc2)',
    vod: config.sourceKind === 'url' ? isVodUrl(config.source) : undefined,
    videoType: config.videoType,
    audioType: config.audioType,
    intervalMs: config.intervalMs,
    loop: config.loop,
    onlineLoop: config.onlineLoop,
    pushAudio: config.pushAudio,
    deferToReal: config.deferToReal,
    maxBitrate: config.maxBitrate,
    connectTimeoutMs: config.connectTimeoutMs,
    ffmpegBin: config.ffmpegBin,
  })

  return config
}
