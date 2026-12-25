<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  Film,
  Image as IconImage,
  LoaderCircle,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  Send,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-vue-next'
import type {
  Delegation,
  DelegationRun,
  DelegationStats,
  DelegationWork,
  ExecutorInfo,
  PostResult,
  RunningEpisode,
  TopicQueueEntry,
  WaitingTask,
} from '../lib/useDelegation'
import { accountById, cardTemplateByKey, gotoStudio, groupName, videoTemplates } from '../data/store'
import { useToast } from '../lib/useToast'
import { useConfirm } from '../lib/useConfirm'

const props = defineProps<{
  delegation: Delegation
  running: RunningEpisode | null
  waiting: WaitingTask | null
  runs: DelegationRun[]
  works: DelegationWork[]
  topicQueue: TopicQueueEntry[]
  stats: DelegationStats | null
  executors: ExecutorInfo[]
  onToggle: (id: string, enabled: boolean) => Promise<PostResult>
  onRunNow: (id: string) => Promise<PostResult>
  onStop: (id: string) => Promise<PostResult>
  onDuplicate: (id: string) => Promise<PostResult>
  onDelete: (id: string) => Promise<PostResult>
  onRetryRun: (runId: string) => Promise<PostResult>
  onRecreateRun: (runId: string) => Promise<PostResult>
  onReviewWork: (workId: string, action: 'approve' | 'reject') => Promise<PostResult>
  onPublishWork: (workId: string, mode: 'draft' | 'publish', accounts?: string[], onlyFailed?: boolean) => Promise<PostResult>
  onPromoteTrial: (workId: string) => Promise<PostResult>
  onSaveAsRecurring: (id: string) => Promise<PostResult>
  onQueueReorder: (id: string, items: TopicQueueEntry[]) => Promise<PostResult>
  onQueueRemove: (id: string, item: TopicQueueEntry) => Promise<PostResult>
  onQueueFill: (id: string, count?: number) => Promise<PostResult>
  onEdit: () => void
  onBack: () => void
}>()

const { t } = useI18n()
const { toast } = useToast()
const { confirm } = useConfirm()

const activeTab = ref<'works' | 'runs' | 'queue' | 'stats' | 'settings'>('works')
const expandedRunIds = ref<Record<string, boolean>>({})
const previewWork = ref<DelegationWork | null>(null)
const busyAction = ref('')
const menuOpen = ref(false)

const STAGE_ORDER = ['topic', 'copy', 'assets', 'render', 'quality', 'save', 'deliver'] as const

const STATUS_STYLE: Record<string, { cls: string }> = {
  enabled: { cls: 'bg-[var(--app-success-soft)] text-[var(--app-success-text)]' },
  paused: { cls: 'bg-surface-2 text-ink-3' },
  error: { cls: 'bg-[var(--app-danger-soft)] text-[var(--app-danger-text)]' },
}

const RUN_STATUS_CLS: Record<string, string> = {
  waiting: 'bg-surface-2 text-ink-2',
  running: 'status-creating text-ink',
  pending_action: 'bg-[var(--app-tint-yellow)] text-ink',
  completed: 'bg-[var(--app-success-soft)] text-[var(--app-success-text)]',
  partial: 'bg-[var(--app-tint-yellow)] text-ink',
  failed: 'bg-[var(--app-danger-soft)] text-[var(--app-danger-text)]',
  cancelled: 'bg-surface-2 text-ink-3',
}

const REVIEW_CLS: Record<string, string> = {
  pending_review: 'bg-[var(--app-tint-yellow)] text-ink',
  approved: 'bg-[var(--app-success-soft)] text-[var(--app-success-text)]',
  rejected: 'bg-[var(--app-danger-soft)] text-[var(--app-danger-text)]',
  published: 'bg-[var(--app-success-soft)] text-[var(--app-success-text)]',
}

const statusStyle = computed(() => STATUS_STYLE[props.delegation.status] || STATUS_STYLE.paused)

const resolvedTemplateLabel = computed(() => {
  if (props.delegation.form === 'video') {
    const vk = props.delegation.template?.videoTemplateKey
    if (!vk) return t('delegation.detail.templateAutoVideo')
    return videoTemplates.templates.find((v) => v.key === vk)?.label || vk
  }
  if (props.delegation.template?.mode === 'auto' || !props.delegation.template?.key) {
    return t('delegation.detail.templateAuto')
  }
  return cardTemplateByKey(props.delegation.template.key)?.label || props.delegation.template.key
})

const executorLabel = computed(() => {
  const id = props.delegation.executor?.agent || 'auto'
  if (id === 'auto') return t('delegation.detail.executorAuto')
  return props.executors.find((e) => e.id === id)?.label || id
})

const accountNames = computed(() => {
  const groups = (props.delegation.accountGroups || []).map((g) => t('delegation.detail.groupPrefix', { name: groupName(g) }))
  const accts = (props.delegation.accounts || []).map((id) => accountById(id)?.nickname || accountById(id)?.platform || id)
  return [...groups, ...accts]
})

