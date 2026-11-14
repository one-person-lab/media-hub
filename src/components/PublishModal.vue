<script setup lang="ts">
import { errLine } from '../utils/failText'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import PlatformLogo from './PlatformLogo.vue'
import { ArrowUp as IconArrowUp, CircleCheck as IconCircleCheck, Clock as IconClock, ExternalLink as IconExternalLink, LoaderCircle as IconLoaderCircle, TriangleAlert as IconTriangleAlert, X as IconX } from 'lucide-vue-next'

/**
 * 就地发布：把「到浏览器里找那条草稿再点发布」收进工作台。
 *
 * 走的是授权弹层那两条已跑通的通道（预览图 + 信号文件），一个账号一趟脚本跑到底：
 * 开抽屉认那一格 → 进编辑器回读截图 → 停下等这里按下 → 收到 publish 才点平台的「发布」→ 回读取证。
 * 所以「就是这一条，发布」这颗钮不是二次确认，它是脚本动手的唯一许可；关掉弹层＝发 cancel＝脚本收手。
 *
 * 范围可以是分组（targets 多条）。auto=true 时组内自动发完：不再逐张核对截图点头，
 * 每一号跑完直接接下一号，收尾把每一号的结果摊成一张清单——脚本只在认出那一格时才点按钮，
 * 认不出就停下报原因，绝不瞎点，所以清单里失败的那几行仍然给人留了「前往后台操作」。
 * 范围收到「只这一版」时 auto=false，人工核对那一道照旧留着。
 *
 * how=schedule 时先在弹层里挑时间，这一趟每个账号都用这个时间：
 * 脚本进编辑器后把平台的定时开关翻开、填上这个时间、核对读回的值，那张截图里看到的就是平台上真正挂上的时间。
 */
export interface PressTarget {
  /** 这一版发给哪个账号（账号 id） */
  account: string
  platform: string
  /** 稿子相对路径（脚本按标题+推送时间在草稿箱里认那一格） */
  rel: string
  /** 平台后台地址：这一版没法就地发时退回人工获取方式 */
  backend: string
  /** 本机接了草稿箱回读的平台才走得动这条路；没接的只进清单，不参与排队 */
  pressable: boolean
}

const props = defineProps<{
  /** 这一趟要发的每一版：一个账号一条，按分组排好顺序 */
  targets: PressTarget[]
  /** 左栏/推送范围那一行的名字，弹层标题用它说「发的是哪一批」 */
  label?: string
  /** 发法：publish=直接点发布；schedule=挂平台定时 */
  how: 'publish' | 'schedule'
  /** 组内自动发完，不再逐个核对 */
  auto?: boolean
}>()
const emit = defineEmits<{ close: []; published: [keys: string] }>()

type Phase = 'pick' | 'locating' | 'confirm' | 'pressing' | 'done' | 'fallback' | 'summary'
type Result = PressTarget & { state: 'done' | 'fail' | 'manual'; key?: string; evidence?: string; error?: string }

/** 脚本回的是状态码：界面上只许出现人看得懂的那一句，认不出的统一兜底 */
const OUTCOME_CN: Record<string, string> = {
  timeout: '操作超时，页面无响应',
  blocked: '平台要求验证，操作已暂停',
  editor_not_open: '后台编辑器未打开',
  editor_not_ready: '后台编辑器未加载完成',
  page_not_ready: '后台页面未加载完成',
  logged_out: '后台登录已过期，请到授权页重新授权',
  no_drawer: '草稿箱未打开',
  no_box: '未找到内容输入框',
  no_publish_btn: '未找到发布按钮',
  not_found: '草稿箱中未找到这条内容',
  ambiguous: '草稿箱中存在多条同名内容，无法确定目标',
  mismatch: '后台内容与稿件不一致',
  schedule_unprobed: '定时发布未确认',
  schedule_not_armed: '定时发布未设置成功',
  probed: '这条内容未发布',
  unverified: '发布结果未确认，请到后台查看',
  crashed: '发布中断，未完成操作',
}

const phase = ref<Phase>(props.how === 'schedule' ? 'pick' : 'locating')
const note = ref('正在打开草稿箱')
/** 排队走到第几版：results 是已经跑完的，targets[index] 是正在跑的 */
const index = ref(0)
const results = ref<Result[]>([])

