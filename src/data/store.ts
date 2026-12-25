
import type { CreationRecord } from '../lib/creationSelection'
import { computed, reactive, ref } from 'vue'
import { buildBaseline, scoreData, scorePercent, patternOf } from '../../scripts/work-score-core.mjs'
import { nextActionOf, patternLabelOf } from '../../scripts/lesson-core.mjs'
import { failLine } from '../../scripts/error-catalog.mjs'
import type { CollectTask } from './syncLabels'
import type { CollectRun, RunReading } from './runTypes'
import { i18n } from '../locales'
import { detailFromHash } from '../lib/hash'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})

export type { CollectTask } from './syncLabels'
export { SYNC_TASK_LABEL } from './syncLabels'
export type { RunPlatform, CollectRun, RunSurfaceState, RunReading } from './runTypes'


async function loadGenerated(tries: number): Promise<Record<string, any>> {
  try {
    
    const r = await fetch('generated.json', { cache: 'no-store' })
    
    if (r.status === 401) return { viewer: 'guest' }
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return await r.json()
  } catch (e) {
    if (tries <= 1) throw new Error(tt('store.loadFail'))
    await new Promise((ok) => setTimeout(ok, 600))
    return loadGenerated(tries - 1)
  }
}
const raw: Record<string, any> = await loadGenerated(4)


let holdRefresh = true
export function setHoldAutoRefresh(on: boolean) {
  holdRefresh = on
}

let refreshPending = false
function releaseHold() {
  holdRefresh = false
  if (refreshPending) {
    refreshPending = false
    location.reload()
  }
}
let holdProbeSettled = false
const holdProbeFallback = setTimeout(() => {
  if (!holdProbeSettled) releaseHold()
}, 5000)

export function resolveAutoRefreshHold(running: boolean) {
  holdProbeSettled = true
  clearTimeout(holdProbeFallback)
  if (running) holdRefresh = true
  else releaseHold()
}


const SELF_WRITE_WINDOW = 30_000
let selfWriteUntil = 0
export function holdSelfWrite() {
  selfWriteUntil = Date.now() + SELF_WRITE_WINDOW
}

function swap<T>(into: T[], next: T[]) {
  into.splice(0, into.length, ...next)
}

function reassign<K extends string, V>(into: Record<K, V>, next: Record<string, V>) {
  for (const k of Object.keys(into)) delete into[k as K]
  Object.assign(into, next)
}


let cardTable: Record<string, unknown> = (raw as Record<string, any>).cards ?? {}

function toArticles(list: unknown): Article[] {
  return (Array.isArray(list) ? list : []).map((a: any) => {
    const art: any = { ...a, draftPushed: a.draftPushed ?? {} }
    
    if (!art.card && art.cardSlug) art.card = cardTable[art.cardSlug] ?? null
    return art
  })
}


function swapTables(j: Record<string, any>) {
  cardTable = (j.cards ?? cardTable) as Record<string, unknown>
  swap(articles, toArticles(j.articles))
  swap(readings, (j.readings ?? []) as Reading[])
  swap(viral, (j.viral ?? []) as ViralItem[])
  swap(topics, (j.topics ?? []) as TopicCard[])
  
  swap(accounts, ((j.accounts ?? []) as Account[]).map((a) => ({ ...a, id: a.id || a.platform, group: a.group || DEFAULT_GROUP_ID, publishMode: a.publishMode || DEFAULT_PUBLISH_MODE })))
  swap(accountGroups, normGroups(j.accountGroups))
  
  reassign(platformPublishModes, (j.platformPublishModes ?? {}) as Record<string, PublishMode[]>)
  swap(videoDraftPlatforms, Array.isArray(j.videoDraftPlatforms) ? j.videoDraftPlatforms as string[] : [])
  swap(videoDirectPlatforms, Array.isArray(j.videoDirectPlatforms) ? j.videoDirectPlatforms as string[] : [])
  reassign(loginState.platforms, (j.loginState?.platforms ?? {}) as Record<string, LoginEntry>)
  loginState.checkedAt = j.loginState?.checkedAt
  
  viralScope.value = (j.viralConfig ?? null) as ViralScope | null
  
  swap(products, (j.products ?? []) as string[])
  swap(productProfiles, (j.productProfiles ?? []) as ProductProfile[])
  
  if (j.cardThemes) {
    swap(cardThemes.themes, (j.cardThemes.themes ?? []) as CardTheme[])
    swap(cardThemes.layouts, (j.cardThemes.layouts ?? []) as CardLayout[])
    cardThemes.default = j.cardThemes.default ?? cardThemes.default
    cardThemes.fontStack = j.cardThemes.fontStack ?? cardThemes.fontStack
    swap(cardThemes.fonts, (j.cardThemes.fonts ?? []) as CardFont[])
  }
  if (j.cardTemplates) {
    swap(cardTemplates.templates, (j.cardTemplates.templates ?? []) as CardTemplate[])
    cardTemplates.default = j.cardTemplates.default ?? cardTemplates.default
  }
  if (j.videoTemplates) {
    swap(videoTemplates.templates, (j.videoTemplates.templates ?? []) as VideoTemplate[])
    videoTemplates.default = j.videoTemplates.default ?? videoTemplates.default
  }
  if (j.videoGenres) swap(videoGenres, j.videoGenres as VideoGenre[])
  
  if (j.cardPacks) {
    swap(cardPacks.packs, (j.cardPacks.packs ?? []) as CardPack[])
    cardPacks.version = j.cardPacks.version ?? cardPacks.version
  }
  
  if (j.capabilities) {
    swap(capStages, (j.capabilities.stages ?? []) as CapStage[])
    swap(capExternal, (j.capabilities.external ?? []) as { name: string; status: string; desc: string }[])
    capUnregistered.skill = (j.capabilities.unregistered?.skill ?? []) as string[]
    capUnregistered.task = (j.capabilities.unregistered?.task ?? []) as string[]
  }
}


let resyncing = false
let resyncPending = false
export async function resync() {
  if (resyncing) {
    resyncPending = true
    return
  }
  resyncing = true
  do {
    resyncPending = false
    try {
      swapTables(await loadGenerated(3))
    } catch {
      location.reload()
      return
    }
  } while (resyncPending)
  resyncing = false
}


let absorbDepth = 0
export function absorbBroadcasts(): () => void {
  absorbDepth++
  return () => { absorbDepth = Math.max(0, absorbDepth - 1) }
}



export const dataError = ref<{ error: string; action?: string } | null>(null)


export const settingsPanel = ref<'config' | 'machine' | 'engine' | null>(null)


export const bridgeMode = ref<'local' | 'remote'>('local')

export const clientDownloadUrl = ref('')


export interface DownloadItem {
  id: string
  os: string
  arch: string
  minOS: string
  version: string
  fileName: string
  url: string
  size: number
  sizeText: string
  available: boolean
}
export const downloads = ref<DownloadItem[]>([])

export const downloadOpen = ref(false)
if (Array.isArray(raw.downloads)) downloads.value = raw.downloads


export const appVersion = ref('')
export const appBuild = ref<{ git: string; builtAt: string }>({ git: '', builtAt: '' })


export const officialClient = ref(false)
export const entitlementTier = ref('')
export const accountQuota = ref<number | null>(null)
export const brandQuota = ref<number | null>(null)
export const llmChannelReady = ref(true)

export const isRemote = computed(() => bridgeMode.value === 'remote')


export const loginViaGithub = ref(false)
export const loginViaGoogle = ref(false)
export const loginViaWechat = ref(false)
export const loginViaMail = ref(true)


export const isGuest = computed(() => raw.viewer === 'guest')


export const isDemoSite = computed(() => !!raw.demo)
if (raw.clientDownloadUrl) clientDownloadUrl.value = String(raw.clientDownloadUrl)


export const hasPushBridge = (account: string) => {
  const a = accounts.find((x) => x.id === account)
  
  const p = a?.pushPath
  return (p === undefined ? !!a?.hasScript : p !== '') && !isRemote.value
}


export async function refreshCapabilities() {
  try {
    const o = await (await fetch('/__capabilities', { cache: 'no-store' })).json()
    if (o?.mode === 'local' || o?.mode === 'remote') {
      bridgeMode.value = o.mode
      
      if (o.downloadUrl) clientDownloadUrl.value = o.downloadUrl
      if (Array.isArray(o.downloads)) downloads.value = o.downloads
      if (typeof o.version === 'string' && o.version) appVersion.value = o.version
      if (o.build && typeof o.build === 'object') {
        appBuild.value = {
          git: typeof o.build.git === 'string' ? o.build.git : '',
          builtAt: typeof o.build.builtAt === 'string' ? o.build.builtAt : '',
        }
      }
      if (o.auth) {
        loginViaGithub.value = !!o.auth.github
        loginViaGoogle.value = !!o.auth.google
        loginViaWechat.value = !!o.auth.wechat
        
        loginViaMail.value = !!o.auth.mail || o.mode === 'local'
      }
      officialClient.value = !!o.official
      accountQuota.value = Number.isInteger(o.entitlement?.caps?.limits?.accounts) ? o.entitlement.caps.limits.accounts : null
      brandQuota.value = Number.isInteger(o.entitlement?.caps?.limits?.products) ? o.entitlement.caps.limits.products : null
      entitlementTier.value = typeof o.entitlement?.tier === 'string' ? o.entitlement.tier : ''
      const routes = Array.isArray(o.llm?.routes) ? o.llm.routes : []
      llmChannelReady.value = routes.some((r: { id?: string; ready?: boolean }) => r.id === 'agent' && r.ready)
        || o.llm?.agents?.some((id: string) => ['claude', 'codex', 'codebuddy'].includes(id)) === true
    }
  } catch {
    
    bridgeMode.value = 'remote'
    loginViaGithub.value = false
    loginViaGoogle.value = false
    loginViaWechat.value = false
    loginViaMail.value = false
  }
}

