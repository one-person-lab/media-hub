import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})

import { onBeforeUnmount, ref } from 'vue'
import { holdSelfWrite, setHoldAutoRefresh } from '../data/store'

export type DelegationStatus = 'enabled' | 'paused' | 'error'
export type ExecutionMode = 'once' | 'recurring'
export type TopicMode = 'single_topic' | 'queue' | 'auto'
export type RunStatus = 'waiting' | 'running' | 'pending_action' | 'completed' | 'partial' | 'failed' | 'cancelled'
export type DeliveryMode = 'studio' | 'platform_draft' | 'draft' | 'review' | 'auto_publish'

export type CreationMethod = 'original' | 'reference' | 'adapt'
export type ProductPlacement = 'none' | 'natural' | 'focused'

export type DelegationCreationConfig = {
  creationMethod: CreationMethod
  contentType: string
  productPlacement: ProductPlacement
  productPromoDetails?: string
  referenceSource?: { title?: string; url?: string; script?: string; rel?: string } | null
  adaptSource?: { workKey?: string; title?: string; rel?: string; text?: string } | null
  contentTemplateKey?: string
  resources?: {
    spec: boolean
    tone: boolean
    accountPositioning: boolean
    kb: boolean
    assets: boolean
  }
  perAccountAdapt?: boolean
  singleTopic?: string
}

export type DelegationFrequency = {
  type: 'once' | 'daily' | 'weekly' | 'interval'
  at: string[]
  days: number[]
  intervalDays?: number
  timezone?: string
}

export type DelegationTemplate = {
  mode: 'auto' | 'manual'
  key: string
  packKey?: string
  layout: string
  theme: string
  pages: number
  includeClosing: boolean
  videoTemplateKey?: string
}

export type DelegationExecutor = {
  agent: 'auto' | 'antigravity' | 'codebuddy' | 'codex' | 'claude'
  model?: string
  effort?: string
}

export type DelegationTopicPolicy = {
  sources: ('user' | 'brand_kb' | 'high_perf' | 'benchmark' | 'hot' | 'original')[]
  allowOriginal: boolean
  requireExternal: boolean
  keywords: string[]
  minLeft?: number
  fillCount?: number
  fillEnabled?: boolean
}

export type DelegationAdvanced = {
  limitMinutes: number | null
  maxRetries: number
  maxConsecutiveFailures: number
  catchupPolicy: 'merge' | 'skip'
}

export type Delegation = {
  creationGroupId?: string
  id: string
  name: string
  icon: string
  status: DelegationStatus
  enabled: boolean
  executionMode: ExecutionMode
  brand: string
  form: 'image' | 'video'
  goal: string
  brief: string
  accounts: string[]
  accountGroups?: string[]
  frequency: DelegationFrequency
  timezone: string
  at: string[]
  days: number[]
  template: DelegationTemplate
  card: { layout: string; theme: string; pages: number }
  deliveryMode: DeliveryMode
  autoPublishAuthorized: boolean
  executor: DelegationExecutor
  topicMode?: TopicMode
  topicPolicy: DelegationTopicPolicy
  creationConfig?: DelegationCreationConfig
  queue: { minLeft: number; keywords: string[]; fillCount: number; fillEnabled?: boolean }
  advanced: DelegationAdvanced
  limitMinutes?: number | null
  trialPassed: boolean
  consecutiveFailures: number
  lastErrorCode: string
  lastError: string
  lastSuggestion: string
  nextRunAt: number | null
  createdAt: string
  updatedAt: string
}

export type RunStageState = {
  status: 'running' | 'done' | 'failed' | 'skipped'
  startedAt?: number
  finishedAt?: number
  summary?: string
  error?: string
}

