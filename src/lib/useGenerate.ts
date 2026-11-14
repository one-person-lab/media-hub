/**
 * 内置生成（拆解 / 图文创作 / 选题自检）的前端驱动器。
 * 模块级单例：任务在后台跑，页面切走再回来仍能看到进度；成功后 SSE 会自动刷新数据。
 * 这一份状态的两个出口：创作台那一屏的进度行，和侧栏「创作」上的状态点（见 SideNav.vue）。
 */
import { ref, computed } from 'vue'
import { setHoldAutoRefresh } from '../data/store'
import { useToast } from './useToast'

export type GenKind = 'teardown' | 'create' | 'gate'

const GEN_TEXT: Record<GenKind, string> = { teardown: '拆解', create: '图文创作', gate: '选题自检' }

const runningKind = ref<GenKind | ''>('')
const progress = ref('')
const genError = ref('')
/** 当前任务所属作品（创作线才有；拆解为 ''），状态点靠它跳回那条作品 */
const jobKey = ref('')
/** 砸了那一笔的作品与种类：进度停了才更要能找到回去的路，所以它比 jobKey 活得久，人看过才清 */
const errorKey = ref('')
const errorKind = ref<GenKind | ''>('')
/** 任务开跑时刻，用于计时；整页刷新后由服务端 startedAt 接上 */
const startedAt = ref(0)
/** 服务端给的硬上限（图文创作 25 分）：界面据此报「已跑 X / 上限 Y」，超时中止前不再是黑箱 */
const limitMs = ref(0)
const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | null = null
const { toast } = useToast()

const elapsed = computed(() =>
  startedAt.value ? Math.max(0, Math.round((now.value - startedAt.value) / 1000)) : 0,
)

let polling: ReturnType<typeof setInterval> | null = null

function stopPolling() {
  if (polling) clearInterval(polling)
  polling = null
  if (clock) clearInterval(clock)
  clock = null
  setHoldAutoRefresh(false)
  runningKind.value = ''
  progress.value = ''
  jobKey.value = ''
  startedAt.value = 0
  limitMs.value = 0
}

function startClock() {
  if (clock) return
  clock = setInterval(() => (now.value = Date.now()), 1000)
}

async function api(url: string, body?: unknown) {
  const r = await fetch(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return r.json()
}

function pollUntilDone() {
  setHoldAutoRefresh(true)
  polling = setInterval(async () => {
    try {
      const o = await api('/__generate')
      if (!o.job?.running) {
        stopPolling()
        // 人按的停不算失败：服务端把那一笔报成「人在界面上按了停止」，界面只说「已停止」
        if (o.job && o.job.ok === false) {
          const kind = o.job.kind as GenKind
          const name = GEN_TEXT[kind] || '生成'
          errorKey.value = o.job.key || ''
          errorKind.value = kind || ''
          genError.value = o.job.stopped ? `${name}已停止` : `${name}失败：${o.job.error || '未知错误'}`
          // 人可能已经不在那一屏：这一句先报出来，侧栏那颗红点和创作台那一行的失败句是回头路
          toast(genError.value, 'fail')
        } else location.reload()
      } else {
        progress.value = o.job.progress || ''
        jobKey.value = o.job.key || ''
        limitMs.value = o.job.limitMs || 0
        if (o.job.startedAt) startedAt.value = o.job.startedAt
        startClock()
      }
    } catch { /* 服务瞬断下一轮再问 */ }
  }, 4000)
}

/** 启动一个生成任务；返回 ''=已启动，否则为立即可知的错误（缺脚本/忙等）。任务结果经 genError / 自动刷新呈现 */
async function run(kind: GenKind, body: Record<string, unknown>): Promise<string> {
  if (runningKind.value) return `「${GEN_TEXT[runningKind.value]}」还在跑，一次只能做一件生成`
  genError.value = ''
  errorKey.value = ''
  errorKind.value = ''
  const o = await api('/__generate', { kind, ...body }).catch(() => ({ ok: false, error: '生成失败，请稍后重试' }))
  if (!o.ok) return o.error || '启动失败'
  runningKind.value = kind
  jobKey.value = typeof body.key === 'string' ? body.key : ''
  startedAt.value = Date.now()
  now.value = startedAt.value
  startClock()
  pollUntilDone()
  return ''
}

// 页面加载/刷新时如果服务端还有任务在跑（比如刚整页刷新过），接上它的进度
// 对话任务不算在这里：它由 useChat 自己轮，进度长在对话流里，不该再抢侧栏那颗状态点
api('/__generate').then((o) => {
  if (o.job?.running && o.job.kind !== 'chat') {
    runningKind.value = o.job.kind
    progress.value = o.job.progress || ''
    jobKey.value = o.job.key || ''
    startedAt.value = o.job.startedAt || Date.now()
    limitMs.value = o.job.limitMs || 0
    pollUntilDone()
  }
}).catch(() => {})

export function useGenerate() {
  return {
    runningKind,
    genError,
    busy: computed(() => !!runningKind.value),
    runningText: computed(() => (runningKind.value ? GEN_TEXT[runningKind.value] : '')),
    progress,
    elapsed,
    limitMs,
    jobKey,
    errorKey,
    errorKind,
    run,
    teardown: (file: string) => run('teardown', { file }),
    gate: (file: string) => run('gate', { file }),
    agentTask: (kind: 'create', prompt: string, detail: string, key = '') =>
      run(kind, { prompt, detail, key }),
    dismissError: () => {
      genError.value = ''
      errorKey.value = ''
      errorKind.value = ''
    },
  }
}