export const capabilitiesReady = refreshCapabilities()

type SseMessage = { type?: string; error?: string; action?: string; id?: string; answer?: string }
const sseListeners = new Set<(msg: SseMessage) => void>()


export function onSseMessage(fn: (msg: SseMessage) => void) {
  sseListeners.add(fn)
}

try {
  if (!isGuest.value) new EventSource('__events').onmessage = (ev) => {
    let msg: SseMessage = {}
    try { msg = JSON.parse(ev.data) } catch {  }
    for (const fn of sseListeners) fn(msg)
    
    if (msg.type === 'chat-text') return
    if (msg.type === 'data-error') {
      dataError.value = { error: msg.error || tt('store.rebuildFail'), action: msg.action }
      return 
    }
    dataError.value = null
    
    if (absorbDepth > 0 || Date.now() < selfWriteUntil) {
      void resync()
      return
    }
    
    if (holdRefresh) {
      refreshPending = true
      return
    }
    location.reload()
  }
} catch {
  
}

export type TopicStatus = 'not_start' | 'creating' | 'ready' | 'published' | 'void'


export interface LandingLink {
  url: string
  placement: string
}

export interface Landing {
  primary: string
  byPlatform: Record<string, LandingLink>
  utm: boolean
  
  campaign: string
}

export interface ArticleMetrics {
  link: string
  views: number | null
  likes: number | null
  collects: number | null
  comments: number | null
  shares: number | null
  follows: number | null
  
  completeRate: string
  bounce: string
}


export interface CardAsset {
  slug: string
  title: string
  
  jsonRel: string
  
  data?: Record<string, any> | null
  
  declaredTemplate?: string
  
  pageCount: number
  
  video: string
  
  videoUrl: string
  
  videoCover: string
  
  urls: string[]
}

export interface Article {
  creation?: CreationRecord | null
  id: string
  title: string
  file: string
  date: string | null
  
  touchedAt: string
  stage: 'pending' | 'scheduled' | 'published'
  
  account: string
  status: TopicStatus
  identity: string
  intent: string
  
  source: string
  openingType: string
  
  campaign: string
  
  weapp?: string
  
  product: string
  body: string
  
  copy: string
  
  copyLabel: string
  
  voiceover: string
  caption: string
  tags: string
  firstComment: string
  
  music: string
  
  card: CardAsset | null
  assetPending?: boolean
  metrics: ArticleMetrics
  metricsFilled: boolean
  
  dataState: 'filled' | 'platform_gap' | 'not_collected'
  
  commentEvidence?: CommentEvidence | null
  
  commentsText?: string
  
  lesson: string
  
  potentialScore?: number | null
  potentialDetails?: string
  
  publishedPlatforms: string[]
  
  publishLinks: Record<string, string>
  
  draftPushed: Record<string, string>
  scheduledAt?: Record<string, string>
  
  detected: Record<string, { publishedAt: string | null; url: string }>
  
  conversion: Record<string, string>
  
  landing: Landing
}

export interface Quote {
  id: string
  category: string
  text: string
  source: string
}


export interface ReadingAnalysis {
  subject: string
  hook: string
  structure: string
  emotion: string
  mechanism: string
}


export const ANALYSIS_SECTIONS: { key: keyof ReadingAnalysis; label: string }[] = [
  { key: 'subject', label: tt('store.analysis.subject') },
  { key: 'hook', label: tt('store.analysis.hook') },
  { key: 'structure', label: tt('store.analysis.structure') },
  { key: 'emotion', label: tt('store.analysis.emotion') },
  { key: 'mechanism', label: tt('store.analysis.mechanism') },
]


const TONES = ['var(--color-neo-yellow)', 'var(--color-neo-green)', 'var(--color-neo-pink)', 'var(--color-neo-blue)', 'var(--color-neo-purple)']
export function toneOf(id: string) {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return TONES[h % TONES.length]
}

export interface Reading {
  id: string
  title: string
  file: string
  chars: number
  
  format: string
  excerpt: string
  
  analysis: ReadingAnalysis | null
  analyzedAt: string | null
  
  tags: string
  
  source: string
  
  platform: string
  
  author: string
  
  url: string
  
  desc: string
  
  coverImage: string
  
  images: string[]
  
  videoUrl: string
  
  likes: string | null
  collects: string | null
  comments: string | null
  postedAt: string | null
  
  body: string
  
  script: string
  
  converted: string
  
  collectedAt: string
  
  favOrder: number | null
  
  convertedTopic: string
  
  savedAt: string
  
  saved: boolean
}


export interface ViralItem {
  id: string
  
  platform: string
  
  format: string
  
  publishedAt: string
  title: string
  
  author: string
  
  desc: string
  
  tags: string
  likes: string
  collects: string
  comments: string
  
  heat: number
  
  durationSec: number
  coverImage: string
  
  images: string[]
  
  videoFile: string
  url: string
  
  keyword: string
  capturedAt: string
  
  converted: string
  
  convertedTopic: string
  
  savedAt: string
  
  saved: boolean
  
  analysis: ReadingAnalysis | null
  analyzedAt: string | null
  
  researchScore: number | null
  
  script: string
  file: string
}


export const articles = reactive(toArticles(raw.articles))
export const quotes: Quote[] = (raw.quotes ?? []) as Quote[]

export const readings = reactive((raw.readings ?? []) as Reading[])
export const viral = reactive(((raw as Record<string, unknown>).viral ?? []) as ViralItem[])


export const lastViralAt: string | null = viral.reduce<string | null>(
  (max, v) => (v.capturedAt && (!max || v.capturedAt > max) ? v.capturedAt : max),
  null,
)


export interface CapItem {
  kind: 'skill' | 'script' | 'ui' | 'engine'
  
  actor: 'ai' | 'auto'
  ref?: string
  label: string
  desc: string
  
  home?: string
  
  go?: string
  
  run?: string
  
  model?: string
  status: 'ok' | 'missing'
  broken: string[]
}
export interface CapStage {
  stage: string
  items: CapItem[]
}
const caps = (raw as Record<string, any>).capabilities

export const capStages = reactive((caps?.stages ?? []) as CapStage[])
export const capExternal = reactive((caps?.external ?? []) as { name: string; status: string; desc: string }[])

export const capUnregistered = reactive({
  skill: (caps?.unregistered?.skill ?? []) as string[],
  task: (caps?.unregistered?.task ?? []) as string[],
})
export const capItems = computed(() => capStages.flatMap((s) => s.items))


export interface ViralScope {
  
  keywords: string[]
  
  platforms: string[]
  
  minLikes: number
  
  minComments: number
  
  withinDays: number
  
  dailyLimitPerPlatform: number
  
  scrollRounds: number
}
export const viralScope = ref<ViralScope | null>(
  ((raw as Record<string, unknown>).viralConfig ?? null) as ViralScope | null,
)

export const lastFavoriteAt: string | null = readings.reduce<string | null>(
  (max, r) => (r.source === 'favorite' && r.collectedAt && (!max || r.collectedAt > max) ? r.collectedAt : max),
  null,
)



export interface PromotionTarget {
  
  type: string
  brandName: string
  
  positioning: string
  productPerspective: string[]
  signature: string
  brandTag: string
  
  landing: Landing
}

export const target = (raw as Record<string, unknown>).target as PromotionTarget | undefined

export const STATUS_TEXT: Record<TopicStatus, string> = {
  not_start: tt('store.status.draft'),
  creating: tt('store.status.draft'),
  ready: tt('store.status.pending'),
  published: tt('store.status.published'),
  void: tt('store.status.void'),
}

export const STATUS_CLASS: Record<TopicStatus, string> = {
  not_start: 'status-not-start',
  creating: 'status-creating',
  ready: 'status-ready',
  published: 'status-published',
  void: 'status-not-start',
}

export const PLATFORM_COLORS: Record<string, string> = {
  公众号: 'var(--color-neo-purple)',
  小红书: 'var(--color-neo-pink)',
  抖音: 'var(--color-neo-blue)',
  快手: 'var(--color-neo-yellow)',
  B站: 'var(--color-neo-purple)',
  视频号: 'var(--color-neo-green)',
}


export const accountPlatforms = (a: Article): string[] => (a.account ? [a.account] : [])


export interface TopicItem {
  id: string
  kind: 'draft' | 'article'
  title: string
  status: TopicStatus
  date: string | null
  platforms: string[]
  account: string
  article: Article
}

