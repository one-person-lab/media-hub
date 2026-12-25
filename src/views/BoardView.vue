<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  accounts, articles, TODAY,
  dailySeries, DATA_AS_OF, lastSyncAt, shiftDay,
  ALL_SCOPES, liveBuckets, platformLabel, scopeBuckets, scopedStat, followersTotal,
  dailyByPlatform,
  laneState, laneOfArticle, versionKeyOf, accountById, accountLabel,
  accountGroups, bucketLabel, groupOf,
  holdSelfWrite, startPushQueue, fetchPushJob, stopRunningJob, gotoStudio, loginVerdict, hasPushBridge,
  type Article, type DailyMetric, type LaneState, type PushJob,
} from '../data/store'
import { classify, labelOf, nextOf } from '../../scripts/error-catalog.mjs'
import PageHeader from '../components/PageHeader.vue'
import SyncButton from '../components/SyncButton.vue'
import BatchPopover, { type BatchRow } from '../components/BatchPopover.vue'
import CountUp from '../components/CountUp.vue'
import BentoDelta from '../components/BentoDelta.vue'
import BentoHeatmap from '../components/BentoHeatmap.vue'
import BentoSparkline from '../components/BentoSparkline.vue'
import FilterSelect from '../components/FilterSelect.vue'
import { ArrowRight as IconArrowRight, Bot as IconBot, CalendarClock as IconCalendarClock, ChevronRight as IconChevronRight, FilePenLine as IconFilePenLine, KeyRound as IconKeyRound, LoaderCircle as IconLoaderCircle, Send as IconSend, Sparkles as IconSparkles } from 'lucide-vue-next'
import { useToast } from '../lib/useToast'
import { openAccountBackend } from '../lib/openBackend'



const emit = defineEmits<{ (e: 'go', view: string): void }>()
const { t } = useI18n()

const DAY = 86_400_000

