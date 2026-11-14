<script setup lang="ts">
/** 创作委托屏：一次设定，机器自己挑下一集、自己跑到草稿箱。
 *  界面只报读数与异常——进度来自 /__delegate，配置写回也走它，这里不存第二份状态。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Component } from 'vue'
import { useDelegation, type Delegation, type EpisodeRun } from '../lib/useDelegation'
import { useToast } from '../lib/useToast'
import { useConfirm } from '../lib/useConfirm'
import { accounts, articles, cardLayoutByName, cardThemeByKey, cardThemes, isRemote, loginOf, productProfiles, type Account } from '../data/store'
import { classify, labelOf, nextOf } from '../../scripts/error-catalog.mjs'
import SearchField from '../components/SearchField.vue'
import AccountAvatar from '../components/AccountAvatar.vue'
import { Play as IconPlay, Square as IconSquare, Power as IconPower, Send as IconSend, Clapperboard as IconClapperboard, Sparkles as IconSparkles, Flame as IconFlame, Brain as IconBrain, Rocket as IconRocket, PenLine as IconPenLine, Mic as IconMic, Images as IconImages, ArrowLeft as IconArrowLeft, Calendar as IconCalendar, Check as IconCheck, FlaskConical as IconFlaskConical, X as IconX, Pencil as IconPencil, Plus as IconPlus, Trash2 as IconTrash2, LoaderCircle as IconLoaderCircle } from 'lucide-vue-next'

const emit = defineEmits<{ go: [id: string] }>()
const { delegations, error, loading, runsOf, lastOf, runningOf, toggle, runNow, stop, queues, reload, save, remove } = useDelegation()
const { toast } = useToast()
const { confirm } = useConfirm()

/** 这一条自己的图标：配置里存 lucide 名，界面只认这张表，认不得的名字一律落到场记板，不留空白格子。
 *  想要新图标就往这里加一只，不动态 import 整个图标库。 */
const ICON: Record<string, Component> = {
  send: IconSend, clapperboard: IconClapperboard, sparkles: IconSparkles, flame: IconFlame,
  brain: IconBrain, rocket: IconRocket, pen: IconPenLine, mic: IconMic, images: IconImages,
}

/** 结局的人话：界面只说这一套词，别在第二处再翻一遍 */
const OUTCOME_TEXT: Record<string, string> = {
  'waiting-publish': '待发布', pushed: '已存草稿', failed: '失败', drafted: '已出稿', stopped: '已停止',
}
/** 胶囊与星期格点说同一种颜色话，色值一律走 .status-* 那族（背后是 --app-tone-* 令牌） */
const OUTCOME_CLS: Record<string, string> = {
  // 在跑不是一种结局，是「此刻」：列表胶囊（pillOf）与详情最近几集共用这一份上色
  running: 'status-creating',
  'waiting-publish': 'status-publishing', pushed: 'status-published', failed: 'status-failed',
  drafted: 'status-ready', stopped: 'status-failed',
}

const todayDow = () => new Date().getDay() || 7
const DOW_LABEL = ['一', '二', '三', '四', '五', '六', '日']

function pillOf(d: Delegation): { text: string; cls: string } {
  if (runningOf(d.id)) return { text: '运行中', cls: 'status-creating' }
  if (!d.enabled) return { text: '已停用', cls: '' }
  const last = lastOf(d.id)
  if (!last) return { text: '未运行', cls: '' }
  return { text: OUTCOME_TEXT[last.outcome] || '未运行', cls: OUTCOME_CLS[last.outcome] || '' }
}

/** 星期与时刻合并成一行读数：全选七天说「每天」，否则点出是哪几天 */
function scheduleOf(d: Delegation) {
  const days = [...(d.days || [])].sort((a, b) => a - b)
  const when = days.length === 7 ? '每天' : `每周${days.map((x) => DOW_LABEL[x - 1]).join('')}`
  return `${when} ${(d.at || []).join('、')}`
}

/** 本周从本周一零点起算，不是「最近 168 小时」：滚动窗口会把上周六那集涂进本周还没到的周六格点，
 *  格点与「本周 N 集」于是都在替上一周说话。 */
const weekStart = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() || 7) - 1))
  return d.getTime()
}
// 试运行那一集不占数：它不上格点（见 dotOf），人手动试的一趟也不算这台机交出来的集
const weekCount = (d: Delegation) => runsOf(d.id).filter((r) => r.startedAt >= weekStart() && !r.dryRun).length
const lastText = (d: Delegation) => {
  const last = lastOf(d.id)
  return last ? `上次 ${last.no} 集 ${OUTCOME_TEXT[last.outcome] || ''}`.trim() : '尚未运行'
}

const slugOf = (rel: string) => (String(rel || '').split('/').pop() || '').replace(/\.md$/, '')

