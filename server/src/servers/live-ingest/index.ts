import { logger } from '@mooc/db-shared/index.ts'
import { readIngestConfig } from './config.ts'
import { IngestSupervisor } from './ingestor.ts'
import type { IngestStatus } from './types.ts'

/**
 * 常驻自动推流（live-ingest）对外入口
 *
 * 照 `startRoomMetricsReporter` 的范式：一个进程内 timer + 一个幂等的 tick。
 * `LIVE_INGEST_ENABLED` 不为真时连 timer 都不注册，行为与未引入本功能时完全一致。
 */
let timer: NodeJS.Timeout | null = null
let supervisor: IngestSupervisor | null = null

export function startLiveIngest(): void {
  if (timer) {
    logger.warn({ message: 'live ingest already started' })
    return
  }
  const config = readIngestConfig()
  if (!config) {
    return
  }
  supervisor = new IngestSupervisor(config)
  // 首个 tick 不等一个周期，房间在 server 起来后就有画面
  void supervisor.tick()
  timer = setInterval(() => {
    void supervisor?.tick()
  }, config.intervalMs)
  // 不因推流而拖住进程退出（信号收尾走 stopLiveIngest）
  timer.unref()
  logger.info({
    message: 'live ingest watcher started',
    roomId: config.roomId,
    intervalMs: config.intervalMs,
    sourceKind: config.sourceKind,
  })
}

export async function stopLiveIngest(): Promise<void> {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  const current = supervisor
  supervisor = null
  if (current) {
    await current.stop()
  }
}

/** 只读状态，供 console / 排障使用；未启用返回 null */
export function getLiveIngestStatus(): IngestStatus | null {
  return supervisor?.status() ?? null
}