const mmdd = (d: string) => `${d.slice(5, 7)}-${d.slice(8, 10)}`
const dayDiff = (d: string) => Math.round((Date.parse(`${TODAY}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / DAY)
const WEEK_KEYS = ['0','1','2','3','4','5','6']
function prettyDay(d: string) {
  const n = dayDiff(d)
  const aliasKey = n === 0 ? 'today' : n === 1 ? 'yesterday' : n === -1 ? 'tomorrow' : n === -2 ? 'dayAfter' : ''
  const alias = aliasKey ? t(`board.${aliasKey}`) : ''
  const wk = WEEK_KEYS[new Date(`${d}T00:00:00Z`).getUTCDay()]
  return {
    label: alias ? `${alias} ${mmdd(d)}` : mmdd(d),
    week: wk ? t(`board.week.${wk}`) : '',
  }
}



const selectedGroup = ref('')
const selectedAccount = ref('')
const groupOptions = computed(() => [
  { value: '', label: t('board.allGroups') },
  ...accountGroups.map(({ id, name }) => ({ value: id, label: name })),
])
const accountOptions = computed(() => {
  const group = selectedGroup.value
  const list = group ? accounts.filter((account) => groupOf(account.id) === group) : accounts
  const keys = [...new Set(list.map((account) => account.key))]
  return [
    { value: '', label: t('board.allAccounts') },
    ...keys.map((key) => ({ value: key, label: bucketLabel(key), logo: platformLabel(key) })),
  ]
})
watch(accountOptions, (options) => {
  if (!options.some(({ value }) => value === selectedAccount.value)) selectedAccount.value = ''
})
const scope = computed(() => selectedAccount.value || (selectedGroup.value ? `g:${selectedGroup.value}` : ALL_SCOPES))
const refreshAccounts = computed(() => {
  if (!selectedGroup.value && !selectedAccount.value) return 'all'
  return accounts.filter((account) => inScope(account.id)).map((account) => account.key)
})
const buckets = computed(() => scopeBuckets(scope.value))


const isBlankWorkspace = computed(() => accounts.length === 0 && articles.length === 0)

const scopeHasDaily = computed(() =>
  scope.value === ALL_SCOPES || buckets.value.some((k) => Object.keys(dailyByPlatform[k] ?? {}).length > 0),
)

const metricName = computed(() => {
  const labels = new Set(buckets.value.map((k) => platformLabel(k)))
  return labels.size === 1 && labels.has('公众号') ? t('board.metric.read') : t('board.metric.play')
})
const noDailyTip = computed(() => t('board.noDailyTip'))

const DAY_COUNT = 7


function statOf(metric: DailyMetric) {
  const keys = scope.value === ALL_SCOPES ? liveBuckets(metric, DAY_COUNT) : buckets.value
  return scopedStat(metric, DAY_COUNT, keys)
}


function big(n: number | null) {
  if (n == null) return null
  return Math.abs(n) >= 10000 ? { v: n / 10000, digits: 1, unit: '万' } : { v: n, digits: 0, unit: '' }
}

const fansTotal = computed(() => followersTotal(buckets.value))
const fansBig = computed(() => big(fansTotal.value))

const FANS_FROM = shiftDay(DATA_AS_OF, -29)
const fansSeries = computed(() => dailySeries('new_followers', buckets.value))
const fansPoints = computed(() =>
  fansSeries.value
    .filter((r) => r.date >= FANS_FROM && r.date <= DATA_AS_OF && r.total != null)
    .map((r) => ({ label: mmdd(r.date), value: r.total as number })),
)

const fansLast = computed(
  () => fansSeries.value.find((r) => r.date === DATA_AS_OF)?.total ?? null,
)

const waveLabels = computed(() => {
  const out: string[] = []
  for (let i = DAY_COUNT - 1; i >= 0; i--) {
    out.push(t(`board.week.${WEEK_KEYS[new Date(`${shiftDay(DATA_AS_OF, -i)}T00:00:00Z`).getUTCDay()]}`))
  }
  return out
})

const views = computed(() => statOf('views'))
const viewsBig = computed(() => big(views.value.cur))
const viewsPoints = computed(() =>
  views.value.curDays.map((v, i) => ({ label: waveLabels.value[i], value: v })),
)

const viewsDrawable = computed(() => views.value.curDays.filter((v) => v != null).length > 1)

const SIDE_METRICS: DailyMetric[] = ['likes', 'collects', 'comments', 'shares']
const SIDE_METRIC_LABEL: Record<DailyMetric, string> = {
  likes: 'likes', collects: 'collects', comments: 'comments', shares: 'shares',
} as Record<DailyMetric, string>
const sideMetrics = computed(() =>
  SIDE_METRICS.map((key) => {
    const name = t(`board.metric.${SIDE_METRIC_LABEL[key]}`)
    const s = statOf(key)
    return { name, value: big(s.cur), pct: s.pct }
  }),
)



interface Row {
  key: string
  
  account: string
  platform: string
  label: string
  title: string
  line: string
  state: LaneState
  pushedAt: string
  date: string
  
  backend: string
  pushable: boolean
  article: Article
}


function toRow(a: Article): Row {
  const lane = laneOfArticle(a)
  return {
    key: versionKeyOf(a),
    account: a.account,
    platform: lane.platform,
    label: lane.label,
    title: a.title,
    line: (a.copy || '').split('\n').map((s) => s.trim()).find((s) => s && !s.startsWith('#')) || '',
    state: laneState(lane),
    pushedAt: a.draftPushed[a.account] || '',
    date: a.date || '',
    backend: accountById(a.account)?.backend || '',
    pushable: hasPushBridge(a.account),
    article: a,
  }
}

function inScope(account: string) {
  if (selectedGroup.value && groupOf(account) !== selectedGroup.value) return false
  return !selectedAccount.value || (accountById(account)?.key ?? account) === selectedAccount.value
}


const rows = computed<Row[]>(() => {
  const trackFrom = shiftDay(TODAY, -7)
  return articles.filter((a) => {
    if (!a.date || !inScope(a.account)) return false
    const state = laneState(laneOfArticle(a))
    return state === 'drafted'
      || (state === 'pending' && a.status === 'ready')
      || (state === 'published' && a.date >= trackFrom)
  }).map(toRow)
})

const pendingRows = computed(() => rows.value.filter((r) => r.state === 'pending'))
const draftedRows = computed(() => rows.value.filter((r) => r.state === 'drafted'))
const upcoming = computed(() =>
  rows.value.filter((r) => r.date > TODAY).sort((a, b) => a.date.localeCompare(b.date)))


const gates = computed(() => [
  {
    id: 'pending', name: t('board.gates.pending'), count: pendingRows.value.length,
    icon: IconFilePenLine,
    act: pendingRows.value.length ? t('board.gateAct.saveDraft') : null,
    target: 'studio-image',
  },
  {
    id: 'drafted', name: t('board.gates.drafted'), count: draftedRows.value.length,
    icon: IconSend,
    act: draftedRows.value.length ? t('board.gateAct.publish') : null,
    target: 'studio-image',
  },
  {
    id: 'upcoming', name: t('board.gates.upcoming'), count: upcoming.value.length,
    icon: IconCalendarClock,
    act: upcoming.value.length ? t('board.gateAct.schedule') : null,
    target: 'calendar',
  },
])



interface Batch {
  id: string
  title: string
  
  el: HTMLElement
}

const batch = ref<Batch | null>(null)
const openId = computed(() => batch.value?.id ?? null)
watch([selectedGroup, selectedAccount], () => { batch.value = null })

function toggle(id: string, title: string, el: HTMLElement) {
  if (batch.value?.id === id) {
    batch.value = null
    return
  }
  batch.value = { id, title, el }
}
const batchRows = computed<Row[]>(() => {
  const k = openId.value
  if (!k) return []
  if (k === 'pending') return pendingRows.value
  if (k === 'drafted') return draftedRows.value
  if (k === 'upcoming') return upcoming.value
  return articles.filter((a) => a.date === k && inScope(a.account)).map(toRow)
})


function openRow(r: BatchRow) {
  batch.value = null
  gotoStudio(r.key)
}
function actRow(r: BatchRow) {
  const row = batchRows.value.find((x) => x.key === r.key && x.account === r.account)
  if (!row) return
  if (row.state === 'pending') return pushVersions([row])
  if (row.state === 'drafted') {
    if (row.backend || row.account) void openAccountBackend(row.account, row.backend)
    return
  }
  batch.value = null
  emit('go', 'analytics')
}



const HEAT_DAYS = 140

const heatDays = computed(() => {
  const byDate = new Map<string, number>()
  for (const a of articles) {
    if (a.status === 'published' && a.date && inScope(a.account)) byDate.set(a.date, (byDate.get(a.date) ?? 0) + 1)
  }
  return Array.from({ length: HEAT_DAYS }, (_, i) => {
    const date = shiftDay(TODAY, -(HEAT_DAYS - 1 - i))
    return { date, value: byDate.get(date) ?? 0 }
  })
})
const heatTotal = computed(() => heatDays.value.reduce((sum, d) => sum + d.value, 0))



const job = ref<PushJob | null>(null)
const { toast } = useToast()
let poll: ReturnType<typeof setInterval> | null = null
let clock = 0
const nowTick = ref(Date.now())

const pushRunning = computed(() => !!job.value?.running)
const runningStep = computed(() => job.value?.steps.find((s) => s.state === 'running') || null)
const pushElapsed = computed(() => {
  const s = runningStep.value
  return s?.startedAt ? Math.round((nowTick.value - s.startedAt) / 1000) : 0
})
const napping = computed(() => {
  const until = job.value?.napUntil || 0
  return until > nowTick.value ? Math.ceil((until - nowTick.value) / 1000) : 0
})

function stopTimers() {
  if (poll) clearInterval(poll)
  poll = null
  if (clock) clearInterval(clock)
  clock = 0
}


async function syncJob() {
  const j = await fetchPushJob()
  if (!j) return
  job.value = j
  if (j.running) startWatch()
}

function startWatch() {
  holdSelfWrite() 
  if (!clock) clock = window.setInterval(() => (nowTick.value = Date.now()), 1000)
  if (poll) return
  poll = setInterval(async () => {
    const j = await fetchPushJob()
    if (!j) return
    job.value = j
    if (!j.running) {
      stopTimers()
      reportDone(j)
    }
  }, 2000)
}


function reportDone(j: PushJob) {
  const ok = j.steps.filter((s) => s.state === 'done')
  const bad = j.steps.filter((s) => s.state === 'fail')
  const left = j.steps.filter((s) => s.state === 'skipped')
  if (!bad.length && !left.length) return
  const parts: string[] = []
  if (bad.length) {
    let line = bad.map((s) => {
      const code = s.code || classify(s.error) || ''
      return `${accountLabel(s.platform)}${labelOf(code) || t('board.saveFail')}`
    }).join('、')
    const actions = [...new Set(bad.map((s) => s.action || nextOf(s.code || classify(s.error) || '') || '').filter(Boolean))]
    if (actions[0]) line += `，${actions[0]}`
    parts.push(line)
  }
  if (ok.length) parts.push(t('board.pushDoneOthers', { n: ok.length }))
  if (j.stopped && left.length) parts.push(t('board.pushStopped', { n: left.length }))
  else if (j.aborted && left.length) parts.push(t('board.pushAborted', { n: left.length }))
  toast(parts.join(' · '), 'fail')
}

async function pushVersions(list: Row[]) {
  if (!list.length || pushRunning.value) return
  
  const dead = list.filter((r) => loginVerdict(r.account).level === 'blocked')
  const vs = list.filter((r) => !dead.includes(r))
  if (dead.length) {
    toast(t('board.pushAuthFail', { accounts: dead.map((r) => accountLabel(r.account)).join('、') }), 'fail')
    if (!vs.length) return
  }
  
  const o = await startPushQueue(
    vs.map((r) => ({ rel: `content/${r.article.file}`, platform: r.account })),
    '',
  )
  if (o.job) job.value = o.job
  if (!o.ok) {
    toast(o.error || t('board.pushFail'), 'fail')
    if (o.job?.running) startWatch()
    return
  }
  startWatch()
}

const stoppingPush = ref(false)
async function stopPush() {
  if (stoppingPush.value) return
  stoppingPush.value = true
  try {
    const r = await stopRunningJob('push')
    if (!r.ok) toast(r.error || t('board.pushStopped', { n: 0 }), 'fail')
    await syncJob()
  } finally {
    stoppingPush.value = false
  }
}

onMounted(syncJob)
onBeforeUnmount(stopTimers)



function toggleDay(date: string, cell: HTMLElement) {
  const d = prettyDay(date)
  toggle(date, `${d.label} ${d.week}`, cell)
}
</script>

<template>
  
  <div class="flex flex-col gap-5">
    <PageHeader :title="t('board.title')" />

    <div class="flex flex-wrap items-center gap-2">
      <FilterSelect v-if="groupOptions.length > 1" class="max-w-36" v-model="selectedGroup" :label="t('board.groupLabel')"
        :placeholder="t('board.allGroups')" :options="groupOptions" />
      <FilterSelect class="max-w-44" v-model="selectedAccount" :label="t('board.accountLabel')"
        :placeholder="t('board.allAccounts')" :options="accountOptions" />
      <SyncButton task="collect" quiet compact :run-label="t('board.refreshData')" :at="lastSyncAt" :data-as-of="DATA_AS_OF"
        :refresh-accounts="refreshAccounts" />
    </div>

    
    <div v-if="pushRunning || napping" class="bento flex flex-wrap items-center gap-3 !py-3">
      <IconLoaderCircle :size="15" class="animate-spin shrink-0" />
      <span class="min-w-0 flex-1 text-sm font-medium text-ink">
        <template v-if="runningStep">{{ t('board.pushRunning', { platform: runningStep.platform, n: pushElapsed }) }}</template>
        <template v-else-if="napping">{{ t('board.pushNapping', { n: napping }) }}</template>
        <template v-else>{{ t('board.pushQueued') }}</template>
      </span>
      <span class="shrink-0 text-sm tabular-nums text-ink-2" style="font-family: var(--font-metric)">
        {{ job?.steps.filter((s) => s.state === 'done').length || 0 }}/{{ job?.steps.length || 0 }}
      </span>
      <button type="button" class="btn shrink-0 !px-2.5 !py-1 text-xs" :disabled="stoppingPush" @click="stopPush">
        {{ stoppingPush ? t('studio.ui.stopping') : t('studio.ui.stopSave') }}
      </button>
    </div>

    <section v-if="isBlankWorkspace" class="bento flex flex-col gap-3.5 bento-enter" style="--i: 0">
      <h2 class="text-section text-ink">{{ t('board.quickstart.title') }}</h2>
      <div class="grid gap-3 md:grid-cols-3">
        <button
          type="button"
          class="group flex items-center gap-3 rounded-inset border border-line bg-surface-2/40 px-4 py-3.5 text-left transition-all hover:border-accent/40 hover:bg-surface-2"
          @click="emit('go', 'accounts')"
        >
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <IconKeyRound :size="18" />
          </span>
          <span class="min-w-0 flex-1 text-sm font-medium text-ink">{{ t('board.quickstart.addAccount') }}</span>
          <span class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent">
            {{ t('board.quickstart.addAccountAction') }}
            <IconArrowRight :size="13" class="transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>
        <button
          type="button"
          class="group flex items-center gap-3 rounded-inset border border-line bg-surface-2/40 px-4 py-3.5 text-left transition-all hover:border-accent/40 hover:bg-surface-2"
          @click="emit('go', 'chat')"
        >
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <IconSparkles :size="18" />
          </span>
          <span class="min-w-0 flex-1 text-sm font-medium text-ink">{{ t('board.quickstart.firstPost') }}</span>
          <span class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent">
            {{ t('board.quickstart.firstPostAction') }}
            <IconArrowRight :size="13" class="transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>
        <button
          type="button"
          class="group flex items-center gap-3 rounded-inset border border-line bg-surface-2/40 px-4 py-3.5 text-left transition-all hover:border-accent/40 hover:bg-surface-2"
          @click="emit('go', 'delegation')"
        >
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <IconBot :size="18" />
          </span>
          <span class="min-w-0 flex-1 text-sm font-medium text-ink">{{ t('board.quickstart.delegation') }}</span>
          <span class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent">
            {{ t('board.quickstart.delegationAction') }}
            <IconArrowRight :size="13" class="transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>
      </div>
    </section>

    <div class="grid grid-cols-12 gap-4">
      
      <section class="bento col-span-12 flex flex-col gap-3 xl:col-span-5 bento-enter" style="--i: 0" :aria-label="t('board.fansTitle')">
        <div class="flex items-baseline gap-3">
          <span class="text-aux text-ink-3">{{ t('board.fansTitle') }}</span>
          <span class="ml-auto text-aux text-ink-3">{{ t('board.fansNet30') }}</span>
        </div>
        <div class="flex items-baseline gap-2.5 text-hero text-ink">
          <template v-if="fansBig">
            <CountUp :value="fansBig.v" :digits="fansBig.digits" />
            <span v-if="fansBig.unit" class="text-metric-sm text-ink-2">{{ fansBig.unit }}</span>
          </template>
          <span v-else class="text-metric-sm text-ink-3">—</span>
          <BentoDelta v-if="fansLast != null" :diff="fansLast" class="text-sm" />
        </div>
        <BentoSparkline v-if="fansPoints.length > 1" :points="fansPoints" :series="t('board.sparkFans')" zero-base :min-h="140" />
        <div
          v-else
          class="bento-inset flex min-h-[132px] items-center px-4 text-aux text-ink-3"
          :title="scopeHasDaily ? undefined : noDailyTip"
        >
          {{ scopeHasDaily ? t('board.fansEmpty30') : t('board.fansEmpty') }}
        </div>
      </section>

      
      <section class="bento col-span-12 flex flex-col gap-3 xl:col-span-7 bento-enter" style="--i: 1" :aria-label="t('board.metricWeek', { metric: metricName })">
        <div class="flex items-baseline gap-3">
          <span class="text-aux text-ink-3">{{ t('board.metricWeek', { metric: metricName }) }}</span>
          <span v-if="viewsDrawable" class="ml-auto flex items-center gap-3 text-aux text-ink-3">
            <span class="inline-flex items-center gap-1.5">
              <i class="h-0.5 w-3.5 rounded-sm" style="background: var(--app-chart-1)" />{{ t('board.thisWeek') }}
            </span>
            <span class="inline-flex items-center gap-1.5">
              <i class="h-0.5 w-3.5 rounded-sm opacity-30" style="background: var(--app-chart-1)" />{{ t('board.lastWeek') }}
            </span>
          </span>
        </div>
        <div class="flex items-baseline gap-2.5 text-hero text-ink">
          <template v-if="viewsBig">
            <CountUp :value="viewsBig.v" :digits="viewsBig.digits" />
            <span v-if="viewsBig.unit" class="text-metric-sm text-ink-2">{{ viewsBig.unit }}</span>
          </template>
          <span v-else class="text-metric-sm text-ink-3">—</span>
          <BentoDelta :pct="views.pct" :diff="views.diff" class="text-sm" />
        </div>
        <BentoSparkline
          v-if="viewsDrawable"
          :points="viewsPoints"
          :compare="views.prevDays"
          :series="metricName"
          zero-base
          x-labels
          :min-h="132"
        />
        <div
          v-else
          class="bento-inset flex min-h-[132px] items-center px-4 text-aux text-ink-3"
          :title="scopeHasDaily ? undefined : noDailyTip"
        >
          {{ scopeHasDaily ? t('board.metricEmpty7', { metric: metricName }) : t('board.metricEmpty', { metric: metricName }) }}
        </div>
        <div class="flex flex-wrap gap-x-8 gap-y-2">
          <div v-for="m in sideMetrics" :key="m.name" class="min-w-0">
            <div class="text-aux text-ink-3">{{ m.name }}</div>
            <div class="mt-1 text-metric-sm tabular-nums text-ink">
              <template v-if="m.value">
                <CountUp :value="m.value.v" :digits="m.value.digits" /><span>{{ m.value.unit }}</span>
              </template>
              <span v-else class="text-ink-3">—</span>
              <BentoDelta :pct="m.pct" class="ml-1.5 align-[2px] text-sm" />
            </div>
          </div>
        </div>
      </section>

      
      <section class="bento col-span-12 flex flex-col gap-3 xl:col-span-5 bento-enter" style="--i: 2" :aria-label="t('board.pendingTitle')">
        <span class="text-section text-ink">{{ t('board.pendingTitle') }}</span>
        <div class="flex min-h-0 flex-1 flex-col divide-y divide-line/70">
          <div
            v-for="g in gates"
            :key="g.id"
            class="flex flex-1 items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-surface-2/50"
            :class="openId === g.id ? 'bg-surface-2/70' : ''"
          >
            <button
              class="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none"
              :title="openId === g.id ? t('board.collapse') : t('board.viewDetail')"
              @click="toggle(g.id, g.name, $event.currentTarget as HTMLElement)"
            >
              <component :is="g.icon" :size="15" class="shrink-0" :class="g.count ? 'text-ink-2' : 'text-ink-3/60'" />
              <span class="truncate text-sm font-medium" :class="g.count ? 'text-ink' : 'text-ink-3'">{{ g.name }}</span>
              <span class="ml-auto w-14 text-right text-hero-sm tabular-nums" :class="g.count ? 'text-ink' : 'text-ink-3'">{{ g.count ?? 0 }}</span>
            </button>

            <div class="flex w-20 shrink-0 items-center justify-end">
              <button
                v-if="g.act"
                type="button"
                class="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
                @click="emit('go', g.target)"
              >
                {{ g.act }}
                <IconChevronRight :size="13" class="shrink-0 text-ink-3" />
              </button>
            </div>
          </div>
        </div>
      </section>

      
      <section class="bento col-span-12 flex flex-col gap-3 xl:col-span-7 bento-enter" style="--i: 3" :aria-label="t('board.paceTitle')">
        <div class="flex flex-wrap items-center gap-3">
          <span class="text-section text-ink">{{ t('board.paceTitle') }}</span>
          <span class="text-aux tabular-nums text-ink-3">近 20 周发布 {{ heatTotal }} 篇</span>
          <span class="ml-auto inline-flex items-center gap-1 text-[11px] text-ink-3" aria-hidden="true">
            <span>少</span>
            <i
              v-for="(lv, idx) in [0, 26, 46, 70, 100]"
              :key="idx"
              class="inline-block size-2.5 rounded-[2px]"
              :style="{ background: lv === 0 ? 'color-mix(in srgb, var(--app-ink-3) 26%, var(--app-surface))' : `color-mix(in srgb, var(--app-chart-2) ${lv}%, var(--app-surface))` }"
            />
            <span>多</span>
          </span>
        </div>
        <BentoHeatmap
          class="min-h-0 flex-1 py-1"
          :days="heatDays"
          :today="TODAY"
          :selected="openId"
          @select="toggleDay"
        />
      </section>
    </div>

    
    <BatchPopover
      v-if="batch"
      :title="batch.title"
      :rows="batchRows"
      :anchor="batch.el"
      :busy="pushRunning"
      @close="batch = null"
      @open="openRow"
      @act="actRow"
    />
  </div>
</template>
