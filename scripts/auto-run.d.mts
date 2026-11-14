/**
 * auto-run.mjs 的类型声明（该文件为 JS，vite.config.ts 的 vue-tsc 检查需要类型入口）。
 * ⚠️ 签名以 scripts/auto-run.mjs 为准，改 JS 侧导出时必须同步这里。
 */

export interface AutoRunLogger {
  info: (msg: string) => void
}

/** 抢到锁并挂上定时器后的句柄；没抢到锁或没配置文件时为 null */
export interface AutoRunHandle {
  timer: ReturnType<typeof setInterval>
  tick: () => Promise<void>
  ready: Promise<void>
  stop: () => void
}

/** 排班的一趟活儿：`config/auto-run.json` 里写的那几条与每轮现取的外部任务表共用这个形状 */
export interface AutoRunJob {
  name: string
  task: string
  /** 触发时刻 HH:MM */
  at: string
  arg?: string | null
  /** 抖动上限（分钟），默认 20 */
  jitterMin?: number
  /** 被占着后重试的宽限上限（分钟），默认 90 */
  graceMin?: number
}

export declare function startScheduled(opts: {
  root?: string
  port: number
  logger?: AutoRunLogger
  run?: (job: { task: string; arg?: string | null }) => Promise<unknown>
  /** 每轮现取的外部任务（新建/停用不用重启排班）；抛错按没加办，配置文件里那几条照跑 */
  extraJobs?: () => AutoRunJob[] | null
}): AutoRunHandle | null

/** 排班的默认执行体：把一趟活儿交给本地服务的 /__run-script 单飞队列，轮询到收工再回话。
 *  接线那边要按任务名派发时（创作委托那几趟归编排线），其余的照旧交给这一颗。 */
export declare function runScriptTask(opts: {
  base: string
  task: string
  arg?: string | null
  fetchImpl?: (url: string, init?: unknown) => Promise<{ json(): Promise<any> }>
  wait?: (ms: number) => Promise<void>
}): Promise<unknown>
