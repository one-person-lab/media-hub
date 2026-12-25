<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ChevronRight,
  Copy,
  Cpu,
  Film,
  Gem,
  Image as IconImage,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Square,
  Trash2,
} from 'lucide-vue-next'
import { useDelegation, type Delegation } from '../lib/useDelegation'
import { useToast } from '../lib/useToast'
import { useConfirm } from '../lib/useConfirm'
import { hasProPlan, openUpgradeGate } from '../lib/useCredits'
import { accountById, accountsInGroup, isRemote, loginOf, type Account } from '../data/store'
import SearchField from '../components/SearchField.vue'
import AccountAvatar from '../components/AccountAvatar.vue'
import DelegationFormModal from '../components/DelegationFormModal.vue'
import DelegationDetailView from '../components/DelegationDetailView.vue'

defineEmits<{ go: [id: string] }>()

const { t } = useI18n()

const {
  delegations,
  summary,
  executors,
  error,
  loading,
  reload,
  save,
  duplicate,
  toggle,
  remove,
  runNow,
  stop,
  retryRun,
  recreate,
  reviewWork,
  publishWork,
  promoteTrialWork,
  saveAsRecurring,
  parseIntent,
  queueReorder,
  queueRemove,
  queueFill,
  topicQueueOf,
  statsOf,
  probeExecutor,
  runsOf,
  worksOf,
  lastRunOf,
  runningOf,
  waitingOf,
} = useDelegation()

const { toast } = useToast()
const { confirm } = useConfirm()

const q = ref('')
const statusFilter = ref<'all' | 'enabled' | 'paused' | 'error'>('all')
const execFilter = ref<'all' | 'recurring' | 'once'>('all')
const selectedId = ref('')
const modalOpen = ref(false)
const editingDelegation = ref<Delegation | null>(null)
const openMenuId = ref('')
const probing = ref(false)

const onlineExecutors = computed(() => executors.value.filter((e) => e.online))
const pausedCount = computed(() => delegations.value.filter((d) => d.status === 'paused').length)
const errorCount = computed(() => delegations.value.filter((d) => d.status === 'error').length)

const selectedDelegation = computed(() =>
  delegations.value.find((d) => d.id === selectedId.value) || null,
)

const filtered = computed(() => {
  const term = q.value.trim().toLowerCase()
  return delegations.value.filter((d) => {
    const mode = d.executionMode === 'once' || d.frequency?.type === 'once' ? 'once' : 'recurring'
    if (execFilter.value !== 'all' && mode !== execFilter.value) return false
    if (statusFilter.value !== 'all' && d.status !== statusFilter.value) return false
    if (!term) return true
    return [d.name, d.brand, d.goal, d.brief].some((s) => String(s || '').toLowerCase().includes(term))
  })
})