export type DelegationRun = {
  id: string
  delegationId: string
  delegationName: string
  episodeNo: number
  taskId: string
  triggerType: 'trial' | 'manual' | 'schedule' | 'retry'
  dryRun: boolean
  status: RunStatus
  currentStage: string
  topicTitle: string
  topicRel: string
  topicSource: string
  stages: Record<string, RunStageState>
  artifacts: {
    title?: string
    topic?: { title: string; rel: string; source: string; answer?: string }
    drafts?: { platform: string; account?: string; rel: string }[]
    slug?: string
    cardJsonRel?: string
    videoRel?: string
    videoCoverUrl?: string
    quality?: {
      passed: boolean
      summary: string
      checks: { name: string; passed: boolean; detail: string }[]
      warnings?: string[]
    }
    workId?: string
    [k: string]: unknown
  }
  errorCode: string
  errorMessage: string
  errorSuggestion: string
  errorRecoverable: boolean
  logsText: string
  startedAt: number
  finishedAt: number | null
  durationSec: number
}

export type PlatformVersionItem = {
  accountId: string
  platform: string
  rel: string
  title?: string
  draftStatus?: 'ready' | 'draft_saved' | 'published' | 'failed'
  error?: string
}

export type DelegationWork = {
  id: string
  delegationId: string
  runId: string
  workKey: string
  topicRel: string
  title: string
  brand: string
  form: 'image' | 'video'
  coverUrl: string
  videoUrl: string
  platforms: string[]
  draftRels: string[]
  platformVersions?: PlatformVersionItem[]
  isTrial?: boolean
  quality: {
    passed?: boolean
    summary?: string
    checks?: { name: string; passed: boolean; detail: string }[]
    warnings?: string[]
  }
  reviewStatus: 'pending_review' | 'approved' | 'rejected' | 'published'
  publishStatus: 'unpublished' | 'draft_saved' | 'published' | 'failed'
  publishIdempotency: Record<string, { status: string; rel?: string; error?: string; at?: number }>
  reviewerNote: string
  createdAt: number
  updatedAt: number
}

export type TopicQueueEntry = {
  queueId?: string
  title: string
  rel?: string
  source?: string
  judge?: string
}

export type DelegationStats = {
  delegationId: string
  totalRuns: number
  completedRuns: number
  partialRuns: number
  failedRuns: number
  successRate: number
  avgDurationSec: number
  formalWorksCount: number
  weeklyDelivered: number
  trialWorksCount: number
  pendingReviewCount: number
  approvedCount: number
  draftSavedCount: number
  platforms: string[]
}

export type DelegationSummary = {
  activeCount: number
  deliveredThisWeek: number
  pendingReviewCount: number
  attentionCount: number
  trialWorksCount?: number
  deliveredThisWeekByDlg: Record<string, number>
}

export type ExecutorInfo = {
  id: string
  label: string
  installed: boolean
  online: boolean
  reason?: string
  latencyMs?: number
  models?: { id: string; label: string }[]
}

export type ExecutorCapabilities = {
  browser: boolean
  cardRender: boolean
  ffmpeg: boolean
  openfilm: boolean
  tts: boolean
}

export type WaitingTask = {
  taskId: string
  delegationId: string
  triggerType: string
  availableAt: number
  attempt: number
  maxAttempts: number
  resumeStage: string
  error: string
}

export type EpisodeRun = {
  id: string
  name: string
  no: number
  startedAt: number
  finishedAt: number | null
  topicRel: string
  outcome: 'running' | 'stopped' | 'failed' | 'drafted' | 'pushed' | 'waiting-publish'
  error: string
  stages: Record<string, string>
  stageSec: Record<string, number>
  minutes: number
  drafts: { platform: string; rel: string }[]
  cardRel: string
  pngCount: number
  pushSteps: { platform: string; ok: boolean; error?: string }[]
  waiting: string[]
  dryRun: boolean
}

export type RunningEpisode = {
  id: string
  runId?: string
  name: string
  episodeNo: number
  topicTitle: string
  stage: string
  stageSec: number
  pngCount: number
  expectPages: number
}

export type QueuePeek = { left: number; days: number; top: { title: string; rel: string }[] }