export const topicItems = (): TopicItem[] =>
  articles.map<TopicItem>((a) => ({
    id: a.id,
    kind: a.status === 'not_start' ? 'draft' : 'article',
    title: a.title,
    status: a.status,
    date: a.date,
    platforms: accountPlatforms(a),
    account: a.account,
    article: a,
  }))


const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export const TODAY = localDay(new Date())

export function articlesOn(date: string) {
  return articles.filter((a) => a.date === date)
}


export interface Lane {
  
  account: string
  
  label: string
  platform: string
  article: Article | null
}
export type LaneState = 'published' | 'drafted' | 'pending' | 'missing' | 'skipped'

export function lanePublished(a: Article, account: string) {
  return a.publishedPlatforms.includes(account) || !!a.detected[account] || (!!a.metrics.link && !a.publishedPlatforms.length)
}


export function laneJudgeable(l: Lane) {
  return !!l.article && l.article.status !== 'void' && (lanePublished(l.article, l.account) || loginOf(l.account)?.state === 'ok')
}


export function judgeableLanes(lanes: Lane[]) {
  return lanes.filter(laneJudgeable)
}

export function laneState(l: Lane): LaneState {
  if (!l.article) return 'missing'
  if (l.article.status === 'void') return 'skipped'
  if (lanePublished(l.article, l.account)) return 'published'
  if (l.article.draftPushed[l.account]) return 'drafted'
  return 'pending'
}


export function laneDue(l: Lane) {
  const a = l.article
  if (!a || !a.date || a.date > TODAY || laneState(l) === 'published') return false
  if (!laneJudgeable(l)) return false
  return a.status === 'ready' || a.status === 'published'
    || (a.status === 'creating' && Object.keys(a.draftPushed).length > 0)
}


export function lanesOf(items: Article[], ids: string[]): Lane[] {
  return [...new Set(ids)].map((id) => ({
    account: id,
    label: accountLabel(id),
    platform: platformOf(id),
    article: items.find((i) => i.account === id) || null,
  }))
}


export function lanesFor(items: Article[]): Lane[] {
  const ids = accounts.length ? accounts.map((a) => a.id) : [...new Set(items.map((i) => i.account))]
  return lanesOf(items, [...new Set([...ids, ...items.map((i) => i.account)])])
}


export function laneOfArticle(a: Article): Lane {
  return { account: a.account, label: accountLabel(a.account), platform: platformOf(a.account), article: a }
}

export function monthKey(date: string) {
  return date.slice(0, 7)
}




export interface CommentEvidence {
  status: 'collected' | 'empty' | 'unavailable'
  collectedAt: string | null
  source?: string
  coverage?: string
  total?: number | null
  sampled?: number | null
  cursor?: string | null
  items?: { id?: string; text?: string; likes?: number | null; replies?: { id?: string; text?: string }[] }[]
  lastAttemptAt?: string | null
  lastAttemptStatus?: string
}

export interface PlatformNote {
  title: string
  published: string | null
  rejected: boolean
  exposure: number | null
  views: number | null
  ctr: number | null
  likes: number | null
  comments: number | null
  collects: number | null
  follows: number | null
  shares: number | null
  avgWatch: string | null
  
  postId?: string
  url?: string
  commentEvidence?: CommentEvidence | null
  
  metricsCollectedAt?: string | null
}

export interface PlatformSnapshot {
  nickname: string
  followers: number | null
  following: number | null
  likesCollects: number | null
  likes: number | null
  period: string | null
  metrics: Record<string, number | null>
  
  daily: DailyPoint[]
  notes: PlatformNote[]
  
  publishedList: { postId?: string; title: string; publishedAt: string | null; url: string }[]
}


export interface DailyPoint {
  date: string
  views: number | null
  exposure: number | null
  likes: number | null
  collects: number | null
  comments: number | null
  shares: number | null
  new_followers: number | null
}

export type DailyMetric = keyof Omit<DailyPoint, 'date'>

export interface Snapshot {
  date: string
  collectedAt: string | null
  
  publishedListAt?: string | null
  platforms: Record<string, PlatformSnapshot>
}

export const snapshots: Snapshot[] = ((raw as Record<string, unknown>).snapshots ?? []) as Snapshot[]


export const lastSyncAt: string | null = snapshots.reduce<string | null>(
  (max, s) => (s.collectedAt && (!max || s.collectedAt > max) ? s.collectedAt : max),
  null,
)


export const lastPublishSyncAt: string | null = snapshots.reduce<string | null>(
  (max, s) => {
    for (const t of [s.collectedAt, s.publishedListAt]) {
      if (t && (!max || t > max)) max = t
    }
    return max
  },
  null,
)


export const latestSnapshot: Snapshot | null = snapshots.length ? snapshots[snapshots.length - 1] : null



const collectRuns: CollectRun[] = ((raw as Record<string, unknown>).collectRuns ?? []) as CollectRun[]


const RUN_DUE: Record<CollectTask, { time: string; dueMin: number } | null> = {
  
  collect: { time: '08:30', dueMin: 40 },
  
  favorites: { time: '22:10', dueMin: 40 },
  
  viral: { time: '07:40', dueMin: 50 },
  
  'publish-check': { time: '09:00', dueMin: 45 },
  
  benchmark: null,
}


const RUN_GAP_DAYS = 2

const startOfDay = (t: number) => {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
const DAY = 86_400_000
const runLabel = (k: string) =>
  accounts.find((a) => a.key === k)?.platform ?? PLATFORM_META[k]?.label ?? k


function dueMoment(task: CollectTask, now: Date): number | null {
  const due = RUN_DUE[task]
  if (!due) return null
  const [h, m] = due.time.split(':').map(Number)
  const d = new Date(now)
  d.setHours(h, m, 0, 0)
  return d.getTime() + due.dueMin * 60_000
}

const runsOf = (task: CollectTask) => collectRuns.filter((r) => r.task === task)
const lastRunOf = (task: CollectTask) => runsOf(task).pop() ?? null
const lastOkRunOf = (task: CollectTask) => [...runsOf(task)].reverse().find((r) => r.ok) ?? null


const atMs = (s: string) => Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s)


export function runReading(task: CollectTask, fallbackAt?: string | null): RunReading {
  const now = new Date()
  const run = lastRunOf(task)
  const okRun = lastOkRunOf(task)
  const fallback = fallbackAt ? { at: fallbackAt, ms: atMs(fallbackAt) } : null
  const fresh = okRun ? { at: new Date(okRun.finishedAt).toISOString(), ms: okRun.finishedAt } : fallback
  if (!run && !fallback) {
    return { state: 'never', at: null, gapDays: null, platforms: {}, failed: [], reason: '', action: '', stopped: false }
  }
  
  const live = (k: string) => !accounts.length || accounts.some((a) => a.key === k)
  const livePlatforms = Object.fromEntries(Object.entries(run?.platforms ?? {}).filter(([k]) => live(k)))
  const liveFailed = (run?.failedPlatforms ?? []).filter(live)
  const gap = fresh ? Math.max(0, Math.round((startOfDay(now.getTime()) - startOfDay(fresh.ms)) / DAY)) : null
  const base = {
    at: fresh?.at ?? null,
    gapDays: gap,
    platforms: livePlatforms,
    failed: liveFailed,
    stopped: !!run?.stopped,
    action: '',
  }
  
  const failHint = (k?: string) => {
    const p = k ? run?.platforms[k] : null
    return { reason: k ? `${runLabel(k)}：${p?.note || failLine(task)}` : '', action: p?.action || '' }
  }
  
  if (gap != null && gap >= RUN_GAP_DAYS) {
    const hint = run && !run.ok ? failHint(liveFailed[0]) : { reason: '', action: '' }
    return { state: 'stale', ...base, ...hint }
  }
  if (run && !run.ok && !run.partial && (liveFailed.length || run.stopped)) {
    const hint = run.stopped ? { reason: tt('store.stopped'), action: '' } : failHint(liveFailed[0])
    return { state: 'failed', ...base, ...hint }
  }
  if (liveFailed.length) {
    return {
      state: 'partial',
      ...base,
      reason: `${liveFailed.map(runLabel).join('、')} ${failLine(task)}`,
      action: failHint(liveFailed[0]).action,
    }
  }
  const due = dueMoment(task, now)
  const landedToday = !!okRun && startOfDay(okRun.finishedAt) === startOfDay(now.getTime())
  if (!landedToday && due != null && now.getTime() >= due) return { state: 'aged', ...base, reason: '' }
  return { state: 'fresh', ...base, reason: '' }
}

export const PLATFORM_META: Record<string, { label: string; color: string }> = {
  
  xiaohongshu: { label: '小红书', color: '#ff2442' },
  douyin: { label: '抖音', color: '#111111' },
}




export type PublishMode = 'draft' | 'publish' | 'schedule'
export const PUBLISH_MODES: PublishMode[] = ['draft', 'publish', 'schedule']
export const DEFAULT_PUBLISH_MODE: PublishMode = 'draft'
export const PUBLISH_MODE_LABEL: Record<PublishMode, string> = { draft: tt('store.publishMode.draft'), publish: tt('store.publishMode.publish'), schedule: tt('store.publishMode.schedule') }


