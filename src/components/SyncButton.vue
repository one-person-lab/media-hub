<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { accounts, accountGroups, accountsInGroup, runReading, isRemote, capabilitiesReady, stopRunningJob, SYNC_TASK_LABEL, type CollectTask, type RunSurfaceState } from '../data/store'
import { useToast } from '../lib/useToast'
import { failLine } from '../../scripts/error-catalog.mjs'
import ClientOnly from './ClientOnly.vue'
import PlatformLogo from './PlatformLogo.vue'
import SelectMenu from './SelectMenu.vue'
import { Check as IconCheck, ChevronDown as IconChevronDown, RefreshCw as IconRefreshCw, Square as IconSquare, X as IconX } from 'lucide-vue-next'


const props = defineProps<{
  task: CollectTask
  
  at?: string | null
  
  quiet?: boolean
  
  compact?: boolean
  
  refreshAccounts?: string[] | 'all'
  
  dataAsOf?: string | null
  
  disabled?: boolean
  
  runLabel?: string
}>()


const emit = defineEmits<{ (e: 'busy', on: boolean): void }>()

const { t } = useI18n()
const { toast } = useToast()

const PLAT_CN: Record<string, string> = { xiaohongshu: '小红书', douyin: '抖音', mp: '公众号', kuaishou: '快手', sph: '视频号' }
const verb = computed(() =>
  props.task === 'publish-check' ? t('sync.verbCheck') : props.task === 'favorites' ? t('sync.verbSync') : t('sync.verbCollect'),
)

const isFavoritesSource = (t: string) => props.task === 'favorites' && t === 'favorites-source'


const SCOPED_TASKS = new Set<CollectTask>(['collect', 'publish-check'])
const scope = ref<string>('all')
const scopeOpen = ref(false)
const scoped = computed(() => SCOPED_TASKS.has(props.task) && accounts.length > 0)
const scopeStorageKey = `sync-scope:${props.task}`
try { scope.value = localStorage.getItem(scopeStorageKey) || 'all' } catch {  }
watch(scope, (v) => { try { localStorage.setItem(scopeStorageKey, v) } catch {  } })

const scopeKeys = computed<string[]>(() => {
  if (!scoped.value || scope.value === 'all') return []
  if (scope.value.startsWith('g:')) return accountsInGroup(scope.value.slice(2)).map((a) => a.key)
  const a = accounts.find((x) => x.key === scope.value.slice(2))
  return a ? [a.key] : []
})
const scopeOptions = computed(() => [
  { value: 'all', label: t('sync.allAccounts') },
  ...accountGroups.map((g) => ({ value: `g:${g.id}`, label: g.name })),
  ...accounts.map((a) => ({ value: `a:${a.key}`, label: a.nickname ? `${a.platform}·${a.nickname}` : a.platform })),
])
const scopeLabel = computed(() => scopeOptions.value.find((o) => o.value === scope.value)?.label ?? t('sync.allAccounts'))

watch([accounts, accountGroups], () => {
  if (scope.value === 'all') return
  const ok = scope.value.startsWith('g:')
    ? accountGroups.some((g) => g.id === scope.value.slice(2))
    : accounts.some((a) => a.key === scope.value.slice(2))
  if (!ok) scope.value = 'all'
})

type Surface = RunSurfaceState | 'running' | 'blocked'
interface PlatResult { state: string; count?: number; note?: string; code?: string; action?: string }
type Current = { platform: string | null; phase: string; done?: number; total?: number; note?: string }
interface View {
  surface: Surface
  at: string | null
  gapDays: number | null
  platforms: Record<string, PlatResult>
  
  plan?: string[]
  
  current?: Current | null
  failed: string[]
  reason: string
  
  action: string
}

const p2 = (n: number) => String(n).padStart(2, '0')

