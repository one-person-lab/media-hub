import type { Delegate } from '../delegate-run-core.d.mts'

export interface DelegationService extends Delegate {
  waiting: () => unknown[]
  triggerManual: (id: string, opts?: Record<string, unknown>) => unknown
  retryRun: (runId: string, opts?: { resumeStage?: string }) => Promise<unknown>
  recreateRun: (runId: string) => unknown
  reviewWork: (workId: string, opts?: { action?: string; note?: string }) => unknown
  publishWork: (workId: string, opts?: { mode?: string; accounts?: string[] }) => Promise<unknown>
  executorStatus: () => { executors: unknown[]; capabilities: Record<string, boolean> }
  probeExecutor: (id?: string) => Promise<unknown>
  tickSchedule: () => void
  processOneTask: () => Promise<unknown>
  start: () => void
  stop: () => void
}

export declare function createDelegationService(opts: {
  root: string
  port?: number
  token?: string
  fetchImpl?: typeof fetch
  logger?: { info: (msg: string) => void }
  refresh?: (() => void) | null
  executorOverrides?: Record<string, unknown> | null
  autoStart?: boolean
  now?: () => number
}): DelegationService