function fmtTime(ts: number | null | undefined) {
  if (!ts) return '—'
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function fmtSchedule(d: Delegation) {
  if (d.executionMode === 'once' || d.frequency?.type === 'once') {
    return t('delegation.schedule.onceLabel')
  }
  const times = (d.frequency?.at || d.at || []).join('、')
  if (d.frequency?.type === 'interval') {
    return t('delegation.schedule.everyNDays', { n: d.frequency.intervalDays || 1, times })
  }
  const days = d.frequency?.days || d.days || [1, 2, 3, 4, 5, 6, 7]
  if (days.length === 7) return t('delegation.schedule.everyDay', { times })
  const dayStr = [...days].sort((a, b) => a - b).map((x) => t(`delegation.dow.${x}`)).join('')
  return t('delegation.schedule.everyWeek', { days: dayStr, times })
}

const TOPIC_SOURCE_I18N: Record<string, string> = {
  user: 'delegation.formModal.sourceUser',
  brand_kb: 'delegation.formModal.sourceBrandKb',
  high_perf: 'delegation.formModal.sourceHighPerf',
  benchmark: 'delegation.formModal.sourceBenchmark',
  hot: 'delegation.formModal.sourceHot',
  original: 'delegation.formModal.sourceOriginal',
}

function topicSourceLabel(source?: string) {
  if (!source || source === 'legacy') return ''
  return TOPIC_SOURCE_I18N[source] ? t(TOPIC_SOURCE_I18N[source]) : source
}

function isRunExpanded(run: DelegationRun, idx = 0) {
  if (expandedRunIds.value[run.id] !== undefined) return expandedRunIds.value[run.id]
  return idx === 0 && run.status === 'failed'
}

function toggleRunExpand(run: DelegationRun, idx = 0) {
  const next = !isRunExpanded(run, idx)
  expandedRunIds.value = { ...expandedRunIds.value, [run.id]: next }
}

function stageIndexOf(stage: string) {
  const idx = STAGE_ORDER.indexOf(stage as (typeof STAGE_ORDER)[number])
  return idx < 0 ? 0 : idx
}

function previewImagesOf(w: DelegationWork) {
  const run = props.runs.find((r) => r.id === w.runId)
  const imgs = run?.artifacts?.render as { images?: string[]; slug?: string; pages?: number } | undefined
  if (Array.isArray(imgs?.images) && imgs.images.length) {
    return imgs.images.map((p) => (p.startsWith('/') ? p : `/${p.replace(/^public\//, '')}`))
  }
  return w.coverUrl ? [w.coverUrl] : []
}

async function handleRunNow() {
  busyAction.value = 'run-now'
  const res = await props.onRunNow(props.delegation.id)
  busyAction.value = ''
  if (res.ok) toast(t('delegation.detail.toastRunNowOk'), 'ok')
  else toast(res.error || t('delegation.detail.toastRunNowFail'), 'fail')
}

async function handleToggle() {
  const target = props.delegation.status !== 'enabled'
  busyAction.value = 'toggle'
  const res = await props.onToggle(props.delegation.id, target)
  busyAction.value = ''
  if (res.ok) toast(target ? t('delegation.detail.toastEnabled') : t('delegation.detail.toastPaused'), 'ok')
  else toast(res.error || t('delegation.detail.toastToggleFail'), 'fail')
}

async function handleDelete() {
  menuOpen.value = false
  const ok = await confirm({
    title: t('delegation.detail.deleteTitle'),
    message: t('delegation.detail.toastDeleteMsg', { name: props.delegation.name }),
    confirmText: t('delegation.toast.deleteConfirm'),
    cancelText: t('common.cancel'),
  })
  if (!ok) return
  const res = await props.onDelete(props.delegation.id)
  if (res.ok) {
    toast(t('delegation.detail.toastDeleted'), 'ok')
    props.onBack()
  } else {
    toast(res.error || t('delegation.detail.toastDeleteFail'), 'fail')
  }
}

async function handleDuplicate() {
  menuOpen.value = false
  const res = await props.onDuplicate(props.delegation.id)
  if (res.ok) toast(t('delegation.detail.toastDuplicated'), 'ok')
  else toast(res.error || t('delegation.detail.toastDupFail'), 'fail')
}

async function handleRetry(runId: string) {
  busyAction.value = `retry:${runId}`
  const res = await props.onRetryRun(runId)
  busyAction.value = ''
  if (res.ok) toast(t('delegation.detail.toastRetryOk'), 'ok')
  else toast(res.error || t('delegation.detail.toastRetryFail'), 'fail')
}

async function handleRecreate(runId: string) {
  busyAction.value = `recreate:${runId}`
  const res = await props.onRecreateRun(runId)
  busyAction.value = ''
  if (res.ok) toast(t('delegation.detail.toastRecreateOk'), 'ok')
  else toast(res.error || t('delegation.detail.toastRecreateFail'), 'fail')
}

async function handleReview(workId: string, action: 'approve' | 'reject') {
  busyAction.value = `review:${workId}`
  const res = await props.onReviewWork(workId, action)
  busyAction.value = ''
  if (res.ok) toast(action === 'approve' ? t('delegation.detail.toastReviewOk') : t('delegation.detail.toastReviewRejected'), 'ok')
  else toast(res.error || t('delegation.detail.toastReviewFail'), 'fail')
}

async function handlePublish(workId: string, mode: 'draft' | 'publish', onlyFailed = false) {
  busyAction.value = `pub:${workId}`
  const res = await props.onPublishWork(workId, mode, [], onlyFailed)
  busyAction.value = ''
  if (res.ok) toast(mode === 'publish' ? t('delegation.detail.toastPublishOk') : t('delegation.detail.toastDraftOk'), 'ok')
  else toast(res.error || t('delegation.detail.toastPublishFail'), 'fail')
}

async function handlePromoteTrial(workId: string) {
  busyAction.value = `promote:${workId}`
  const res = await props.onPromoteTrial(workId)
  busyAction.value = ''
  if (res.ok) toast(t('delegation.detail.toastPromoteOk'), 'ok')
  else toast(res.error || t('delegation.detail.toastPromoteFail'), 'fail')
}

async function handleSaveAsRecurring() {
  menuOpen.value = false
  busyAction.value = 'recurring'
  const res = await props.onSaveAsRecurring(props.delegation.id)
  busyAction.value = ''
  if (res.ok) toast(t('delegation.toastSavedRecurring'), 'ok')
  else toast(res.error || t('delegation.toastSavedRecurringFail'), 'fail')
}

async function handleMoveQueue(idx: number, dir: -1 | 1) {
  const list = [...props.topicQueue]
  const nextIdx = idx + dir
  if (nextIdx < 0 || nextIdx >= list.length) return
  const [moved] = list.splice(idx, 1)
  list.splice(nextIdx, 0, moved)
  await props.onQueueReorder(props.delegation.id, list)
}

async function handleRemoveQueue(item: TopicQueueEntry) {
  await props.onQueueRemove(props.delegation.id, item)
}

async function handleFillQueue() {
  busyAction.value = 'queue-fill'
  const res = await props.onQueueFill(props.delegation.id, 3)
  busyAction.value = ''
  if (res.ok) toast(t('delegation.detail.toastQueueFilled', { n: (res as { added?: unknown[] }).added?.length || 3 }), 'ok')
  else toast(res.error || t('delegation.detail.toastQueueFail'), 'fail')
}

function closeMenu(e: MouseEvent) {
  if (!(e.target as HTMLElement | null)?.closest('[data-detail-menu]')) menuOpen.value = false
}

onMounted(() => document.addEventListener('click', closeMenu))
onBeforeUnmount(() => document.removeEventListener('click', closeMenu))
</script>

<template>
  <div class="space-y-5">
    <header class="flex flex-wrap items-start justify-between gap-4 pt-1">
      <div class="min-w-0 space-y-1.5">
        <button
          type="button"
          class="btn-ghost -ml-2 !px-2 !py-1 text-xs text-ink-3"
          @click="onBack"
        >
          <ArrowLeft :size="13" />{{ t('delegation.detail.backTitle') }}
        </button>

        <div class="flex flex-wrap items-center gap-2.5">
          <h1 class="truncate text-h1 text-ink">{{ delegation.name }}</h1>
          <span
            class="inline-flex items-center rounded-full px-2.5 py-0.5 text-aux font-medium"
            :class="statusStyle.cls"
          >
            {{ t(`delegation.status.${delegation.status || 'paused'}`) }}
          </span>
        </div>

        <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
          <span v-if="delegation.brand">{{ delegation.brand }}</span>
          <span v-if="delegation.brand">·</span>
          <span>{{ delegation.form === 'video' ? t('delegation.form.video') : t('delegation.form.text') }}</span>
          <span>·</span>
          <span>{{ fmtSchedule(delegation) }}</span>
          <template v-if="delegation.executionMode !== 'once' && delegation.nextRunAt && delegation.status === 'enabled'">
            <span>·</span>
            <span class="tabular-nums">{{ t('delegation.detail.nextRunAt', { time: fmtTime(delegation.nextRunAt) }) }}</span>
          </template>
          <template v-else-if="delegation.executionMode !== 'once' && delegation.status === 'paused'">
            <span>·</span>
            <span>{{ t('delegation.detail.schedulePausedShort') }}</span>
          </template>
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-2 pt-4 sm:pt-6">
        <button
          type="button"
          class="btn !h-9 !px-3.5 text-xs"
          @click="handleToggle"
        >
          <Pause v-if="delegation.status === 'enabled'" :size="15" />
          <Play v-else :size="15" />
          {{ delegation.status === 'enabled' ? t('delegation.detail.pauseTitle') : t('delegation.detail.resumeTitle') }}
        </button>

        <button
          v-if="running"
          type="button"
          class="btn btn-danger !h-9 !px-4 text-xs"
          @click="onStop(delegation.id)"
        >
          <Square :size="15" />{{ t('delegation.detail.stopTask') }}
        </button>
        <button
          v-else
          type="button"
          class="btn btn-primary !h-9 !px-4 text-xs"
          :disabled="!!busyAction"
          @click="handleRunNow"
        >
          <LoaderCircle v-if="busyAction === 'run-now'" :size="15" class="animate-spin" />
          <Play v-else :size="15" />
          {{ t('delegation.runNow') }}
        </button>

        <div class="relative" data-detail-menu>
          <button
            type="button"
            class="btn !h-9 !w-9 !p-0"
            :title="t('common.more')"
            :aria-label="t('common.more')"
            @click.stop="menuOpen = !menuOpen"
          >
            <MoreHorizontal :size="15" />
          </button>

          <div
            v-if="menuOpen"
            class="absolute right-0 top-full z-20 mt-1.5 w-36 overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-[var(--app-shadow-lg)]"
          >
            <button
              type="button"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-2"
              @click="menuOpen = false; onEdit()"
            >
              <Pencil :size="15" />{{ t('delegation.detail.editTitle') }}
            </button>
            <button
              v-if="delegation.executionMode === 'once'"
              type="button"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-2"
              @click="handleSaveAsRecurring"
            >
              <Repeat :size="15" />{{ t('delegation.saveAsRecurring') }}
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-2"
              @click="handleDuplicate"
            >
              <Copy :size="15" />{{ t('delegation.detail.duplicateTitle') }}
            </button>
            <div class="my-1 border-t border-line" />
            <button
              type="button"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[var(--app-danger-text)] transition-colors hover:bg-[var(--app-danger-soft)]"
              @click="handleDelete"
            >
              <Trash2 :size="15" />{{ t('delegation.detail.deleteTitle') }}
            </button>
          </div>
        </div>
      </div>
    </header>

    <section v-if="running || waiting" class="card is-focus space-y-3.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <LoaderCircle :size="18" class="animate-spin text-accent" />
          <span class="text-sm font-semibold text-ink">
            {{ running ? t('delegation.detail.runningTitle', { title: running.topicTitle || t('delegation.detail.initializing') }) : t('delegation.detail.queueExecutor') }}
          </span>
          <span v-if="running" class="rounded bg-surface-2 px-2 py-0.5 text-aux tabular-nums text-ink-3">{{ running.stageSec }}s</span>
        </div>
        <span v-if="waiting && waiting.error" class="text-aux text-[var(--app-chart-3)]">{{ waiting.error }}</span>
      </div>

      <div v-if="running" class="grid grid-cols-7 gap-1.5">
        <div
          v-for="(st, idx) in STAGE_ORDER" :key="st"
          class="rounded-md px-2 py-2 text-center text-aux transition-colors"
          :class="
            idx < stageIndexOf(running.stage)
              ? 'bg-[var(--app-success-soft)] text-[var(--app-success-text)]'
              : idx === stageIndexOf(running.stage)
                ? 'bg-accent-soft font-medium text-ink ring-1 ring-accent'
                : 'bg-surface-2 text-ink-3'
          "
        >
          {{ t(`delegation.stage.${st}`) }}
        </div>
      </div>
    </section>

    <section
      v-if="delegation.status === 'error'"
      class="card flex flex-wrap items-center justify-between gap-3 border-[var(--app-danger-text)]/35 bg-[var(--app-danger-soft)]"
    >
      <div class="flex items-start gap-2.5">
        <AlertTriangle :size="18" class="mt-0.5 shrink-0 text-[var(--app-danger-text)]" />
        <div>
          <p class="text-sm font-medium text-[var(--app-danger-text)]">{{ delegation.lastError || t('delegation.detail.errorAutoPaused') }}</p>
          <p v-if="delegation.lastSuggestion" class="mt-1 text-xs text-ink-2">{{ t('delegation.detail.suggestionHandle', { text: delegation.lastSuggestion }) }}</p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <button type="button" class="btn !py-1.5 text-xs" @click="onEdit">{{ t('delegation.detail.editSettingsBtn') }}</button>
        <button type="button" class="btn btn-primary !py-1.5 text-xs" @click="handleToggle">{{ t('delegation.detail.clearErrorResume') }}</button>
      </div>
    </section>

    <div class="flex flex-wrap items-center gap-7 border-b border-line px-1">
      <button type="button" class="utab utab-sm" :class="activeTab === 'works' && 'is-active'" @click="activeTab = 'works'">
        <span>{{ t('delegation.detail.worksTab') }} <span class="tabular-nums text-ink-3">{{ works.length }}</span></span>
        <span class="utab-mark" />
      </button>
      <button type="button" class="utab utab-sm" :class="activeTab === 'runs' && 'is-active'" @click="activeTab = 'runs'">
        <span>{{ t('delegation.detail.runsTab') }} <span class="tabular-nums text-ink-3">{{ runs.length }}</span></span>
        <span class="utab-mark" />
      </button>
      <button type="button" class="utab utab-sm" :class="activeTab === 'queue' && 'is-active'" @click="activeTab = 'queue'">
        <span>{{ t('delegation.detail.queueTab') }} <span class="tabular-nums text-ink-3">{{ topicQueue.length }}</span></span>
        <span class="utab-mark" />
      </button>
      <button type="button" class="utab utab-sm" :class="activeTab === 'stats' && 'is-active'" @click="activeTab = 'stats'">
        <span>{{ t('delegation.detail.statsTab') }}</span>
        <span class="utab-mark" />
      </button>
      <button type="button" class="utab utab-sm" :class="activeTab === 'settings' && 'is-active'" @click="activeTab = 'settings'">
        <span>{{ t('delegation.detail.tabsSettings') }}</span>
        <span class="utab-mark" />
      </button>
    </div>

    <div v-if="activeTab === 'works'">
      <div v-if="!works.length" class="flex flex-col items-center justify-center py-20 text-center">
        <IconImage :size="28" class="text-ink-3 opacity-55" />
        <p class="mt-3 text-sm text-ink-3">{{ t('delegation.detail.worksEmptyShort') }}</p>
      </div>

      <div v-else class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <article
          v-for="w in works" :key="w.id"
          class="card group flex flex-col overflow-hidden !p-0 transition-colors hover:border-line-strong"
        >
          <button
            type="button"
            class="relative aspect-[4/3] w-full overflow-hidden bg-surface-2 text-left"
            :title="t('delegation.detail.previewTitle')"
            @click="previewWork = w"
          >
            <img v-if="w.coverUrl" :src="w.coverUrl" :alt="w.title" class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
            <div v-else class="flex h-full w-full items-center justify-center text-ink-3">
              <Film v-if="w.form === 'video'" :size="28" />
              <IconImage v-else :size="28" />
            </div>

            <span
              class="absolute left-3 top-3 rounded-full px-2 py-0.5 text-aux font-medium shadow-sm backdrop-blur-sm"
              :class="w.isTrial ? 'bg-black/75 text-white' : (REVIEW_CLS[w.reviewStatus] || 'bg-surface text-ink')"
            >
              {{ w.isTrial ? t('delegation.detail.trialBadge') : t(`delegation.reviewStatus.${w.reviewStatus}`) }}
            </span>
            <span class="absolute right-3 top-3 rounded bg-black/60 px-2 py-0.5 text-[11px] text-white backdrop-blur-sm">
              {{ w.form === 'video' ? t('delegation.form.video') : t('delegation.form.text') }}
            </span>
          </button>

          <div class="flex flex-1 flex-col justify-between gap-3 p-4">
            <div>
              <h4 class="line-clamp-2 text-[15px] font-medium leading-snug text-ink">{{ w.title }}</h4>
              <p class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-aux text-ink-3">
                <span class="tabular-nums">{{ fmtTime(w.createdAt) }}</span>
                <span>·</span>
                <span>{{ w.platforms.join(' / ') || t('delegation.detail.noPlatform') }}</span>
                <span>·</span>
                <span>{{ t(`delegation.publishStatus.${w.publishStatus}`) }}</span>
              </p>
              <p
                v-if="w.quality?.summary"
                class="mt-1.5 line-clamp-1 text-aux"
                :style="{ color: w.quality.passed === false ? 'var(--app-danger-text)' : 'var(--app-success-text)' }"
              >
                {{ w.quality.summary }}
              </p>
              <div v-if="w.platformVersions?.length" class="mt-2 flex flex-wrap gap-1">
                <span
                  v-for="pv in w.platformVersions"
                  :key="pv.accountId"
                  class="rounded bg-surface-2 px-1.5 py-0.5 text-[11px]"
                  :style="{
                    color: pv.draftStatus === 'failed'
                      ? 'var(--app-danger-text)'
                      : pv.draftStatus === 'draft_saved' || pv.draftStatus === 'published'
                        ? 'var(--app-success-text)'
                        : 'var(--app-ink-3)'
                  }"
                >
                  {{ pv.platform }}
                </span>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
              <button type="button" class="btn !px-2.5 !py-1 text-xs" @click="previewWork = w">
                <Eye :size="13" />{{ t('delegation.detail.preview') }}
              </button>
              <button type="button" class="btn btn-primary !px-2.5 !py-1 text-xs" @click="gotoStudio(w.workKey)">
                <Pencil :size="13" />{{ t('delegation.detail.openStudio') }}
              </button>
              <button
                v-if="w.isTrial"
                type="button"
                class="btn ml-auto !px-2.5 !py-1 text-xs text-accent"
                :disabled="busyAction === `promote:${w.id}`"
                @click="handlePromoteTrial(w.id)"
              >
                <Check :size="13" />{{ t('delegation.detail.promoteTrial') }}
              </button>
              <template v-else-if="w.reviewStatus === 'pending_review'">
                <button
                  type="button"
                  class="btn !px-2 !py-1 text-xs text-[var(--app-success-text)]"
                  :disabled="busyAction === `review:${w.id}`"
                  @click="handleReview(w.id, 'approve')"
                >
                  <Check :size="13" />{{ t('delegation.detail.approve') }}
                </button>
                <button
                  type="button"
                  class="btn !px-2 !py-1 text-xs text-[var(--app-danger-text)]"
                  :disabled="busyAction === `review:${w.id}`"
                  @click="handleReview(w.id, 'reject')"
                >
                  <X :size="13" />{{ t('delegation.detail.reject') }}
                </button>
              </template>
              <button
                v-if="!w.isTrial && w.platformVersions?.some((pv) => pv.draftStatus === 'failed')"
                type="button"
                class="btn ml-auto !px-2.5 !py-1 text-xs text-[var(--app-danger-text)]"
                :disabled="busyAction === `pub:${w.id}`"
                @click="handlePublish(w.id, 'draft', true)"
              >
                <RotateCcw :size="13" />{{ t('delegation.detail.retryFailedAccounts') }}
              </button>
              <button
                v-else-if="!w.isTrial && w.reviewStatus === 'approved' && w.publishStatus !== 'published' && w.platforms.length"
                type="button"
                class="btn ml-auto !px-2.5 !py-1 text-xs text-accent"
                :disabled="busyAction === `pub:${w.id}`"
                @click="handlePublish(w.id, 'draft')"
              >
                <Send :size="13" />{{ w.publishStatus === 'draft_saved' ? t('delegation.detail.continuePush') : t('delegation.detail.saveDraftBtn') }}
              </button>
            </div>
          </div>
        </article>
      </div>
    </div>

    <div v-else-if="activeTab === 'runs'">
      <div v-if="!runs.length" class="flex flex-col items-center justify-center py-20 text-center">
        <RefreshCw :size="28" class="text-ink-3 opacity-55" />
        <p class="mt-3 text-sm text-ink-3">{{ t('delegation.detail.runsEmpty') }}</p>
      </div>

      <div v-else class="card divide-y divide-line !p-0">
        <div v-for="(run, runIdx) in runs" :key="run.id">
          <button
            type="button"
            class="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-surface-2/60"
            @click="toggleRunExpand(run, runIdx)"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <ChevronDown v-if="isRunExpanded(run, runIdx)" :size="15" class="shrink-0 text-ink-3" />
              <ChevronRight v-else :size="15" class="shrink-0 text-ink-3" />
              <span class="rounded-full px-2 py-0.5 text-aux font-medium" :class="RUN_STATUS_CLS[run.status] || 'bg-surface-2 text-ink-2'">
                {{ t(`delegation.runStatus.${run.status}`) }}
              </span>
              <span class="truncate text-sm font-medium text-ink">
                {{ run.topicTitle || t('delegation.detail.initStage') }}
              </span>
              <span class="text-aux text-ink-3">
                {{ t(`delegation.trigger.${run.triggerType}`) }}
              </span>
            </div>

            <div class="flex items-center gap-3 text-aux tabular-nums text-ink-3">
              <span v-if="run.currentStage">{{ t(`delegation.stage.${run.currentStage}`) }}</span>
              <span>{{ fmtTime(run.startedAt) }}</span>
              <span v-if="run.durationSec">{{ run.durationSec }}s</span>
            </div>
          </button>

          <div v-if="isRunExpanded(run, runIdx)" class="space-y-3 border-t border-line bg-surface-2/40 px-5 py-4 text-xs">
            <div class="grid grid-cols-7 gap-1.5">
              <div
                v-for="st in STAGE_ORDER" :key="st"
                class="flex items-center justify-between rounded-md px-2 py-1.5 text-[11px]"
                :class="
                  run.stages?.[st]?.status === 'done'
                    ? 'bg-[var(--app-success-soft)] text-[var(--app-success-text)]'
                    : run.stages?.[st]?.status === 'failed'
                      ? 'bg-[var(--app-danger-soft)] text-[var(--app-danger-text)]'
                      : 'bg-surface text-ink-3'
                "
              >
                <span>{{ t(`delegation.stage.${st}`) }}</span>
                <CheckCircle2 v-if="run.stages?.[st]?.status === 'done'" :size="13" />
                <XCircle v-else-if="run.stages?.[st]?.status === 'failed'" :size="13" />
              </div>
            </div>

            <div
              v-if="run.errorMessage"
              class="rounded-lg border border-[var(--app-danger-text)]/30 bg-[var(--app-danger-soft)] px-3.5 py-2.5 text-[var(--app-danger-text)]"
            >
              <p class="font-medium">{{ run.errorMessage }}</p>
              <p v-if="run.errorSuggestion" class="mt-1 text-ink-2">{{ t('delegation.detail.suggestionHandle', { text: run.errorSuggestion }) }}</p>
            </div>

            <div class="flex flex-wrap gap-4 text-ink-2">
              <span v-if="topicSourceLabel(run.topicSource)">{{ t('delegation.detail.topicSource', { source: topicSourceLabel(run.topicSource) }) }}</span>
              <span v-if="run.artifacts?.drafts?.length">{{ t('delegation.detail.draftsCount', { n: run.artifacts.drafts.length }) }}</span>
              <span v-if="run.artifacts?.quality?.summary">{{ t('delegation.detail.qualityCheck', { summary: run.artifacts.quality.summary }) }}</span>
            </div>

            <details v-if="run.logsText" class="rounded-lg border border-line bg-surface px-3 py-2">
              <summary class="cursor-pointer font-medium text-ink-2">{{ t('delegation.detail.expandLogs') }}</summary>
              <pre class="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-ink-3">{{ run.logsText }}</pre>
            </details>

            <div class="flex flex-wrap items-center gap-2 pt-1">
              <button
                v-if="run.status === 'failed' || run.status === 'cancelled'"
                type="button"
                class="btn btn-primary !px-3 !py-1.5 text-xs"
                :disabled="busyAction === `retry:${run.id}`"
                @click="handleRetry(run.id)"
              >
                <RotateCcw :size="13" />{{ t('delegation.detail.retryFromFailed') }}
              </button>
              <button
                type="button"
                class="btn !px-3 !py-1.5 text-xs"
                :disabled="busyAction === `recreate:${run.id}`"
                @click="handleRecreate(run.id)"
              >
                <RefreshCw :size="13" />{{ t('delegation.detail.recreate') }}
              </button>
              <button
                v-if="run.artifacts?.workId"
                type="button"
                class="btn !px-3 !py-1.5 text-xs"
                @click="handlePublish(String(run.artifacts.workId), 'draft')"
              >
                <Send :size="13" />{{ t('delegation.detail.repushDraft') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="activeTab === 'queue'" class="card space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3.5">
        <span class="text-sm text-ink-2">
          {{ t('delegation.detail.topicModeLabel') }}：{{ t(`delegation.topicMode.${delegation.topicMode || 'auto'}`) }}
        </span>
        <button
          type="button"
          class="btn !px-3 !py-1.5 text-xs"
          :disabled="busyAction === 'queue-fill'"
          @click="handleFillQueue"
        >
          <LoaderCircle v-if="busyAction === 'queue-fill'" :size="13" class="animate-spin" />
          <Plus v-else :size="13" />
          {{ busyAction === 'queue-fill' ? t('delegation.detail.queueFilling') : t('delegation.detail.queueFillBtn') }}
        </button>
      </div>

      <div v-if="!topicQueue.length" class="py-12 text-center text-sm text-ink-3">
        {{ t('delegation.detail.queueEmpty') }}
      </div>
      <div v-else class="divide-y divide-line">
        <div
          v-for="(item, idx) in topicQueue"
          :key="item.queueId || item.title"
          class="flex items-center justify-between gap-3 py-2.5"
        >
          <div class="min-w-0">
            <p class="truncate text-sm font-medium text-ink">{{ item.title }}</p>
            <p v-if="item.judge" class="truncate text-xs text-ink-3">{{ item.judge }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              class="btn-ghost !h-7 !w-7 !p-0"
              :disabled="idx === 0"
              :title="t('delegation.detail.queueMoveUp')"
              :aria-label="t('delegation.detail.queueMoveUp')"
              @click="handleMoveQueue(idx, -1)"
            >
              <ArrowUp :size="13" />
            </button>
            <button
              type="button"
              class="btn-ghost !h-7 !w-7 !p-0"
              :disabled="idx === topicQueue.length - 1"
              :title="t('delegation.detail.queueMoveDown')"
              :aria-label="t('delegation.detail.queueMoveDown')"
              @click="handleMoveQueue(idx, 1)"
            >
              <ArrowDown :size="13" />
            </button>
            <button
              type="button"
              class="btn-ghost !h-7 !w-7 !p-0 text-[var(--app-danger-text)]"
              :title="t('delegation.detail.queueRemove')"
              :aria-label="t('delegation.detail.queueRemove')"
              @click="handleRemoveQueue(item)"
            >
              <Trash2 :size="13" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="activeTab === 'stats'" class="space-y-4">
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div class="card px-5 py-4">
          <span class="text-aux text-ink-3">{{ t('delegation.detail.statsTotalRuns') }}</span>
          <p class="mt-1 text-metric tabular-nums text-ink">{{ stats?.totalRuns ?? runs.length }}</p>
        </div>
        <div class="card px-5 py-4">
          <span class="text-aux text-ink-3">{{ t('delegation.detail.statsSuccessRate') }}</span>
          <p class="mt-1 text-metric tabular-nums text-ink">{{ stats?.successRate ?? 0 }}%</p>
        </div>
        <div class="card px-5 py-4">
          <span class="text-aux text-ink-3">{{ t('delegation.detail.statsFormalWorks') }}</span>
          <p class="mt-1 text-metric tabular-nums text-ink">{{ stats?.formalWorksCount ?? 0 }}</p>
        </div>
        <div class="card px-5 py-4">
          <span class="text-aux text-ink-3">{{ t('delegation.detail.statsAvgDuration') }}</span>
          <p class="mt-1 text-metric tabular-nums text-ink">{{ t('delegation.detail.secondsUnit', { n: stats?.avgDurationSec ?? 0 }) }}</p>
        </div>
        <div class="card px-5 py-4">
          <span class="text-aux text-ink-3">{{ t('delegation.detail.statsApproved') }}</span>
          <p class="mt-1 text-metric tabular-nums text-ink">{{ stats?.approvedCount ?? 0 }}</p>
        </div>
        <div class="card px-5 py-4">
          <span class="text-aux text-ink-3">{{ t('delegation.detail.statsDraftSaved') }}</span>
          <p class="mt-1 text-metric tabular-nums text-ink">{{ stats?.draftSavedCount ?? 0 }}</p>
        </div>
      </div>

      <div class="card flex flex-wrap items-center justify-between gap-2 px-5 py-4 text-xs text-ink-2">
        <span>{{ t('delegation.detail.statsPlatforms') }}：{{ stats?.platforms?.join('、') || t('delegation.detail.notConfigured') }}</span>
        <span v-if="stats?.trialWorksCount" class="text-ink-3">{{ t('delegation.detail.statsTrialCount', { n: stats.trialWorksCount }) }}</span>
      </div>
    </div>

    <div v-else class="card space-y-5">
      <div class="flex items-center justify-between border-b border-line pb-3.5">
        <h3 class="text-section text-ink">{{ t('delegation.detail.settingsTitle') }}</h3>
        <button type="button" class="btn !px-3 !py-1.5 text-xs" @click="onEdit">
          <Pencil :size="13" />{{ t('delegation.detail.editSettings') }}
        </button>
      </div>

      <dl class="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
        <div class="sm:col-span-2">
          <dt class="text-aux text-ink-3">{{ t('delegation.detail.goal') }}</dt>
          <dd class="mt-1 whitespace-pre-wrap leading-relaxed text-ink">{{ delegation.goal || delegation.brief }}</dd>
        </div>
        <div class="border-t border-line pt-3.5">
          <dt class="text-aux text-ink-3">{{ t('delegation.detail.brandForm') }}</dt>
          <dd class="mt-1 text-ink">
            {{ delegation.form === 'video' ? t('delegation.form.video') : t('delegation.form.text') }}
            · {{ delegation.creationConfig?.contentType || '知识科普' }}
            · {{ t(`delegation.placement.${delegation.creationConfig?.productPlacement || (delegation.brand ? 'natural' : 'none')}`) }}
            <span v-if="delegation.brand">（{{ delegation.brand }}）</span>
          </dd>
        </div>
        <div class="border-t border-line pt-3.5">
          <dt class="text-aux text-ink-3">{{ t('delegation.detail.scheduleTz') }}</dt>
          <dd class="mt-1 text-ink">{{ fmtSchedule(delegation) }}（{{ delegation.timezone }}）</dd>
        </div>
        <div class="border-t border-line pt-3.5">
          <dt class="text-aux text-ink-3">{{ t('delegation.detail.template') }}</dt>
          <dd class="mt-1 text-ink">
            {{ resolvedTemplateLabel }}
            <span v-if="delegation.form === 'image'"> · {{ t('delegation.detail.pagesCount', { n: delegation.template?.pages || 5 }) }}</span>
          </dd>
        </div>
        <div class="border-t border-line pt-3.5">
          <dt class="text-aux text-ink-3">{{ t('delegation.detail.accounts') }}</dt>
          <dd class="mt-1 text-ink">{{ accountNames.join('、') || t('delegation.detail.notConfigured') }}</dd>
        </div>
        <div class="border-t border-line pt-3.5">
          <dt class="text-aux text-ink-3">{{ t('delegation.detail.delivery') }}</dt>
          <dd class="mt-1 text-ink">
            {{ t(`delegation.deliveryMode.${delegation.deliveryMode || 'studio'}`) }}
            · {{ t(`delegation.detail.topicModeLabel`) }}：{{ t(`delegation.topicMode.${delegation.topicMode || 'auto'}`) }}
          </dd>
        </div>
        <div class="border-t border-line pt-3.5">
          <dt class="text-aux text-ink-3">{{ t('delegation.detail.executorEnv') }}</dt>
          <dd class="mt-1 text-ink">
            {{ t('delegation.detail.executorSummary', { executor: executorLabel, retries: delegation.advanced?.maxRetries ?? 2, fails: delegation.advanced?.maxConsecutiveFailures ?? 3 }) }}
          </dd>
        </div>
      </dl>
    </div>

    <div v-if="previewWork" class="modal modal--center" @click.self="previewWork = null">
      <div class="card modal-card relative z-10 max-w-3xl max-h-[88vh]">
        <header class="flex shrink-0 items-center justify-between border-b border-line px-6 py-4">
          <h3 class="truncate text-[15px] font-semibold text-ink">{{ previewWork.title }}</h3>
          <button type="button" class="btn-ghost !h-8 !w-8 !p-0" :title="t('delegation.detail.closePreview')" :aria-label="t('delegation.detail.closePreview')" @click="previewWork = null">
            <X :size="18" />
          </button>
        </header>

        <div class="modal-body space-y-4 p-6">
          <video
            v-if="previewWork.form === 'video' && previewWork.videoUrl"
            :src="previewWork.videoUrl"
            controls
            class="max-h-[420px] w-full rounded-lg bg-black"
          />
          <div v-else class="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <img
              v-for="(src, idx) in previewImagesOf(previewWork)" :key="idx"
              :src="src"
              :alt="t('delegation.detail.pageAlt', { n: idx + 1 })"
              class="w-full rounded-lg border border-line object-cover"
            />
          </div>

          <div v-if="previewWork.quality?.checks?.length" class="space-y-2 rounded-lg bg-surface-2 p-4 text-xs">
            <h4 class="font-medium text-ink">{{ t('delegation.detail.qualityResult') }}</h4>
            <div v-for="c in previewWork.quality.checks" :key="c.name" class="flex items-center justify-between gap-2">
              <span class="text-ink-2">{{ c.name }}</span>
              <span :style="{ color: c.passed ? 'var(--app-success-text)' : 'var(--app-danger-text)' }">{{ c.detail }}</span>
            </div>
          </div>
        </div>

        <footer class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-6 py-4">
          <button type="button" class="btn" @click="gotoStudio(previewWork.workKey)">{{ t('delegation.detail.openStudio') }}</button>
          <button
            v-if="previewWork.isTrial"
            type="button"
            class="btn btn-primary"
            @click="handlePromoteTrial(previewWork.id); previewWork = null"
          >
            {{ t('delegation.detail.promoteTrial') }}
          </button>
          <button
            v-else-if="previewWork.reviewStatus === 'pending_review'"
            type="button"
            class="btn btn-primary"
            @click="handleReview(previewWork.id, 'approve'); previewWork = null"
          >
            {{ t('delegation.detail.approveShort') }}
          </button>
          <button
            v-if="!previewWork.isTrial && previewWork.reviewStatus === 'approved' && previewWork.publishStatus !== 'published' && previewWork.platforms.length"
            type="button"
            class="btn btn-primary"
            @click="handlePublish(previewWork.id, 'draft'); previewWork = null"
          >
            {{ t('delegation.detail.saveToDraft') }}
          </button>
          <button type="button" class="btn-ghost ml-auto" @click="previewWork = null">{{ t('delegation.detail.closePreview') }}</button>
        </footer>
      </div>
    </div>
  </div>
</template>
