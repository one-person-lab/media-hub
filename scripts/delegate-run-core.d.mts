


export type FetchLike = (url: string, init?: unknown) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>

export declare function httpJson(
  fetchImpl: FetchLike,
  base: string,
  path: string,
  opts?: { method?: string; body?: unknown; query?: Record<string, unknown>; signal?: AbortSignal },
): Promise<any>


export declare const busyNow: (o: unknown) => boolean

export declare function waitFree(
  fetchImpl: FetchLike,
  base: string,
  path: string,
  opts?: { maxWaitMs?: number; pollMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; signal?: AbortSignal },
): Promise<{ ok: true } | { ok: false; error: string }>

export declare function waitJob(
  fetchImpl: FetchLike,
  base: string,
  path: string,
  opts?: {
    startedAt?: number
    field?: string
    isDone?: (job: any) => boolean
    maxWaitMs?: number
    pollMs?: number
    now?: () => number
    sleep?: (ms: number) => Promise<void>
    signal?: AbortSignal
  },
): Promise<{ ok: true; done: any } | { ok: false; error: string }>


export declare function waitFor<T>(
  cond: () => Promise<T | null> | T | null,
  opts?: { rounds?: number; gapMs?: number; sleep?: (ms: number) => Promise<void> },
): Promise<T | null>


export declare const asContent: (rel: unknown) => string


export interface DelegateRunningEpisode {
  id: string
  name: string
  episodeNo: number
  topicTitle: string
  stage: string
  
  stageSec: number
  
  pngCount: number
  expectPages: number
}


export interface DelegateRunResult {
  ok: boolean
  error?: string
  busy?: boolean
  stopped?: boolean
  note?: string
  outcome?: string
}


export interface DelegateJob {
  task: string
  name?: string
  at?: string
  arg?: string | null
}

export interface DelegateRunner {
  run: (job: DelegateJob) => Promise<DelegateRunResult>
  
  scheduledRun: (job: DelegateJob) => Promise<any>
  
  requestStop: (id: string) => boolean
  current: () => DelegateRunningEpisode[]
}


export interface DelegateScheduledJob {
  name: string
  task: string
  at: string
  jitterMin: number
  graceMin: number
}

export interface Delegate extends DelegateRunner {
  
  extraJobs: () => DelegateScheduledJob[]
}

export declare function makeDelegateRunner(opts: {
  root: string
  port: number
  fetchImpl?: FetchLike
  reviewTopic?: (input: { topic: { title: string; judge?: string; script?: string; reference?: { file: string; title: string; qualified: boolean } | null }; assignment: { brief: string; brand: string; facts?: string[] }; signal: AbortSignal }) => Promise<{ ok: boolean; error?: string; answer?: string; evidence?: string; reference?: { file: string; title: string; quote: string; approach: string } }>
  reviewDrafts?: (input: { root: string; drafts: { id: string; rel: string }[]; assignment: { brief: string; brand: string; facts?: string[] }; signal: AbortSignal }) => Promise<{ ok: boolean; error?: string }>
  logger?: { info: (msg: string) => void }
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}): DelegateRunner


export declare function createDelegate(opts: {
  root: string
  port: number
  token?: string
  logger?: { info: (msg: string) => void }
}): Delegate
