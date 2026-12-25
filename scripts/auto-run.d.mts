

export interface AutoRunLogger {
  info: (msg: string) => void
}


export interface ScheduledHandle {
  
  readonly running: boolean
  
  ready: Promise<void>
  
  attempt: () => boolean
  tick: () => Promise<void> | undefined
  stop: () => void
}

export declare function startScheduled(opts: {
  root?: string
  port: number
  logger?: AutoRunLogger
  run?: (job: { task: string; arg?: string | null }) => Promise<unknown>
  
  extraJobs?: () => AutoRunJob[] | null
  
  retryMs?: number
  
  pid?: number
  
  isAlive?: (pid: number) => boolean
}): ScheduledHandle


export interface AutoRunJob {
  name: string
  task: string
  
  at: string
  arg?: string | null
  
  jitterMin?: number
  
  graceMin?: number
}


export declare function runScriptTask(opts: {
  base: string
  task: string
  arg?: string | null
  fetchImpl?: (url: string, init?: unknown) => Promise<{ json(): Promise<any> }>
  wait?: (ms: number) => Promise<void>
}): Promise<unknown>