export const platformPublishModes = reactive<Record<string, PublishMode[]>>(
  ((raw as Record<string, any>).platformPublishModes ?? {}) as Record<string, PublishMode[]>,
)
export const publishModesOf = (platform: string): PublishMode[] => {
  const modes = platformPublishModes[platform]
  return Array.isArray(modes) && modes.length ? modes : [DEFAULT_PUBLISH_MODE]
}
const videoDraftPlatforms = reactive(((raw as Record<string, unknown>).videoDraftPlatforms ?? []) as string[])
export const supportsVideoDraft = (platform: string) => videoDraftPlatforms.includes(platform)
const videoDirectPlatforms = reactive(((raw as Record<string, unknown>).videoDirectPlatforms ?? []) as string[])
export const supportsVideoDirectPublish = (platform: string) => videoDirectPlatforms.includes(platform)

export const publishModeOf = (a: Account | undefined): PublishMode => a?.publishMode || DEFAULT_PUBLISH_MODE

export interface Account {
  
  id: string
  platform: string
  
  key: string
  
  group?: string
  
  publishMode?: PublishMode
  
  script?: string
  
  backend?: string
  
  quickLogin?: string
  
  hasScript?: boolean
  
  envReady?: boolean
  
  envIsolated?: boolean
  
  pushPath?: string
  
  profileReady?: boolean
  
  profileLabel?: string
  nickname: string
  note?: string
}


export const DEFAULT_GROUP_ID = 'default'
export const DEFAULT_GROUP_NAME = tt('store.defaultGroup')

export interface AccountGroup {
  id: string
  name: string
}


function normGroups(list: unknown): AccountGroup[] {
  const kept = (Array.isArray(list) ? list : [])
    .filter((g: any) => g && g.id)
    .map((g: any) => ({ id: String(g.id), name: String(g.name || g.id) }))
  return kept.some((g) => g.id === DEFAULT_GROUP_ID)
    ? kept
    : [{ id: DEFAULT_GROUP_ID, name: DEFAULT_GROUP_NAME }, ...kept]
}

export const accountGroups = reactive<AccountGroup[]>(normGroups((raw as Record<string, any>).accountGroups))

export const accounts = reactive<Account[]>(
  (((raw as Record<string, unknown>).accounts ?? []) as Account[])
    .map((a) => ({ ...a, id: a.id || a.platform, group: a.group || DEFAULT_GROUP_ID, publishMode: a.publishMode || DEFAULT_PUBLISH_MODE })),
)


export const groupIdOf = (a: Account | undefined): string => {
  const g = a?.group || DEFAULT_GROUP_ID
  return accountGroups.some((x) => x.id === g) ? g : DEFAULT_GROUP_ID
}
export const groupById = (id?: string): AccountGroup =>
  accountGroups.find((g) => g.id === (id || DEFAULT_GROUP_ID)) ?? { id: DEFAULT_GROUP_ID, name: DEFAULT_GROUP_NAME }
export const groupName = (id?: string): string => groupById(id).name

export const groupOf = (account: string): string => groupIdOf(accountById(account))
export const accountsInGroup = (id: string): Account[] =>
  accounts.filter((a) => groupIdOf(a) === id)


export const products = reactive<string[]>(
  (((raw as Record<string, unknown>).products ?? []) as string[]),
)


export interface ProductScreen {
  path: string
  label: string
}
export interface ProductProfile {
  name: string
  
  type?: string
  kind?: string
  status?: string
  oneLiner?: string
  audience?: string
  entry?: string
  
  weapp?: string
  facts?: string[]
  screens?: ProductScreen[]
  target?: string
  
  logo?: string
  colors?: Record<string, string>
  font?: string
}
export const productProfiles = reactive<ProductProfile[]>(
  (((raw as Record<string, unknown>).productProfiles ?? []) as ProductProfile[]),
)
export const productByName = (name: string): ProductProfile | undefined =>
  productProfiles.find((p) => p.name === name)


export interface BrandColorSlot {
  key: string
  label: string
}
export const brandColorSlots =
  (((raw as Record<string, unknown>).brandColorSlots ?? []) as BrandColorSlot[])

export interface TargetSlot {
  key: string
  label: string
  
  ratio: string
}

export interface TargetType {
  key: string
  label: string
  slots: TargetSlot[]
  entryLabel: string
  entryHint: string
  statuses: string[]
}
export const targetTypes = reactive<TargetType[]>(
  (((raw as Record<string, unknown>).targetTypes ?? []) as TargetType[]),
)

export const targetTypeOf = (key?: string): TargetType | undefined =>
  targetTypes.find((t) => t.key === (key || 'app'))


export interface PlaybookSource {
  noteId: string
  title: string
  author: string
  likes: number
  cover: string
  url: string
}
export interface PlaybookPage {
  layout: string
  role: string
  shots: number
  edit: string[]
  preset?: Record<string, number | string>
}
export interface PlaybookSamplePageText {
  [slot: string]: string
}
export interface Playbook {
  slug: string
  name: string
  structure: string
  why: string
  source: PlaybookSource
  
  sample: { slug: string; urls: string[]; product: string; texts: PlaybookSamplePageText[] }
  applies: string[]
  pages: PlaybookPage[]
}
export const playbooks: Playbook[] = ((raw as Record<string, unknown>).playbooks ?? []) as Playbook[]


export interface CardTheme {
  key: string
  label: string
  tag?: string
  why?: string
  fit?: string[]
  order?: number
  
  style?: string
  
  status?: 'candidate'
  cloned?: boolean
  tokens: Record<string, string>
}

export interface CardLayout {
  layout: string
  label: string
  family: 'value' | 'commercial' | 'promo'
  status: 'live' | 'oneoff' | 'dead'
  used: number
  themeReady: boolean
  fields?: string[]
  requires?: string[]
  notes?: string
}
export interface CardFont {
  key: string
  label: string
  stack: string
}

export interface CardStyle {
  key: string
  label: string
  
  canva?: string
  
  brief?: string
  order?: number
}


export interface CardPlatform {
  key: string
  label: string
  ratio: string
  fit?: boolean
  note?: string
  pages?: number
}

export interface CardThemes {
  themes: CardTheme[]
  default: string
  
  styles: CardStyle[]
  styleDefault: string
  
  platforms: CardPlatform[]
  
  size: { width: number; height: number; ratio: string } | null
  
  fontStack: string
  
  fonts: CardFont[]
  layouts: CardLayout[]
}

export const cardThemes: CardThemes = reactive(
  ((raw as Record<string, unknown>).cardThemes ?? {
    themes: [], default: '', fontStack: '', fonts: [], layouts: [], styles: [], styleDefault: '', platforms: [], size: null,
  }) as CardThemes,
)
export const cardThemeByKey = (key: string): CardTheme | undefined =>
  cardThemes.themes.find((t) => t.key === key)

export const cardStyleByKey = (key?: string): CardStyle | undefined =>
  key ? cardThemes.styles.find((s) => s.key === key) : undefined
export const styleOfTheme = (themeKey?: string): CardStyle | undefined =>
  cardStyleByKey(cardThemeByKey(themeKey || '')?.style)

export const cardLayoutByName = (layout: string): CardLayout | undefined =>
  cardThemes.layouts.find((l) => l.layout === layout)

export type CardIntent = 'value' | 'mixed' | 'promo'

export const INTENT_LABELS: Record<CardIntent, string> = {
  value: tt('store.intent.value'),
  mixed: tt('store.intent.mixed'),
  promo: tt('store.intent.promo'),
}



export type CardTemplateKind = 'native' | 'reference'

export interface CardTemplate {
  key: string
  label: string
  theme: string
  layouts: { cover: string; body: string; closing: string }
  
  pageDefaults?: Record<string, { zh?: number; en?: number; gap?: number }>
  
  showInLibrary?: boolean
  kind?: CardTemplateKind
  
  cover?: string
  
  style?: string
  shape: string[]
  intents?: CardIntent[]
  
  contentType?: string
  
  pages?: number
  
  platforms?: string[]
  
  pick?: string
  order?: number
  status?: 'active' | 'candidate' | 'archived'
  
  source?: {
    platform?: string
    noteId?: string
    title?: string
    url?: string
    likes?: string
    collects?: string
    comments?: string
    heat?: number
    
    site?: string
    id?: string
    name?: string
  }
  thumb: { url: string; status: 'ready' | 'stale' | 'missing' }
  
  coverThumb?: string
  closingThumb?: string
  baseTemplate?: string
  brand?: { name: string; colors: Record<string, string>; font: string; tail: boolean }
}
export interface CardTemplates {
  default: string
  templates: CardTemplate[]
}
export const cardTemplates: CardTemplates = reactive(
  (raw as Record<string, unknown>).cardTemplates ?? { default: '', templates: [] },
) as CardTemplates
export const cardTemplateByKey = (key: string): CardTemplate | undefined =>
  cardTemplates.templates.find((t) => t.key === key)

export const selectableCardTemplates = (): CardTemplate[] =>
  cardTemplates.templates
    .filter((t) => !t.status || t.status === 'active')
    .slice()
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99))

