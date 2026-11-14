/** 创作委托的界面驱动器：配置、跑到哪、最近几集，全从 /__delegate 一处取。
 *  模块级单例——一集要跑几十分钟，页面切走再回来得能接上；有集在跑就 10 秒一轮问服务端。 */
import { onBeforeUnmount, ref } from 'vue'
import { holdSelfWrite, setHoldAutoRefresh } from '../data/store'

// 字段的事实源在 scripts/delegate-core.mjs（planDelegation / openEpisode / closeEpisode）
// 与 scripts/delegate-run-core.mjs（current 的在跑投影），这里只是界面侧镜像，别在这里加字段。

export type Delegation = {
  id: string; name: string; icon: string; enabled: boolean
  brand: string; form: 'image' | 'video'; brief: string
  /** 投递账号的 id（不是平台名）：同平台两个号各推各的，判据只认 id */
  accounts: string[]; at: string[]; days: number[]
  card: { layout: string; theme: string; pages: number }
  queue: { minLeft: number; keywords: string[]; fillCount: number }
  /** 单集硬止损（分钟），不是「大概多久」 */
  limitMinutes: number
  createdAt: string; updatedAt: string
}

export type EpisodeRun = {
  id: string; name: string; no: number; startedAt: number; finishedAt: number | null
  topicRel: string
  outcome: 'running' | 'stopped' | 'failed' | 'drafted' | 'pushed' | 'waiting-publish'
  error: string
  /** 段名 → 这一段过没过；补采那一段另带一句 fillNote */
  stages: Record<string, string>
  /** 段名 → 那一段当时跑了多少秒（{pick:3,copy:41} 那张分段表，跟在跑的集同名字段不同义） */
  stageSec: Record<string, number>
  minutes: number
  /** platform 存账号 id；界面上要显示平台名，得从 store 的账号表按 id 换算 */
  drafts: { platform: string; rel: string }[]
  cardRel: string; pngCount: number
  pushSteps: { platform: string; ok: boolean; error?: string }[]
  /** 等人按发布键的那几个账号 id */
  waiting: string[]
  dryRun: boolean
}

/** 正在跑的那一集：编排每段跑完原地重写台账，界面这一份是「此刻」的读数 */
export type RunningEpisode = {
  id: string; name: string; episodeNo: number; topicTitle: string
  /** 跑到哪一段；刚认领还没进挑题时是空串 */
  stage: string
  /** 这一段已经跑了多少秒，不是台账里那张分段表 */
  stageSec: number; pngCount: number; expectPages: number
}

/** 服务端 queuePeek 算好的队列读数，界面只读不算 */
export type QueuePeek = { left: number; days: number; top: { title: string; rel: string }[] }

/** GET /__delegate 的回话 */
type DelegateState = {
  ok?: boolean
  /** 服务端直说这一份是本机还是远程，界面不自己猜 */
  mode?: 'local' | 'remote'
  delegations?: Delegation[]
  running?: RunningEpisode[]
  recent?: EpisodeRun[]
  queues?: Record<string, QueuePeek>
  error?: string
}

/** POST /__delegate 的回话：started 只说「这一集起起来了」，stopped 只说「掐到了」，
 *  一集真正的结局只能从 running/recent 里读 */
type PostResult = { ok?: boolean; error?: string; started?: boolean; stopped?: boolean; delegations?: Delegation[] }

const delegations = ref<Delegation[]>([])
const running = ref<RunningEpisode[]>([])
const recent = ref<EpisodeRun[]>([])
const queues = ref<Record<string, QueuePeek>>({})
const mode = ref<'local' | 'remote'>('local')
const error = ref('')
const loading = ref(false)
let timer: ReturnType<typeof setInterval> | null = null
/** 同一时刻只许一趟取数：挂三屏就发三份请求，读到的还是三份不同时刻的数。写回那一趟是例外，见 load 的 fresh */
let inflight: Promise<void> | null = null
/** 整页刷的挂起位是全局的，创作台那条推送线也在用，后写先赢是仓里既有语义；这里只放自己拿过的那一次 */
let holdTaken = false

const POLL_MS = 10_000

