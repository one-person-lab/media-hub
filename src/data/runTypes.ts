

import type { CollectTask } from './syncLabels'

export interface RunPlatform {
  state: 'ok' | 'error'
  count: number
  
  note: string
  
  code?: string
  action?: string
}

export interface CollectRun {
  task: CollectTask
  
  day: string
  startedAt: number
  finishedAt: number
  exitCode: number
  stopped: boolean
  ok: boolean
  partial: boolean
  failedPlatforms: string[]
  platforms: Record<string, RunPlatform>
  counts: Record<string, number>
  tail: string
}


export type RunSurfaceState = 'never' | 'stale' | 'aged' | 'failed' | 'partial' | 'fresh'

export interface RunReading {
  state: RunSurfaceState
  
  at: string | null
  
  gapDays: number | null
  platforms: Record<string, RunPlatform>
  failed: string[]
  reason: string
  action: string
  stopped: boolean
}