const batch = computed(() => props.targets.length > 1)
const current = computed<PressTarget | null>(() => props.targets[index.value] ?? null)
const doneCount = computed(() => results.value.filter((r) => r.state === 'done').length)
/** 清单里要给人兜底的：没接就地发布的那几家 + 跑砸的那几家 */
const needManual = computed(() => results.value.filter((r) => r.state !== 'done'))

/** 平台规则：北京时间，只收未来 1 小时～14 天（2026-11-04 实测小红书发布页那行说明） */
const stamp = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const at = ref(stamp(new Date(Date.now() + 3600_000)))
const atMin = stamp(new Date(Date.now() + 3600_000))
const atMax = stamp(new Date(Date.now() + 14 * 86400_000))
const atText = computed(() => at.value.replace('T', ' '))
const waited = ref(0)
/** 回读到的那张截图：脚本每轮重写文件，所以 src 带时间戳换着拉；一旦拉到就钉住不再换（收工会把文件删掉） */
const shot = ref('')
const shotReady = ref(false)
/** 脚本进度里那句「等待确认」：只有它亮了才把弹层翻到核对态——预览图可能是上一轮跑砸留下的 */
const waiting = ref(false)
const evidence = ref('')
const failText = ref('')

let jobTimer: ReturnType<typeof setInterval> | undefined
let shotTimer: ReturnType<typeof setInterval> | undefined
let clock: ReturnType<typeof setInterval> | undefined
let startedAt = 0
let acctKey = ''
let pressed = false
let seenJob = false
let misses = 0
/** 人按了停止：整队收手，剩下的不再往下跑 */
let stopped = false