export const candidateCardTemplates = (): CardTemplate[] =>
  cardTemplates.templates
    .filter((t) => t.status === 'candidate')
    .slice()
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99))


export interface CardPackRole {
  id: string
  label: string
  group: 'cover' | 'body' | 'closing'
  layout: string
  brief: string
  fields: string[]
  sample: Record<string, unknown>
  
  asset?: string
  
  optional?: boolean
}
export interface CardPack {
  key: string
  label: string
  order: number
  theme: string
  intent: CardIntent
  audience: string[]
  summary: string
  rule: string
  roles: CardPackRole[]
  sequence: string[]
  design: string
  skill: string
  
  preview: { page: number; url: string }[]
}
export interface CardPacks {
  version: number
  packs: CardPack[]
}
export const cardPacks: CardPacks = reactive(
  (raw as Record<string, unknown>).cardPacks ?? { version: 0, packs: [] },
) as CardPacks
export const cardPackByKey = (key: string): CardPack | undefined =>
  cardPacks.packs.find((p) => p.key === key)
export const cardPackRole = (pack: CardPack, id: string): CardPackRole | undefined =>
  pack.roles.find((r) => r.id === id)


export interface VideoSlot {
  
  at: string
  what: string
}
export interface VideoTemplate {
  key: string
  label: string
  
  genre?: string
  composition: string
  project: string
  fps: number
  size: string
  
  durationSec: number
  poster: string
  preview: string
  film: string
  render: string
  slots: VideoSlot[]
  
  status: 'ready' | 'needs-asset' | 'needs-render' | 'candidate' | 'active'
  
  source?: {
    platform?: string
    noteId?: string
    title?: string
    url?: string
    likes?: string
    collects?: string
    comments?: string
    heat?: number
  }
  
  structure?: {
    durationSec: number
    beats: number
    chars: number
    charsPerSec: number
    beatSec: number
    maxGap: number
    hookSec: number
    hookChars: number
    hookLines: number
    hookText: string
  }
  pick?: string
  note?: string
  order?: number
  posterReady: boolean
  previewReady: boolean
  filmReady: boolean
  projectReady: boolean
}
export interface VideoTemplates {
  default: string
  templates: VideoTemplate[]
}

export interface VideoGenre {
  code: string
  label: string
  hint: string
}
export const videoGenres: VideoGenre[] = reactive((raw as Record<string, unknown>).videoGenres ?? []) as VideoGenre[]
export const videoGenreLabel = (code?: string): string => videoGenres.find((g) => g.code === code)?.label || ''
export const videoTemplates: VideoTemplates = reactive(
  (raw as Record<string, unknown>).videoTemplates ?? { default: '', templates: [] },
) as VideoTemplates
export const videoTemplateByKey = (key: string): VideoTemplate | undefined =>
  videoTemplates.templates.find((t) => t.key === key)

export const selectableVideoTemplates = (): VideoTemplate[] =>
  videoTemplates.templates
    .filter((t) => t.status !== 'needs-asset' && t.status !== 'candidate')
    .slice()
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99))

export const candidateVideoTemplates = (): VideoTemplate[] =>
  videoTemplates.templates
    .filter((t) => t.status === 'candidate')
    .slice()
    .sort((a, b) => (b.source?.heat || 0) - (a.source?.heat || 0))


export interface VideoCoverTemplate {
  key: string
  label: string
  
  genre: string
  
  ratio: string
  
  platforms: string[]
  
  cover: string
  pick?: string
  status?: 'active' | 'candidate'
  order?: number
  source?: { site?: string; id?: string; name?: string; url?: string }
  
  ready: boolean
}
export interface VideoCoverPlatform {
  key: string
  label: string
}

export const videoCoverMeta: { ratio: string; platforms: VideoCoverPlatform[] } = reactive(
  ((raw as Record<string, unknown>).videoCoverTemplates as { ratio?: string; platforms?: VideoCoverPlatform[] }) ?? {},
) as { ratio: string; platforms: VideoCoverPlatform[] }
export const videoCoverTemplates: VideoCoverTemplate[] = reactive(
  ((raw as Record<string, unknown>).videoCoverTemplates as { covers?: VideoCoverTemplate[] })?.covers ?? [],
) as VideoCoverTemplate[]
export const videoCoverPlatformLabel = (key: string): string =>
  videoCoverMeta.platforms?.find((p) => p.key === key)?.label || key


export const selectableVideoCovers = (): VideoCoverTemplate[] =>
  videoCoverTemplates
    .filter((c) => (c.status ?? 'active') === 'active' && c.ready)
    .slice()
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99))


export const playbookProduct = ref('')

export const playbookPick = ref(false)

export const materialTemplatePick = ref('')

export const accountById = (id: string): Account | undefined => accounts.find((a) => a.id === id)


export const platformOf = (id: string): string => accountById(id)?.platform ?? id

export const accountFor = (platform: string): Account | undefined =>
  accounts.find((a) => a.id === platform) ?? accounts.find((a) => a.platform === platform)


export function accountLabel(id: string): string {
  const a = accountById(id)
  if (!a) return id
  return a.nickname ? `${a.platform}·${a.nickname}` : a.platform
}


export const sharedPlatforms = new Set<string>(
  accounts.map((a) => a.platform).filter((p, i, all) => all.filter((x) => x === p).length > 1 && all.indexOf(p) === i),
)


const SPARE_COLORS = ['#0ea5e9', '#f59e0b', '#8b5cf6']
export function accountColor(id: string): string {
  const a = accountById(id)
  if (!a) return 'var(--color-neutral-400)'
  const base = PLATFORM_META[a.key]?.color
    ?? PLATFORM_META[accounts.find((x) => x.platform === a.platform)?.key ?? '']?.color
    ?? 'var(--color-neutral-400)'
  if (a.id === accountFor(a.platform)?.id) return base
  const rank = accounts.filter((x) => x.platform === a.platform).findIndex((x) => x.id === a.id)
  return SPARE_COLORS[(rank - 1 + SPARE_COLORS.length) % SPARE_COLORS.length]
}




export type LoginState = 'ok' | 'out' | 'error'

export type LoginEntry = { state: LoginState; account?: string; avatar?: string; evidence?: string; error?: string; code?: string; label?: string; action?: string; checkedAt?: string }

export const loginState = reactive<{ checkedAt?: string; platforms: Record<string, LoginEntry> }>(
  ((raw as Record<string, unknown>).loginState as { checkedAt?: string; platforms: Record<string, LoginEntry> } | null) ?? { platforms: {} },
)


export const loginOf = (account: string): LoginEntry | undefined => {
  const hit = loginState.platforms?.[account]
  if (hit) return hit
  const a = accountById(account)
  if (!a || accounts.filter((x) => x.platform === a.platform).length > 1) return undefined
  return loginState.platforms?.[a.platform]
}


export const loginAlerts = computed(() => {
  const stateOf = (id: string) => loginOf(id)?.state ?? 'none'
  return (['out', 'error', 'none'] as const)
    .map((state) => ({
      state,
      items: accounts.filter((a) => stateOf(a.id) === state).map((a) => ({ platform: a.platform, label: accountLabel(a.id) })),
    }))
    .filter((g) => g.items.length > 0)
})




const ACCOUNT_DEAD = new Set([
  'login_expired', 'account_unauthorized', 'wrong_account', 'login_device_limit', 'risk_verify', 'account_unregistered',
])


const LOGIN_FRESH_HOURS = 48

export const isAccountDeadCode = (code?: string) => !!code && ACCOUNT_DEAD.has(code)

export type LoginVerdict = {
  
  level: 'ready' | 'unknown' | 'blocked'
  
  text: string
  
  tip: string
  code: string
}

export function loginVerdict(account: string): LoginVerdict {
  const ls = loginOf(account)
  const at = ls?.checkedAt
    ? tt('store.login.checkedAt', { at: new Date(ls.checkedAt).toLocaleString('sv-SE', { hour12: false }).slice(5, 16) })
    : tt('store.login.notChecked')
  const code = ls?.code || (ls?.state === 'out' ? 'login_expired' : '')
  if (ACCOUNT_DEAD.has(code) || ls?.state === 'out') {
    return { level: 'blocked', text: ls?.label || tt('store.login.expired'), tip: `${ls?.action || ls?.error || ''} · ${at}`, code }
  }
  if (!ls) return { level: 'unknown', text: tt('store.login.notChecked'), tip: tt('store.login.redetectTip', { at }), code: '' }
  if (ls.state !== 'ok') return { level: 'unknown', text: tt('store.login.checkFail'), tip: `${ls.error || tt('store.login.listFail')} · ${at}`, code }
  const fresh = Date.now() - new Date(ls.checkedAt || 0).getTime() < LOGIN_FRESH_HOURS * 3600_000
  const a = accountById(account)
  const envTip = a?.profileReady ? tt('store.login.dedicatedEnv') : ''
  return {
    level: fresh ? 'ready' : 'unknown',
    text: fresh ? tt('store.login.loggedIn') : tt('store.login.checkStale'),
    tip: [ls.evidence || tt('store.login.listRead'), envTip, at].filter(Boolean).join(' · '),
    code: '',
  }
}