const shortAt = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  if (Number.isNaN(d.getTime())) return ''
  const day = `${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
  return iso.length === 10 ? day : `${day} ${p2(d.getHours())}:${p2(d.getMinutes())}`
}
const clock = (sec: number) => `${Math.floor(sec / 60)}:${p2(Math.floor(sec) % 60)}`

interface Job {
  running: boolean
  task: string
  
  label?: string
  startedAt: number
  finishedAt?: number | null
  exitCode?: number | null
  stopped?: boolean
  
  stopping?: boolean
  error?: string
  
  code?: string
  action?: string
  
  limitMs?: number
  
  progress?: {
    platforms?: string[]
    current?: { platform: string | null; phase: string; done?: number; total?: number; note?: string } | null
    
    counts?: { added?: number; existing?: number; failed?: number; total?: number } | null
    updatedAt?: number
  } | null
  steps?: (PlatResult & { platform: string })[]
}
interface Plat extends PlatResult {
  key: string
  state: string
}
const job = ref<Job | null>(null)
const elapsed = ref(0)

const justDone = ref<View | null>(null)
let startedAt = 0

const live = computed(() => {
  const j = job.value
  if (!j?.running) return null
  const mine = j.task === props.task || isFavoritesSource(j.task)
  return {
    task: j.task,
    mine,
    other: SYNC_TASK_LABEL[j.task] ?? j.label ?? j.task,
    startedAt: j.startedAt, steps: j.steps ?? [], plan: j.progress?.platforms ?? [],
    current: j.progress?.current ?? null, limitMs: j.limitMs ?? 0, stopping: !!j.stopping,
    counts: j.progress?.counts ?? null,
  }
})

const actWord = computed(() => (live.value?.mine && isFavoritesSource(live.value.task) ? t('sync.verbDownload') : verb.value))


const isFav = computed(() => props.task === 'favorites')
const counts = computed(() => ({
  added: live.value?.counts?.added ?? 0,
  existing: live.value?.counts?.existing ?? 0,
  failed: live.value?.counts?.failed ?? 0,
  total: live.value?.counts?.total ?? 0,
}))
const processed = computed(() => counts.value.added + counts.value.existing + counts.value.failed)

const progressPct = computed(() => (counts.value.total > 0 ? Math.min(100, Math.round((processed.value / counts.value.total) * 100)) : 0))
const runPillText = computed(() => {
  const n = counts.value.added
  return n > 0 ? t('sync.runPillCount', { act: actWord.value, n }) : t('sync.runPill', { act: actWord.value })
})

const countTiles = computed(() => [
  { label: t('sync.tileAdded'), value: counts.value.added },
  { label: t('sync.tileExisting'), value: counts.value.existing },
  { label: t('sync.tileFailed'), value: counts.value.failed },
])

const clockPad = (sec: number) => `${p2(Math.floor(sec / 60))}:${p2(Math.floor(sec) % 60)}`

const view = computed<View>(() => {
  const l = live.value
  if (l) {
    const platforms = Object.fromEntries(l.steps.map((s) => [s.platform, s]))
    return {
      surface: l.mine ? 'running' : 'blocked',
      at: justDone.value?.at ?? props.at ?? null,
      gapDays: null,
      platforms,
      plan: l.plan,
      current: l.current,
      failed: l.steps.filter((s) => s.state === 'error').map((s) => s.platform),
      reason: '',
      action: '',
    }
  }
  if (justDone.value) return justDone.value
  const r = runReading(props.task, props.at)
  return { ...r, surface: r.state }
})

watch(() => view.value.surface === 'running', (on) => emit('busy', on))


const platLabel = (k: string) => {
  const cn = PLAT_CN[k]
  if (cn) return cn
  const a = accounts.find((x) => x.key === k)
  return a ? (a.nickname ? `${a.platform}·${a.nickname}` : a.platform) : k
}

const platName = (k: string) => PLAT_CN[k] || accounts.find((x) => x.key === k)?.platform || ''

const chipText = computed(() => {
  const v = view.value
  const act = actWord.value
  const vb = verb.value
  const at = shortAt(v.at)
  switch (v.surface) {
    case 'running': return live.value?.stopping
      ? t('sync.chipStopping', { time: clock(elapsed.value) })
      : limitText.value
        ? t('sync.chipRunningLimit', { act, time: clock(elapsed.value), limit: limitText.value })
        : t('sync.chipRunning', { act, time: clock(elapsed.value) })
    case 'blocked': {
      const other = live.value?.other ?? ''
      return live.value?.stopping
        ? t('sync.chipOtherStopping', { other, time: clock(elapsed.value) })
        : t('sync.chipOtherRunning', { other, time: clock(elapsed.value) })
    }
    case 'never': return t('sync.chipNever', { verb: vb })
    case 'stale': return t('sync.chipStale', { verb: vb, at, n: v.gapDays ?? 0 })
    case 'aged': return (v.gapDays ?? 0) >= 2
      ? t('sync.chipAgedGap', { verb: vb, at, n: v.gapDays })
      : t('sync.chipAgedToday', { verb: vb, at })
    case 'failed': return t('sync.chipFailed', { verb: vb })
    case 'partial': return t('sync.chipPartial', { verb: vb, n: v.failed.length })
    default: return t('sync.chipFresh', { verb: vb, at })
  }
})
const isBad = computed(() => view.value.surface === 'failed' || view.value.surface === 'partial')

const detailTip = computed(() => Object.entries(view.value.platforms)
  .map(([k, s]) => `${platLabel(k)} ${typeof s.count === 'number' ? s.count : ''}`.trim())
  .join(' · '))

const quietTitle = computed(() => {
  const head = isStop.value ? t('sync.stopWord') : (props.runLabel ?? t('sync.runNow', { verb: verb.value }))
  const why = isBad.value ? reasonLine.value : ''
  return why ? `${head} · ${why}` : `${head} · ${chipText.value}`
})

const chipTitle = computed(() => detailTip.value ? `${quietTitle.value} · ${detailTip.value}` : quietTitle.value)

const limitText = computed(() => {
  const ms = live.value?.limitMs ?? 0
  if (!ms || !live.value?.mine) return ''
  const min = Math.round(ms / 60_000)
  return min >= 60 ? t('sync.limitHours', { n: Math.round(min / 60) }) : t('sync.limitMinutes', { n: min })
})
const chipClass = computed(() => {
  switch (view.value.surface) {
    case 'stale': case 'failed': return 'status-failed'
    case 'partial': case 'aged': return 'status-creating'
    case 'running': return 'status-ready'
    case 'blocked': return 'opacity-60'
    case 'fresh': return 'status-published'
    default: return ''
  }
})


const isStop = computed(() => view.value.surface === 'running' || view.value.surface === 'blocked')

const stopTask = computed(() => live.value?.task ?? props.task)

const actionText = computed(() => {
  if (isStop.value) {
    if (live.value?.stopping) return t('sync.stopping')
    const target = live.value?.mine
      ? (isFavoritesSource(live.value.task) ? t('sync.verbDownload') : props.runLabel ?? verb.value)
      : live.value?.other ?? ''
    return t('sync.stopAct', { act: target })
  }
  if (props.refreshAccounts === undefined && view.value.surface === 'partial') return t('sync.retryFailed')
  if (props.refreshAccounts === undefined && view.value.surface === 'failed') return t('sync.retryVerb', { verb: verb.value })
  return props.runLabel ?? t('sync.runNow', { verb: verb.value })
})
const actionDisabled = computed(() => !!props.disabled || (!isStop.value && props.refreshAccounts?.length === 0))


const platList = computed<Plat[]>(() => {
  const v = view.value
  if (v.surface !== 'running') return []
  const keys = v.plan?.length ? v.plan : Object.keys(v.platforms)
  return keys.map((key) => {
    const done = v.platforms[key]
    if (done) return { key, ...done }
    return { key, state: v.current?.platform === key ? 'running' : 'pending' }
  })
})


const phaseLine = computed(() => {
  const c = view.value.current
  if (!c) return ''
  const who = c.platform ? platLabel(c.platform) : ''
  const n = Number.isFinite(c.total) ? ` ${c.done ?? 0}/${c.total}` : ''
  return `${who} ${c.phase}${n}`.trim()
})


const reasonLine = computed(() => {
  const v = view.value
  if (v.surface === 'failed' || v.surface === 'stale') return v.reason
  const k = v.failed[0]
  return k ? `${platLabel(k)}：${v.platforms[k]?.note || failLine(props.task)}` : ''
})

const failedRows = computed(() => view.value.failed.map((k) => ({
  key: k,
  label: platLabel(k),
  platform: platName(k),
  note: view.value.platforms[k]?.note || failLine(props.task),
})))

const nextLine = computed(() => {
  const v = view.value
  if (v.action) return v.action
  const k = v.failed[0]
  return (k && v.platforms[k]?.action) || ''
})

const AUTH_CODES = new Set([
  'login_expired', 'account_unauthorized', 'wrong_account', 'login_device_limit',
  'account_unregistered', 'risk_verify', 'browser_takeover',
])
const needAuth = computed(() =>
  view.value.failed.some((k) => AUTH_CODES.has(view.value.platforms[k]?.code || '')))


const open = ref(false)
const tipId = useId()
const tipOpen = ref(false)

watch(() => view.value.surface, (s) => { if (s !== 'running') open.value = false })


let poll: ReturnType<typeof setInterval> | null = null
let tick: ReturnType<typeof setInterval> | null = null

function startTick(from: number) {
  startedAt = from
  stopTick()
  elapsed.value = Math.round((Date.now() - from) / 1000)
  tick = setInterval(() => { elapsed.value = Math.round((Date.now() - startedAt) / 1000) }, 1000)
}
function stopTick() {
  if (tick) clearInterval(tick)
  tick = null
}


function captureResult(j: Job) {
  const steps = j.steps ?? []
  const platforms = Object.fromEntries(steps.map((s) => [s.platform, s]))
  const failed = steps.filter((s) => s.state === 'error').map((s) => s.platform)
  const at = new Date(j.finishedAt ?? Date.now()).toISOString()
  const firstFail = steps.find((s) => s.state === 'error')
  const partial = j.exitCode !== 0 && !j.stopped && failed.length > 0 && steps.some((s) => s.state === 'ok')
  
  const reason = j.stopped ? t('sync.stoppedReason')
    : firstFail ? `${platLabel(firstFail.platform)}：${firstFail.note || failLine(j.task || props.task)}`
      : failLine(j.task || props.task)
  const action = j.action || firstFail?.action || ''
  justDone.value = j.exitCode === 0
    ? { surface: 'fresh', at, gapDays: 0, platforms, failed: [], reason: '', action: '' }
    : partial
      ? { surface: 'partial', at, gapDays: 0, platforms, failed, reason, action }
      : { surface: 'failed', at, gapDays: 0, platforms, failed, reason, action }
}

async function refresh() {
  try {
    const r = await (await fetch('/__run-script')).json()
    const j = (r.job ?? null) as Job | null
    if (!j) return
    if (j.running) {
      justDone.value = null
      job.value = j
      if (!tick) startTick(j.startedAt)
      return
    }
    if (job.value?.running && j.task === props.task) captureResult(j)
    job.value = j.finishedAt && j.task === props.task ? null : j
    stopTick()
  } catch {  }
}

async function clickAction() {
  if (actionDisabled.value) return
  if (isRemote.value) return 
  if (isStop.value) {
    const r = await stopRunningJob('sync', stopTask.value)
    if (!r.ok) toast(t('sync.stopFail'), 'fail')
    return
  }
  
  const only = props.refreshAccounts === 'all' ? []
    : props.refreshAccounts ?? (view.value.surface === 'partial' ? view.value.failed : scopeKeys.value)
  try {
    const r = await (await fetch('/__run-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: props.task, ...(only.length ? { arg: only.join(',') } : {}) }),
    })).json()
    if (!r.ok) {
      justDone.value = { surface: 'failed', at: props.at ?? null, gapDays: null, platforms: {}, failed: [], reason: t('sync.startFail'), action: r.action || '' }
      setTimeout(() => (justDone.value = null), 6000)
      return
    }
    justDone.value = null
    job.value = { running: true, task: props.task, startedAt: r.startedAt || Date.now(), steps: [] }
    startTick(r.startedAt || Date.now())
  } catch {
    justDone.value = { surface: 'failed', at: props.at ?? null, gapDays: null, platforms: {}, failed: [], reason: t('sync.noResponse'), action: '' }
    setTimeout(() => (justDone.value = null), 6000)
  }
}

function goAuth() {
  window.location.hash = '#/accounts'
}

onMounted(async () => {
  await capabilitiesReady
  
  if (isRemote.value) return
  refresh()
  poll = setInterval(refresh, 3000)
})
onBeforeUnmount(() => {
  if (poll) clearInterval(poll)
  stopTick()
})
</script>

<template>
  
  <div
    v-if="quiet"
    class="group/sync relative flex shrink-0 items-center gap-2"
    @mouseenter="tipOpen = true"
    @mouseleave="tipOpen = false"
    @focusin="tipOpen = true"
    @focusout="tipOpen = false"
  >
    <ClientOnly v-if="isRemote" :what="verb" />
    
    <button
      v-else-if="isFav && view.surface === 'running'"
      type="button"
      class="chip !h-[30px] !cursor-pointer !px-3 text-sm"
      :class="chipClass"
      :aria-label="actionText"
      :aria-expanded="open"
      @click="open = !open"
    >
      <IconRefreshCw :size="13" class="shrink-0 animate-spin" />
      {{ runPillText }}
      <IconChevronDown :size="13" class="shrink-0 opacity-70" />
    </button>
    <button
      v-else
      type="button"
      class="btn-ghost relative !px-2"
      :class="[compact && '!h-[30px] !w-[30px] !rounded-[8px] !p-0', actionDisabled && '!cursor-not-allowed opacity-60']"
      :disabled="actionDisabled"
      :aria-label="actionText"
      :aria-describedby="tipOpen ? tipId : undefined"
      @click="clickAction"
    >
      <IconSquare v-if="isStop" :size="15" class="shrink-0" />
      <IconRefreshCw v-else :size="15" class="shrink-0" />
      <span v-if="isBad || view.failed.length" class="status-failed absolute right-0.5 top-0.5 size-1.5 rounded-full" />
    </button>
    <div v-if="scoped && refreshAccounts === undefined && !isRemote" class="relative">
      <button
        type="button"
        class="btn-ghost !px-1.5"
        :class="compact && '!h-[30px] !w-[30px] !rounded-[8px] !p-0'"
        :aria-label="t('sync.chooseScope')"
        :aria-expanded="scopeOpen"
        @click.stop="scopeOpen = !scopeOpen"
      >
        <IconChevronDown :size="13" class="shrink-0" />
      </button>
      <template v-if="scopeOpen">
        <div class="fixed inset-0 z-20" @click="scopeOpen = false" />
        <div class="absolute right-0 top-full z-30 mt-1 w-48 rounded-lg border border-line bg-surface p-2 shadow-neo">
          <SelectMenu :model-value="scope" class="w-full !py-1 text-sm" :options="scopeOptions" :label="t('sync.scopeLabel')"
            @update:model-value="scope = $event; scopeOpen = false" />
        </div>
      </template>
    </div>
    <div
      v-if="tipOpen && !isRemote && !open"
      :id="tipId"
      role="tooltip"
      class="pointer-events-none absolute right-0 top-[calc(100%+8px)] z-50 w-60 rounded-lg border border-line bg-surface p-3 text-sm leading-5 text-ink-2 shadow-neo"
    >
      <p class="font-medium text-ink">{{ actionText }}</p>
      <p v-if="isStop">{{ t('sync.elapsed', { time: clock(elapsed) }) }}</p>
      <p v-if="!isStop && dataAsOf">{{ t('sync.dataAsOf', { date: dataAsOf }) }}</p>
      <p v-if="!isStop && view.at && task === 'favorites'">{{ t('sync.lastSync', { at: shortAt(view.at) }) }}</p>
      <p v-else-if="!isStop && view.at">{{ t('sync.lastRefresh', { at: shortAt(view.at) }) }}</p>
      <p v-if="reasonLine" class="mt-2 text-red-700">{{ reasonLine }}</p>
      <p v-if="nextLine" class="mt-1">{{ nextLine }}</p>
    </div>
    
    <template v-if="isFav && open">
      <div class="fixed inset-0 z-20" @click="open = false" />
      <div class="absolute right-0 top-full z-30 mt-1.5 w-[19rem] rounded-lg border border-line bg-surface p-3 shadow-neo">
        <div class="flex items-center justify-between">
          <p class="font-medium text-ink">{{ t('sync.favTitle') }}</p>
          <button type="button" class="btn-ghost !px-1" :aria-label="t('common.close')" @click="open = false">
            <IconX :size="15" class="shrink-0" />
          </button>
        </div>
        <div class="mt-3 flex items-center gap-2 text-sm">
          <IconRefreshCw :size="15" class="shrink-0 animate-spin text-accent" />
          <span class="font-medium text-ink">{{ live?.stopping ? t('sync.favStoppingTitle') : t('sync.favRunningTitle') }}</span>
          <span class="ml-auto tabular-nums text-ink-2">{{ clockPad(elapsed) }}</span>
        </div>
        <p class="mt-1 text-sm text-ink-2">{{ phaseLine || t('sync.favPhase') }}</p>
        <div class="mt-2 h-1 w-full overflow-hidden rounded-full bg-surface-2">
          <div
            class="h-full rounded-full bg-accent"
            :class="counts.total ? '' : 'animate-pulse'"
            :style="{ width: counts.total ? `${progressPct}%` : '35%' }"
          />
        </div>
        <div class="mt-3 grid grid-cols-3 gap-2">
          <div v-for="t in countTiles" :key="t.label" class="rounded-lg bg-surface-2 px-2 py-1.5">
            <p class="text-xs text-ink-3">{{ t.label }}</p>
            <p class="text-lg font-medium tabular-nums text-ink">{{ t.value }}</p>
          </div>
        </div>
        <p class="mt-2 text-sm text-ink-3">{{ counts.total ? t('sync.processedLine', { n: processed, total: counts.total }) : t('sync.processedUnknown', { n: processed }) }}</p>
        <div class="mt-3 flex items-center gap-2 border-t border-line pt-2">
          <span class="text-sm text-ink-3">{{ t('sync.favCanBrowse') }}</span>
          <button type="button" class="btn ml-auto !px-2.5 !py-1" :disabled="!!live?.stopping" @click="clickAction">
            {{ live?.stopping ? t('sync.stopping') : t('sync.stopSync') }}
          </button>
        </div>
      </div>
    </template>
  </div>

  
  <div v-else class="relative flex shrink-0 items-center gap-1" @keydown.esc.stop="open = false; scopeOpen = false">
    <button
      class="chip !cursor-pointer"
      :class="[chipClass, actionDisabled && 'opacity-60']"
      :title="chipTitle"
      aria-haspopup="dialog"
      :aria-expanded="open"
      @click="open = !open"
    >
      <IconSquare v-if="isStop" :size="13" class="shrink-0" />
      <IconRefreshCw v-else :size="13" class="shrink-0" />
      {{ chipText }}
      <IconChevronDown :size="13" class="shrink-0 opacity-70" />
    </button>

    
    <div
      v-if="scoped && refreshAccounts === undefined && !isRemote && !isStop && view.surface !== 'partial'"
      class="relative"
    >
      <button
        type="button"
        class="btn-ghost !px-2 !py-1 text-sm"
        :class="compact && '!h-[30px] !w-[30px] !rounded-[8px] !p-0'"
        :aria-label="t('sync.scopeTitle', { label: scopeLabel })"
        :aria-expanded="scopeOpen"
        @click.stop="scopeOpen = !scopeOpen"
      >
        <span v-if="!compact">{{ scopeLabel }}</span>
        <IconChevronDown :size="13" class="shrink-0" />
      </button>
      <template v-if="scopeOpen">
        <div class="fixed inset-0 z-20" @click="scopeOpen = false" />
        <div class="absolute right-0 top-full z-30 mt-1 w-48 rounded-lg border border-line bg-surface p-2 shadow-neo">
          <SelectMenu :model-value="scope" class="w-full !py-1 text-sm" :options="scopeOptions" :label="t('sync.scopeLabel')"
            @update:model-value="scope = $event; scopeOpen = false" />
        </div>
      </template>
    </div>

    <template v-if="open">
      <div class="fixed inset-0 z-20" @click="open = false" />
      <div
        role="dialog"
        :aria-label="t('sync.statusTitle', { verb })"
        class="absolute right-0 top-full z-30 mt-1.5 w-[21rem] max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-surface p-3 shadow-neo"
      >
        <p v-if="phaseLine" class="mb-2 text-sm text-ink-2">{{ phaseLine }}</p>

        <ul v-if="platList.length" class="flex flex-col gap-1.5">
          <li
            v-for="x in platList" :key="x.key"
            class="flex items-center gap-1.5 text-sm"
            :class="x.state === 'error' ? 'text-red-700' : x.state === 'skip' || x.state === 'pending' ? 'text-ink-3' : 'text-ink-2'"
          >
            <IconX v-if="x.state === 'error'" :size="13" class="shrink-0" />
            <IconCheck v-else-if="x.state === 'ok'" :size="13" class="shrink-0" />
            <IconRefreshCw v-else-if="x.state === 'running'" :size="13" class="shrink-0 animate-spin" />
            <span v-else class="inline-block size-[3px] shrink-0 rounded-full bg-current" />
            <span class="shrink-0">{{ platLabel(x.key) }}</span>
            <span v-if="typeof x.count === 'number'" class="shrink-0 tabular-nums">{{ x.count }}</span>
          </li>
        </ul>

        <ul v-else-if="failedRows.length" class="flex flex-col gap-2">
          <li v-for="f in failedRows" :key="f.key" class="flex items-start gap-2">
            <PlatformLogo v-if="f.platform" :platform="f.platform" :size="16" class="mt-0.5" />
            <div class="min-w-0 flex-1 text-sm leading-5">
              <p class="flex flex-wrap items-baseline gap-x-1.5">
                <span class="font-medium text-ink">{{ f.label }}</span>
                <span class="text-red-700">{{ f.note }}</span>
              </p>
            </div>
          </li>
        </ul>

        <p v-else-if="reasonLine" class="text-sm leading-5 text-red-700">{{ reasonLine }}</p>
        <p v-if="nextLine" class="mt-2 text-sm leading-5 text-ink-2">{{ nextLine }}</p>

        <div class="mt-3 flex items-center gap-2 border-t border-line pt-2.5">
          <button v-if="needAuth && !isRemote" class="btn-ghost !px-2 !py-1" @click="goAuth">{{ t('sync.viewAccounts') }}</button>
          <ClientOnly v-if="isRemote" :what="verb" class="ml-auto" />
          <button v-else class="btn ml-auto !px-2.5 !py-1" :disabled="actionDisabled" @click="clickAction">
            <IconSquare v-if="isStop" :size="13" class="shrink-0" />
            <IconRefreshCw v-else :size="13" class="shrink-0" />
            {{ actionText }}
          </button>
        </div>
      </div>
    </template>
  </div>
</template>