async function post(url: string, body: unknown) {
  return (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
}

function refreshShot() {
  if (shotReady.value) return // 已经钉住人核对的那一版，后面再刷会被收工时的删除弄成破图
  // 只在脚本开口说「等待确认」之后才取图：那张图是它进循环前刚写的，早一步拿到的可能是上一轮跑砸留下的
  if (!waiting.value) return
  const url = `/__publish-preview?t=${Date.now()}`
  // 先探一次能不能拿到：核对态的图在弹层翻过去之前根本不在 DOM 里，只挂 img 等 load 会永远等不到
  const probe = new Image()
  probe.onload = () => {
    shot.value = url
    shotReady.value = true
  }
  probe.onerror = () => {
    /* 脚本还没回读到那一版（图还没写进文件），下一轮再探 */
  }
  probe.src = url
}

async function signal(action: 'publish' | 'cancel' | 'raise') {
  try {
    const o = await post('/__publish-signal', { action })
    if (!o.ok) failClose(o.error || '浏览器未响应')
  } catch (e) {
    failClose(errLine(e, '操作未响应，请重新发布'))
  }
}

/** 脚本没跑起来 / 信号送不到：别把弹层留成一个没有出路的死屏 */
function failClose(msg: string) {
  stopTimers()
  const t = current.value
  if (batch.value && t) {
    finishTarget({ ...t, state: 'fail', error: msg })
    return
  }
  phase.value = 'fallback'
  failText.value = msg
}

function stopTimers() {
  for (const t of [jobTimer, shotTimer, clock]) if (t) clearInterval(t)
  jobTimer = shotTimer = clock = undefined
}

/** 收尾那一行 JSON 是唯一的凭据：outcome 是 published / scheduled 才算成，其它一律退回人工，绝不报平安 */
function readResult(tail: string) {
  const line = (tail || '').split('\n').filter((l) => l.startsWith('[press-publish] ')).pop()
  if (!line) return null
  try {
    return JSON.parse(line.slice('[press-publish] '.length)) as Record<string, unknown> & { outcome?: string; error?: string; at?: string }
  } catch {
    return null
  }
}

const sched = computed(() => props.how === 'schedule')
const evidenceOf = (out: Record<string, unknown> & { at?: string }) => {
  let text = out.drafts
    ? `草稿箱 ${(out.drafts as { before: number; after: number }).before} → ${(out.drafts as { before: number; after: number }).after}`
    : '后台中「上次未发布的图文」已不存在'
  if (out.at) text = `${out.at} · ${text}`
  return text
}

/** 这一版跑完了：多号就接下一版，单号直接把结果摊在弹层上 */
function finishTarget(r: Result) {
  results.value.push(r)
  if (!batch.value) {
    if (r.state === 'done') {
      evidence.value = r.evidence || ''
      phase.value = 'done'
      emit('published', r.key || '')
    } else {
      // 没成（跑砸、脚本没回话、这家根本没接就地发布）都回同一屏：一个按钮没点过，给人留后台获取方式
      failText.value = r.error || '这个版本未发布'
      phase.value = 'fallback'
    }
    return
  }
  const next = index.value + 1
  if (!stopped && next < props.targets.length) {
    index.value = next
    void runCurrent()
    return
  }
  const keys = results.value.filter((x) => x.state === 'done' && x.key).map((x) => x.key)
  if (keys.length) emit('published', keys.join(','))
  phase.value = 'summary'
}

function settle(tail: string) {
  const out = readResult(tail)
  const t = current.value
  stopTimers()
  if (!t) return
  if (!out) {
    finishTarget({ ...t, state: 'fail', error: `本地服务无响应（可能已重启），请到平台确认这条内容是否${sched.value ? '已设置定时发布' : '已发布'}` })
    return
  }
  if (out.outcome === 'cancelled') {
    emit('close')
    return
  }
  if (out.outcome === 'published' || out.outcome === 'scheduled') {
    finishTarget({ ...t, state: 'done', key: acctKey, evidence: evidenceOf(out) })
    return
  }
  finishTarget({
    ...t,
    state: 'fail',
    error: String(out.error || OUTCOME_CN[String(out.outcome)] || '这条内容未发布，请到后台查看'),
  })
}

async function pollJob() {
  let job: { task?: string; running?: boolean; tail?: string; startedAt?: number; progress?: { current?: { phase?: string; note?: string } | null } | null } | null = null
  try {
    job = (await (await fetch('/__run-script')).json()).job
  } catch {
    return /* 服务在重建，下一轮再问 */
  }
  if (!job || job.task !== 'press-publish' || job.startedAt !== startedAt) {
    // 脚本跑一半服务重启了（改 server-core.mjs 就会）：任务记录跟着没了。别把弹层留成一扇没有回音的门
    if (seenJob && ++misses >= 3) {
      failClose('本地服务已重启，未执行任何操作，请到平台确认草稿是否保留')
    }
    return
  }
  seenJob = true
  misses = 0
  if (job.running) {
    const cur = job.progress?.current
    if (cur) {
      note.value = [cur.phase, cur.note].filter(Boolean).join(' · ')
      if (cur.phase === '等待确认' && !waiting.value) {
        waiting.value = true
        refreshShot()
        // 组内自动发完：脚本认出那一格就许可它点，不再等人对着截图点头
        if (props.auto) {
          pressed = true
          phase.value = 'pressing'
          void signal('publish')
        }
      }
    }
    if (!props.auto && shotReady.value && waiting.value && !pressed) phase.value = 'confirm'
    return
  }
  settle(job.tail || '')
}

/** 跑队伍里的当前这一版：没接就地发布的号不占浏览器，记一行就接下一版 */
async function runCurrent() {
  const t = current.value
  if (!t) return
  acctKey = ''
  pressed = false
  seenJob = false
  misses = 0
  waiting.value = false
  shotReady.value = false
  shot.value = ''
  failText.value = ''
  note.value = '正在打开草稿箱'
  phase.value = 'locating'
  if (!t.pressable) {
    finishTarget({ ...t, state: 'manual', error: '该平台暂不支持就地发布，请到后台手动发布' })
    return
  }
  let params: { ok?: boolean; key?: string; error?: string }
  try {
    params = await post('/__press-params', { rel: t.rel, account: t.account, mode: props.how, at: atText.value })
  } catch (e) {
    failClose(errLine(e, '服务连接失败，请重启应用后重试'))
    return
  }
  if (!params.ok || !params.key) {
    failClose(params.error || `这条内容暂不支持${sched.value ? '定时发布' : '就地发布'}`)
    return
  }
  acctKey = params.key
  let started: { ok?: boolean; error?: string; startedAt?: number }
  try {
    started = await post('/__run-script', { task: 'press-publish', arg: params.key })
  } catch (e) {
    failClose(errLine(e, '启动失败，请重启应用后重试'))
    return
  }
  if (!started.ok) {
    failClose(started.error || '启动失败')
    return
  }
  startedAt = started.startedAt || 0
  clock = setInterval(() => (waited.value += 1), 1000)
  shotTimer = setInterval(refreshShot, 3000)
  jobTimer = setInterval(pollJob, 2000)
  refreshShot()
}

onMounted(() => {
  if (props.how !== 'schedule') void runCurrent()
})
onBeforeUnmount(() => {
  stopped = true
  stopTimers()
  // 人走了就别把这一版晾在平台上：脚本还在等就发 cancel，它一个按钮都不会点直接收工
  if (jobTimer && !pressed) void post('/__publish-signal', { action: 'cancel' }).catch(() => {})
})

function onPress() {
  pressed = true
  phase.value = 'pressing'
  void signal('publish')
}

/** 停止这一队：正在跑的那一版发 cancel（它一个按钮都没点过），剩下的不再往下排 */
async function stopAll() {
  stopped = true
  if (!props.auto && waiting.value && !pressed) await signal('cancel')
  emit('close')
}
</script>

<template>
  <div v-dialog="`${label || current?.account || ''} · ${sched ? '定时发布' : '发布'}`" class="modal modal--center z-[2110]">
    <div class="absolute inset-0 bg-black/35" @click="phase === 'confirm' ? signal('cancel') : (phase === 'pick' && emit('close'))" />
    <div class="card modal-card relative z-10 flex w-full max-w-[720px] flex-col">
      <div class="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
        <PlatformLogo :platform="(current?.platform || targets[0]?.platform || '')" :size="18" />
        <span class="min-w-0 flex-1 truncate text-[15px] font-medium">
          {{ batch && label ? label : current?.account }}
          <span v-if="batch" class="ml-1 text-sm font-normal tabular-nums text-ink-3">
            {{ Math.min(index + 1, targets.length) }}/{{ targets.length }}
          </span>
          · {{ sched ? '定时发布' : '发布' }}
        </span>
        <span v-if="phase !== 'pick'" class="shrink-0 text-sm font-medium tabular-nums text-ink-2">{{ waited }} 秒</span>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="phase === 'pick' ? '关闭' : '停止'"
          :aria-label="phase === 'pick' ? '关闭' : '停止'"
          @click="phase === 'pick' ? emit('close') : stopAll()">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body flex flex-col gap-4 p-5">
        <!-- 先挑时间：脚本要拿这个串去平台上那格填，挑完才开浏览器；这一队每个账号都用它 -->
        <div v-if="phase === 'pick'" class="flex flex-col items-center gap-3 py-8">
          <IconClock :size="28" />
          <div class="text-lg font-medium">选择发布时间</div>
          <input v-model="at" type="datetime-local" :min="atMin" :max="atMax" step="60"
            class="input !w-auto !px-3 !py-1.5 text-center text-[15px] tabular-nums" />
          <div class="text-sm font-medium tabular-nums text-ink-3">北京时间，可选未来 1 小时～14 天</div>
        </div>

        <!-- 查找草稿 / 正在点击：只有读数，不摆假进度条 -->
        <div v-else-if="phase === 'locating' || phase === 'pressing'" class="flex flex-col items-center gap-3 py-10">
          <IconLoaderCircle :size="28" class="animate-spin" />
          <div class="text-lg font-medium">{{ phase === 'locating' ? '正在草稿箱中查找这条内容' : `正在点击平台的「${sched ? '定时发布' : '发布'}」按钮` }}</div>
          <div class="text-sm font-medium tabular-nums text-ink-2">{{ note }}</div>
          <div v-if="batch" class="flex items-center gap-1.5 text-sm tabular-nums text-ink-3">
            已发布 {{ doneCount }} · 共 {{ targets.length }}
          </div>
        </div>

        <!-- 已发出：把凭据摆出来，不写「发布成功」这种空话 -->
        <div v-else-if="phase === 'done'" class="flex flex-col items-center gap-3 py-10">
          <IconCircleCheck :size="28" class="text-green-700" />
          <div class="text-lg font-medium">{{ sched ? '已设置定时发布' : '已发布' }}</div>
          <div class="text-sm font-medium tabular-nums text-ink-2">{{ evidence }}</div>
        </div>

        <!-- 认不出 / 出错了：这一版一个按钮都没点过，退回人工获取方式 -->
        <div v-else-if="phase === 'fallback'" class="flex flex-col items-center gap-3 py-10">
          <IconTriangleAlert :size="28" class="text-red-700" />
          <div class="text-lg font-medium">{{ sched ? '定时发布未设置成功' : '未自动发布' }}</div>
          <div class="max-w-[520px] text-center text-sm leading-6 font-medium text-ink-2">{{ failText }}</div>
        </div>

        <!-- 这一队的收尾：每一号一行，成没成都摆出来，没成的给后台获取方式 -->
        <div v-else-if="phase === 'summary'" class="flex flex-col gap-1.5">
          <div v-for="r in results" :key="r.account" class="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
            <PlatformLogo :platform="r.platform" :size="18" />
            <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ r.account }}</span>
            <span v-if="r.state === 'done'" class="chip shrink-0 !px-2.5 !py-0 !bg-tone-published">{{ r.evidence }}</span>
            <a v-else :href="r.backend || undefined" target="_blank" rel="noopener"
              class="chip shrink-0 !px-2.5 !py-0 !bg-tone-failed" :title="r.error" :aria-label="`打开${r.account}后台`">
              {{ r.error }}
              <IconExternalLink :size="13" class="ml-1 inline shrink-0" />
            </a>
          </div>
        </div>

        <!-- 回读到的那一版（只在一号一核对时摆）：人要核对的是平台上的东西，不是本地稿 -->
        <template v-else>
          <div class="overflow-hidden rounded-md border border-line bg-surface-2">
            <img :src="shot" alt="平台上回读到的内容" class="block max-h-[46vh] w-full object-contain object-top" />
          </div>
          <div class="text-sm font-medium leading-6">{{ current?.platform }}后台的这一段{{ sched ? ` · 定时 ${atText}` : '' }}</div>
        </template>
      </div>

      <div class="flex shrink-0 flex-wrap items-center justify-end gap-2 px-5 pb-5">
        <template v-if="phase === 'pick'">
          <button class="btn !px-4 !py-1.5" @click="emit('close')">取消发布</button>
          <button class="btn btn-primary !px-4 !py-1.5" @click="runCurrent">
            <IconClock :size="15" class="shrink-0" />
            定时发布
          </button>
        </template>
        <template v-else-if="phase === 'confirm'">
          <button class="btn !px-4 !py-1.5" title="将浏览器窗口置于前台" @click="signal('raise')">
            显示窗口
          </button>
          <button class="btn !px-4 !py-1.5" @click="signal('cancel')">取消发布</button>
          <button class="btn btn-primary !px-4 !py-1.5" @click="onPress">
            <IconArrowUp :size="15" class="shrink-0 -rotate-45" />
            {{ sched ? '定时发布' : '确认发布' }}
          </button>
        </template>
        <template v-else-if="phase === 'fallback'">
          <a
            v-if="current?.backend"
            :href="current.backend || undefined"
            target="_blank"
            rel="noopener"
            class="btn btn-primary !px-4 !py-1.5"
            :title="`打开${current.account}后台草稿箱手动${sched ? '定时发布' : '发布'}`"
          >
            前往后台操作
            <IconExternalLink :size="13" class="shrink-0" />
          </a>
          <button class="btn !px-4 !py-1.5" @click="emit('close')">关闭</button>
        </template>
        <template v-else-if="phase === 'summary'">
          <a
            v-if="needManual.length"
            :href="needManual[0]?.backend || undefined"
            target="_blank"
            rel="noopener"
            class="btn !px-4 !py-1.5"
            title="打开没发出去那几家的后台"
          >
            前往后台操作
            <IconExternalLink :size="13" class="shrink-0" />
          </a>
          <button class="btn btn-primary !px-4 !py-1.5" @click="emit('close')">知道了</button>
        </template>
        <button v-else-if="phase === 'done'" class="btn btn-primary !px-4 !py-1.5" @click="emit('close')">知道了</button>
      </div>
    </div>
  </div>
</template>