type DelegateState = {
  ok?: boolean
  mode?: 'local' | 'remote'
  delegations?: Delegation[]
  running?: RunningEpisode[]
  waitingQueue?: WaitingTask[]
  recent?: EpisodeRun[]
  runs?: DelegationRun[]
  works?: DelegationWork[]
  summary?: DelegationSummary
  executors?: ExecutorInfo[]
  capabilities?: ExecutorCapabilities
  queues?: Record<string, QueuePeek>
  topicQueues?: Record<string, TopicQueueEntry[]>
  statsByDlg?: Record<string, DelegationStats>
  error?: string
}

export type IntentRecommendation = {
  name?: string
  goal?: string
  executionMode?: ExecutionMode
  brand?: string
  form?: 'image' | 'video'
  frequency?: DelegationFrequency
  creationConfig?: Partial<DelegationCreationConfig>
  template?: Partial<DelegationTemplate>
  accounts?: string[]
  deliveryMode?: DeliveryMode
  topicMode?: TopicMode
  highlights?: string[]
}

export type PostResult = DelegateState & {
  id?: string
  started?: boolean
  stopped?: boolean
  retrying?: boolean
  partial?: boolean
  trial?: { ok?: boolean; error?: string; started?: boolean } | null
  work?: DelegationWork
  recommendation?: IntentRecommendation
  results?: { account: string; status: string; ok?: boolean; skipped?: boolean }[]
}

const delegations = ref<Delegation[]>([])
const running = ref<RunningEpisode[]>([])
const waitingQueue = ref<WaitingTask[]>([])
const recent = ref<EpisodeRun[]>([])
const runs = ref<DelegationRun[]>([])
const works = ref<DelegationWork[]>([])
const summary = ref<DelegationSummary>({
  activeCount: 0,
  deliveredThisWeek: 0,
  pendingReviewCount: 0,
  attentionCount: 0,
  deliveredThisWeekByDlg: {},
})
const executors = ref<ExecutorInfo[]>([])
const capabilities = ref<ExecutorCapabilities>({
  browser: false,
  cardRender: false,
  ffmpeg: false,
  openfilm: false,
  tts: false,
})
const queues = ref<Record<string, QueuePeek>>({})
const topicQueues = ref<Record<string, TopicQueueEntry[]>>({})
const statsByDlg = ref<Record<string, DelegationStats>>({})
const mode = ref<'local' | 'remote'>('local')
const error = ref('')
const loading = ref(false)

let timer: ReturnType<typeof setInterval> | null = null
let inflight: Promise<void> | null = null
let holdTaken = false

const POLL_MS = 4_000

function applyPayload(o: DelegateState) {
  if (o.mode) mode.value = o.mode === 'remote' ? 'remote' : 'local'
  if (o.delegations) delegations.value = o.delegations
  if (o.running) running.value = o.running
  if (o.waitingQueue) waitingQueue.value = o.waitingQueue
  if (o.recent) recent.value = o.recent
  if (o.runs) runs.value = o.runs
  if (o.works) works.value = o.works
  if (o.summary) summary.value = o.summary
  if (o.executors) executors.value = o.executors
  if (o.capabilities) capabilities.value = o.capabilities
  if (o.queues) queues.value = o.queues
  if (o.topicQueues) topicQueues.value = o.topicQueues
  if (o.statsByDlg) statsByDlg.value = o.statsByDlg
}

function startTimer() {
  if (timer) return
  timer = setInterval(() => {
    if (running.value.length || waitingQueue.value.length) void load()
  }, POLL_MS)
}

function stopTimer() {
  if (timer) clearInterval(timer)
  timer = null
}