/** 一集一格：这一格的颜色是那一天那一集的结局，不是「排没排」 */
function dotOf(d: Delegation, n: number) {
  // 在跑那一格先判：手动跑一集可以落在没排班的那天，那时胶囊已经在说「在跑」，格点不许还留着灰
  const live = runningOf(d.id)
  if (live && n === todayDow()) return live.stage === 'card' || live.stage === 'render' ? 'is-rendering' : 'is-running'
  if (!(d.days || []).includes(n)) return 'is-off'
  const r = runsOf(d.id).find((x) => x.startedAt >= weekStart() && (new Date(x.startedAt).getDay() || 7) === n)
  // 试运行那一集不进颜色：它没推草稿，算不出「待发/已发」
  if (!r || r.dryRun || r.outcome === 'running') return 'is-off'
  if (r.outcome === 'failed' || r.outcome === 'stopped') return 'is-failed'
  if (r.outcome === 'waiting-publish') return 'is-waiting'
  const slug = slugOf(r.topicRel)
  const same = slug ? articles.filter((a) => slugOf(a.file) === slug) : []
  return same.some((a) => a.status === 'published') ? 'is-published' : 'is-waiting'
}

/** 投递账号的脸：与账号台同一口径（loginOf 自带后台回认的头像），读不到就回落平台 logo */
const avatarsOf = (d: Delegation): Account[] =>
  (d.accounts || []).map((id) => accounts.find((a) => a.id === id)).filter((a): a is Account => !!a).slice(0, 3)
const avatarOf = (a: Account) => loginOf(a.id)?.avatar || ''
/** 「+N」数的是这一排没摆出来的条数：既包括超出三颗的那几颗，也包括配置里查不到脸的死 id */
const moreOf = (d: Delegation) => Math.max(0, (d.accounts || []).length - avatarsOf(d).length)

const busy = ref('')
async function act(id: string, fn: () => Promise<unknown>) {
  busy.value = id
  try { await fn() } finally { busy.value = '' }
}

/* ---------- 详情屏：选中哪一条记在地址栏（#/delegation/<id>，spec §6） ----------
   App.vue 的 viewFromHash() 只认第一段，第二段归本视图自己管；写法与灵感库那条回链一致。 */