function startTimer() {
  if (timer) return
  timer = setInterval(() => { if (running.value.length) load() }, POLL_MS)
}

function stopTimer() {
  if (timer) clearInterval(timer)
  timer = null
}

/** 在跑的集是这一屏唯一的时间源：有集在跑才继续问、才挂住整页刷，两头都收在这一个函数里 */
function syncRunning() {
  if (running.value.length) {
    if (!holdTaken) {
      holdTaken = true
      setHoldAutoRefresh(true)
    }
    startTimer()
  } else {
    if (holdTaken) {
      holdTaken = false
      setHoldAutoRefresh(false)
    }
    stopTimer()
  }
}

/** 一趟取数。默认「有在途就接上它」——挂三屏只发一份请求；写回那一趟要的是「写之后的数」，
 *  所以 {fresh:true} 先让在途那趟落地再发新的一趟。顺序不能反：POST 之前发出的那趟若后落地，
 *  旧配置会把刚写回的新配置顶掉，而空闲态没有轮询来纠正这一步——保存回报成功、屏上却是保存前的样子。 */
function load({ fresh = false }: { fresh?: boolean } = {}): Promise<void> {
  if (inflight) return fresh ? inflight.then(() => load({ fresh: true })) : inflight
  // 只有还什么读数都没有时才进骨架：10 秒一轮的在跑轮询不许把已有的一屏闪回骨架
  if (!delegations.value.length) loading.value = true
  inflight = (async () => {
    try {
      const o = (await (await fetch('/__delegate')).json()) as DelegateState
      if (!o?.ok) {
        error.value = o?.error || '服务未就绪'
        return
      }
      error.value = ''
      mode.value = o.mode === 'remote' ? 'remote' : 'local'
      delegations.value = o.delegations || []
      running.value = o.running || []
      recent.value = o.recent || []
      queues.value = o.queues || {}
      syncRunning()
    } catch (e) {
      error.value = String((e as Error).message || e)
    } finally {
      loading.value = false
    }
  })().finally(() => {
    inflight = null
  })
  return inflight
}

/** 自己写回的那一下不许触发整页刷：先挂 30 秒窗口再发请求（见 store.holdSelfWrite）。
 *  服务端那句错误话原样透出，界面不许改写、不许翻译。 */
async function post(body: Record<string, unknown>): Promise<PostResult> {
  holdSelfWrite()
  let o: PostResult
  try {
    const r = await fetch('/__delegate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    o = await r.json().catch(() => ({ ok: false, error: '响应不是 JSON' }))
  } catch (e) {
    o = { ok: false, error: String((e as Error).message || e) }
  }
  if (o?.delegations) delegations.value = o.delegations
  await load({ fresh: true })
  // 排在 load 之后写：GET 那份是好的，这一趟的失败话不能被子任务的读数顶掉
  if (o?.ok === false) error.value = o.error || '未知错误'
  return o
}

const runsOf = (id: string) => recent.value.filter((r) => r.id === id).sort((a, b) => b.startedAt - a.startedAt)
const lastOf = (id: string) => runsOf(id)[0] || null
const runningOf = (id: string) => running.value.find((r) => r.id === id) || null

const save = (d: Partial<Delegation>) => post({ action: 'save', delegation: d })
const toggle = (id: string, enabled: boolean) => post({ action: 'enable', id, enabled })
const remove = (id: string) => post({ action: 'delete', id })
const runNow = (id: string, dryRun = false) => post({ action: 'run-now', id, dryRun })
/** 「停」的判据是这一趟回话里的 stopped：真掐到一集与这台机本来没在跑，界面上不许都说成「已停止」 */
const stop = (id: string) => post({ action: 'stop', id })

export function useDelegation() {
  load()
  // 卸载这一屏只在自己确实没有在跑的集时才收轮询：timer 是模块级的，别的屏还在看就不许停更
  onBeforeUnmount(() => { if (!running.value.length) stopTimer() })
  return {
    delegations, running, recent, queues, mode, error, loading,
    reload: load,
    save, toggle, remove, runNow, stop,
    runsOf, lastOf, runningOf,
  }
}
