/**
 * delegate-run-core.mjs 的类型声明（该文件为 JS，vite.config.ts 的 vue-tsc 检查需要类型入口）。
 * ⚠️ 签名以 scripts/delegate-run-core.mjs 为准，改 JS 侧导出时必须同步这里。
 */

/** 编排线只用到这一层回话：状态码 + body，别的字段一概不进类型 */
export type FetchLike = (url: string, init?: unknown) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>

export declare function httpJson(
  fetchImpl: FetchLike,
  base: string,
  path: string,
  opts?: { method?: string; body?: unknown; query?: Record<string, unknown>; signal?: AbortSignal },
): Promise<any>

/** 全局单飞位是不是被占着（有的端点回 busy，有的回 job.running / steps.state） */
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

/** 等 generated.json 重建到能读出东西为止：rounds 轮问完还没有就返 null，由调用方说清是哪张表没回话 */
export declare function waitFor<T>(
  cond: () => Promise<T | null> | T | null,
  opts?: { rounds?: number; gapMs?: number; sleep?: (ms: number) => Promise<void> },
): Promise<T | null>

/** rel 归一成带 content/ 前缀那一种写法：拼路径与比表都要同一种写法 */
export declare const asContent: (rel: unknown) => string

/** 在跑那一集的读数：界面轮询要它，开机回收也认它（回收只比 id + episodeNo 与台账那一行） */
export interface DelegateRunningEpisode {
  id: string
  name: string
  episodeNo: number
  topicTitle: string
  stage: string
  /** 这一段已经跑了多久（秒） */
  stageSec: number
  /** 卡目录里此刻现数出来的 png 张数 */
  pngCount: number
  expectPages: number
}

/** 一趟的结论：与排班的约定同形，排班侧只读这几个字段，别再判一次结局 */
export interface DelegateRunResult {
  ok: boolean
  error?: string
  busy?: boolean
  stopped?: boolean
  note?: string
  outcome?: string
}

/** 编排线认的这一趟活儿：task 形如 `delegate:<id>`，arg === 'dry-run' 是试运行。
 *  ⚠️ name / at / arg 一律可选：排班把自己那份 job 传进来，这里写成必填就是两份合同。 */
export interface DelegateJob {
  task: string
  name?: string
  at?: string
  arg?: string | null
}

export interface DelegateRunner {
  run: (job: DelegateJob) => Promise<DelegateRunResult>
  /** 排班那一侧唯一的入口：`delegate:` 打头的交给编排线，其余交给 /__run-script。
   *  ⚠️ 接线传的是这一颗不是 run——run 只认委托，直接把 run 当全局执行体交进去，既有定时那几趟每天全红。 */
  scheduledRun: (job: DelegateJob) => Promise<any>
  /** id 传 '@all' 停全部；命中几集就返 true */
  requestStop: (id: string) => boolean
  current: () => DelegateRunningEpisode[]
}

/** 折算给排班的任务表：一行 = 一条委托的一个时刻 */
export interface DelegateScheduledJob {
  name: string
  task: string
  at: string
  jitterMin: number
  graceMin: number
}

export interface Delegate extends DelegateRunner {
  /** 每轮现取的外部任务：设定改了不用重启，今天开够集数的那条不再出任务 */
  extraJobs: () => DelegateScheduledJob[]
}

export declare function makeDelegateRunner(opts: {
  root: string
  port: number
  fetchImpl?: FetchLike
  logger?: { info: (msg: string) => void }
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}): DelegateRunner

/** 一个进程一套运行时：建实例时先做开机回收，再把 run 与 extraJobs 交给排班，requestStop 与 current 交给界面 */
export declare function createDelegate(opts: {
  root: string
  port: number
  logger?: { info: (msg: string) => void }
}): Delegate
