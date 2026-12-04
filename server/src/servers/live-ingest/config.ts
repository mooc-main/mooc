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
 * `LIVE_INGEST_*` 键清单，与 `server/vite.config.mts` 的前缀内联对齐。
 * 新增键必须同时登记在这里，否则 dist 下读不到（见 docs/notes/0005 后果 1）。
 */
const INGEST_ENV_KEYS = [
  'LIVE_INGEST_ENABLED',
  'LIVE_INGEST_ROOM_ID',
  'LIVE_INGEST_SOURCE',
  'LIVE_INGEST_FFMPEG',
  'LIVE_INGEST_VIDEO_TYPE',
  'LIVE_INGEST_AUDIO_TYPE',
  'LIVE_INGEST_INTERVAL_MS',
  'LIVE_INGEST_LOOP',
  'LIVE_INGEST_ONLINE_LOOP',
  'LIVE_INGEST_CONNECT_TIMEOUT_MS',
  'LIVE_INGEST_PUSH_AUDIO',
  'LIVE_INGEST_MAX_BITRATE',
  'LIVE_INGEST_DEFER_TO_REAL',
] as const

/** 运行期环境变量。经 `globalThis` 取，避开 define 的静态替换（构建期没给值的键仍可部署时注入） */
function runtimeEnv(): Record<string, string | undefined> {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  return proc?.env ?? {}
}

/**
 * 解析 env：构建期内联值优先，空值/未内联的键退回运行期环境变量。
 *
 * 逐键**静态**写 `process.env.LIVE_INGEST_*` 是硬要求：rollup 只替换静态成员访问，
 * 动态的 `process.env[key]` 在产物里会变成 `define_process_env_default[key]`（空对象，恒 undefined），
 * 于是 dist 下自动推流整个不生效——机制与实测见 docs/notes/0005 后果 1。
 * 必须在 dotenv 之后调用，故取函数形态而非模块级常量。
 */
function readIngestEnv(): { values: Record<string, string | undefined>; inlinedKeys: string[] } {
  const runtime = runtimeEnv()
  const baked: Record<string, string | undefined> = {
    LIVE_INGEST_ENABLED: process.env.LIVE_INGEST_ENABLED,
    LIVE_INGEST_ROOM_ID: process.env.LIVE_INGEST_ROOM_ID,
    LIVE_INGEST_SOURCE: process.env.LIVE_INGEST_SOURCE,
    LIVE_INGEST_FFMPEG: process.env.LIVE_INGEST_FFMPEG,
    LIVE_INGEST_VIDEO_TYPE: process.env.LIVE_INGEST_VIDEO_TYPE,
    LIVE_INGEST_AUDIO_TYPE: process.env.LIVE_INGEST_AUDIO_TYPE,
    LIVE_INGEST_INTERVAL_MS: process.env.LIVE_INGEST_INTERVAL_MS,
    LIVE_INGEST_LOOP: process.env.LIVE_INGEST_LOOP,
    LIVE_INGEST_ONLINE_LOOP: process.env.LIVE_INGEST_ONLINE_LOOP,
    LIVE_INGEST_CONNECT_TIMEOUT_MS: process.env.LIVE_INGEST_CONNECT_TIMEOUT_MS,
    LIVE_INGEST_PUSH_AUDIO: process.env.LIVE_INGEST_PUSH_AUDIO,
    LIVE_INGEST_MAX_BITRATE: process.env.LIVE_INGEST_MAX_BITRATE,
    LIVE_INGEST_DEFER_TO_REAL: process.env.LIVE_INGEST_DEFER_TO_REAL,
  }
  const values: Record<string, string | undefined> = {}
  const inlinedKeys: string[] = []
  for (const key of INGEST_ENV_KEYS) {
    const value = baked[key]
    // dev（tsx）下内联值就是运行期值，两者相等 → 不计入 inlined；只有真正烘焙进产物的键才列出来
    if (value?.trim()) {
      values[key] = value
      if (value !== runtime[key]) {
        inlinedKeys.push(key)
      }
    } else {
      values[key] = runtime[key]
    }
  }
  return { values, inlinedKeys }
}

function readString(env: Record<string, string | undefined>, key: string, fallback = ''): string {
  const raw = env[key]
  if (typeof raw !== 'string') {
    return fallback
  }
  const trimmed = raw.trim()
  return trimmed.length ? trimmed : fallback
}

/** 未设置即 true；显式 'false' / '0' / 'off' 才为 false */
function readFlag(env: Record<string, string | undefined>, key: string, fallback: boolean): boolean {
  const raw = env[key]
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

function readInt(env: Record<string, string | undefined>, key: string, fallback: number, min: number): number {
  const raw = env[key]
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

function readVideoType(env: Record<string, string | undefined>): string {
  const value = readString(env, 'LIVE_INGEST_VIDEO_TYPE', 'camera')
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

function readAudioType(env: Record<string, string | undefined>): string {
  const value = readString(env, 'LIVE_INGEST_AUDIO_TYPE', 'microphone')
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
 * 值来源见 readIngestEnv()：dev 走 .env（dotenv），dist 走 vite define 构建期内联 + 运行期回落。
 */
export function readIngestConfig(): IngestConfig | null {
  const { values: env, inlinedKeys } = readIngestEnv()

  if (!readFlag(env, 'LIVE_INGEST_ENABLED', false)) {
    logger.info({
      message: 'live ingest disabled',
      reason: 'LIVE_INGEST_ENABLED not true',
      inlinedKeys: inlinedKeys.length ? inlinedKeys : undefined,
    })
    return null
  }

  const roomId = readString(env, 'LIVE_INGEST_ROOM_ID')
  if (!roomId) {
    logger.warn({
      message: 'live ingest enabled but LIVE_INGEST_ROOM_ID is empty, staying idle',
      inlinedKeys: inlinedKeys.length ? inlinedKeys : undefined,
    })
    return null
  }

  const source = readString(env, 'LIVE_INGEST_SOURCE')
  const sourceKind = resolveSourceKind(source)
  const intervalMs = readInt(env, 'LIVE_INGEST_INTERVAL_MS', DEFAULT_INTERVAL_MS, MIN_INTERVAL_MS)
  const maxBitrate = readInt(env, 'LIVE_INGEST_MAX_BITRATE', DEFAULT_MAX_BITRATE, 100_000)
  const connectTimeoutMs = readInt(env, 'LIVE_INGEST_CONNECT_TIMEOUT_MS', DEFAULT_CONNECT_TIMEOUT_MS, 1_000)
  const loop = readFlag(env, 'LIVE_INGEST_LOOP', true)
  const onlineLoop = readFlag(env, 'LIVE_INGEST_ONLINE_LOOP', true)
  const pushAudio = readFlag(env, 'LIVE_INGEST_PUSH_AUDIO', true)
  const deferToReal = readFlag(env, 'LIVE_INGEST_DEFER_TO_REAL', true)
  const ffmpegBin = readString(env, 'LIVE_INGEST_FFMPEG', 'ffmpeg')

  const config: IngestConfig = {
    roomId,
    source,
    sourceKind,
    videoType: readVideoType(env),
    audioType: readAudioType(env),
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
    // inlinedKeys 非空 = 值来自构建期内联（dist）；缺省 = 全部来自运行期环境变量（dev）
    inlinedKeys: inlinedKeys.length ? inlinedKeys : undefined,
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