const idFromHash = () => {
  const seg = location.hash.replace(/^#\/?/, '').split('/')[1] || ''
  return seg ? decodeURIComponent(seg) : ''
}
const open = ref(idFromHash())
// 从别处回链过来时第一档没变、整页不刷新，这里就地切过去（写法与创作台一致：具名函数 + 卸载时摘）
function onDelegationHash() {
  const id = idFromHash()
  if (id !== open.value) open.value = id
}
window.addEventListener('hashchange', onDelegationHash)
onBeforeUnmount(() => window.removeEventListener('hashchange', onDelegationHash))
// 点返回把 open 清空时，地址栏跟着收回 #/delegation
watch(open, (id) => {
  const target = id ? `/delegation/${encodeURIComponent(id)}` : '/delegation'
  if (location.hash !== `#${target}`) location.hash = target
})

const detail = computed(() => delegations.value.find((d) => d.id === open.value) || null)
/** 详情层只在选中那一条时渲染，动作闭包里直接取这一份收窄过的，省得每处判空 */
const cur = computed(() => detail.value as Delegation)
const RAIL = [
  { key: 'pick', label: '选题' }, { key: 'copy', label: '写稿' }, { key: 'card', label: '配图' },
  { key: 'render', label: '渲染' }, { key: 'push', label: '存草稿' }, { key: 'publish', label: '发布' },
]
/** 在跑投影的段名 → 接力轨那一格；投影里没有 publish——第六格永远是人 */
const RUN_STAGE: Record<string, string> = { pick: 'pick', copy: 'copy', card: 'card', render: 'render', push: 'push' }

/** 前五格吃机器状态；第六格永远是人——机器没有「发布成功」这一说 */
function railState(d: Delegation, key: string) {
  if (key === 'publish') {
    const last = lastOf(d.id)
    return last?.outcome === 'waiting-publish' ? 'todo' : 'idle'
  }
  const r = runningOf(d.id)
  if (r && RUN_STAGE[r.stage] === key) return 'running'
  const s = (lastOf(d.id)?.stages || {})[key]
  // skipped 折进 idle：轨道只回答「这一段跑成没跑成」。试运行与人按的停都没推草稿，
  // 那一格本就不该有耗时读数；「为什么没走到」由上面那行的结局胶囊说，不在轨道里重复一遍。
  return s === 'ok' ? 'ok' : s === 'fail' ? 'fail' : 'idle'
}
/** 每格下面那一行只有两种读数：在跑的那一段是秒表，跑过的是这一段的耗时。别在这里写第三种句子。 */
function railNote(d: Delegation, key: string) {
  const live = runningOf(d.id)
  if (live && RUN_STAGE[live.stage] === key) {
    if (key === 'render' && live.expectPages) return `第 ${live.pngCount}/${live.expectPages} 张`
    const m = Math.floor(live.stageSec / 60)
    return m ? `${m} 分 ${live.stageSec % 60} 秒` : `${live.stageSec} 秒`
  }
  const sec = (lastOf(d.id)?.stageSec || {})[key]
  if (!sec) return ''
  const m = Math.floor(sec / 60)
  return m ? `${m} 分 ${sec % 60} 秒` : `${sec} 秒`
}
const publishHint = (d: Delegation) => {
  const last = lastOf(d.id)
  if (last?.outcome !== 'waiting-publish') return ''
  return `待发布（${(last.waiting || []).join('、')}）`   // waiting 存账号 id：一个平台第一个号就是平台名，界面念出来就是「小红书」
}

const hhmm = (ts: number) => new Date(ts).toTimeString().slice(0, 5)
const topicName = (rel: string) => (rel.split('/').pop() || '').replace(/\.md$/, '')
const recent8 = (id: string) => runsOf(id).slice(0, 8)
/** 接力轨只有六格（补采不占一格：它不是每集都发生），但在跑那一行要说清机器此刻在干什么——
 *  补采那半小时题还没挑出来，标题格留一个「—」加一颗「在跑」，就成了看不下去的断头路。 */
const STAGE_LABEL: Record<string, string> = { fill: '采集', pick: '选题', copy: '写稿', card: '配图', render: '渲染', push: '存草稿' }
const rowTitle = (r: EpisodeRun) =>
  topicName(r.topicRel) || (r.outcome === 'running' ? STAGE_LABEL[runningOf(r.id)?.stage || ''] || '运行中' : '—')

/** 失败那句人话：认得类就给短摘要+下一步；认不出不拼原文，原文留在 title 里查 */
function failLine(raw: string, stage = ''): string {
  const head = stage ? `${stage}失败` : '这一集没跑成'
  const code = classify(raw)
  if (!code || code === 'script_crashed') return `${head}，点「立即运行」重试`
  return `${head}：${labelOf(code)}，${nextOf(code)}`
}
/** 台账旧账里的机器话翻成人话；新账源头已是人话，原样过 */
const FILL_TRANSLATE = new Set(['fill_queue_stale', 'fill_no_new', 'fill_crashed'])
function fillLine(note: string): string {
  const code = classify(note)
  return code && FILL_TRANSLATE.has(code) ? `${labelOf(code)}，${nextOf(code)}` : note
}
function failedStageOf(r: EpisodeRun): string {
  const keys = Object.keys(r.stages || {}).filter((k) => (r.stages || {})[k] === 'fail')
  return STAGE_LABEL[keys[keys.length - 1] || ''] || ''
}

/* ---------- 右栏三块：口径 / 选题队列 / 成绩 ---------- */
/** 队列的判据在服务器（GET /__delegate 与 pickTopic 同一口径算好回一份 queues），界面只读——在这儿重抄一遍筛选，界面和机器就会各挑各的题。
 *  服务端没给这一条算过时是 null，不许兜一份 0 出来：「0 天 · 还 0 条」和「还没算出来」是两件事。 */
const queue = computed(() => (detail.value ? queues.value[detail.value.id] || null : null))
/** 最近一次真补过采的那一集（没补采的集不占这一句） */
const fillRun = (id: string) => runsOf(id).find((r) => r.stages?.fill) || null
/** 那句读数与它红不红必须出自同一集：取最近一条补过采的，不能一个看「最近一集」、一个看「最近补采那集」 */
const fillNoteOf = (id: string) => fillRun(id)?.stages?.fillNote || ''
/** 成绩：近 7 天开过的集、其中跑到草稿的平均分钟数、最快的那一集、失败次数与最后一次为什么 */
function stat7(id: string) {
  const since = Date.now() - 7 * 86400_000
  const rows = runsOf(id).filter((r) => r.startedAt >= since && !r.dryRun && r.outcome !== 'running')
  const okRows = rows.filter((r) => ['drafted', 'pushed', 'waiting-publish'].includes(r.outcome))
  const fails = rows.filter((r) => r.outcome === 'failed' || r.outcome === 'stopped')
  const fastest = okRows.slice().sort((a, b) => a.minutes - b.minutes)[0]
  return {
    episodes: rows.length,
    // 没一集跑到草稿就没有耗时可平均：印 0 分是把「没测到」说成「测到 0」，与最快一集同一把写法出 —
    avgLabel: okRows.length ? `${Math.round(okRows.reduce((s, r) => s + r.minutes, 0) / okRows.length)} 分钟` : '—',
    bestLabel: fastest ? `第 ${fastest.no} 集 ${fastest.minutes} 分钟` : '',
    fails: fails.length,
    // runsOf 按集号倒序，fails[0] 就是最近一次失败；原因那句用的是台账里的 error
    lastError: fails[0]?.error || '',
  }
}

/** 详情右栏那一屏读的是同一份近 7 日读数：算一次交给 computed，别在每一行绑定里各算各的 */
const s7 = computed(() => stat7(detail.value?.id || ''))

const q = ref('')
const shown = computed(() =>
  delegations.value.filter((d) => {
    if (!q.value.trim()) return true
    return `${d.name} ${d.brand} ${d.brief}`.toLowerCase().includes(q.value.trim().toLowerCase())
  }),
)

/* ---------- 新建 / 编辑弹层：一份 draft 吃两种态（id 空 = 新建） ----------
   必填与范围一律由服务端判（planDelegation），这里只把它的原话摆回人眼前。 */
type Draft = {
  id: string; name: string; icon: string; brand: string; form: 'image' | 'video'; brief: string
  at: string[]; days: number[]; accounts: string[]
  layout: string; theme: string; pages: number
  minLeft: number; fillCount: number; keywords: string
  limitMinutes: number; enabled: boolean
}
/** 图标那一排的人话名字，只给 title 用。配置里存的仍是 lucide 名，界面上不落第二份。 */
const ICON_LABEL: Record<string, string> = {
  send: '递出去', clapperboard: '开拍', sparkles: '灵感', flame: '热点',
  brain: '想法', rocket: '上线', pen: '写稿', mic: '口播', images: '图卡',
}
const blank = (): Draft => ({
  id: '', name: '', icon: 'clapperboard', brand: productProfiles[0]?.name || '', form: 'image', brief: '',
  at: ['08:40'], days: [1, 2, 3, 4, 5, 6, 7], accounts: [],
  layout: '', theme: '', pages: 5, minLeft: 2, fillCount: 3, keywords: '', limitMinutes: 40, enabled: true,
})
const modal = ref(false)
const draft = ref<Draft>(blank())
const err = ref('')
const saving = ref(false)
const modalTitle = computed(() => (draft.value.id ? '编辑创作委托' : '新建创作委托'))

function openNew() { draft.value = blank(); err.value = ''; modal.value = true }
function openEdit(d: Delegation) {
  draft.value = {
    id: d.id, name: d.name, icon: d.icon, brand: d.brand, form: d.form, brief: d.brief || '',
    at: [...d.at], days: [...d.days], accounts: [...d.accounts],
    layout: d.card.layout, theme: d.card.theme, pages: d.card.pages,
    minLeft: d.queue.minLeft, fillCount: d.queue.fillCount, keywords: d.queue.keywords.join('、'),
    limitMinutes: d.limitMinutes, enabled: d.enabled,
  }
  err.value = ''
  modal.value = true
}
/** 关弹层顺手把配置重新取一遍：上一趟 POST 失败那句红字挂在页面顶上，人回到列表不该再替它站岗 */
function closeModal() { modal.value = false; err.value = ''; void reload() }

/** 这条委托无人守：dead 版式与没转正的克隆皮会在下一次开集时失败，选项里不摆。
 *  已经存过这两样的老委托例外——留在第一项，否则下拉显示空白而存着的值还在，改别的字段等于悄悄换了卡面。 */
const layoutOptions = computed(() => {
  const live = cardThemes.layouts.filter((l) => l.status !== 'dead' && l.themeReady)
  const cur = cardThemes.layouts.find((l) => l.layout === draft.value.layout)
  return cur && !live.some((l) => l.layout === cur.layout) ? [cur, ...live] : live
})
const themeOptions = computed(() => {
  const live = cardThemes.themes.filter((t) => !t.status)
  const cur = cardThemes.themes.find((t) => t.key === draft.value.theme)
  return cur && !live.some((t) => t.key === cur.key) ? [cur, ...live] : live
})

function pickForm(f: 'image' | 'video') {
  draft.value.form = f
  // 切到视频就把卡面三项清干净：留着图文那份，存的是自己跟自己矛盾的档案
  if (f === 'video') { draft.value.layout = ''; draft.value.theme = ''; draft.value.pages = 5 }
}
const toggleAccount = (id: string) => {
  draft.value.accounts = draft.value.accounts.includes(id)
    ? draft.value.accounts.filter((x) => x !== id)
    : [...draft.value.accounts, id]
}
const toggleDay = (n: number) => {
  const days = draft.value.days.includes(n) ? draft.value.days.filter((x) => x !== n) : [...draft.value.days, n]
  draft.value.days = days.sort((a, b) => a - b)
}

/** 一个时刻 = 那一天一集；第 4 个之后不给加号，上限的判据在 planDelegation */
const addTime = () => { draft.value.at = [...draft.value.at, '12:00'] }
const dropTime = (i: number) => { draft.value.at = draft.value.at.filter((_, j) => j !== i) }
function atTime(i: number, v: string) {
  // type=time 清空时给空串：留着原来那个时刻，别把 at 弄成空数组——那是服务端会拒的档案
  if (!v) return
  draft.value.at = draft.value.at.map((t, j) => (j === i ? v : t))
}

async function submit() {
  err.value = ''
  saving.value = true
  try {
    const r = await save({
      id: draft.value.id || undefined,
      name: draft.value.name, icon: draft.value.icon, brand: draft.value.brand, form: draft.value.form,
      brief: draft.value.brief, at: draft.value.at, days: draft.value.days, accounts: draft.value.accounts,
      card: { layout: draft.value.layout, theme: draft.value.theme, pages: draft.value.pages },
      queue: {
        minLeft: draft.value.minLeft, fillCount: draft.value.fillCount,
        keywords: draft.value.keywords.split(/[、,，\s]+/).filter(Boolean),
      },
      // enabled 不在弹层里给开关（列表卡那颗 Power 才是它的落点），但必须原样带回去：
      // 缺省会被服务端按新建处理成「开」，改一条停用的委托就会悄悄把它开起来
      limitMinutes: draft.value.limitMinutes, enabled: draft.value.enabled,
    } as Partial<Delegation>)
    if (!r?.ok) { err.value = r?.error || '保存失败'; return }
    modal.value = false
    toast('已保存', 'ok')
  } finally {
    saving.value = false
  }
}

/** 弹层里的 Draft 与详情页眉那条 Delegation 都塞得进来，所以只认 id 与 name，不写两份 */
async function askRemove(d: Pick<Delegation, 'id' | 'name'>) {
  const ok = await confirm({
    title: '删掉这条创作委托',
    message: `删掉「${d.name}」？已运行的记录会保留。`,
    confirmText: '删掉',
  })
  if (!ok) return
  const r = await remove(d.id)
  if (!r?.ok) { err.value = r?.error || '没删掉'; return }
  // 从详情页眉删的要把那一层收掉：不然地址栏还挂着 #/delegation/<死 id>
  if (open.value === d.id) open.value = ''
  if (modal.value) closeModal()
  toast('已删掉', 'ok')
}
</script>

<template>
  <div class="flex flex-col">
    <!-- 搜索框只筛列表：停在详情里输入等于点了不改变画面，详情那层自带动作行 -->
    <div v-if="!isRemote && !detail" class="station-toolbar">
      <div class="flex items-center gap-2">
        <SearchField v-model="q" placeholder="搜创作委托" label="搜创作委托" />
        <button class="ml-auto btn-ghost !px-2" aria-label="新建创作委托" title="新建创作委托" @click="openNew">
          <IconPlus :size="15" />
        </button>
      </div>
    </div>

    <div class="p-4">
      <!-- 弹层开着时这句话由弹层里那一行说，页面顶上不许再摆第二份；关掉弹层会重新取一次数把它收回去 -->
      <p v-if="error && !modal" class="truncate text-sm text-red-600" :title="error">{{ error }}</p>

      <!-- 详情屏：点卡片或深链进来时整层换掉列表；两句空态与上面的 error 判据原样留在 else 那一支 -->
      <div v-if="detail">
        <div class="mb-4 flex items-center gap-2">
          <button class="btn-ghost !px-2" title="返回列表" aria-label="返回列表" @click="open = ''"><IconArrowLeft :size="15" /></button>
          <h3 class="text-sm font-medium">{{ detail.name }}</h3>
          <span class="flex-1" />
          <!-- 远程 POST 必回 409：这一屏一颗动作都不留，读数照常摆（与工具栏同一把 isRemote 尺） -->
          <template v-if="!isRemote">
            <button class="btn-ghost !px-2" title="编辑创作委托" aria-label="编辑创作委托" @click="openEdit(detail)"><IconPencil :size="15" /></button>
            <button class="btn-ghost !px-2" :title="detail.enabled ? '停用' : '启用'" :aria-label="detail.enabled ? '停用' : '启用'"
              :disabled="busy === detail.id" @click="act(cur.id, () => toggle(cur.id, !cur.enabled))"><IconPower :size="15" /></button>
            <button class="btn-ghost !px-2" title="试运行" aria-label="试运行"
              :disabled="busy === detail.id" @click="act(cur.id, () => runNow(cur.id, true))"><IconFlaskConical :size="15" /></button>
            <button class="btn-ghost !px-2" title="删掉这条创作委托" aria-label="删掉这条创作委托" @click="askRemove(detail)"><IconTrash2 :size="15" /></button>
          </template>
        </div>

        <div class="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_312px]">
          <div class="min-w-0">
            <div class="grid grid-cols-6 gap-2">
              <div
                v-for="s in RAIL" :key="s.key" class="rail-cell"
                :class="{ 'animate-pulse': railState(detail, s.key) === 'running' }"
                :data-state="railState(detail, s.key)"
                :title="railState(detail, s.key) === 'fail' ? lastOf(detail.id)?.error || '' : ''"
              >
                <span class="rail-label">{{ s.label }}</span>
                <span v-if="railNote(detail, s.key)" class="rail-note">{{ railNote(detail, s.key) }}</span>
                <IconCheck v-if="railState(detail, s.key) === 'ok'" class="rail-mark" :size="13" />
                <IconX v-else-if="railState(detail, s.key) === 'fail'" class="rail-mark" :size="13" />
              </div>
            </div>
            <p v-if="publishHint(detail)" class="mt-1 text-xs text-ink-3">{{ publishHint(detail) }}</p>

            <ul class="mt-4 divide-y">
              <li v-for="r in recent8(detail.id)" :key="r.no" class="flex flex-wrap items-center gap-2 py-2 text-xs">
                <span class="w-14 shrink-0">第 {{ r.no }} 集</span>
                <span v-if="r.dryRun" class="chip">试运行</span>
                <span class="min-w-0 flex-1 truncate">{{ rowTitle(r) }}</span>
                <span class="chip" :class="OUTCOME_CLS[r.outcome] || ''">{{ OUTCOME_TEXT[r.outcome] || '运行中' }}</span>
                <!-- 在跑那一集的 minutes 还是 0：开了集没close就没有耗时，跑了多久活在接力轨那格秒表上，这里不印「0 分」 -->
                <span v-if="r.outcome !== 'running'" class="tabular-nums text-ink-3">{{ r.minutes }} 分钟</span>
                <span class="tabular-nums text-ink-3">{{ hhmm(r.startedAt) }}</span>
                <button
                  v-if="r.outcome === 'pushed' || r.outcome === 'waiting-publish'"
                  class="btn-ghost !px-1.5" title="去发布日历" aria-label="去发布日历"
                  @click="emit('go', 'calendar')"
                ><IconCalendar :size="13" /></button>
                <p v-if="r.error" class="w-full truncate text-xs text-red-600" :title="r.error">{{ failLine(r.error, failedStageOf(r)) }}</p>
              </li>
              <li v-if="!recent8(detail.id).length" class="py-6 text-center text-ink-3">尚未运行</li>
            </ul>
          </div>

          <aside class="card flex flex-col gap-4 !p-4">
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
              <dt>品牌</dt><dd>{{ detail.brand }}</dd>
              <dt>类型</dt><dd>{{ detail.form === 'video' ? '视频' : '图文' }}</dd>
              <dt>发布</dt><dd>{{ detail.accounts.length }} 个账号</dd>
              <dt>时间</dt><dd>{{ scheduleOf(detail) }}</dd>
              <dt>单集上限</dt><dd>{{ detail.limitMinutes }} 分钟</dd>
              <dt v-if="detail.form === 'image'">卡片样式</dt>
              <dd v-if="detail.form === 'image'">{{ cardLayoutByName(detail.card.layout || '')?.label || '创作时自定' }} · {{ cardThemeByKey(detail.card.theme || '')?.label || '默认' }} · {{ detail.card.pages }} 页</dd>
              <dt>队列</dt><dd>少于 {{ detail.queue.minLeft }} 条时补 {{ detail.queue.fillCount }} 条{{ detail.queue.keywords.length ? ` · ${detail.queue.keywords.join('、')}` : '' }}</dd>
            </dl>

            <section class="text-xs">
              <h4 class="mb-1.5 text-ink-3">选题队列</h4>
              <p v-if="queue" class="tabular-nums">{{ queue.days }} 天 · 剩 {{ queue.left }} 条</p>
              <ol v-if="queue" class="mt-1.5 flex flex-col gap-1">
                <li v-for="(t, i) in queue.top" :key="t.rel" class="flex items-center gap-1.5">
                  <span class="w-3 shrink-0 text-ink-3 tabular-nums">{{ i + 1 }}</span>
                  <span class="min-w-0 flex-1 truncate">{{ t.title }}</span>
                </li>
                <li v-if="!queue.top.length" class="text-ink-3">没有符合条件的选题</li>
              </ol>
              <p v-if="!queue" class="text-ink-3">加载中</p>
              <!-- 补采那句只有两种话：见底几条补回几条（读数），或为什么没补到（异常）。异常要红，慢半小时的原因得一眼看到 -->
              <p
                v-if="fillNoteOf(detail.id)"
                class="mt-1.5 truncate"
                :class="fillRun(detail.id)?.stages?.fill === 'fail' ? 'text-red-600' : 'text-ink-3'"
                :title="fillNoteOf(detail.id)"
              >{{ fillLine(fillNoteOf(detail.id)) }}</p>
            </section>

            <section class="text-xs">
              <h4 class="mb-1.5 text-ink-3">成绩</h4>
              <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <dt>近 7 日</dt><dd class="tabular-nums">{{ s7.episodes }} 集</dd>
                <dt>平均出稿</dt><dd class="tabular-nums">{{ s7.avgLabel }}</dd>
                <dt>最快一集</dt><dd class="tabular-nums">{{ s7.bestLabel || '—' }}</dd>
              </dl>
              <!-- 原因在集行那一句说过，这里只报次数；原文留在 title 里查 -->
              <p
                v-if="s7.fails" class="mt-1.5 truncate text-red-600"
                :title="`失败 ${s7.fails} 次${s7.lastError ? '：' + s7.lastError : ''}`"
              >失败 {{ s7.fails }} 次</p>
            </section>

            <div v-if="!isRemote" class="flex items-center gap-2">
              <button
                v-if="runningOf(detail.id)" class="btn-ghost" title="停止" aria-label="停止"
                :disabled="busy === detail.id" @click="act(cur.id, () => stop(cur.id))"
              ><IconSquare :size="15" /></button>
              <button v-else class="btn" :disabled="busy === detail.id" @click="act(cur.id, () => runNow(cur.id))">立即运行</button>
            </div>
          </aside>
        </div>
      </div>

      <div v-else-if="isRemote" class="grid place-items-center py-20 text-center">
        <p class="text-sm text-ink-3">创作委托仅在本机运行</p>
      </div>
      <!-- 两句空态各说各的：筛没了、这台机真没设过——拿筛完的条数说「没设过」是假读数 -->
      <div v-else-if="!shown.length && q.trim()" class="grid min-h-[calc(100vh-220px)] place-items-center text-center">
        <p class="text-sm text-ink-3">没有符合条件的创作委托</p>
      </div>
      <!-- 真没设过：整屏居中的一组（图标 + 一句空态 + 一颗主 CTA），不跟卡片网格混排 -->
      <div v-else-if="!shown.length && !loading && !error" class="grid min-h-[calc(100vh-220px)] place-items-center">
        <div class="flex flex-col items-center gap-4 text-center">
          <span class="grid h-14 w-14 place-items-center rounded-2xl bg-surface-2 text-ink-2 ring-1 ring-line">
            <IconClapperboard :size="28" />
          </span>
          <p class="text-sm text-ink-3">暂无创作委托</p>
          <button type="button" class="btn btn-primary flex items-center gap-1.5" @click="openNew">
            <IconPlus :size="15" />新建创作委托
          </button>
        </div>
      </div>
      <div v-else class="grid gap-4 lg:grid-cols-2">
        <article v-for="d in shown" :key="d.id" class="card flex cursor-pointer flex-col gap-3 p-4" @click="open = d.id">
          <div class="flex items-start gap-2">
            <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-2">
              <component :is="ICON[d.icon] || IconClapperboard" :size="18" />
            </span>
            <h3 class="min-w-0 flex-1 truncate text-sm font-medium">{{ d.name }}</h3>
            <span class="chip" :class="pillOf(d).cls">{{ pillOf(d).text }}</span>
            <div class="flex items-center gap-1">
              <button
                v-if="runningOf(d.id)"
                class="btn-ghost !px-1.5" title="停止" aria-label="停止"
                :disabled="busy === d.id"
                @click.stop="act(d.id, () => stop(d.id))"
              ><IconSquare :size="13" /></button>
              <button
                v-else
                class="btn-ghost !px-1.5" title="立即运行" aria-label="立即运行"
                :disabled="busy === d.id"
                @click.stop="act(d.id, () => runNow(d.id))"
              ><IconPlay :size="13" /></button>
              <button
                class="btn-ghost !px-1.5" :title="d.enabled ? '停用' : '启用'" :aria-label="d.enabled ? '停用' : '启用'"
                :disabled="busy === d.id"
                @click.stop="act(d.id, () => toggle(d.id, !d.enabled))"
              ><IconPower :size="13" /></button>
              <button
                class="btn-ghost !px-1.5" title="编辑创作委托" aria-label="编辑创作委托"
                @click.stop="openEdit(d)"
              ><IconPencil :size="13" /></button>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
            <span>{{ d.brand }} · {{ d.form === 'video' ? '视频' : '图文' }}</span>
            <span>{{ scheduleOf(d) }}</span>
            <span class="flex items-center gap-1">
              <i v-for="n in 7" :key="n" class="week-dot" :class="[dotOf(d, n), { 'is-today': n === todayDow() }]" />
            </span>
          </div>

          <div class="flex items-center gap-2">
            <span v-for="a in avatarsOf(d)" :key="a.id" class="shrink-0">
              <AccountAvatar :src="avatarOf(a)" :platform="a.platform" :size="18" />
            </span>
            <span v-if="moreOf(d)" class="text-xs text-ink-3">+{{ moreOf(d) }}</span>
            <span class="ml-auto text-xs text-ink-3">本周 {{ weekCount(d) }} 集</span>
            <span class="text-xs text-ink-3">{{ lastText(d) }}</span>
          </div>
        </article>
        <button
          v-if="shown.length"
          class="flex min-h-[112px] flex-col items-center justify-center gap-1.5 rounded-bento border border-dashed border-line text-ink-3 transition-colors hover:border-line-strong hover:text-ink-2"
          @click="openNew"
        >
          <IconPlus :size="22" />
          <span class="text-xs">新建创作委托</span>
        </button>
      </div>
    </div>

    <!-- 新建与编辑共用这一只弹层：判定权在服务端，界面上只把它的原话摆回人眼前 -->
    <div v-if="modal" v-dialog="modalTitle" class="modal modal--center" @click.self="closeModal()">
      <div class="card modal-card max-w-2xl !p-0 overflow-hidden">
        <div class="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
          <h2 class="min-w-0 flex-1 truncate text-[17px] font-semibold text-ink">{{ modalTitle }}</h2>
          <button type="button" class="btn shrink-0 !px-2 !py-1" aria-label="关闭（Esc）" title="关闭（Esc）" @click="closeModal()">
            <IconX :size="15" />
          </button>
        </div>

        <div class="modal-body flex flex-col gap-4 p-5">
          <label class="text-sm font-medium text-ink-2">
            名字
            <input v-model="draft.name" maxlength="24" class="input mt-1 w-full" />
          </label>

          <div class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-ink-2">图标</span>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="(c, key) in ICON"
                :key="key"
                type="button"
                class="grid h-8 w-8 place-items-center rounded-lg bg-surface-2 text-ink-2"
                :class="{ 'is-selected': draft.icon === key }"
                :title="ICON_LABEL[key]" :aria-label="ICON_LABEL[key]" :aria-pressed="draft.icon === key"
                @click="draft.icon = key"
              ><component :is="c" :size="18" /></button>
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-ink-2">品牌</span>
            <div class="flex items-center gap-2">
              <select v-model="draft.brand" class="input flex-1" aria-label="品牌" :disabled="!productProfiles.length">
                <option v-for="p in productProfiles" :key="p.name" :value="p.name">{{ p.name }}</option>
              </select>
              <button v-if="!productProfiles.length" type="button" class="btn-ghost shrink-0" @click="emit('go', 'products')">去品牌页</button>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <button type="button" class="seg" :class="{ 'is-selected': draft.form === 'image' }" :aria-pressed="draft.form === 'image'" @click="pickForm('image')">图文</button>
            <button type="button" class="seg" :class="{ 'is-selected': draft.form === 'video' }" :aria-pressed="draft.form === 'video'" @click="pickForm('video')">视频</button>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span class="text-sm font-medium text-ink-2">时间</span>
            <div v-for="(t, i) in draft.at" :key="i" class="flex items-center gap-1">
              <input :value="t" type="time" class="input" aria-label="运行时间" @input="atTime(i, ($event.target as HTMLInputElement).value)" />
              <button v-if="draft.at.length > 1" type="button" class="btn-ghost !px-1.5" title="移除该时间" aria-label="移除该时间" @click="dropTime(i)"><IconX :size="13" /></button>
            </div>
            <button v-if="draft.at.length < 4" type="button" class="btn-ghost !px-1.5" title="添加时间" aria-label="添加时间" @click="addTime()"><IconPlus :size="13" /></button>
          </div>

          <div class="flex items-center gap-1.5">
            <button
              v-for="(l, i) in DOW_LABEL" :key="l" type="button" class="chip"
              :class="{ 'is-selected': draft.days.includes(i + 1) }" :aria-pressed="draft.days.includes(i + 1)"
              @click="toggleDay(i + 1)"
            >{{ l }}</button>
          </div>

          <div class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-ink-2">发布账号</span>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="a in accounts" :key="a.id" type="button" class="chip"
                :class="{ 'is-selected': draft.accounts.includes(a.id) }" :aria-pressed="draft.accounts.includes(a.id)"
                @click="toggleAccount(a.id)"
              >
                <AccountAvatar :src="avatarOf(a)" :platform="a.platform" :size="18" />{{ a.nickname || a.platform }}
              </button>
            </div>
          </div>

          <label class="text-sm font-medium text-ink-2">
            创作说明
            <textarea v-model="draft.brief" rows="3" class="input mt-1 w-full" placeholder="一行一条" />
          </label>

          <div v-if="draft.form === 'image'" class="grid gap-3 sm:grid-cols-3">
            <label class="text-sm font-medium text-ink-2">
              版式
              <select v-model="draft.layout" class="input mt-1 w-full">
                <option value="">创作时自定</option>
                <option v-for="l in layoutOptions" :key="l.layout" :value="l.layout">{{ l.label }}</option>
              </select>
            </label>
            <label class="text-sm font-medium text-ink-2">
              主题
              <select v-model="draft.theme" class="input mt-1 w-full">
                <option value="">默认</option>
                <option v-for="t in themeOptions" :key="t.key" :value="t.key">{{ t.label }}</option>
              </select>
            </label>
            <label class="text-sm font-medium text-ink-2">
              页数
              <input v-model.number="draft.pages" type="number" min="1" max="12" class="input mt-1 w-full" />
            </label>
          </div>

          <div class="grid gap-3 sm:grid-cols-3">
            <label class="text-sm font-medium text-ink-2">
              保留下限（条）
              <input v-model.number="draft.minLeft" type="number" min="0" max="50" class="input mt-1 w-full" />
            </label>
            <label class="text-sm font-medium text-ink-2">
              补充数量（条）
              <input v-model.number="draft.fillCount" type="number" min="1" max="10" class="input mt-1 w-full" />
            </label>
            <label class="text-sm font-medium text-ink-2">
              单集上限（分钟）
              <input v-model.number="draft.limitMinutes" type="number" min="15" max="120" class="input mt-1 w-full" />
            </label>
          </div>

          <label class="text-sm font-medium text-ink-2">
            关键词
            <input v-model="draft.keywords" class="input mt-1 w-full" placeholder="顿号或空格分开" />
          </label>

          <p v-if="err" class="truncate text-[13px] text-red-600" :title="err">{{ err }}</p>

          <footer class="flex items-center gap-2">
            <button type="button" class="btn btn-primary flex items-center gap-1.5" :disabled="saving" @click="submit">
              <IconLoaderCircle v-if="saving" :size="15" class="shrink-0 animate-spin" />
              {{ saving ? '保存中…' : '保存' }}
            </button>
            <button type="button" class="btn-ghost" @click="closeModal()">取消</button>
            <button v-if="draft.id" type="button" class="btn-ghost ml-auto flex items-center gap-1.5 !px-2.5 !py-1" @click="askRemove(draft)">
              <IconTrash2 :size="13" />删掉这条
            </button>
          </footer>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.week-dot {
  width: 6px; height: 6px; border-radius: 9999px;
  background: var(--app-tone-idle);
}
.week-dot.is-published { background: var(--app-tone-published); }
.week-dot.is-waiting { background: var(--app-tone-ready); }
.week-dot.is-running { background: var(--app-tone-creating); }
.week-dot.is-rendering { background: var(--app-tone-publishing); }
/* 失败是唯一要人看一眼的异常，用实心红，不用淡色 tone */
.week-dot.is-failed { background: var(--app-danger-text); }
/* 今天那一格只加一圈描边，不换色：颜色说的是结局，描边说的是「就是今天」 */
.week-dot.is-today { box-shadow: 0 0 0 1.5px color-mix(in oklab, var(--app-ink-3) 45%, transparent); }

/* 接力轨：一段一格，格内只有名字与一行读数；底色画在这里，勾/叉是格内的 Lucide 图标。
   在跑那一格不换色，animate-pulse 挂在模板的类绑定上（本仓没有 pulse 这个 @keyframes，别手写 animation）。 */
.rail-cell {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  border-radius: var(--app-radius-md);
  background: var(--app-surface-2);
  padding: 8px 20px 8px 10px;
}
.rail-cell[data-state="ok"] { background: var(--app-tone-published); }
.rail-cell[data-state="fail"] { background: var(--app-tone-failed); }
/* 发布格等人：空心描边，机器没跑过它就不该有任何底色 */
.rail-cell[data-state="todo"] { background: transparent; box-shadow: inset 0 0 0 1px var(--app-line-strong); }
/* 勾与叉是格子里的图形，一律 Lucide（全站图标一套），只在这里摆位置与上色 */
.rail-mark { position: absolute; right: 6px; top: 7px; }
.rail-cell[data-state="ok"] .rail-mark { color: var(--app-success-text); }
.rail-cell[data-state="fail"] .rail-mark { color: var(--app-danger-text); }
.rail-label { font-size: 12px; }
.rail-note {
  color: var(--app-ink-3);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
</style>