function syncRunning() {
  if (running.value.length || waitingQueue.value.length) {
    if (running.value.length && !holdTaken) {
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

function load({ fresh = false }: { fresh?: boolean } = {}): Promise<void> {
  if (inflight) return fresh ? inflight.then(() => load({ fresh: true })) : inflight
  if (!delegations.value.length) loading.value = true
  inflight = (async () => {
    try {
      const o = (await (await fetch('/__delegate')).json()) as DelegateState
      if (!o?.ok) {
        error.value = o?.error || tt('err.notReady')
        return
      }
      error.value = ''
      applyPayload(o)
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

async function post(body: Record<string, unknown>): Promise<PostResult> {
  holdSelfWrite()
  let o: PostResult
  try {
    const r = await fetch('/__delegate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    o = await r.json().catch(() => ({ ok: false, error: tt('err.notJson') }))
  } catch (e) {
    o = { ok: false, error: String((e as Error).message || e) }
  }
  applyPayload(o)
  await load({ fresh: true })
  if (o?.ok === false) error.value = o.error || tt('err.opFail')
  return o
}

const runsOf = (id: string) => runs.value.filter((r) => r.delegationId === id).sort((a, b) => b.startedAt - a.startedAt)
const worksOf = (id: string) => works.value.filter((w) => w.delegationId === id).sort((a, b) => b.createdAt - a.createdAt)
const lastRunOf = (id: string) => runsOf(id)[0] || null
const runningOf = (id: string) => running.value.find((r) => r.id === id) || null
const waitingOf = (id: string) => waitingQueue.value.find((w) => w.delegationId === id) || null

const save = (d: Partial<Delegation>, opts: { runTrial?: boolean } = {}) =>
  post({ action: 'save', delegation: d, ...(opts.runTrial ? { runTrial: true } : {}) })

const duplicate = (id: string) => post({ action: 'duplicate', id })
const toggle = (id: string, enabled: boolean) => post({ action: 'enable', id, enabled })
const remove = (id: string) => post({ action: 'delete', id })
const runNow = (id: string, dryRun = false) => post({ action: 'run-now', id, dryRun })
const stop = (id: string) => post({ action: 'stop', id })
const retryRun = (runId: string, resumeStage = '') => post({ action: 'retry', runId, resumeStage })
const recreate = (runId: string) => post({ action: 'recreate', runId })
const reviewWork = (workId: string, reviewAction: 'approve' | 'reject', note = '') =>
  post({ action: 'review-work', workId, reviewAction, note })
const publishWork = (workId: string, modeArg: 'draft' | 'publish' = 'draft', accountsList: string[] = [], onlyFailed = false) =>
  post({ action: 'publish-work', workId, mode: modeArg, accounts: accountsList, onlyFailed })
const promoteTrialWork = (workId: string) => post({ action: 'promote-trial-work', workId })
const saveAsRecurring = (id: string) => post({ action: 'save-as-recurring', id })
const parseIntent = async (prompt: string, useLlm = false): Promise<PostResult> => {
  try {
    const r = await fetch('/__delegate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'parse-intent', prompt, useLlm }),
    })
    return await r.json().catch(() => ({ ok: false, error: tt('err.notJson') }))
  } catch (e) {
    return { ok: false, error: String((e as Error).message || e) }
  }
}
const queueReorder = (delegationId: string, items: TopicQueueEntry[]) =>
  post({ action: 'queue-reorder', delegationId, items })
const queueRemove = (delegationId: string, item: TopicQueueEntry) =>
  post({ action: 'queue-remove', delegationId, item })
const queueFill = (delegationId: string, count = 3) =>
  post({ action: 'queue-fill', delegationId, count })
const topicQueueOf = (id: string) => topicQueues.value[id] || []
const statsOf = (id: string) => statsByDlg.value[id] || null
const probeExecutor = (executorId = '') => post({ action: 'probe-executor', executorId })

export function useDelegation() {
  void load()

  onBeforeUnmount(() => {
    if (!running.value.length && !waitingQueue.value.length) stopTimer()
  })

  return {
    delegations,
    running,
    waitingQueue,
    recent,
    runs,
    works,
    summary,
    executors,
    capabilities,
    queues,
    topicQueues,
    statsByDlg,
    mode,
    error,
    loading,
    reload: load,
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
  }
}