const dailyByPlatformRaw: Record<string, Record<string, DailyPoint>> = {}
for (const s of snapshots) {
  for (const [p, snap] of Object.entries(s.platforms)) {
    const byDate = (dailyByPlatformRaw[p] ??= {})
    for (const d of snap.daily ?? []) byDate[d.date] = d
  }
}
export const dailyByPlatform = dailyByPlatformRaw


export function dailyAxis(): string[] {
  return [...new Set(Object.values(dailyByPlatform).flatMap(Object.keys))].sort()
}


export const dailyLastDate: string | null = (() => {
  let max: string | null = null
  for (const m of Object.values(dailyByPlatform)) {
    for (const d of Object.keys(m)) if (!max || d > max) max = d
  }
  return max
})()


export function dailySeries(
  metric: DailyMetric,
  buckets?: string[],
): { date: string; values: Record<string, number | null>; total: number | null }[] {
  return dailyAxis().map((date) => {
    const values: Record<string, number | null> = {}
    let total: number | null = null
    for (const [p, byDate] of Object.entries(dailyByPlatform)) {
      if (buckets && !buckets.includes(p)) continue
      const v = byDate[date]?.[metric] ?? null
      values[p] = v
      if (v != null) total = (total ?? 0) + v
    }
    return { date, values, total }
  })
}


export const DAILY_METRIC_OF: Record<string, DailyMetric> = {
  观看数: 'views', 播放量: 'views', 总播放量: 'views',
  曝光数: 'exposure', 点赞数: 'likes', 总点赞量: 'likes',
  评论数: 'comments', 总评论量: 'comments', 收藏数: 'collects',
  分享数: 'shares', 总分享量: 'shares', 净涨粉: 'new_followers', 粉丝净增: 'new_followers',
}




export const DATA_AS_OF: string = dailyLastDate ?? TODAY

export const shiftDay = (iso: string, n: number): string => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}


export function periodPair(days: number): { cur: [string, string]; prev: [string, string] } {
  return {
    cur: [shiftDay(DATA_AS_OF, -(days - 1)), DATA_AS_OF],
    prev: [shiftDay(DATA_AS_OF, -(2 * days - 1)), shiftDay(DATA_AS_OF, -days)],
  }
}

export interface PeriodStat {
  
  total: number | null
  perPlatform: Record<string, number | null>
  
  days: number
  
  daysOf: Record<string, number>
}

export function periodStat(metric: DailyMetric, [from, to]: [string, string], buckets?: string[]): PeriodStat {
  const rows = dailySeries(metric, buckets).filter((r) => r.date >= from && r.date <= to)
  const perPlatform: Record<string, number | null> = {}
  const daysOf: Record<string, number> = {}
  let total: number | null = null
  for (const r of rows) {
    for (const [p, v] of Object.entries(r.values)) {
      if (v == null) continue
      perPlatform[p] = (perPlatform[p] ?? 0) + v
      daysOf[p] = (daysOf[p] ?? 0) + 1
    }
    if (r.total != null) total = (total ?? 0) + r.total
  }
  return { total, perPlatform, days: rows.filter((r) => r.total != null).length, daysOf }
}


export function ratio(cur: number | null, prev: number | null, prevComplete: boolean) {
  if (cur == null) return { diff: null as number | null, pct: null as number | null }
  if (prev == null) return { diff: null, pct: null }
  const diff = cur - prev
  if (!prevComplete || prev <= 0) return { diff, pct: null }
  return { diff, pct: (diff / Math.abs(prev)) * 100 }
}


export function publishStat([from, to]: [string, string], accountIds?: string[]) {
  const inWin = articles.filter(
    (a) => a.status === 'published' && a.date && a.date >= from && a.date <= to
      && (!accountIds || accountIds.includes(a.account)),
  )
  const perPlatform: Record<string, number> = {}
  for (const a of inWin) perPlatform[a.account] = (perPlatform[a.account] ?? 0) + 1
  return { total: inWin.length, perPlatform }
}


export interface PlatformAt {
  key: string
  snap: PlatformSnapshot
  
  date: string
  collectedAt: string | null
}

export const platformLatest: Record<string, PlatformAt> = (() => {
  const out: Record<string, PlatformAt> = {}
  for (const s of snapshots) {
    for (const [key, p] of Object.entries(s.platforms)) {
      const has = p.followers != null || (p.notes?.length ?? 0) > 0 || (p.daily?.length ?? 0) > 0
      if (!has) continue
      const prev = out[key]
      if (prev && prev.date > s.date) continue
      out[key] = { key, snap: p, date: s.date, collectedAt: s.collectedAt }
    }
  }
  return out
})()


export const followersLatest: Record<string, PlatformAt> = (() => {
  const out: Record<string, PlatformAt> = {}
  for (const s of snapshots) {
    for (const [key, p] of Object.entries(s.platforms)) {
      if (p.followers == null) continue
      const prev = out[key]
      if (prev && prev.date > s.date) continue
      out[key] = { key, snap: p, date: s.date, collectedAt: s.collectedAt }
    }
  }
  return out
})()


export const notesLatest: Record<string, PlatformAt> = (() => {
  const out: Record<string, PlatformAt> = {}
  for (const s of snapshots) {
    for (const [key, p] of Object.entries(s.platforms)) {
      if (!(p.notes?.length ?? 0)) continue
      out[key] = { key, snap: p, date: s.date, collectedAt: s.collectedAt }
    }
  }
  return out
})()




export function platformLabel(key: string): string {
  return PLATFORM_META[key]?.label ?? accounts.find((a) => a.key === key)?.platform ?? key
}


export const platformBuckets: string[] = (() => {
  const out: string[] = []
  for (const a of accounts) if (platformLatest[a.key] && !out.includes(a.key)) out.push(a.key)
  // 以账号管理里的当前账号为唯一真相源；仅在无账号配置时回退读取历史统计键
  if (!accounts.length) {
    for (const k of Object.keys(platformLatest)) if (!out.includes(k)) out.push(k)
  }
  return out
})()

export const ALL_SCOPES = 'all'


export const accountOfBucket = (key: string): Account | undefined => accounts.find((a) => a.key === key)

export function bucketLabel(key: string): string {
  const a = accountOfBucket(key)
  return a ? accountLabel(a.id) : platformLabel(key)
}


export const scopeBuckets = (scope: string): string[] => {
  if (scope === ALL_SCOPES) return platformBuckets
  if (scope.startsWith('g:')) {
    const keys = new Set(accountsInGroup(scope.slice(2)).map((a) => a.key))
    return platformBuckets.filter((k) => keys.has(k))
  }
  return [scope]
}


export function scopeAccountIds(scope: string): string[] {
  if (scope === ALL_SCOPES) return accounts.map((a) => a.id)
  if (scope.startsWith('g:')) return accountsInGroup(scope.slice(2)).map((a) => a.id)
  const a = accountOfBucket(scope)
  return a ? [a.id] : []
}


export function liveBuckets(metric: DailyMetric, days: number, buckets: string[] = platformBuckets): string[] {
  const from = shiftDay(DATA_AS_OF, -(days - 1))
  return buckets.filter((k) =>
    Object.entries(dailyByPlatform[k] ?? {}).some(([d, p]) => d >= from && d <= DATA_AS_OF && p[metric] != null),
  )
}

export interface ScopedStat {
  
  cur: number | null
  prev: number | null
  diff: number | null
  pct: number | null
  
  curDays: (number | null)[]
  
  prevDays: (number | null)[]
}

export function scopedStat(metric: DailyMetric, days: number, buckets: string[]): ScopedStat {
  const pick = (offset: number): number | null => {
    const date = shiftDay(DATA_AS_OF, -offset)
    let sum: number | null = null
    for (const k of buckets) {
      const v = dailyByPlatform[k]?.[date]?.[metric] ?? null
      if (v != null) sum = (sum ?? 0) + v
    }
    return sum
  }
  const curDays = Array.from({ length: days }, (_, i) => pick(days - 1 - i))
  const prevDays = Array.from({ length: days }, (_, i) => pick(2 * days - 1 - i))
  const sum = (xs: (number | null)[]) => xs.reduce<number | null>((a, v) => (v == null ? a : (a ?? 0) + v), null)
  const cur = sum(curDays)
  const prev = sum(prevDays)
  const diff = cur == null || prev == null ? null : cur - prev
  
  const baseSolid = prevDays.filter((v) => v != null).length * 2 >= days
  const pct = cur == null || prev == null || prev <= 0 || !baseSolid ? null : (diff! / prev) * 100
  return { cur, prev, diff, pct, curDays, prevDays }
}


export function followersTotal(buckets: string[]): number | null {
  let t: number | null = null
  for (const k of buckets) {
    const f = followersLatest[k]?.snap.followers
    if (f != null) t = (t ?? 0) + f
  }
  return t
}


export interface Work {
  
  account: string
  platform: string
  title: string
  published: string | null
  
  updatedAt: string | null
  exposure: number | null
  views: number | null
  ctr: number | null
  likes: number | null
  collects: number | null
  comments: number | null
  shares: number | null
  follows: number | null
  avgWatch: string | null
  rejected: boolean
  
  article: Article | null
  cover: string | null
  
  performanceScore: number | null
  
  dataScore: number | null
  