function scheduleSummary(d: Delegation) {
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

function fmtNextRun(d: Delegation) {
  if (d.status !== 'enabled' || !d.nextRunAt) return t('delegation.schedule.unscheduled')
  return new Date(d.nextRunAt).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function resolvedAccountsOf(d: Delegation): Account[] {
  const ids = new Set<string>(d.accounts || [])
  for (const gid of d.accountGroups || []) {
    for (const a of accountsInGroup(gid)) ids.add(a.id)
  }
  return [...ids].map((id) => accountById(id)).filter((x): x is Account => !!x)
}

const avatarOf = (a: Account) => loginOf(a.id)?.avatar || ''

function statusLabel(d: Delegation) {
  if (runningOf(d.id)) return t('delegation.running')
  return t(`delegation.status.${d.status || 'paused'}`)
}

function lastOutcomeText(d: Delegation) {
  const run = runningOf(d.id)
  if (run) return t('delegation.outcome.running', { title: run.topicTitle || t('delegation.outcome.preparingShort') })
  const wait = waitingOf(d.id)
  if (wait) return wait.error || t('delegation.outcome.queueWaiting')
  const last = lastRunOf(d.id)
  if (!last) return t('delegation.outcome.never')
  if (last.status === 'completed' || last.status === 'partial' || last.status === 'pending_action') {
    const date = new Date(last.finishedAt || last.startedAt).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
    return t('delegation.outcome.delivered', { title: last.topicTitle || t('delegation.outcome.deliveredFallback'), date })
  }
  if (last.status === 'failed') return t('delegation.outcome.failed', { error: last.errorMessage || t('delegation.outcome.failedFallback') })
  if (last.status === 'cancelled') return t('delegation.outcome.cancelled')
  return t('delegation.outcome.preparingShort')
}

function weeklyDeliveredOf(id: string) {
  return summary.value.deliveredThisWeekByDlg?.[id] || 0
}

function openCreate() {
  editingDelegation.value = null
  modalOpen.value = true
}

function openEdit(d: Delegation) {
  editingDelegation.value = d
  modalOpen.value = true
  openMenuId.value = ''
}

function onSaved(res: { id?: string; trial?: { ok?: boolean; error?: string } | null }, isCreate: boolean) {
  modalOpen.value = false
  if (isCreate && res.id) {
    selectedId.value = res.id
    if (res.trial && res.trial.ok === false) {
      toast(res.trial.error || t('delegation.toast.createdTrialFailed'), 'info')
    } else {
      toast(t('delegation.toast.createdTrialOk'), 'ok')
    }
  } else {
    toast(t('delegation.toast.updated'), 'ok')
  }
}

async function handleRunNow(d: Delegation) {
  openMenuId.value = ''
  const res = await runNow(d.id)
  if (res.ok) toast(t('delegation.toast.runNowOk'), 'ok')
  else toast(res.error || t('delegation.toast.runNowFail'), 'fail')
}

async function handleStop(d: Delegation) {
  openMenuId.value = ''
  const res = await stop(d.id)
  if (res.ok) toast(t('delegation.detail.stopTask'), 'info')
  else toast(res.error || t('delegation.toast.opFail'), 'fail')
}

async function handleToggle(d: Delegation) {
  openMenuId.value = ''
  const next = d.status !== 'enabled'
  const res = await toggle(d.id, next)
  if (res.ok) toast(next ? t('delegation.detail.toastEnabled') : t('delegation.detail.toastPaused'), 'ok')
  else toast(res.error || t('delegation.toast.opFail'), 'fail')
}

async function handleDuplicate(d: Delegation) {
  openMenuId.value = ''
  const res = await duplicate(d.id)
  if (res.ok) toast(t('delegation.toast.duplicated'), 'ok')
  else toast(res.error || t('delegation.toast.dupFail'), 'fail')
}

async function handleSaveAsRecurring(d: Delegation) {
  openMenuId.value = ''
  const res = await saveAsRecurring(d.id)
  if (res.ok) {
    toast(t('delegation.toastSavedRecurring'), 'ok')
    if (res.id) selectedId.value = res.id
  } else {
    toast(res.error || t('delegation.toastSavedRecurringFail'), 'fail')
  }
}

async function handleDelete(d: Delegation) {
  openMenuId.value = ''
  const ok = await confirm({
    title: t('delegation.toast.deleteTitle'),
    message: t('delegation.toast.deleteMsg', { name: d.name }),
    confirmText: t('delegation.toast.deleteConfirm'),
    cancelText: t('common.cancel'),
  })
  if (!ok) return
  const res = await remove(d.id)
  if (res.ok) toast(t('delegation.toast.deleted'), 'ok')
  else toast(res.error || t('delegation.toast.deleteFail'), 'fail')
}

async function handleProbe() {
  probing.value = true
  const res = await probeExecutor()
  probing.value = false
  if (res.ok) toast(t('delegation.toast.probed'), 'ok')
  else toast(res.error || t('delegation.toast.probeFail'), 'fail')
}

function closeMenus(e: MouseEvent) {
  const el = e.target as HTMLElement | null
  if (!el?.closest('[data-dlg-menu]')) openMenuId.value = ''
}

onMounted(() => document.addEventListener('click', closeMenus))
onBeforeUnmount(() => document.removeEventListener('click', closeMenus))
</script>

<template>
  <div class="flex flex-col pb-10">
    <DelegationDetailView
      v-if="selectedDelegation"
      :delegation="selectedDelegation"
      :running="runningOf(selectedDelegation.id)"
      :waiting="waitingOf(selectedDelegation.id)"
      :runs="runsOf(selectedDelegation.id)"
      :works="worksOf(selectedDelegation.id)"
      :topic-queue="topicQueueOf(selectedDelegation.id)"
      :stats="statsOf(selectedDelegation.id)"
      :executors="executors"
      :on-toggle="toggle"
      :on-run-now="runNow"
      :on-stop="stop"
      :on-duplicate="duplicate"
      :on-delete="remove"
      :on-retry-run="retryRun"
      :on-recreate-run="recreate"
      :on-review-work="reviewWork"
      :on-publish-work="publishWork"
      :on-promote-trial="promoteTrialWork"
      :on-save-as-recurring="saveAsRecurring"
      :on-queue-reorder="queueReorder"
      :on-queue-remove="queueRemove"
      :on-queue-fill="queueFill"
      @edit="openEdit(selectedDelegation)"
      @back="selectedId = ''"
    />

    <template v-else>
      <div class="station-toolbar">
        <div class="flex flex-wrap items-center justify-between gap-2.5">
          <SearchField v-model="q" :placeholder="t('delegation.searchPlaceholder')" :label="t('delegation.searchLabel')" />
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="btn-ghost !h-9 !w-9 !p-0"
              :title="t('delegation.probeTitle')"
              :aria-label="t('delegation.probeTitle')"
              :disabled="probing"
              @click="handleProbe"
            >
              <Cpu :size="15" :class="probing && 'animate-pulse'" />
            </button>
            <button
              type="button"
              class="btn-ghost !h-9 !w-9 !p-0"
              :title="t('delegation.refreshTitle')"
              :aria-label="t('delegation.refreshTitle')"
              @click="reload({ fresh: true })"
            >
              <RefreshCw :size="15" :class="loading && 'animate-spin'" />
            </button>
            <button
              type="button"
              class="btn btn-primary !h-9 !px-3.5"
              :disabled="isRemote"
              @click="openCreate"
            >
              <Plus :size="15" />{{ t('delegation.create') }}
            </button>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div class="flex flex-wrap items-center gap-1">
            <button type="button" class="seg" :class="statusFilter === 'all' && 'is-selected'" @click="statusFilter = 'all'">
              {{ t('delegation.filter.all') }} <span class="font-medium tabular-nums">{{ delegations.length }}</span>
            </button>
            <button type="button" class="seg" :class="statusFilter === 'enabled' && 'is-selected'" @click="statusFilter = 'enabled'">
              {{ t('delegation.filter.enabled') }} <span class="font-medium tabular-nums">{{ summary.activeCount }}</span>
            </button>
            <button type="button" class="seg" :class="statusFilter === 'paused' && 'is-selected'" @click="statusFilter = 'paused'">
              {{ t('delegation.filter.paused') }} <span class="font-medium tabular-nums">{{ pausedCount }}</span>
            </button>
            <button type="button" class="seg" :class="statusFilter === 'error' && 'is-selected'" @click="statusFilter = 'error'">
              {{ t('delegation.filter.error') }} <span class="font-medium tabular-nums">{{ errorCount }}</span>
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-1">
            <button type="button" class="seg" :class="execFilter === 'all' && 'is-selected'" @click="execFilter = 'all'">
              {{ t('delegation.execFilter.all') }}
            </button>
            <button type="button" class="seg" :class="execFilter === 'recurring' && 'is-selected'" @click="execFilter = 'recurring'">
              {{ t('delegation.execFilter.recurring') }}
            </button>
            <button type="button" class="seg" :class="execFilter === 'once' && 'is-selected'" @click="execFilter = 'once'">
              {{ t('delegation.execFilter.once') }}
            </button>
          </div>

          <button
            type="button"
            class="ml-auto inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-aux text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
            :title="t('delegation.probeTitle')"
            @click="handleProbe"
          >
            <span
              class="h-1.5 w-1.5 rounded-full"
              :style="{ background: onlineExecutors.length ? 'var(--app-success-text)' : 'var(--app-danger-text)' }"
            />
            <span>{{ onlineExecutors.length ? t('delegation.executorOnline', { n: onlineExecutors.length }) : t('delegation.executorOffline') }}</span>
          </button>
        </div>
      </div>

      <div
        v-if="!hasProPlan"
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/25 bg-accent-soft/45 px-4 py-2.5"
      >
        <span class="flex items-center gap-2 text-xs font-medium text-ink">
          <Gem :size="13" class="shrink-0 text-accent" />
          {{ t('delegation.proRibbon') }}
        </span>
        <button type="button" class="btn btn-primary !h-7 !px-3 text-xs" @click="openUpgradeGate('auto_collect')">
          {{ t('delegation.proUpgrade') }}
        </button>
      </div>

      <section class="card mb-4 grid grid-cols-2 divide-y divide-line !p-0 lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        <div class="px-5 py-3.5">
          <span class="text-aux text-ink-3">{{ t('delegation.metrics.active') }}</span>
          <p class="mt-1 text-metric tabular-nums text-ink">{{ summary.activeCount }}</p>
        </div>
        <div class="px-5 py-3.5">
          <span class="text-aux text-ink-3">{{ t('delegation.metrics.delivered') }}</span>
          <p class="mt-1 text-metric tabular-nums text-ink">{{ summary.deliveredThisWeek }}</p>
        </div>
        <div class="px-5 py-3.5">
          <span class="text-aux text-ink-3">{{ t('delegation.metrics.pendingReview') }}</span>
          <p
            class="mt-1 text-metric tabular-nums"
            :style="{ color: summary.pendingReviewCount > 0 ? 'var(--app-accent)' : 'var(--app-ink)' }"
          >
            {{ summary.pendingReviewCount }}
          </p>
        </div>
        <div class="px-5 py-3.5">
          <span class="text-aux text-ink-3">{{ t('delegation.metrics.attention') }}</span>
          <p
            class="mt-1 text-metric tabular-nums"
            :style="{ color: summary.attentionCount > 0 ? 'var(--app-danger-text)' : 'var(--app-ink)' }"
          >
            {{ summary.attentionCount }}
          </p>
        </div>
      </section>

      <p
        v-if="error"
        class="mb-4 rounded-lg border border-[var(--app-danger-text)]/30 bg-[var(--app-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--app-danger-text)]"
      >
        {{ error }}
      </p>

      <div v-if="!filtered.length" class="flex flex-col items-center justify-center py-20 text-center">
        <IconImage :size="28" class="text-ink-3 opacity-60" />
        <p class="mt-3 text-sm text-ink-2">{{ delegations.length ? t('delegation.emptyFiltered') : t('delegation.empty') }}</p>
        <button v-if="!delegations.length" type="button" class="btn btn-primary mt-4" :disabled="isRemote" @click="openCreate">
          <Plus :size="15" />{{ t('delegation.emptyCta') }}
        </button>
      </div>

      <div v-else class="card divide-y divide-line !p-0">
        <div
          v-for="d in filtered"
          :key="d.id"
          class="group flex cursor-pointer flex-wrap items-center gap-4 px-5 py-4 transition-colors first:rounded-t-[var(--app-radius-lg)] last:rounded-b-[var(--app-radius-lg)] hover:bg-surface-2/50"
          @click="selectedId = d.id"
        >
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="truncate text-[15px] font-medium text-ink">{{ d.name }}</span>
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-medium"
                :class="runningOf(d.id) ? 'status-creating text-ink' : d.status === 'enabled' ? 'bg-[var(--app-success-soft)] text-[var(--app-success-text)]' : d.status === 'error' ? 'bg-[var(--app-danger-soft)] text-[var(--app-danger-text)]' : 'bg-surface-2 text-ink-3'"
              >
                {{ statusLabel(d) }}
              </span>
              <span v-if="d.brand" class="text-aux text-ink-2">{{ d.brand }}</span>
              <span class="inline-flex items-center gap-1 text-aux text-ink-3">
                <Film v-if="d.form === 'video'" :size="13" />
                <IconImage v-else :size="13" />
                {{ d.form === 'video' ? t('delegation.form.video') : t('delegation.form.text') }}
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-aux text-ink-3">
              <span>{{ scheduleSummary(d) }}</span>
              <span v-if="d.executionMode !== 'once' && d.status === 'enabled' && d.nextRunAt" class="tabular-nums">{{ t('delegation.nextRunLabel', { time: fmtNextRun(d) }) }}</span>
              <span>·</span>
              <span
                class="truncate"
                :style="{ color: d.status === 'error' || lastRunOf(d.id)?.status === 'failed' ? 'var(--app-danger-text)' : undefined }"
              >
                {{ lastOutcomeText(d) }}
              </span>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-4 pl-4 sm:pl-0" @click.stop>
            <div v-if="resolvedAccountsOf(d).length" class="hidden items-center -space-x-1 sm:flex">
              <AccountAvatar
                v-for="a in resolvedAccountsOf(d).slice(0, 3)"
                :key="a.id"
                :src="avatarOf(a)"
                :platform="a.platform"
                :size="18"
              />
            </div>

            <div class="min-w-[78px] text-right">
              <span class="text-aux tabular-nums text-ink-2">{{ t('delegation.weeklyDeliveredLabel', { n: weeklyDeliveredOf(d.id) }) }}</span>
            </div>

            <div class="flex items-center gap-1">
              <button
                v-if="runningOf(d.id)"
                type="button"
                class="btn-ghost !h-8 !w-8 !p-0 !text-[var(--app-danger-text)]"
                :title="t('delegation.detail.stopRunning')"
                :aria-label="t('delegation.detail.stopRunning')"
                @click="handleStop(d)"
              >
                <Square :size="15" />
              </button>
              <button
                v-else
                type="button"
                class="btn-ghost !h-8 !w-8 !p-0"
                :title="t('delegation.runNow')"
                :aria-label="t('delegation.runNow')"
                @click="handleRunNow(d)"
              >
                <Play :size="15" />
              </button>

              <div class="relative" data-dlg-menu>
                <button
                  type="button"
                  class="btn-ghost !h-8 !w-8 !p-0"
                  :title="t('common.more')"
                  :aria-label="t('common.more')"
                  @click.stop="openMenuId = openMenuId === d.id ? '' : d.id"
                >
                  <MoreHorizontal :size="15" />
                </button>

                <div
                  v-if="openMenuId === d.id"
                  class="absolute right-0 top-full z-20 mt-1.5 w-36 overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-[var(--app-shadow-lg)]"
                >
                  <button
                    type="button"
                    class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-2"
                    @click="handleRunNow(d)"
                  >
                    <Play :size="15" />{{ t('delegation.runNow') }}
                  </button>
                  <button
                    type="button"
                    class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-2"
                    @click="openEdit(d)"
                  >
                    <Pencil :size="15" />{{ t('common.edit') }}
                  </button>
                  <button
                    type="button"
                    class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-2"
                    @click="handleToggle(d)"
                  >
                    <Pause v-if="d.status === 'enabled'" :size="15" />
                    <Play v-else :size="15" />
                    {{ d.status === 'enabled' ? t('delegation.detail.pauseTitle') : t('delegation.detail.resumeTitle') }}
                  </button>
                  <button
                    v-if="d.executionMode === 'once'"
                    type="button"
                    class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-2"
                    @click="handleSaveAsRecurring(d)"
                  >
                    <Repeat :size="15" />{{ t('delegation.saveAsRecurring') }}
                  </button>
                  <button
                    type="button"
                    class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-ink transition-colors hover:bg-surface-2"
                    @click="handleDuplicate(d)"
                  >
                    <Copy :size="15" />{{ t('delegation.detail.duplicateTitle') }}
                  </button>
                  <div class="my-1 border-t border-line" />
                  <button
                    type="button"
                    class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[var(--app-danger-text)] transition-colors hover:bg-[var(--app-danger-soft)]"
                    @click="handleDelete(d)"
                  >
                    <Trash2 :size="15" />{{ t('delegation.detail.deleteTitle') }}
                  </button>
                </div>
              </div>

              <button
                type="button"
                class="btn-ghost !h-8 !w-8 !p-0"
                :title="t('delegation.viewDetail')"
                :aria-label="t('delegation.viewDetail')"
                @click="selectedId = d.id"
              >
                <ChevronRight :size="15" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <DelegationFormModal
      :open="modalOpen"
      :initial="editingDelegation"
      :executors="executors"
      :on-save="save"
      :on-parse-intent="parseIntent"
      @close="modalOpen = false"
      @saved="onSaved"
    />
  </div>
</template>