  potentialScore: number | null
  
  patterns: { key: string; label: string }[]
  pattern: string
  
  nextAction: string
  
  scoreNote: string
  
  lesson: string
}

const normTitle = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')



export const works: Work[] = (() => {
  const scoreRows = Array.isArray(raw.workScores?.rows) ? raw.workScores.rows as {
    file?: string; performanceScore?: number | null; potentialScore?: number | null
    dataPercent?: number | null; qualityPercent?: number | null
    pattern?: string; patterns?: { key: string; label: string }[]
  }[] : []
  const scoreByFile = new Map(scoreRows.filter((r) => r.file).map((r) => [r.file!, r]))

  const flat: { account: string; platform: string; note: (typeof platformLatest)[string]['snap']['notes'][number]; art: Article | null }[] = []
  const aliases = (x: Article) => [x.title, String(x.copy || '').split('\n').find((l) => l.trim()) || '']
    .map(normTitle).filter((t) => t.length >= 6)
  for (const a of accounts) {
    const at = notesLatest[a.key]
    const notes = at?.snap.notes ?? []
    if (!notes.length) continue
    const pool = articles.filter((x) => x.account === a.id)
    for (const n of notes) {
      const nt = normTitle(n.title)
      const art = nt
        ? pool.find((x) => aliases(x).includes(nt))
          || pool.find((x) => aliases(x).some((t) => t.startsWith(nt) || nt.startsWith(t)))
          || null
        : null
      flat.push({ account: a.id, platform: a.platform, note: n, art })
    }
  }

  const baselines = new Map<string, ReturnType<typeof buildBaseline>>()
  for (const a of accounts) {
    const rows = flat.filter((f) => f.account === a.id).map((f) => ({ metrics: f.note, date: f.note.published }))
    baselines.set(a.id, buildBaseline(rows))
  }

  return flat
    .map(({ account, platform, note, art }) => {
      const base = baselines.get(account) ?? null
      const scored = scoreData(note, base)
      const performanceScore = scorePercent(scored)
      const fromFile = art?.file ? scoreByFile.get(art.file) : undefined
      const patterns = (fromFile?.patterns?.length ? fromFile.patterns : patternOf(note, base)) as { key: string; label: string }[]
      const lesson = art?.lesson ?? ''
      const pattern = fromFile?.pattern || patternLabelOf(lesson) || patterns[0]?.label || ''
      const potentialScore = art?.potentialScore ?? fromFile?.potentialScore ?? fromFile?.qualityPercent ?? null
      return {
        account,
        platform,
        title: note.title,
        published: note.published ?? null,
        updatedAt: notesLatest[accounts.find((a) => a.id === account)!.key]?.collectedAt ?? null,
        exposure: note.exposure ?? null,
        views: note.views ?? null,
        ctr: note.ctr ?? null,
        likes: note.likes ?? null,
        collects: note.collects ?? null,
        comments: note.comments ?? null,
        shares: note.shares ?? null,
        follows: note.follows ?? null,
        avgWatch: note.avgWatch ?? null,
        rejected: !!note.rejected,
        article: art,
        cover: art?.card?.urls?.[0] ?? null,
        performanceScore,
        dataScore: performanceScore,
        potentialScore: potentialScore != null ? Number(potentialScore) : null,
        patterns,
        pattern,
        nextAction: nextActionOf(lesson),
        scoreNote: base ? (scored?.note ?? tt('store.scoreNote.insufficient')) : tt('store.scoreNote.tooFew'),
        lesson,
      }
    })
    .sort((a, b) => String(b.published).localeCompare(String(a.published)))
})()


export interface ReviewTopic {
  title: string
  date: string | null
  
  days: number
  
  files: string[]
  
  primary: string
}
export interface LessonEntry {
  
  rel: string
  title: string
  account: string
  date: string
  lesson: string
  nextAction?: string
  pattern?: string
  
  metricsText: string
}
export const reviewTopics: ReviewTopic[] = (raw.reviewDue ?? []) as ReviewTopic[]
export const lessonEntries: LessonEntry[] = (raw.lessons ?? []) as LessonEntry[]


export type WorkScoreRow = {
  file?: string
  performanceScore?: number | null
  potentialScore?: number | null
  dataPercent?: number | null
  qualityPercent?: number | null
  pattern?: string
}
export const workScoreByFile = new Map<string, WorkScoreRow>(
  (Array.isArray(raw.workScores?.rows) ? raw.workScores.rows as WorkScoreRow[] : [])
    .filter((r) => r.file)
    .map((r) => [r.file!, r]),
)
export function scoreOfArticle(file: string | null | undefined) {
  if (!file) return null
  return workScoreByFile.get(file) || null
}



export interface GoalSource {
  platform: string
  metric: string
}

export interface Goal {
  id: string
  label: string
  window: string
  
  target: number | null
  sources?: GoalSource[]
  
  manual?: string
  unit?: string
}

export const goals: Goal[] = (((raw as Record<string, unknown>).goals ?? []) as Goal[])
const revenue: Record<string, number> = (((raw as Record<string, unknown>).revenue ?? {}) as Record<string, number>)


export function goalProgress(g: Goal) {
  type Part = { platform: string; metric: string; label: string; value: number | null }
  if (g.manual) {
    const month = TODAY.slice(0, 7)
    const current = revenue[month] ?? null
    return {
      parts: [] as Part[],
      current,
      target: g.target,
      met: g.target != null && current !== null && current >= g.target,
      asOf: current !== null ? TODAY : null,
    }
  }
  const sources = g.sources ?? []
  const days = Number((g.window.match(/(\d+)/) || [])[1]) || 7
  const recent = dailyAxis().slice(-days)
  const metricOf = (m: string): DailyMetric | null => DAILY_METRIC_OF[m] ?? null
  const usable =
    recent.length >= days &&
    sources.every((s) => {
      const k = metricOf(s.metric)
      if (!k) return false
      const byDate = dailyByPlatform[s.platform]
      return byDate && recent.every((d) => byDate[d]?.[k] != null)
    })
  if (usable) {
    const parts = sources.map((s) => ({
      ...s,
      label: PLATFORM_META[s.platform]?.label ?? s.platform,
      value: recent.reduce((sum, d) => {
        const k = metricOf(s.metric)
        return k ? sum + (dailyByPlatform[s.platform][d]?.[k] ?? 0) : sum
      }, 0),
    }))
    const current = parts.reduce((sum, p) => sum + (p.value ?? 0), 0)
    return { parts, current, target: g.target, met: g.target != null && current >= g.target, asOf: recent[recent.length - 1] }
  }
  const parts: Part[] = sources.map((s) => ({
    ...s,
    label: PLATFORM_META[s.platform]?.label ?? s.platform,
    value: latestSnapshot?.platforms[s.platform]?.metrics[s.metric] ?? null,
  }))
  const current = latestSnapshot
    ? parts.reduce((sum, p) => sum + (p.value ?? 0), 0)
    : null
  return {
    parts,
    current,
    target: g.target,
    met: g.target != null && current !== null && current >= g.target,
    asOf: latestSnapshot?.date ?? null,
  }
}


export function followerSeries(platform: string): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = []
  for (const s of snapshots) {
    const v = s.platforms[platform]?.followers
    if (v != null) out.push({ date: s.date, value: v })
  }
  return out
}



export interface Benchmark {
  id: string
  nickname: string
  
  platform: string
  url: string
  position: string
  
  desc: string
  why: string
  
  avatar: string
  
  score: number
  
  followers: number | null
  likesCollects: number | null
  works: number | null
  
  recentSample: number | null
  recentTopLikes: number | null
  recentMedianLikes: number | null
  lastPublishDays: number | null
  ipLocation: string
  capturedAt: string
  
  keywords: string[]
  
  snapshots: string[]
  
  patterns: string[]
  
  file: string
}

export const benchmarks: Benchmark[] = (((raw as Record<string, unknown>).benchmarks ?? []) as Benchmark[])
  .slice()
  .sort((a, b) => b.score - a.score)


export interface TopicCard {
  draftText?: string
  creation?: CreationRecord | null
  touchedAt?: string
  template?: string
  goal?: string
  fidelity?: string
  id: string; title: string; status: string; source: string; judge: string; basis: string; platforms: string[]; file: string
  
  product: string
  sourceFile: string
  sourceTitle: string
  
  sourceUrl: string
  analysis: ReadingAnalysis | null
  analyzedAt: string | null
  
  script: string
  
  likes: string
  collects: string
  comments: string
  format: string
  
  form: string
}
export const topics = reactive(((raw as Record<string, unknown>).topics ?? []) as TopicCard[])

export const topicById = (id: string): TopicCard | null => topics.find((t) => t.id === id) || null


export const originCardOf = (sourceFile: string): Reading | ViralItem | null =>
  (!sourceFile
    ? null
    : readings.find((r) => `content/${r.file}` === sourceFile)
      || viral.find((v) => `content/${v.file}` === sourceFile)
      || null)


export function cardOf(key: string, sources: (string | undefined | null)[]): TopicCard | null {
  return (
    topics.find((t) => t.id === key)
    || topics.find((t) => t.sourceFile && sources.some((s) => s?.includes(t.sourceFile)))
    || null
  )
}



export interface TopicVersion {
  
  account: string
  
  platform: string
  
  item: TopicItem | null
}

export interface TopicGroup {
  key: string
  title: string
  versions: TopicVersion[]
  status: TopicStatus
  
  date: string | null
  
  touchedAt: string
  
  topicFile: string | null
}

const STATUS_LAG = ['not_start', 'creating', 'ready', 'published', 'void'] as const


export interface Mother {
  text: string
  
  from: string
}

export function motherOf(siblings: Article[], self: Article): Mother | null {
  if (self.copyLabel === '正文') return null
  const long = siblings.find((a) => a !== self && a.copyLabel === '正文' && a.body)
  if (long) return { text: long.body, from: long.account }
  return self.body && self.body !== self.copy ? { text: self.body, from: self.account } : null
}

export const versionKeyOf = (a: Article) =>
  (a.file.split('/').pop() || a.file).replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, '')


export function dropTopicLocal(key: string) {
  const keepArticles = articles.filter((a) => versionKeyOf(a) !== key)
  if (keepArticles.length !== articles.length) swap(articles, keepArticles)
  const keepCards = topics.filter((t) => t.id !== key)
  if (keepCards.length !== topics.length) swap(topics, keepCards)
}


const fnv1a = (s: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  }
  return (h >>> 0).toString(36)
}

const studioKeys = () => [...new Set([...topicGroups().map((g) => g.key), ...topics.map((t) => t.id)])]
const studioCode = (key: string) => fnv1a(key)
export function studioKeyFromHash(): string | null {
  const seg = detailFromHash()
  if (!seg) return null
  return studioKeys().find((k) => fnv1a(k) === seg) || null
}

export function gotoStudio(key: string) {
  const at = studioHashFor(key)
  if (location.hash.split('?')[0] === at) location.reload()
  else location.hash = at
}



export type PushStep = {
  platform: string
  rel: string
  
  file: string
  
  state: 'queued' | 'running' | 'done' | 'fail' | 'skipped'
  stage?: string
  replaceExistingDraft?: boolean
  
  evidence: string
  
  detail?: string
  error: string
  
  code?: string
  
  action?: string
  startedAt: number | null
  endedAt: number | null
}

export type PushJob = {
  date: string
  startedAt: number
  finishedAt: number | null
  running: boolean
  
  aborted?: boolean
  
  stopped?: boolean
  
  napUntil?: number
  steps: PushStep[]
}


export async function fetchPushJob(): Promise<PushJob | null> {
  await capabilitiesReady
  if (isRemote.value || isGuest.value) return null
  try {
    const o = (await (await fetch('/__push')).json()) as { job?: PushJob }
    return o.job ?? null
  } catch {
    return null 
  }
}


export const pushJobProbe: Promise<PushJob | null> = fetchPushJob()
void pushJobProbe.then((job) => resolveAutoRefreshHold(!!job?.running))


export async function startPushQueue(
  items: { rel: string; platform: string }[],
  date: string,
): Promise<{ ok: boolean; busy?: boolean; error?: string; job?: PushJob }> {
  try {
    return await (
      await fetch('/__push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, date }),
      })
    ).json()
  } catch {
    return { ok: false, error: tt('store.err.noResponse') }
  }
}




export async function stopRunningJob(id: string, task?: string): Promise<{ ok: boolean; error?: string }> {
  try {
    return await (
      await fetch('/__stop-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job: id, ...(task ? { task } : {}) }),
      })
    ).json()
  } catch {
    return { ok: false, error: tt('store.err.stopNotDelivered') }
  }
}

export const topicGroups = (): TopicGroup[] => {
  const byKey = new Map<string, TopicItem[]>()
  for (const i of topicItems()) {
    const key = versionKeyOf(i.article)
    if (!byKey.has(key)) byKey.set(key, [])
    byKey.get(key)!.push(i)
  }
  const groups = [...byKey.entries()].map<TopicGroup>(([key, items]) => {
    const card = cardOf(key, items.map((i) => i.article.source))
    
    const ids = card?.platforms.length ? [...new Set(card.platforms)] : [...new Set(items.map((i) => i.account))]
    const versions: TopicVersion[] = [...new Set([...ids, ...items.map((i) => i.account)])]
      .map((id) => ({ account: id, platform: platformOf(id), item: items.find((i) => i.account === id) || null }))
    const dates = [...new Set(items.map((i) => i.date).filter((d): d is string => !!d))]
    return {
      key,
      title: items[0]!.title,
      versions,
      
      status: versions.reduce<TopicStatus>((worst, v) => {
        const s = v.item ? v.item.status : 'not_start'
        return STATUS_LAG.indexOf(s) < STATUS_LAG.indexOf(worst) ? s : worst
      }, 'published'),
      date: dates.length === 1 ? dates[0]! : null,
      
      touchedAt: items.reduce((max, i) => ((i.article.touchedAt || '') > max ? i.article.touchedAt || '' : max), ''),
      topicFile: card?.file || null,
    }
  })
  const withVersions = new Set(groups.map((group) => group.topicFile))
  for (const card of topics) {
    if (!card.draftText || !card.creation || withVersions.has(card.file)) continue
    groups.push({
      key: card.id, title: card.title, versions: [], status: 'creating',
      date: null, touchedAt: card.touchedAt || '', topicFile: card.file,
    })
  }
  return groups
}


export interface WorkRow {
  touchedAt: string
  
  stage: TopicStatus | null
  group: TopicGroup
}
export const workByTopic = () => {
  const m = new Map<string, WorkRow>()
  for (const g of topicGroups()) {
    const c = cardOf(g.key, g.versions.map((v) => v.item?.article.source))
    if (!c) continue
    const prev = m.get(c.id)
    if (!prev || g.touchedAt > prev.touchedAt) m.set(c.id, { touchedAt: g.touchedAt, stage: g.status, group: g })
  }
  return m
}


export function topicFormat(g: TopicGroup): 'image' | 'video' | '' {
  const declared = cardOf(g.key, g.versions.map((v) => v.item?.article.source))?.form
  if (declared === 'video' || declared === 'image') return declared
  if (g.versions.some((v) => !!v.item?.article.card?.video)) return 'video'
  if (g.versions.some((v) => !!v.item?.article.card?.urls.length)) return 'image'
  return ''
}


export function topicCoverOf(g: TopicGroup, format = '') {
  const imageCover = format === 'video' ? '' : topicImagesOf(g)[0]
  if (imageCover || format === 'image') return imageCover || ''
  const videoCover = g.versions.find((v) => v.item?.article.card?.videoCover)?.item?.article.card?.videoCover
  return videoCover || ''
}

export const topicImagesOf = (g: TopicGroup) =>
  g.versions.find((v) => v.item?.article.card?.urls.length)?.item?.article.card?.urls || []

export const topicVideoOf = (g: TopicGroup) =>
  g.versions.find((v) => v.item?.article.card?.videoUrl)?.item?.article.card?.videoUrl || ''


export const studioViewOf = (format: 'image' | 'video') => (format === 'video' ? 'studio-video' : 'studio-image')
type StudioTab = 'studio-image' | 'studio-video'


export const studioTabFor = (key: string, cur: StudioTab = 'studio-image'): StudioTab => {
  const g = topicGroups().find((x) => x.key === key)
  const f = g ? topicFormat(g) : ''
  return f ? studioViewOf(f) : cur
}


export function studioHashFor(key: string, cur: StudioTab = 'studio-image') {
  return `#/${studioTabFor(key, cur)}/${studioCode(key)}`
}


export function studioViewFromHash(cur: StudioTab = 'studio-image'): StudioTab {
  const key = studioKeyFromHash()
  return key ? studioTabFor(key, cur) : cur
}


export const workGaps: { account: string; platform: string; count: number }[] = (() => {
  const have = new Set(works.map((w) => w.account))
  const out: { account: string; platform: string; count: number }[] = []
  for (const a of accounts) {
    if (have.has(a.id)) continue
    const count = articles.filter((x) => x.account === a.id && x.status === 'published').length
    if (!count) continue
    out.push({ account: a.id, platform: a.platform, count })
  }
  return out
})()



export interface MdBlock {
  t: 'p' | 'h' | 'ul' | 'quote' | 'code' | 'hr' | 'table'
  text?: string
  items?: string[]
  
  ordered?: boolean
  head?: string[]
  rows?: string[][]
}

export interface KnowledgeDoc {
  file: string
  title: string
  
  ai?: boolean
  
  updated?: string
  intro: MdBlock[]
  sections: { name: string; blocks: MdBlock[] }[]
}

export const knowledge: KnowledgeDoc[] = ((raw as Record<string, unknown>).knowledge ?? []) as KnowledgeDoc[]


export function snapshotDelta(
  platform: string,
  key: 'followers' | 'likesCollects' | 'likes',
  current: number | null,
): number | null {
  if (current == null || snapshots.length < 2) return null
  let seen = 0
  for (let i = snapshots.length - 1; i >= 0; i--) {
    const v = snapshots[i].platforms[platform]?.[key]
    if (v == null) continue
    if (++seen === 2) return current - v
  }
  return null
}
