<script setup lang="ts">
import CopyButton from '../components/CopyButton.vue'
import { useI18n } from 'vue-i18n'
import CreationSelectors from '../components/CreationSelectors.vue'
import { useCreationGroup, type CreationSelection } from '../lib/creationSelection'
import AgentSelect from '../components/AgentSelect.vue'

import { errLine } from '../utils/failText'
import { classify, labelOf, nextOf } from '../../scripts/error-catalog.mjs'
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import {
  topicGroups, accounts, accountById, accountLabel, groupIdOf, loginVerdict, loginOf, isAccountDeadCode, TODAY, laneState,
  ANALYSIS_SECTIONS,
  cardOf as findCard, setHoldAutoRefresh, motherOf, studioKeyFromHash, studioHashFor, pushJobProbe, hasPushBridge, isRemote, topicFormat,
  topicCoverOf, topicImagesOf, topicVideoOf, originCardOf,
  holdSelfWrite, resync, stopRunningJob, accountGroups, groupOf, groupName, dropTopicLocal,
  publishModesOf, publishModeOf, supportsVideoDraft, supportsVideoDirectPublish, PUBLISH_MODES, type PublishMode,
  llmChannelReady, settingsPanel,
} from '../data/store'
import type { LoginVerdict, TopicGroup, TopicItem, TopicVersion, TopicCard, Article, PushJob, PushStep, LaneState } from '../data/store'
import AssetPreview from '../components/AssetPreview.vue'
import PlatformPreview from '../components/PlatformPreview.vue'
import { formOf } from '../lib/platformForm'
import { pageTextFields } from '../lib/cardFields'
import PlatformLogo from '../components/PlatformLogo.vue'
import PlatformStatus from '../components/PlatformStatus.vue'
import RichText from '../components/RichText.vue'
import NoteCard from '../components/NoteCard.vue'
import CoverWall from '../components/CoverWall.vue'
import CardChip from '../components/CardChip.vue'
import SearchField from '../components/SearchField.vue'
import FilterSelect from '../components/FilterSelect.vue'
import PublishedLinkModal from '../components/PublishedLinkModal.vue'
import { usePublishCheckOnReturn } from '../lib/usePublishCheckOnReturn'
import PublishModal from '../components/PublishModal.vue'
import type { PressTarget } from '../components/PublishModal.vue'
import PushDraftModal from '../components/PushDraftModal.vue'
import type { PushDraftGroup, PushDraftTarget } from '../components/PushDraftModal.vue'
import PublishPreviewModal from '../components/PublishPreviewModal.vue'
import ClientOnly from '../components/ClientOnly.vue'
import DetailModal from '../components/DetailModal.vue'
import ExportModal from '../components/ExportModal.vue'
import CloneViralModal from '../components/CloneViralModal.vue'
import { cloneVersionsByTopic, fetchCloneVersions, openCloneVersionPreview, type CloneVersionItem } from '../lib/useCloneJob'
import { useGenerate } from '../lib/useGenerate'
import { buildTeardownPrompt } from '../lib/teardownPrompt'
import { diffWords, diffRatio } from '../lib/diffText'
import type { DiffSeg } from '../lib/diffText'
import { useConfirm } from '../lib/useConfirm'
import { useToast } from '../lib/useToast'
import { openAccountBackend } from '../lib/openBackend'
import { copyToClipboard } from '../utils/clipboard'
import { cardSlug, createPrompt, imageTail } from '../../scripts/delegate-prompt.mjs'
import { ArrowLeft as IconArrowLeft, Check as IconCheck, ChevronDown as IconChevronDown, ChevronRight as IconChevronRight, Info as IconInfo, CircleAlert as IconCircleAlert, CircleCheck as IconCircleCheck, CircleX as IconCircleX, Copy as IconCopy, Download as IconDownload, ExternalLink as IconExternalLink, Eye as IconEye, History as IconHistory, Images as IconImages, Link as IconLink, LoaderCircle as IconLoaderCircle, MoreHorizontal as IconMoreHorizontal, Music as IconMusic, Plus as IconPlus, QrCode as IconQrCode, RotateCw as IconRotateCw, ScrollText as IconScrollText, Send as IconSend, Sparkles as IconSparkles, Square as IconSquare, Trash2 as IconTrash2, Users as IconUsers, WandSparkles as IconWandSparkles, X as IconX } from 'lucide-vue-next'


type Stage = 'draft' | 'todo'


const props = withDefaults(defineProps<{ form?: 'image' | 'video' }>(), { form: 'image' })

const isWritten = (v: TopicVersion) => !!v.item && v.item.status !== 'not_start'
const isPushed = (v: TopicVersion) => {
  const a = v.item
  if (!a) return false
  if (a.status === 'published') return true
  
  const pushed = a.article.draftPushed
  return !!(pushed[v.account] || pushed[v.platform])
}
const isPublished = (v: TopicVersion) => v.item?.status === 'published'

const isVoid = (v: TopicVersion) => v.item?.status === 'void'


const versionState = (v: TopicVersion): LaneState =>
  laneState({ account: v.account, label: accountLabel(v.account), platform: v.platform, article: v.item?.article ?? null })

const stageOf = (g: TopicGroup): Stage | 'done' => {
  const vs = g.versions
  if (!vs.length) return 'draft'
  if (vs.every((v) => isPublished(v) || isVoid(v))) return 'done'
  if (vs.some(isPublished)) return 'todo'
  return vs.every((v) => isPublished(v) || isVoid(v) || (isWritten(v) && isPushed(v))) ? 'todo' : 'draft'
}

const publishedSummary = (g: TopicGroup) => {
  const planned = g.versions.filter((v) => !isVoid(v))
  return { done: planned.filter(isPublished).length, total: planned.length }
}

const { t } = useI18n()
const STAGE_TEXT = computed<Record<Stage, string>>(() => ({ draft: t('studio.stageDraft'), todo: t('studio.stageTodo') }))

const stages: Stage[] = ['draft', 'todo']

const selectedStage = ref<Stage | null>(null)

const selectedKey = ref<string | null>(studioKeyFromHash())

function onStudioHash() {
  const k = studioKeyFromHash()
  if (k && k !== selectedKey.value) selectedKey.value = k
}
window.addEventListener('hashchange', onStudioHash)
onBeforeUnmount(() => window.removeEventListener('hashchange', onStudioHash))


const staged = computed(() => {
  const out: { g: TopicGroup; stage: Stage }[] = []
  for (const g of topicGroups()) {
    const f = topicFormat(g)
    if (f && f !== props.form) continue
    const stage = stageOf(g)
    if (stage !== 'done') out.push({ g, stage })
  }
  return out
})
const counts = computed(() => {
  const totals: Record<Stage, number> = { draft: 0, todo: 0 }
  for (const { stage } of staged.value) totals[stage]++
  return totals
})
const filter = computed(() => {
  const selected = selectedStage.value
  if (selected && counts.value[selected]) return selected
  return stages.find((stage) => counts.value[stage] > 0) ?? 'draft'
})


const q = ref('')
const fPlatform = ref('')
const fProduct = ref('')
const fSchedule = ref('')
const fGroup = ref('')

const platformOptions = computed(() => {
  const set = new Set<string>()
  for (const { g } of staged.value) for (const v of g.versions) set.add(v.platform)
  return [{ value: '', label: t('studio.allPlatforms') }, ...[...set].map((p) => ({ value: p, label: p }))]
})
const productOptions = computed(() => {
  const set = new Set<string>()
  for (const { g } of staged.value) for (const v of g.versions) {
    const p = v.item?.article.product
    if (p) set.add(p)
  }
  return [{ value: '', label: t('studio.allBrands') }, ...[...set].map((p) => ({ value: p, label: p }))]
})

const groupOptions = computed(() => {
  const set = new Set<string>()
  for (const { g } of staged.value) for (const v of g.versions) set.add(groupOf(v.account))
  return [{ value: '', label: t('studio.allGroups') }, ...accountGroups.filter((x) => set.has(x.id)).map((x) => ({ value: x.id, label: x.name }))]
})
const scheduleOptions = [
  { value: '', label: t('studio.allSchedule') },
  { value: 'today', label: t('studio.schedToday') },
  { value: 'week', label: t('studio.schedWeek') },
  { value: 'none', label: t('studio.schedNone') },
]

function schedMatch(d: string | null) {
  if (fSchedule.value === 'none') return !d
  if (!d) return false
  if (fSchedule.value === 'today') return d === TODAY
  const days = (a: string, b: string) => Math.floor((Date.parse(b) - Date.parse(a)) / 864e5)
  return days(TODAY, d) >= 0 && days(TODAY, d) <= 6
}

const filterOn = computed(() => !!(q.value.trim() || fPlatform.value || fProduct.value || fSchedule.value || fGroup.value))
function clearFilters() {
  q.value = ''
  fPlatform.value = ''
  fProduct.value = ''
  fSchedule.value = ''
  fGroup.value = ''
}

const goFavorites = () => (location.hash = '#/favorites')

const shown = computed(() => {
  const kw = q.value.trim().toLowerCase()
  const rows = staged.value.filter(({ g, stage }) => {
    if (stage !== filter.value) return false
    if (fPlatform.value && !g.versions.some((v) => v.platform === fPlatform.value)) return false
    if (fGroup.value && !g.versions.some((v) => groupOf(v.account) === fGroup.value)) return false
    if (fProduct.value && !g.versions.some((v) => v.item?.article.product === fProduct.value)) return false
    if (fSchedule.value && !schedMatch(g.date)) return false
    if (kw) {
      const hay = `${g.title} ${g.versions.map((v) => `${v.account} ${v.item?.article.product || ''} ${v.item?.article.source || ''}`).join(' ')}`
      if (!hay.toLowerCase().includes(kw)) return false
    }
    return true
  })
  
  return [...rows].sort(
    (a, b) =>
      (b.g.touchedAt || '').localeCompare(a.g.touchedAt || '') ||
      (a.g.date || '9999').localeCompare(b.g.date || '9999'),
  )
})


const PAGE = 24
const limit = ref(PAGE)
const loadingMore = ref(false)
const visible = computed(() => shown.value.slice(0, limit.value))
const hasMore = computed(() => shown.value.length > limit.value)

const sentinelEl = ref<HTMLElement | null>(null)
let io: IntersectionObserver | null = null
function loadMore() {
  if (!hasMore.value || loadingMore.value) return
  loadingMore.value = true
  setTimeout(() => {
    limit.value += PAGE
    loadingMore.value = false
  }, 250)
}
watch(sentinelEl, (el) => el && io?.observe(el))
watch(shown, () => (limit.value = PAGE))
onMounted(() => {
  io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && loadMore(), { rootMargin: '320px' })
  if (sentinelEl.value) io.observe(sentinelEl.value)
  
  resumePressIntent()
})
onBeforeUnmount(() => io?.disconnect())

const group = computed<TopicGroup | null>(() =>
  topicGroups().find((g) => g.key === selectedKey.value) || null,
)


const copying = ref('')


const exportOpen = ref(false)

const deck = computed(() => {
  const g = group.value
  if (!g || topicFormat(g) === 'video') return null
  for (const v of g.versions) {
    const c = v.item?.article.card
    if (c && c.urls.length) return { slug: c.slug, title: c.title || g.title, images: c.urls }
  }
  return null
})

const wanted = ref('')
watch(selectedKey, (k) => {
  wanted.value = ''
  editError.value = ''
  syncStudioHash(k)
})

function syncStudioHash(k: string | null) {
  const cur = props.form === 'video' ? 'studio-video' : 'studio-image'
  const target = k ? studioHashFor(k, cur).slice(1) : `/${cur}`
  if (location.hash !== `#${target}`) location.hash = target
}
const platformVersions = computed(() => {
  const byPlatform = new Map<string, TopicVersion>()
  const contentRank = (version: TopicVersion) => {
    if (!version.item || isVoid(version)) return 0
    if (!isWritten(version) || !version.item.article.copy?.trim()) return 1
    return version.item.article.card?.video ? 3 : 2
  }
  for (const version of group.value?.versions ?? []) {
    const previous = byPlatform.get(version.platform)
    if (!previous || contentRank(version) > contentRank(previous)) byPlatform.set(version.platform, version)
  }
  return [...byPlatform.values()]
})

const active = computed<TopicVersion | null>(() => {
  const versions = platformVersions.value
  return versions.find((v) => v.platform === wanted.value)
    || versions.find((v) => v.item && !isVoid(v))
    || versions.find((v) => v.item)
    || versions[0]
    || null
})

const displayPlatform = computed(() => active.value?.platform || '')
const item = computed<TopicItem | null>(() => active.value?.item || null)

const form = computed(() => formOf(active.value?.platform || '', active.value?.account || ''))
const tagList = computed(() => (item.value?.article.tags || '').split(/\s+/).filter(Boolean))
const pageCount = computed(() => item.value?.article.card?.urls.length || 0)

const topicForm = computed(() => (group.value ? topicFormat(group.value) || props.form : ''))
const recentCreationGroup = useCreationGroup()
const writingGroup = ref('')
watch(() => active.value?.account, () => { writingGroup.value = '' })
const studioCreation = computed<CreationSelection>({
  get: () => ({
    groupId: writingGroup.value || item.value?.article.creation?.group?.id
      || (accountById(active.value?.account || '') ? groupIdOf(accountById(active.value?.account || '')) : recentCreationGroup.value),
    platform: displayPlatform.value,
    form: topicForm.value,
    brandName: item.value?.article.product || '',
  }),
  set: (value) => { writingGroup.value = value.groupId; recentCreationGroup.value = value.groupId },
})


const shownBlocks = computed(() =>
  form.value.blocks.filter((b) => {
    
    if (topicForm.value === 'video' && (b.key === 'images' || b.key === 'music')) return false
    if (b.key === 'firstComment') return !!item.value?.article.firstComment
    return true
  }),
)

const titleLimit = computed(() => form.value.blocks.find((b) => b.key === 'title')?.max || 0)
const bodyLimit = computed(() => form.value.blocks.find((b) => b.key === 'body')?.max || 0)

const tagLimit = computed(() => form.value.blocks.find((b) => b.key === 'tags')?.max || 0)
const tagOverBy = computed(() => (tagLimit.value ? Math.max(0, tagList.value.length - tagLimit.value) : 0))


const showMother = ref(false)
watch(() => active.value?.account, () => { showMother.value = false })
const mother = computed(() => {
  const a = item.value?.article
  if (!a) return null
  const siblings = (group.value?.versions ?? []).map((v) => v.item?.article).filter(Boolean) as Article[]
  return motherOf(siblings, a)
})


const cardOf = (g: TopicGroup) => findCard(g.key, g.versions.map((v) => v.item?.article.source))
const topicCard = computed(() => (group.value ? cardOf(group.value) : null))
const recreateOpen = ref(false)
const recreateSource = computed(() => {
  const card = topicCard.value
  if (!card?.sourceFile) return null
  const origin = originCardOf(card.sourceFile)
  return {
    file: card.sourceFile, title: card.sourceTitle || card.title, format: card.format,
    platform: origin?.platform || '', author: origin?.author, coverImage: origin?.coverImage, images: origin?.images,
    video: origin && 'videoFile' in origin ? (origin.videoFile ? `/${origin.videoFile}` : '') : origin?.videoUrl,
    likes: card.likes, collects: card.collects, comments: card.comments, script: card.script, analysis: card.analysis,
  }
})
const recreateDraft = computed(() => {
  const card = topicCard.value
  const g = group.value
  if (!card || !g || g.versions.some(isPublished)) return null
  const drafts = draftRels(g)
  if (!drafts.length) return null
  const asset = g.versions.find((v) => v.item?.article.card)?.item?.article.card
  return {
    topicRel: `content/${card.file}`, draftRels: drafts.map((d) => d.rel),
    form: topicForm.value === 'video' ? 'video' as const : 'image' as const,
    product: card.product, template: card.template || asset?.declaredTemplate || String(asset?.data?.template || ''),
    goal: card.goal, fidelity: card.fidelity,
  }
})
const versionsOpen = ref(false)
const topicVersions = computed(() => (group.value?.key ? (cloneVersionsByTopic.value[group.value.key] || []) : []))

watch(() => group.value?.key, (k) => {
  recreateOpen.value = false
  versionsOpen.value = false
  if (k) fetchCloneVersions(k)
}, { immediate: true })

function formatHistoryTime(ts: number) {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function previewHistoryVersion(v: CloneVersionItem) {
  if (!group.value) return
  versionsOpen.value = false
  openCloneVersionPreview(v, {
    topicKey: group.value.key,
    recreate: recreateDraft.value ? { topicRel: recreateDraft.value.topicRel, draftRels: recreateDraft.value.draftRels } : v.recreate,
    sourceFile: recreateSource.value?.file || v.sourceFile,
  })
}
watch(() => topicCard.value?.form, (form) => {
  if (!group.value || !form || form === props.form) return
  location.hash = studioHashFor(group.value.key)
})
const activeDirectVideo = computed(() => topicForm.value === 'video' && !!active.value &&
  supportsVideoDirectPublish(active.value.platform) && publishModeOf(accountById(active.value.account)) === 'publish' &&
  !isPushed(active.value))


const pipeline = computed(() => {
  const g = group.value
  if (!g) return null
  const f = formatOf(g)
  const isFilm = topicForm.value === 'video'
  const allVersions = platformVersions.value
  const planned = allVersions.filter((v) => !isVoid(v))
  const versions = planned.length ? planned : allVersions
  const total = versions.length
  const need = versions.filter((v) => v.item?.article.card)
  const rendered = need.filter((v) => v.item!.article.card!.urls.length)
  return {
    total,
    write: versions.filter(isWritten).length,
    form: f.format,
    cards: isFilm ? { need: 0, ok: 0 } : { need: need.length, ok: rendered.length },
    film: isFilm ? { need: 1, ok: f.hasVideo ? 1 : 0 } : { need: 0, ok: 0 },
    pushed: isFilm
      ? versions.filter((v) => isPushed(v) || videoDraftAccounts(v).some((id) => videoDraftSaved(v, id))).length
      : versions.filter(isPushed).length,
    published: versions.filter(isPublished).length,
  }
})


const pipeCurrent = computed(() => {
  const p = pipeline.value
  if (!p) return 0
  if (p.write < p.total) return 0
  if (p.cards.need !== p.cards.ok || p.film.need !== p.film.ok) return 1
  if (!activeDirectVideo.value && p.pushed < p.total) return 2
  return 3
})


const pipeSegs = computed(() => {
  const p = pipeline.value
  if (!p) return []
  const noCard = !p.cards.need
  const film = p.film.need
  const reviewing = compactDraftResult.value && p.film.ok > 0
  const media = film
    ? { label: t('studio.pipe.film'), done: p.film.ok === p.film.need, skip: false }
    : { label: t('studio.pipe.cards'), done: !noCard && p.cards.ok === p.cards.need, skip: noCard }
  return [
    { label: film ? t('studio.pipe.script') : t('studio.pipe.copy'), done: p.write === p.total, skip: false },
    media,
    { label: t('studio.pipe.saveDraft'), done: p.pushed === p.total, skip: false },
    { label: t('studio.pipe.publish'), done: activeDirectVideo.value && active.value ? isPublished(active.value) : p.published === p.total, skip: false },
  ].map((seg, i) => ({
    ...seg,
    current: reviewing ? seg.label === t('studio.pipe.saveDraft') : i === pipeCurrent.value,
    done: reviewing && i < 3 ? i < 2 : seg.done,
  })).filter(seg => !activeDirectVideo.value || reviewing || seg.label !== t('studio.pipe.saveDraft'))
})


const activeMove = computed<'none' | 'build' | 'create' | 'cards' | 'push' | 'repush' | 'upload-video' | 'publish-video' | 'publish' | 'skipped'>(() => {
  const v = active.value
  if (!v) return 'none'
  if (!v.item) return 'build'
  if (isVoid(v)) return 'skipped'
  if (topicForm.value === 'video' && group.value && topicCard.value && !formatOf(group.value).hasVideo) return 'create'
  if (v.item.kind === 'draft' || !v.item.article.copy?.trim()) return 'create'
  if (v.item.article.assetPending && !v.item.article.card) return 'create'
  if (topicForm.value !== 'video' && v.item.article.card && !v.item.article.card.urls.length) return 'cards'
  
  if (isPublished(v)) return canPush(v) ? 'repush' : 'none'
  if (activeDirectVideo.value && v.item.article.card?.video) return isPublished(v) ? 'none' : 'publish-video'
  if (!isPushed(v)) return topicForm.value === 'video' && !supportsVideoDraft(v.platform) ? 'upload-video' : 'push'
  return 'publish'
})

const barAction = computed(() => (activeMove.value === 'build' || activeMove.value === 'none' ? 'none' : activeMove.value))


const linkingArticle = ref<Article | null>(null)
const statusBusy = ref(false)
async function setVersionSkipped(v: TopicVersion, skipped: boolean) {
  if (!v.item || statusBusy.value) return
  statusBusy.value = true
  try {
    const result = await fetch('/__article-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: skipped ? 'skip' : 'unskip',
        rel: `content/${v.item.article.file}`,
        account: v.account,
      }),
    }).then((response) => response.json())
    if (!result.ok) {
      toast(t('studio.toast.statusUpdateFail'), 'fail')
      return
    }
    holdSelfWrite()
    await resync()
    toast(t(skipped ? 'studio.toast.skippedAccount' : 'studio.toast.unskippedAccount', { account: accountLabel(v.account) }), 'ok')
  } catch (cause) {
    toast(errLine(cause, t('studio.toast.statusUpdateFail')), 'fail')
  } finally {
    statusBusy.value = false
  }
}
const { openForPublishing, checking: checkingPublication } = usePublishCheckOnReturn()

const backendOf = (account: string) => accountById(account)?.backend || ''
const finishedVideo = computed(() => item.value?.article.card?.videoUrl
  ? item.value.article.card
  : group.value?.versions.find((v) => v.item?.article.card?.videoUrl)?.item?.article.card)



const canPress = (v: TopicVersion, how: 'publish' | 'schedule') =>
  publishModeOf(accountById(v.account)) === how && publishModesOf(v.platform).includes(how)
const press = ref<{ targets: PressTarget[]; label: string; how: 'publish' | 'schedule'; auto: boolean } | null>(null)


const PUSH_PATH_TEXT = computed<Record<string, string>>(() => ({ ego: t('studio.pushPathEnv'), env: t('studio.pushPathEnv') }))
function pushEnvOf(account: string): string {
  const p = accountById(account)?.pushPath
  return p ? (PUSH_PATH_TEXT.value[p] || p) : ''
}


function pressTargets(g: TopicGroup, how: 'publish' | 'schedule'): PressTarget[] {
  return versionsInScope(g)
    .filter((v): v is TopicVersion & { item: TopicItem } => !!v.item && isPushed(v) && !isPublished(v))
    .map((v) => ({
      account: v.account,
      platform: v.platform,
      rel: `content/${v.item.article.file}`,
      backend: backendOf(v.account),
      pressable: topicForm.value !== 'video' && !supportsVideoDirectPublish(v.platform) && canPress(v, how),
      env: pushEnvOf(v.account),
    }))
}


function startPress(g: TopicGroup, how: 'publish' | 'schedule') {
  const ts = pressTargets(g, how)
  if (!ts.length) return toast(t('studio.toast.noDraftInScope'))
  
  const dead = ts.filter((t) => loginVerdict(t.account).level === 'blocked')
  const live = ts.filter((t) => !dead.includes(t))
  if (dead.length) toast(t('studio.toast.publishAuthFail', { accounts: dead.map((x) => accountLabel(x.account)).join('、') }), 'fail')
  if (!live.length) return
  if (!live.some((t) => t.pressable)) {
    const first = live[0]
    if (first?.backend || first?.account) void openForPublishing(first.account, first.backend)
    else toast(t('studio.toast.publishUnsupported'))
    return
  }
  press.value = { targets: live, label: scopeLabelText.value, how, auto: !scopeOne.value }
}


function pressSingle(v: TopicVersion, how: 'publish' | 'schedule') {
  if (!v.item || isPublished(v) || !canPress(v, how)) return
  if (loginVerdict(v.account).level === 'blocked') return goAuth(v.account, t('studio.toast.needAuth'))
  const video = topicForm.value === 'video'
  const upload = how === 'publish' && video && supportsVideoDirectPublish(v.platform) &&
    !!v.item.article.card?.video && !isPushed(v)
  const pt: PressTarget = {
    account: v.account,
    platform: v.platform,
    rel: `content/${v.item.article.file}`,
    backend: backendOf(v.account),
    pressable: upload || (!video && !supportsVideoDirectPublish(v.platform)),
    env: pushEnvOf(v.account),
    upload,
  }
  if (!pt.pressable) {
    if (pt.backend || pt.account) void openForPublishing(pt.account, pt.backend)
    else toast(t('studio.toast.publishUnsupportedOne'))
    return
  }
  press.value = { targets: [pt], label: v.account, how, auto: upload }
}


type PressIntent = { account: string; how: 'publish' | 'schedule' }
const PRESS_INTENT_KEY = 'mh-press-intent'
function readPressIntent(): PressIntent | null {
  try {
    const j = JSON.parse(sessionStorage.getItem(PRESS_INTENT_KEY) || 'null')
    return j && typeof j.account === 'string' && (j.how === 'publish' || j.how === 'schedule') ? j : null
  } catch {
    return null
  }
}

function resumePressIntent() {
  const intent = readPressIntent()
  if (!intent) return
  sessionStorage.removeItem(PRESS_INTENT_KEY)
  const v = group.value?.versions.find((x) => x.account === intent.account)
  if (!v || !v.item || !isPushed(v)) return
  pressSingle(v, intent.how)
}


const scopePressable = computed(() => (group.value ? pressTargets(group.value, 'publish').some((t) => t.pressable) : false))
const scopeSchedulable = computed(() => (group.value ? pressTargets(group.value, 'schedule').some((t) => t.pressable) : false))

const previewAccount = ref<string | null>(null)


function onPublished() {
  void resync()
}


const basisOpen = ref(false)


const recordRows = computed(() => {
  const a = item.value?.article
  if (!a) return []
  return [
    { label: t('studio.brief.date'), value: a.date },
    { label: t('studio.brief.audience'), value: a.identity },
    { label: t('studio.brief.goal'), value: a.intent },
    { label: t('studio.brief.opening'), value: a.openingType },
  ].filter((r) => String(r.value ?? '').trim())
})


const scriptBlocks = computed(() => {
  const raw = String(topicCard.value?.script ?? '')
  if (!raw) return [] as { title: string; body: string }[]
  const out: { title: string; body: string }[] = []
  let cur: { title: string; body: string } | null = null
  for (const line of raw.split('\n')) {
    const head = line.match(/^#{2,4}\s+(.+?)\s*$/)
    if (head) {
      cur = { title: head[1], body: '' }
      out.push(cur)
    } else if (cur) {
      cur.body += (cur.body ? '\n' : '') + line
    } else if (line.trim()) {
      cur = { title: '', body: line }
      out.push(cur)
    }
  }
  return out.map((b) => ({ title: b.title, body: b.body.replace(/\n{3,}/g, '\n\n').trim() })).filter((b) => b.body)
})


const cardScriptText = computed(() => {
  const pages = item.value?.article.card?.data?.pages
  if (!Array.isArray(pages) || !pages.length) return ''
  return pages
    .map((p, i) => {
      const lines = pageTextFields(p)
        .map((f) => f.value.replace(/\*\*/g, '').trim())
        .filter(Boolean)
      return lines.length ? `${t('studio.brief.pageN', { n: i + 1 })}\n${lines.join('\n')}` : ''
    })
    .filter(Boolean)
    .join('\n\n')
})


const finalScript = computed(() =>
  topicForm.value === 'video'
    ? String(item.value?.article.voiceover || item.value?.article.body || '')
    : cardScriptText.value)
const finalScriptLabel = computed(() => (topicForm.value === 'video' ? t('studio.labels.finalScriptVideo') : t('studio.labels.finalScriptImage')))


function blockCopyText(b: { key: string }) {
  return b.key === 'title' ? editTitle.value : b.key === 'body' ? editCopy.value : cardScriptText.value
}
function blockCopyLabel(b: { key: string; label: string }) {
  return b.key === 'images' ? t('studio.labels.imagesText') : b.label
}


function gotoCards() {
  document.querySelector('[data-block="images"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}


const titleOverBy = computed(() => {
  const lim = titleLimit.value
  return lim && titleNow.value.length > lim ? titleNow.value.length - lim : 0
})

const copyOverBy = computed(() => {
  const lim = bodyLimit.value
  return lim && editCopy.value.length > lim ? editCopy.value.length - lim : 0
})

const copyHasLink = computed(() => /https?:\/\//.test(`${editCopy.value} ${item.value?.article.caption || ''}`))


const menuOpen = ref(false)

const pushMenu = ref(false)

const pushScope = ref<string>('all')

const pushWhen = ref<'now' | 'later'>('now')

const pushDraft = ref<{ groups: PushDraftGroup[]; initial: string[]; initialGroup: string; repush?: boolean; videoFile?: string; videoTitle?: string } | null>(null)


const agentHintOff = ref(false)
const showAgentHint = computed(() => !isRemote.value && !llmChannelReady.value && !agentHintOff.value)
function dismissAgentHint() {
  agentHintOff.value = true
  try { sessionStorage.setItem('loop:agentHintOff', '1') } catch {  }
}
try { agentHintOff.value = sessionStorage.getItem('loop:agentHintOff') === '1' } catch {  }
function backToList() {
  selectedKey.value = null
}


function formatOf(g: TopicGroup) {
  const format = topicFormat(g)
  const pages = topicImagesOf(g).length
  const hasVideo = g.versions.some((v) => !!v.item?.article.card?.video)
  return { format, pageCount: format === 'image' ? pages : 0, hasVideo }
}

const { toast } = useToast()


function addVersion(g: TopicGroup, account: string) {
  const card = cardOf(g)
  if (!card) return toast(t('studio.toast.cardNotFound'))
  holdSelfWrite()
  fetch('/__topic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rel: `content/${card.file}`, platforms: [...g.versions.map((v) => v.account), account] }),
  })
    .then((r) => r.json())
    .then((o) => {
      if (!o.ok) return toast(o.error || t('studio.toast.addVersionFail'))
      const label = accountById(account)?.platform || g.versions.find((v) => v.account === account)?.platform || account
      if (group.value?.key === g.key) wanted.value = label
      toast(t('studio.toast.addedVersion', { label }))
    })
}


function addGroupVersions(g: TopicGroup, gid: string, label: string) {
  const card = cardOf(g)
  if (!card) return toast(t('studio.toast.cardNotFound'))
  const missing = addableAccounts.value.filter((a) => groupOf(a.id) === gid).map((a) => a.id)
  if (!missing.length) return
  holdSelfWrite()
  fetch('/__topic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rel: `content/${card.file}`, platforms: [...g.versions.map((v) => v.account), ...missing] }),
  })
    .then((r) => r.json())
    .then((o) => {
      if (!o.ok) return toast(o.error || t('studio.toast.addVersionFail'))
      toast(t('studio.toast.addedVersions', { label, n: missing.length }))
    })
}


const addAccountOpen = ref(false)
const addableAccounts = computed(() => {
  const g = group.value
  if (!g) return []
  const platforms = new Set(g.versions.map((v) => v.platform))
  return accounts.filter((a) => {
    if (platforms.has(a.platform)) return false
    platforms.add(a.platform)
    return true
  })
})
const addableGroups = computed(() => {
  const g = group.value
  if (!g) return []
  return accountGroups
    .map((x) => ({ id: x.id, name: x.name, missing: addableAccounts.value.filter((a) => groupOf(a.id) === x.id).length }))
    .filter((x) => x.missing > 0)
})


async function deleteWholeDraft() {
  const g = group.value
  if (!g) return
  const versions = g.versions.filter((v) => v.item)
  if (!versions.length) return
  const ok = await confirm({
    title: t('studio.toast.deleteTitle', { title: g.title }),
    message: t('studio.toast.deleteMsg', { n: versions.length, accounts: versions.map((v) => v.account).join('、') }),
    confirmText: t('studio.toast.deleteConfirm'),
    cancelText: t('common.cancel'),
  })
  if (!ok) return
  
  
  holdSelfWrite()
  try {
    const q = new URLSearchParams({ scope: 'topic', key: g.key })
    if (g.topicFile) q.set('rel', g.topicFile)
    const resp = await fetch(`/__draft?${q}`, { method: 'DELETE' })
    const out = await resp.json()
    if (!out.ok) return toast(out.error || t('studio.toast.deleteFail'), 'fail')
    toast(t('studio.toast.deleted', { n: out.count }), 'ok')
    dropTopicLocal(g.key) 
    syncStudioHash(null) 
    selectedKey.value = null 
  } catch (e) {
    toast(errLine(e, t('studio.toast.deleteFailShort')), 'fail')
  }
}

const copiedKey = ref('')
let copiedTimer: ReturnType<typeof setTimeout> | undefined
async function copyText(text: string, key = '') {
  try {
    await copyToClipboard(text)
    if (key) {
      copiedKey.value = key
      clearTimeout(copiedTimer)
      copiedTimer = setTimeout(() => (copiedKey.value = ''), 1800)
    }
  } catch {
    toast(t('studio.toast.copyFail'), 'fail')
  }
}




const gen = useGenerate()
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

async function startCreate(prompt: string) {
  const g = group.value
  const card = topicCard.value
  const draftFiles = g && card ? promptTargets(g).map((t) => t.rel
    || `content/Projects/发布排期/${t.account}/待发布/${card.file.split('/').pop()}`) : []
  const videoSlug = topicForm.value === 'video' && card ? cardSlug(card.file, card.title) : undefined
  const err = await gen.agentTask('create', prompt, g?.title || '', g?.key || '', draftFiles, videoSlug, studioCreation.value)
  if (err) toast(err)
}


async function copyToPlatform(account: string) {
  const g = group.value
  const src = active.value
  if (!g || copying.value) return
  const card = cardOf(g)
  if (!card) return toast(t('studio.toast.cardNotFound'))
  const label = accountById(account)?.platform || account
  
  const copyFrom = src?.item && topicForm.value !== 'video' && src.item.article.copy?.trim()
    ? `content/${src.item.article.file}` : ''
  copying.value = account
  holdSelfWrite()
  try {
    const o = await postJson('/__topic', {
      rel: `content/${card.file}`,
      platforms: [...g.versions.map((v) => v.account), account],
      copyFrom,
    }).catch(() => ({ ok: false, error: t('studio.toast.addVersionFailRetry') }))
    if (!o.ok) return toast(o.error || t('studio.toast.addVersionFail'), 'fail')
    await resync()
    wanted.value = label
    toast(copyFrom ? t('studio.toast.addedVersionRef', { label, src: src?.platform || g.title }) : t('studio.toast.addedVersion', { label }))
  } finally {
    copying.value = ''
  }
}


const editTitle = ref('')
const editCopy = ref('')
const editWeapp = ref('')
const editSaving = ref(false)
const editError = ref('')
const titleNow = computed(() => editTitle.value)
const editDirty = computed(() => {
  const a = item.value?.article
  if (!a) return false
  return editTitle.value !== a.title || editCopy.value !== (a.copy || '') || editWeapp.value.trim() !== (a.weapp || '').trim()
})

watch(item, (it) => {
  editTitle.value = it?.article.title || ''
  editCopy.value = it?.article.copy || ''
  editWeapp.value = it?.article.weapp || ''
  editError.value = ''
}, { immediate: true })
function saveOnBlur() {
  if (editDirty.value && !editSaving.value) editSave()
}
async function editSave() {
  const a = item.value?.article
  if (!a || editSaving.value) return
  if (!editTitle.value.trim()) { editError.value = t('studio.toast.titleEmpty'); return }
  if (!editCopy.value.trim()) { editError.value = t('studio.toast.copyEmpty'); return }
  editSaving.value = true
  editError.value = ''
  holdSelfWrite()
  try {
    const payload: Record<string, string> = { rel: `content/${a.file}`, title: editTitle.value, copy: editCopy.value }
    if (editWeapp.value.trim() !== (a.weapp || '').trim()) {
      payload.weapp = editWeapp.value.trim()
    }
    const r = await (await fetch('/__article', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })).json()
    if (!r.ok) { editError.value = r.error || t('studio.toast.saveFail'); return }
    toast(t('studio.toast.saved'), 'ok')
  } catch (e) {
    editError.value = errLine(e, t('studio.toast.saveFail'))
  } finally {
    editSaving.value = false
  }
}


interface RefineEdit {
  target: number; kind: 'md' | 'card'; rel: string; label: string; where: string
  section?: string; path?: (string | number)[]; before: string; after: string; why?: string
}
const refineOpen = ref(false)
const refineText = ref('')
const refineBusy = ref(false)
const refineError = ref('')
const refineNote = ref('')
const refineEdits = ref<(RefineEdit & { keep: boolean; segs: DiffSeg[]; ratio: number })[]>([])


function refineTargetsOf(g: TopicGroup) {
  const ts: { kind: 'md' | 'card'; rel: string; label: string }[] = []
  const cards = new Set<string>()
  for (const v of g.versions) {
    const a = v.item?.article
    if (!a) continue
    ts.push({ kind: 'md', rel: `content/${a.file}`, label: v.account })
    const j = a.card?.jsonRel
    if (j && !cards.has(j)) { cards.add(j); ts.push({ kind: 'card', rel: j, label: t('studio.pipe.cards') }) }
  }
  return ts
}

function refineToggle() {
  refineOpen.value = !refineOpen.value
  if (!refineOpen.value) { refineEdits.value = []; refineError.value = ''; refineNote.value = '' }
}

async function refineAsk() {
  const g = group.value
  if (!g || refineBusy.value || !refineText.value.trim()) return
  const targets = refineTargetsOf(g)
  if (!targets.length) { refineError.value = t('studio.toast.needCopyFirst'); return }
  refineBusy.value = true
  refineError.value = ''
  refineNote.value = ''
  refineEdits.value = []
  try {
    const o = await fetch('/__refine', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'plan', instruction: refineText.value, targets, creation: studioCreation.value,
        basis: topicCard.value?.script || '',
      }),
    }).then((r) => r.json())
    if (!o.ok) { refineError.value = o.error || t('studio.toast.noSuggestion'); return }
    refineEdits.value = (o.edits || []).map((e: RefineEdit) => ({
      ...e, keep: true, segs: diffWords(e.before, e.after), ratio: diffRatio(e.before, e.after),
    }))
    refineNote.value = o.note || ''
    if (!refineEdits.value.length) refineError.value = refineNote.value || t('studio.toast.noMatch')
  } catch (e) {
    refineError.value = errLine(e, t('studio.toast.noSuggestionShort'))
  } finally {
    refineBusy.value = false
  }
}

async function refineApply() {
  const picked = refineEdits.value.filter((e) => e.keep)
  if (!picked.length || refineBusy.value) return
  refineBusy.value = true
  refineError.value = ''
  try {
    const o = await fetch('/__refine', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'apply', edits: picked }),
    }).then((r) => r.json())
    if (!o.ok) { refineError.value = o.error || t('studio.toast.saveFail'); return }
    const failed = (o.results || []).filter((r: { error?: string }) => r.error)
    const okCount = (o.results || []).length - failed.length
    
    pushResult.value = {
      key: group.value?.key || '',
      ok: !failed.length,
      text: t('studio.toast.savedSegments', { n: okCount })
        + (o.rendered?.length ? t('studio.toast.cardsUpdated', { pages: o.rendered.join('、') }) : '')
        + (failed.length ? t('studio.toast.segmentsFailed', { n: failed.length, errors: failed.map((f: { error: string }) => f.error).join(' / ') }) : ''),
    }
    sessionStorage.setItem(PUSH_RESULT_KEY, JSON.stringify(pushResult.value))
  } catch (e) {
    refineError.value = errLine(e, t('studio.toast.saveFail'))
  } finally {
    refineBusy.value = false
  }
}


function draftRels(g: TopicGroup) {
  return g.versions.filter((v): v is TopicVersion & { item: TopicItem } => !!v.item)
    .map((v) => ({ account: v.account, rel: `content/${v.item.article.file}` }))
}


function promptTargets(g: TopicGroup) {
  const byAccount = new Map(draftRels(g).map((r) => [r.account, r.rel]))
  return g.versions.map(({ account }) => ({ account, rel: byAccount.get(account) }))
}


function writePrompt(card: TopicCard, g: TopicGroup): string {
  return createPrompt({ cardFile: card.file, slug: cardSlug(card.file, card.title), targets: promptTargets(g), form: 'image', sourceTitle: card.sourceTitle })
}

function recreateImagesPrompt(card: TopicCard, g: TopicGroup): string {
  const slug = cardSlug(card.file, card.title)
  const files = draftRels(g).map((d) => `- ${d.rel}`).join('\n')
  return [
    t('studio.genPrompt1', { file: card.file }),
    t('studio.genPrompt2'),
    files,
    ...imageTail({ cardFile: card.file, slug, sourceTitle: card.sourceTitle }),
  ].join('\n\n')
}

function videoPrompt(card: TopicCard, g: TopicGroup): string {
  return createPrompt({
    cardFile: card.file, slug: cardSlug(card.file, card.title), targets: promptTargets(g), form: 'video',
    sourceTitle: card.sourceTitle,
    videoReference: card.sourceUrl ? { url: card.sourceUrl, title: card.sourceTitle } : undefined,
  })
}


const scriptBusy = ref(false)
const scriptError = ref('')
function captureScript(card: TopicCard) {
  if (scriptBusy.value || !card.sourceFile) return
  scriptBusy.value = true
  scriptError.value = ''
  fetch('/__script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: card.sourceFile }),
  })
    .then((r) => r.json())
    .then((o) => {
      if (!o.ok) { scriptError.value = o.error || t('studio.toast.genFail'); return toast(t('studio.toast.genFailWith', { error: o.error || t('studio.toast.genFail') }), 'fail') }
      toast(t('studio.toast.genChars', { n: o.chars }), 'ok')
    })
    .catch(() => toast(t('studio.toast.genFail'), 'fail'))
    .finally(() => (scriptBusy.value = false))
}

function copyScriptText(card: TopicCard) {
  return copyText(card.script, 'script')
}

function teardownPrompt(card: TopicCard): string {
  return buildTeardownPrompt({
    script: card.script,
    title: card.title,
    notePath: card.sourceFile,
  })
}


const publishDate = ref(TODAY)


function missingCards(g: TopicGroup) {
  if (topicFormat(g) === 'video') return []
  return g.versions.filter((v) => v.item?.article.card && !v.item.article.card.urls.length)
}


const todoPush = (vs: TopicVersion[]) => vs.filter(draftSavable)

const repushing = computed(() => barAction.value === 'repush')
const draftSavable = (v: TopicVersion) => canPush(v) && (repushing.value || !isPushed(v))


const PUSH_LABEL = computed(() => t('studio.pushLabel'))


const scopeOne = computed(() => topicForm.value !== 'video' && pushScope.value === 'one' && !!active.value && canPush(active.value))
const scopeGroupId = computed(() => (topicForm.value !== 'video' && pushScope.value.startsWith('g:') ? pushScope.value.slice(2) : ''))

const scopeGroups = computed(() => {
  const g = group.value
  if (!g) return []
  const targets = g.versions.map((v) => v.account)
  return accountGroups
    .map((x) => ({ id: x.id, name: x.name, total: targets.filter((id) => groupOf(id) === x.id).length }))
    .filter((x) => x.total > 0)
})
const scopeLabelText = computed(() => (
  scopeOne.value && active.value
    ? active.value.account
    : scopeGroupId.value ? groupName(scopeGroupId.value) : t('studio.allAccounts')
))

function versionsInScope(g: TopicGroup): TopicVersion[] {
  if (scopeOne.value && active.value) return [active.value]
  const gid = scopeGroupId.value
  if (gid) return g.versions.filter((v) => groupOf(v.account) === gid)
  return g.versions
}
const pushDate = computed(() => (pushWhen.value === 'later' ? publishDate.value || TODAY : TODAY))
const pushScopeHint = () => {
  const who = scopeOne.value
    ? t('studio.scopeAccount', { account: active.value!.account })
    : scopeGroupId.value ? t('studio.scopeGroup', { group: groupName(scopeGroupId.value) }) : t('studio.allAccounts')
  const what = scopeOne.value && pushMode.value !== 'draft' ? pushModeLabel(pushMode.value) : t('studio.pushDraft')
  return `${who} · ${what} · ${pushWhen.value === 'later' ? t('studio.scheduleTo', { date: pushDate.value }) : t('studio.noSchedule')}`
}

const saveLabelTail = computed(() => {
  const parts: string[] = []
  if (topicForm.value !== 'video' && pushScope.value !== 'all') parts.push(scopeLabelText.value)
  if (pushWhen.value === 'later') parts.push(t('studio.ui.scheduleDate', { date: pushDate.value.slice(5).replace('-', '/') }))
  return parts.join(' · ')
})
function pushByScope(g: TopicGroup) {
  if (scopeOne.value) return pushOne(active.value!)
  if (topicForm.value === 'video' && active.value) return pushVideoDraft(active.value)
  return pushAll(g)
}

watch(active, (v) => { if (pushScope.value === 'one' && (!v || !canPush(v))) pushScope.value = 'all' })


const pushMode = ref<PublishMode>('draft')
const activeModes = computed<PublishMode[]>(() => {
  const v = active.value
  if (!v || topicForm.value === 'video' || supportsVideoDirectPublish(v.platform)) return ['draft']
  const mode = publishModeOf(accountById(v.account))
  return mode !== 'draft' && canPress(v, mode) ? ['draft', mode] : ['draft']
})
const pushModeLabel = (m: PublishMode) => t(`studio.publishMode${m === 'draft' ? 'Draft' : m === 'publish' ? 'Publish' : 'Schedule'}`)
const pushModeOptions = computed(() => PUBLISH_MODES.map((m) => ({ mode: m, label: pushModeLabel(m), enabled: activeModes.value.includes(m) })))
watch([active, pushScope], () => {
  pushMode.value = scopeOne.value && activeModes.value.length > 1 && active.value
    ? publishModeOf(accountById(active.value.account)) : 'draft'
}, { immediate: true })

const pushActionLabel = computed(() => {
  if (scopeOne.value && pushMode.value === 'publish') return t('studio.pushAndPublish')
  if (scopeOne.value && pushMode.value === 'schedule') return t('studio.pushAndSchedule')
  return PUSH_LABEL.value
})

const pushBtnLabel = computed(() => (repushing.value ? t('studio.repushDraft') : pushActionLabel.value))
const pushBtnText = computed(() =>
  loginChecking.value ? t('studio.ui.checkingLogin')
    : pushBusy.value
      ? (pushWaitingData.value ? t('studio.ui.savedRefreshing')
        : pushingPlatform.value ? t('studio.ui.savingStep', { done: pushSettled.value, total: pushSteps.value.length, platform: pushingPlatform.value })
          : pushJob.value?.napUntil && pushJob.value.napUntil > nowTick.value ? t('studio.ui.napping', { n: Math.ceil((pushJob.value.napUntil - nowTick.value) / 1000) })
            : t('studio.ui.savingStepNoPlat', { done: pushSettled.value, total: pushSteps.value.length }))
      : pushFailed.value.length ? t('studio.ui.retrySuffix', { label: pushBtnLabel.value }) : `${pushBtnLabel.value}${saveLabelTail.value ? ` · ${saveLabelTail.value}` : ''}`,
)


function loginChipOf(account: string): { level: LoginVerdict['level']; action: string } {
  if (!hasPushBridge(account)) {
    return { level: 'blocked', action: isRemote.value ? t('studio.pushRemote') : t('studio.pushManual') }
  }
  const v = loginVerdict(account)
  return { level: v.level, action: v.level === 'blocked' ? t('studio.toast.needAuth') : t('studio.pushOk') }
}


const authBlocked = (v: TopicVersion) => hasPushBridge(v.account) && loginVerdict(v.account).level === 'blocked'
const authDown = (v: TopicVersion) => !!v.item && isWritten(v) && authBlocked(v)


const blockedPush = (vs: TopicVersion[]) =>
  vs.filter((v) => draftSavable(v) && loginChipOf(v.account).level === 'blocked')


const { confirm } = useConfirm()

const PUSH_RESULT_KEY = 'mh-studio-result-v3'
sessionStorage.removeItem('mh-studio-result-v2')
sessionStorage.removeItem('mh-push-result')
const pushResult = ref<{ key: string; ok: boolean; text: string; steps?: PushStep[] } | null>(
  JSON.parse(sessionStorage.getItem(PUSH_RESULT_KEY) || 'null'),
)
function dismissPushResult() {
  pushResult.value = null
  sessionStorage.removeItem(PUSH_RESULT_KEY)
}

const pushFail = computed(() => pushResult.value?.key === group.value?.key && !pushResult.value?.ok ? pushResult.value : null)



const pushJob = ref<PushJob | null>(null)
const stepWorkKey = (step: PushStep) => (step.file || step.rel).split('/').pop()!
  .replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, '')
const pushSteps = computed<PushStep[]>(() => {
  const steps = pushJob.value?.steps.filter(step => stepWorkKey(step) === group.value?.key)
  return steps?.length ? steps : (pushFail.value?.steps ?? [])
})
const pushDetailsOpen = ref(false)
const pushOutcome = computed(() => {
  const failed = pushSteps.value.filter(s => s.state === 'fail' && !canReplaceDraft(s)).length
  const skipped = pushSteps.value.filter(s => s.state === 'skipped').length
  if (!failed && !skipped) return ''
  const done = pushSteps.value.filter(s => s.state === 'done').length
  
  return [
    done && t('studio.pushDone', { n: done }),
    failed && t('studio.pushFailedN', { n: failed }),
    skipped && t('studio.pushSkipped', { n: skipped }),
  ].filter(Boolean).join(' · ')
})

const pushWaitingData = ref(false)
const pushingPlatform = computed(() => pushSteps.value.find((s) => s.state === 'running')?.platform || '')
const pushBusy = computed(() => pushWaitingData.value || !!pushJob.value?.running)

const pushRunning = computed(() => !!pushJob.value?.running && !pushWaitingData.value)
const pushSettled = computed(() => pushSteps.value.filter((s) => s.state !== 'queued' && s.state !== 'running').length)

const pushFailed = computed(() => pushBusy.value ? [] : pushSteps.value.filter((s) => s.state === 'fail' || s.state === 'skipped'))
const draftConflicts = computed(() => pushFailed.value.filter(canReplaceDraft))
const compactDraftResult = computed(() => topicForm.value === 'video' && pushFailed.value.length > 0)
const draftResultCount = computed(() => draftConflicts.value.length
  ? t('studio.conflictsN', { n: draftConflicts.value.length })
  : pushOutcome.value)
const draftNoticeDismissed = ref(false)
watch(() => [group.value?.key, pushJob.value?.startedAt], () => { draftNoticeDismissed.value = false })

function toggleDraftDetails() {
  pushDetailsOpen.value = !pushDetailsOpen.value
  draftNoticeDismissed.value = true
}

function needsDraftVerification(step: PushStep) {
  return step.code === 'draft_save_unconfirmed' || step.code === 'video_draft_unconfirmed' || step.code === 'video_draft_exists'
}

const retryableDraftSteps = computed(() => pushFailed.value.filter((step) =>
  !stepNeedsAuth(step) && !needsDraftVerification(step)))

function handleDraftResult() {
  draftNoticeDismissed.value = true
  if (draftConflicts.value.length) return confirmDraftReplacement(draftConflicts.value)
  if (!retryableDraftSteps.value.length) {
    pushDetailsOpen.value = true
    return
  }
  return startPush(retryableDraftSteps.value.map((step) => ({
    rel: step.file ? `content/${step.file}` : step.rel,
    platform: step.platform,
    ...(step.replaceExistingDraft ? { replaceExistingDraft: true } : {}),
  })), '')
}


const genErrorHere = computed(() =>
  !!gen.genError.value && !!gen.errorKey.value && gen.errorKey.value === group.value?.key)


const barLive = computed(() =>
  barAction.value !== 'none'
  || pushSteps.value.length > 0 || gen.busy.value || genErrorHere.value || !!pushFail.value)

const nowTick = ref(Date.now())
let clock: ReturnType<typeof setInterval> | null = null
let poll: ReturnType<typeof setInterval> | null = null
function startClock() {
  if (clock) return
  clock = setInterval(() => (nowTick.value = Date.now()), 1000)
}

function secsOf(s: PushStep) {
  if (!s.startedAt) return 0
  return Math.max(0, Math.round(((s.endedAt || nowTick.value) - s.startedAt) / 1000))
}
function stopPushWatch() {
  if (poll) clearInterval(poll)
  if (clock) clearInterval(clock)
  poll = clock = null
}

async function postJson(url: string, body: unknown) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return r.json()
}


const genStopping = ref(false)
watch(() => gen.busy.value, (on) => { if (!on) genStopping.value = false })
async function stopGenJob() {
  if (genStopping.value) return
  const r = await stopRunningJob('gen')
  if (r.ok) genStopping.value = true
  else toast(r.error || t('studio.toast.stopFail'))
}
async function stopPushQueue() {
  const r = await stopRunningJob('push')
  if (!r.ok) toast(r.error || t('studio.toast.stopFail'))
}


function adoptPush(job: PushJob) {
  pushJob.value = job
  dismissPushResult()
  setHoldAutoRefresh(true)
  startClock()
  if (poll) clearInterval(poll)
  poll = setInterval(pollPush, 2000)
}

async function pollPush() {
  let o: { job?: PushJob }
  try {
    o = await (await fetch('/__push')).json()
  } catch {
    return 
  }
  if (!o.job) return
  pushJob.value = { ...o.job }
  if (!o.job.running) {
    stopPushWatch()
    await finishPush(o.job)
  }
}



const repushHint = (platform: string) =>
  t(`studio.repushHints.${platform === '抖音' ? 'douyin' : platform === '小红书' ? 'xiaohongshu' : platform === '公众号' ? 'mp' : platform === '快手' ? 'kuaishou' : 'sph'}`)


const canPush = (v: TopicVersion) => !!v.item && isWritten(v) && v.item.status !== 'void' &&
  (topicForm.value !== 'video' || (supportsVideoDraft(v.platform) && !!v.item.article.card?.video))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))


async function waitForDataFresh(checks: PushStep[]) {
  const t0 = Date.now()
  while (Date.now() - t0 < 30_000) {
    try {
      const raw = await (await fetch('generated.json', { cache: 'no-store' })).json()
      if (checks.every((s) => raw.articles?.find((a: any) => a.file === s.file)?.draftPushed?.[s.platform])) return
    } catch {  }
    await sleep(1500)
  }
}


function pushFailLabel(s: PushStep): string {
  const code = s.code || classify(s.error) || ''
  return labelOf(code) || t('studio.draftNotSaved')
}

function pushFailAction(s: PushStep): string {
  if (canReplaceDraft(s)) return ''
  const next = nextOf(s.code || classify(s.error) || '')
  if (!next || /^(请)?重新(尝试此操作|保存草稿)$/.test(next)) return ''
  return next
}


function showPushResult(job: PushJob) {
  const keys = new Set(job.steps.map(stepWorkKey))
  const key = keys.size === 1 ? [...keys][0]! : group.value?.key
  if (!key || !keys.has(key)) return
  const steps = job.steps.filter(step => stepWorkKey(step) === key)
  const okList = steps.filter((s) => s.state === 'done')
  const badList = steps.filter((s) => s.state === 'fail')
  const leftList = steps.filter((s) => s.state === 'skipped')
  const pending = badList.length + leftList.length
  pushDetailsOpen.value = topicForm.value !== 'video' && !okList.length && !badList.some(canReplaceDraft)
  pushResult.value = {
    key,
    ok: !pending,
    text: '',
    steps: pending ? steps : undefined,
  }
  sessionStorage.setItem(PUSH_RESULT_KEY, JSON.stringify(pushResult.value))
}


async function finishPush(job: PushJob) {
  showPushResult(job)
  setHoldAutoRefresh(false)
  const okList = job.steps.filter((s) => s.state === 'done')
  if (!okList.length) return
  pushWaitingData.value = true
  await waitForDataFresh(okList)
  location.reload()
}


async function startPush(items: { rel: string; platform: string; replaceExistingDraft?: boolean }[], date = pushDate.value) {
  
  await probeLogins([...new Set(items.map((i) => i.platform))], true)
  const dead = items.filter((i) => loginVerdict(i.platform).level === 'blocked')
  if (dead.length) {
    toast(t('studio.toast.noDraftAuth', { accounts: [...new Set(dead.map((i) => accountLabel(i.platform)))].join('、') }), 'fail')
    return false
  }
  const o = await postJson('/__push', { items, date })
    .catch(() => ({ ok: false, error: t('studio.toast.saveDraftFail') }))
  
  if (o.job?.running) {
    adoptPush(o.job)
    return true
  }
  if (!o.ok) {
    toast(o.error || t('studio.toast.saveDraftFailShort'))
    return false
  }
  
  pushJob.value = o.job
  showPushResult(o.job)
  return false
}

const goAccountsPage = () => { location.hash = '#/accounts' }


const LOGIN_DIRECT = new Set(['小红书', '抖音', '公众号'])
const loginChecking = ref(false)

function waitLoginProbe(startedAt: number) {
  return new Promise<void>((done) => {
    const t0 = Date.now()
    const timer = setInterval(async () => {
      const j = await fetch(`/__run-script?startedAt=${startedAt}`).then((r) => r.json()).catch(() => null)
      if (j?.job && !j.job.running) { clearInterval(timer); done() }
      else if (Date.now() - t0 > 25_000) { clearInterval(timer); done() }
    }, 1200)
  })
}


let probeJob: Promise<void> | null = null
function probeLogins(accountsInScope: string[], blocking = false) {
  if (probeJob) return probeJob
  const keys = [...new Set(accountsInScope
    .map((id) => accountById(id))
    .filter((a) => a && LOGIN_DIRECT.has(a.platform))
    .map((a) => a!.key))]
  if (!keys.length) return Promise.resolve()
  if (blocking) loginChecking.value = true
  probeJob = (async () => {
    holdSelfWrite()
    try {
      const at = await fetch('/__run-script', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: 'login-probe', arg: keys.join(',') }),
      }).then((r) => r.json()).then((o) => (o.ok ? Number(o.startedAt) || 0 : 0)).catch(() => 0)
      if (at) await waitLoginProbe(at)
      await resync()
    } finally {
      if (blocking) loginChecking.value = false
      probeJob = null
    }
  })()
  return probeJob
}


const LOGIN_FRESH_MS = 30 * 60_000
const PROBE_RETRY_MS = 10 * 60_000
const probedAt = new Map<string, number>()
function loginStale(account: string) {
  if (Date.now() - (probedAt.get(account) || 0) < PROBE_RETRY_MS) return false
  const at = loginOf(account)?.checkedAt
  return !at || Date.now() - new Date(at).getTime() > LOGIN_FRESH_MS
}
watch(group, (g) => {
  if (!g || pushBusy.value || loginChecking.value) return
  const stale = [...new Set(g.versions.filter((v) => v.item).map((v) => v.account))].filter(loginStale)
  if (!stale.length) return
  stale.forEach((a) => probedAt.set(a, Date.now()))
  void probeLogins(stale)
}, { immediate: true })


async function goAuth(account: string, action: string) {
  const toAuth = action === t('studio.toast.needAuth')
  const ok = await confirm({
    title: t('studio.authTitle', { account }),
    message: `${action}。`,
    confirmText: toAuth ? t('studio.authConfirm') : t('studio.authKnown'),
    cancelText: t('studio.authCancel'),
  })
  if (ok && toAuth) goAccountsPage()
}

async function pushOne(v: TopicVersion) {
  if (!v.item || !canPush(v) || pushBusy.value) return
  if (topicForm.value !== 'video' && v.item.article.card && !v.item.article.card.urls.length) return toast(t('studio.toast.noCardsYet'))
  
  if (v === active.value && titleOverBy.value > 0) {
    return toast(t('studio.toast.titleOver', { n: titleOverBy.value }))
  }
  const chip = loginChipOf(v.account)
  if (chip.level === 'blocked') return goAuth(v.account, chip.action)
  if (v.item.article.draftPushed[v.account]) {
    const ok = await confirm({
      title: t('studio.toast.repushTitle', { account: v.account }),
      message: repushHint(v.platform),
      confirmText: t('studio.toast.repushConfirm'),
    })
    if (!ok) return
  }
  
  
  if (scopeOne.value && !isRemote.value && pushMode.value !== 'draft' && activeModes.value.includes(pushMode.value)) {
    sessionStorage.setItem(PRESS_INTENT_KEY, JSON.stringify({ account: v.account, how: pushMode.value }))
  } else {
    sessionStorage.removeItem(PRESS_INTENT_KEY)
  }
  
  await startPush([{ rel: `content/${v.item.article.file}`, platform: v.account }])
}

function canReplaceDraft(step: PushStep) {
  return step.state === 'fail' && step.code === 'video_draft_exists' &&
    accountById(step.platform)?.platform === '抖音'
}

async function confirmDraftReplacement(steps: PushStep[]) {
  if (!steps.length || pushBusy.value) return false
  const key = group.value?.key
  const names = steps.map((step) => accountLabel(step.platform)).join('、')
  const approved = await confirm({
    title: t('studio.toast.replaceDraftTitle'),
    message: t('studio.toast.replaceDraftMsg', { names }),
    confirmText: t('studio.toast.replaceDraftConfirm'),
    cancelText: t('studio.toast.keepDraft'),
  })
  if (!approved || group.value?.key !== key || pushBusy.value) return false
  sessionStorage.removeItem(PRESS_INTENT_KEY)
  return startPush(steps.map((step) => ({
    rel: step.file ? `content/${step.file}` : step.rel,
    platform: step.platform,
    replaceExistingDraft: true,
  })), '')
}


async function retryStep(s: PushStep) {
  if (pushBusy.value) return
  await startPush([{
    rel: s.file ? `content/${s.file}` : s.rel,
    platform: s.platform,
    ...(s.replaceExistingDraft ? { replaceExistingDraft: true } : {}),
  }])
}


const stepNeedsAuth = (s: PushStep) => isAccountDeadCode(s.code) && loginVerdict(s.platform).level === 'blocked'

function videoDraftAccounts(source: TopicVersion) {
  return accounts.filter((account) => account.platform === source.platform).map((account) => account.id)
}

function videoDraftSaved(source: TopicVersion, account: string) {
  return account === source.account
    ? isPushed(source)
    : !!source.item?.article.draftPushed[account]
}

const hasOtherVideoDraftAccounts = computed(() => {
  const source = active.value
  return topicForm.value === 'video' && !!source && canPush(source)
    && videoDraftAccounts(source).some((id) => id !== source.account && !videoDraftSaved(source, id))
})

async function pushVideoDraft(source: TopicVersion, repush = repushing.value) {
  if (pushBusy.value || !source.item || !canPush(source)) return
  const limit = formOf(source.platform, source.account).blocks.find((block) => block.key === 'title')?.max
  const title = source === active.value ? titleNow.value : source.item.article.title
  if (limit && title.length > limit) {
    return toast(t('studio.titleOverLimit', { n: title.length - limit }))
  }
  const targets = videoDraftAccounts(source).map((id): PushDraftTarget => {
    const chip = loginChipOf(id)
    const saved = videoDraftSaved(source, id)
    const state = saved && !repush ? 'pushed' : chip.level === 'blocked' ? 'blocked' : 'todo'
    return {
      account: id,
      label: accountById(id)?.nickname || accountLabel(id),
      platform: source.platform,
      state,
      note: state === 'blocked' ? chip.action : saved ? t('studio.notes.savedDraft') : undefined,
    }
  })
  const groups = accountGroups
    .map(({ id, name }) => ({ id, name, targets: targets.filter((target) => groupOf(target.account) === id) }))
    .filter((group) => group.targets.length)
  const selectable = targets.filter((target) => target.state === 'todo')
  pushDraft.value = {
    groups, initial: selectable.length === 1 ? [selectable[0]!.account] : [], initialGroup: '', repush,
    videoFile: source.item.article.file, videoTitle: title,
  }
}


async function pushAll(g: TopicGroup) {
  if (pushBusy.value) return
  if (missingCards(g).length) return toast(t('studio.missingCardsSave'))
  const groups: PushDraftGroup[] = accountGroups
    .map((x) => ({
      id: x.id,
      name: x.name,
      targets: g.versions
        .filter((v) => groupOf(v.account) === x.id)
        .map((v) => {
          
          const state: PushDraftTarget['state'] = !canPush(v) ? 'unwritten'
            : repushing.value || !isPushed(v)
              ? (loginChipOf(v.account).level === 'blocked' ? 'blocked' : 'todo')
              : 'pushed'
          return {
            account: v.account,
            label: accountById(v.account)?.nickname || accountLabel(v.account),
            platform: v.platform,
            state,
            env: pushEnvOf(v.account),
            note: state === 'pushed' ? t('studio.notes.savedDraft')
              : state === 'blocked' ? loginChipOf(v.account).action
                : state === 'unwritten' ? t('studio.notes.unwritten')
                  : repushing.value && isPublished(v) ? t('studio.notes.published')
                    : repushing.value && isPushed(v) ? t('studio.notes.savedDraft') : undefined,
          }
        }),
    }))
  const all = groups.flatMap((x) => x.targets)
  if (!all.some((t) => t.state === 'todo' || t.state === 'pushed')) {
    const bad = all.filter((t) => t.state === 'blocked')
    if (!bad.length) return
    const ok = await confirm({
      title: t('studio.toast.noAuthAccountsTitle'),
      message: bad.map((x) => `${x.label}：${x.note}`).join('\n'),
      confirmText: t('studio.toast.goAuth'),
      cancelText: t('studio.authCancel'),
    })
    if (ok) goAccountsPage()
    return
  }
  
  const inScope = (t: PushDraftTarget) => !scopeGroupId.value || groupOf(t.account) === scopeGroupId.value
  const todos = all.filter((t) => t.state === 'todo' && inScope(t)).map((t) => t.account)
  const initial = todos.length ? todos : all.filter((t) => t.state === 'todo').map((t) => t.account)
  pushDraft.value = { groups, initial, initialGroup: todos.length ? scopeGroupId.value : '', repush: repushing.value }
}


async function confirmPushDraft(accounts: string[]) {
  const g = group.value
  const selection = pushDraft.value
  pushDraft.value = null
  if (!g) return
  if (selection?.videoFile) {
    const source = g.versions.find((v) => v.item?.article.file === selection.videoFile)
    if (!source || !canPush(source) || pushBusy.value) return
    const items = videoDraftAccounts(source)
      .filter((id) => accounts.includes(id) && loginChipOf(id).level !== 'blocked')
      .map((id) => ({ rel: `content/${selection.videoFile}`, platform: id }))
    if (!items.length) return toast(t('studio.toast.noAccounts'))
    sessionStorage.removeItem(PRESS_INTENT_KEY)
    await startPush(items)
    return
  }
  const vs = g.versions.filter((v): v is TopicVersion & { item: TopicItem } =>
    accounts.includes(v.account) && canPush(v))
  if (!vs.length) return
  await startPush(vs.map((v) => ({ rel: `content/${v.item.article.file}`, platform: v.account })))
}




pushJobProbe.then((job) => {
  if (!job) return
  if (job.running) return adoptPush(job)
  if (Date.now() - (job.finishedAt || 0) < 10 * 60_000
    && job.steps.some((s) => s.state === 'fail' || s.state === 'skipped')) {
    pushJob.value = { ...job }
  }
})
</script>

<template>
  
  <div v-if="group" class="flex flex-col gap-3">
    
    <header class="flex flex-col gap-1">
      <!-- 第一层：极简详情顶栏（左返回 + 当前平台形式标记，右留给全局顶栏） -->
      <div class="flex h-14 items-center gap-2.5 pr-44">
        <button class="btn-ghost shrink-0 !px-2 !py-1.5" :aria-label="t('studio.ui.backTitle')" :title="t('studio.ui.backTitle')" @click="backToList">
          <IconArrowLeft :size="15" class="shrink-0" /> {{ t('studio.ui.back') }}
        </button>
        <span v-if="displayPlatform === '公众号' && topicForm !== 'video'" class="chip !px-2 !py-0.5 text-xs text-ink-2">贴图消息</span>
      </div>

      <!-- 第二层：平台切换栏 + 统一「更多」菜单 -->
      <div class="flex items-end justify-between gap-3 border-b border-line">
        <div class="flex min-w-0 flex-1 items-end gap-x-4">
          <div class="flex min-w-0 flex-1 items-end gap-x-4 overflow-x-auto" role="tablist" :aria-label="t('studio.ui.platformTabs')">
            <div v-for="version in platformVersions" :key="version.platform" :data-chan="version.platform"
              role="tab" tabindex="0"
              class="relative flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap pb-2.5 pt-1.5 text-sm transition-colors"
              :class="version.platform === displayPlatform ? 'font-semibold text-ink' : 'text-ink-2 hover:text-ink'"
              :aria-selected="version.platform === displayPlatform"
              :title="accountLabel(version.account)"
              @click="wanted = version.platform"
              @keydown.enter.prevent="wanted = version.platform"
              @keydown.space.prevent="wanted = version.platform">
              <IconLoaderCircle v-if="pushingPlatform === version.account"
                :size="15" class="shrink-0 animate-spin" />
              <PlatformStatus v-else :platform="version.platform" :account="version.account" :state="versionState(version)" :size="15" />
              <span>{{ version.platform }}</span>
              <button v-if="authDown(version)" type="button"
                class="-m-0.5 cursor-pointer rounded p-0.5 text-red-600 hover:bg-red-50"
                :title="t('studio.ui.goAuthExpired', { account: accountLabel(version.account) })" :aria-label="t('studio.ui.goAuthExpired', { account: accountLabel(version.account) })"
                @click.stop="goAccountsPage">
                <IconCircleAlert :size="13" class="shrink-0" />
              </button>
              <span class="absolute inset-x-0 -bottom-px h-[3px] rounded-full transition-opacity"
                :class="version.platform === displayPlatform ? 'bg-accent' : 'opacity-0'" aria-hidden="true" />
            </div>
          </div>

          <div v-if="addableAccounts.length || addableGroups.length" class="relative shrink-0 self-center pb-1">
            <button class="btn-ghost !px-1.5 !py-1" :aria-label="t('studio.ui.addPlatform')" :title="t('studio.ui.addPlatform')" @click="addAccountOpen = !addAccountOpen">
              <IconPlus :size="15" class="shrink-0" /> {{ t('studio.ui.addPlatform') }}
            </button>
            <template v-if="addAccountOpen">
              <div class="fixed inset-0 z-20" @click="addAccountOpen = false" />
              <div class="absolute right-0 top-full z-30 mt-1 flex w-44 flex-col gap-1 rounded-lg border border-line bg-surface p-1.5 shadow-neo">
                <template v-if="addableGroups.length">
                  <button v-for="x in addableGroups" :key="`g:${x.id}`" class="btn-ghost !justify-start"
                    @click="addAccountOpen = false; addGroupVersions(group, x.id, x.name)">
                    <IconUsers :size="13" class="shrink-0" /> {{ x.name }} · {{ x.missing }}
                  </button>
                  <div class="mx-1 my-0.5 h-px bg-line" />
                </template>
                <button v-for="a in addableAccounts" :key="a.id" class="btn-ghost !justify-start"
                  @click="addAccountOpen = false; copyToPlatform(a.id)">
                  <PlatformLogo :platform="a.platform" :size="13" /> {{ a.platform }}
                </button>
              </div>
            </template>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1 pb-1.5">
          <!-- 版本历史入口（有候选/历史版本时显示） -->
          <div v-if="topicVersions.length" class="relative">
            <button
              type="button"
              class="btn-ghost inline-flex items-center gap-1 !px-2 !py-1.5"
              :aria-label="t('cloneViral.historyTitle')"
              :title="t('cloneViral.historyTitle')"
              @click="versionsOpen = !versionsOpen; menuOpen = false"
            >
              <IconHistory :size="15" class="shrink-0" />
              <span class="text-xs tabular-nums text-ink-3">{{ topicVersions.length }}</span>
            </button>
            <template v-if="versionsOpen">
              <div class="fixed inset-0 z-20" @click="versionsOpen = false" />
              <div class="absolute right-0 top-full z-30 mt-1 flex w-72 flex-col gap-1 rounded-xl border border-line bg-surface p-2 shadow-neo-lg">
                <div class="flex items-center justify-between px-2 py-1 text-xs font-medium text-ink-3">
                  <span>{{ t('cloneViral.historyTitle') }}</span>
                  <span class="tabular-nums">{{ topicVersions.length }}</span>
                </div>
                <div class="max-h-72 space-y-1 overflow-y-auto">
                  <button
                    v-for="(ver, idx) in topicVersions"
                    :key="ver.id"
                    type="button"
                    class="flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-2"
                    @click="previewHistoryVersion(ver)"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="truncate text-sm font-medium text-ink">{{ ver.title || `v${topicVersions.length - idx}` }}</span>
                      <span
                        class="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                        :class="ver.applied ? 'bg-emerald-500/15 text-emerald-500' : 'bg-surface-2 text-ink-3'"
                      >
                        {{ ver.applied ? t('cloneViral.historyApplied') : t('cloneViral.historyDraft') }}
                      </span>
                    </div>
                    <div class="flex items-center justify-between text-[11px] text-ink-3 tabular-nums">
                      <span>v{{ topicVersions.length - idx }}</span>
                      <span>{{ formatHistoryTime(ver.createdAt) }}</span>
                    </div>
                  </button>
                </div>
              </div>
            </template>
          </div>

          <div class="relative">
            <button class="btn-ghost !px-2 !py-1.5" :aria-label="t('studio.ui.more')" :title="t('studio.ui.more')" @click="menuOpen = !menuOpen; versionsOpen = false">
              <IconMoreHorizontal :size="15" class="shrink-0" />
            </button>
            <template v-if="menuOpen">
              <div class="fixed inset-0 z-20" @click="menuOpen = false" />
              <div class="absolute right-0 top-full z-30 mt-1 flex w-48 flex-col gap-0.5 rounded-xl border border-line bg-surface p-1.5 shadow-neo-lg">
              <button v-if="topicCard || item" class="btn-ghost !justify-start !px-2.5 !py-1.5 text-sm"
                @click="menuOpen = false; basisOpen = true">
                <IconScrollText :size="15" class="shrink-0" /> {{ t('studio.ui.reference') }}
              </button>
              <button v-if="deck" class="btn-ghost !justify-start !px-2.5 !py-1.5 text-sm"
                @click="menuOpen = false; exportOpen = true">
                <IconDownload :size="15" class="shrink-0" /> {{ t('studio.ui.exportImages') }}
              </button>
              <button v-if="topicForm === 'video'" class="btn-ghost !justify-start !px-2.5 !py-1.5 text-sm" :disabled="!finalScript"
                @click="menuOpen = false; copyText(finalScript, 'finalScript')">
                <IconCheck v-if="copiedKey === 'finalScript'" :size="15" class="shrink-0" />
                <IconCopy v-else :size="15" class="shrink-0" /> {{ t('studio.ui.copyScript', { label: finalScriptLabel }) }}
              </button>
              <a v-if="topicForm === 'video' && finishedVideo?.videoUrl" :href="finishedVideo.videoUrl"
                :download="`${group.title}.mp4`" class="btn-ghost !justify-start !px-2.5 !py-1.5 text-sm" @click="menuOpen = false">
                <IconDownload :size="15" class="shrink-0" /> {{ t('studio.ui.downloadFilm') }}
              </a>
              <a v-if="topicForm === 'video' && finishedVideo?.videoCover" :href="finishedVideo.videoCover"
                :download="`${group.title}封面.png`" class="btn-ghost !justify-start !px-2.5 !py-1.5 text-sm" @click="menuOpen = false">
                <IconImages :size="15" class="shrink-0" /> {{ t('studio.ui.downloadCover') }}
              </a>
              <a v-if="topicCard?.sourceUrl" :href="topicCard.sourceUrl" target="_blank" rel="noopener"
                class="btn-ghost !justify-start !px-2.5 !py-1.5 text-sm" @click="menuOpen = false">
                <IconExternalLink :size="15" class="shrink-0" /> {{ t('studio.ui.viewSource') }}
              </a>
              <div v-if="(recreateSource && recreateDraft) || (group && group.versions.some((v) => v.item))" class="my-1 h-px bg-line" />
              <button v-if="recreateSource && recreateDraft" class="btn-ghost !justify-start !px-2.5 !py-1.5 text-sm"
                :disabled="!recreateSource.script.trim()" @click="recreateOpen = true; menuOpen = false">
                <IconRotateCw :size="15" class="shrink-0" /> {{ t('studio.ui.recreate') }}
              </button>
              <button v-if="!isRemote && active?.item && !isPublished(active)"
                class="btn-ghost !justify-start !px-2.5 !py-1.5 text-sm" :disabled="statusBusy"
                @click="menuOpen = false; setVersionSkipped(active, !isVoid(active))">
                <IconRotateCw v-if="isVoid(active)" :size="15" class="shrink-0" />
                <IconCircleX v-else :size="15" class="shrink-0" />
                {{ t(isVoid(active) ? 'studio.ui.unskipAccount' : 'studio.ui.skipAccount', { account: accountLabel(active.account) }) }}
              </button>
              <button v-if="group && group.versions.some((v) => v.item)"
                class="btn-ghost !justify-start !px-2.5 !py-1.5 text-sm !text-red-500"
                @click="menuOpen = false; deleteWholeDraft()">
                <IconTrash2 :size="15" class="shrink-0" /> {{ t('studio.ui.deleteAll') }}
              </button>
            </div>
          </template>
          </div>
        </div>
      </div>
    </header>

    
    <div ref="createEl" class="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_312px]">
      <section class="flex min-w-0 flex-col">

        <div class="flex min-w-0 flex-1 flex-col">
          
          <div v-if="!active && topicCard?.draftText" class="grid gap-3 py-5">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-semibold">{{ group.title }}</h2>
              <CopyButton :text="topicCard.draftText" :title="t('creationSettings.copyDraft')" />
            </div>
            <RichText :text="topicCard.draftText" />
            <details v-if="topicCard.creation?.references.length" class="text-sm">
              <summary>{{ t('creationSettings.used', { count: topicCard.creation.references.length }) }}</summary>
              <ul class="space-y-1 py-2">
                <li v-for="reference in topicCard.creation.references" :key="reference.id">{{ reference.title }}</li>
              </ul>
            </details>
          </div>
          <div v-else-if="active && !active.item" class="flex flex-col items-start gap-3 py-6">
            <h2 class="text-[15px] font-semibold">{{ t('studio.ui.emptyTitle', { account: topicForm === 'video' ? active.platform : active.account }) }}</h2>
            <p class="text-sm leading-6 text-ink-3">{{ group.title }}</p>
            <button class="btn btn-primary !px-4" @click="addVersion(group, active.account)">
              <IconPlus :size="15" class="shrink-0" /> {{ t('studio.ui.createNew') }}
            </button>
          </div>

          
          <div v-else-if="item && item.kind === 'draft'" class="py-6">
            <h2 class="mb-2 text-[15px] font-semibold">{{ group.title }}</h2>
            <div class="mb-2 flex flex-wrap gap-2">
              <span class="chip status-not-start">{{ t('studio.ui.draftChip') }}</span>
              <span class="chip">{{ active!.platform }}</span>
              <span v-if="item.article.source" class="chip">{{ t('studio.ui.fromSource', { source: item.article.source }) }}</span>
            </div>
            <p class="text-sm leading-6 text-ink-2">{{ t('studio.ui.bodyEmpty') }}</p>
          </div>

          
          <div v-else-if="item" class="flex min-w-0 flex-col">
            <div class="max-w-[54rem] pb-6 pt-2">
              <section v-for="b in shownBlocks" :key="b.key" :data-block="b.key" class="mb-5 last:mb-0">
                <div class="mb-1.5 flex items-baseline justify-between gap-3">
                  <h3 class="mr-auto text-sm font-medium">{{ b.label }}</h3>
                  <span v-if="b.key === 'title'" class="text-sm tabular-nums" :class="titleOverBy ? 'text-red-600' : 'text-ink-3'">
                    {{ titleNow.length }}<template v-if="b.max">/{{ b.max }}</template>{{ t('studio.ui.charsCountSuffix') }}<template v-if="titleOverBy">{{ t('studio.ui.charsOver', { n: titleOverBy }) }}</template>
                  </span>
                  <span v-else-if="b.key === 'body'" class="text-sm tabular-nums" :class="copyOverBy ? 'text-red-600' : 'text-ink-3'">
                    {{ editCopy.length }}<template v-if="b.max">/{{ b.max }}</template>{{ t('studio.ui.charsCountSuffix') }}<template v-if="copyOverBy">{{ t('studio.ui.charsOver', { n: copyOverBy }) }}</template>
                  </span>
                  <span v-else-if="b.key === 'images' && pageCount && b.max" class="text-sm tabular-nums text-ink-3">{{ pageCount }}/{{ b.max }}</span>
                  <span v-else-if="b.key === 'images' && pageCount" class="text-sm tabular-nums text-ink-3">{{ t('studio.ui.imagesCount', { n: pageCount }) }}</span>
                  <span v-else-if="b.key === 'tags' && tagOverBy" class="text-sm tabular-nums text-red-600">
                    {{ tagList.length }}/{{ b.max }}{{ t('studio.ui.tagsOverSuffix', { n: tagOverBy }) }}
                  </span>
                  <button v-if="b.key === 'images' && deck" class="btn-ghost !px-1.5 !py-0.5"
                    :aria-label="t('studio.ui.exportImages')" :title="t('studio.ui.exportImages')"
                    @click="exportOpen = true">
                    <IconDownload :size="15" />
                  </button>
                  <button v-if="b.key === 'body'" class="btn-ghost flex items-center gap-1 !px-2 !py-0.5 text-xs"
                    :class="refineOpen && 'is-selected'"
                    :aria-label="refineOpen ? t('studio.ui.collapseRewrite') : t('studio.ui.rewriteBody')"
                    :title="refineOpen ? t('studio.ui.collapseOptimize') : t('studio.ui.optimize')"
                    @click="refineToggle">
                    <IconWandSparkles :size="13" class="shrink-0" />
                    <span>{{ t('studio.ui.aiRewrite') }}</span>
                  </button>
                  <button v-if="b.key === 'title' || b.key === 'body'" class="btn-ghost !px-1.5 !py-0.5" :data-copy="b.key"
                    :aria-label="copiedKey === b.key ? t('studio.ui.copied') : t('studio.ui.copyScript', { label: blockCopyLabel(b) })" :title="copiedKey === b.key ? t('studio.ui.copied') : t('studio.ui.copyScript', { label: blockCopyLabel(b) })"
                    :disabled="!blockCopyText(b)"
                    @click="copyText(blockCopyText(b), b.key)">
                    <IconCheck v-if="copiedKey === b.key" :size="15" />
                    <IconCopy v-else :size="15" />
                  </button>
                </div>

                <AssetPreview v-if="b.key === 'images'" :article="item.article" bare />

                <input v-else-if="b.key === 'title'" v-model="editTitle"
                  class="input w-full !border-line/70 !px-3.5 !py-2.5 text-[18px] font-semibold leading-7 tracking-tight" :disabled="editSaving"
                  :placeholder="t('studio.ui.writePlaceholder', { label: b.label })" @blur="saveOnBlur" />

                <template v-else-if="b.key === 'body'">
                  <textarea v-model="editCopy" rows="6" class="input w-full resize-y !border-line/70 !px-3.5 !py-2.5 text-[15px] leading-7"
                    :disabled="editSaving" :placeholder="t('studio.ui.linesPlaceholder', { label: b.label })" @blur="saveOnBlur" />
                  <p v-if="editError" class="mt-1.5 text-sm leading-5 text-red-700">{{ editError }}</p>
                  <p v-else-if="editSaving" class="mt-1.5 text-sm leading-5 text-ink-3">{{ t('studio.ui.saving') }}</p>
                  <p v-if="copyHasLink" class="mt-1.5 text-sm leading-5 text-amber-700">{{ t('studio.ui.hasLink', { platform: active?.platform }) }}</p>
                  
                  <div v-if="mother || item.article.caption" class="mt-1.5 flex items-center">
                    <button class="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
                      @click="showMother = !showMother">
                      <span>{{ showMother ? t('studio.ui.hideFullCopy') : t('studio.ui.fullCopy') }}</span>
                      <IconChevronDown :size="13" class="shrink-0 transition-transform" :class="showMother && '-rotate-180'" />
                    </button>
                  </div>
                  <details v-if="item.article.potentialScore != null && item.article.potentialDetails && !editDirty"
                    :key="item.article.file" class="mt-2 rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-sm">
                    <summary class="cursor-pointer select-none rounded-sm font-medium tabular-nums text-ink">
                      {{ t('studio.ui.score', { n: item.article.potentialScore }) }}
                    </summary>
                    <ul class="mt-2 space-y-1.5 break-words text-ink-2">
                      <li v-for="line in item.article.potentialDetails.split('\n')" :key="line">{{ line.slice(2) }}</li>
                    </ul>
                  </details>
                  <div v-if="showMother && (mother || item.article.caption)"
                    class="mt-2 flex flex-col gap-2 rounded-lg border border-line bg-surface-2/50 p-3">
                    <RichText v-if="mother" :text="mother.text" class="text-sm text-ink-2" />
                    <p v-if="item.article.caption" class="text-sm leading-6 text-ink-2">{{ item.article.caption }}</p>
                  </div>
                </template>

                
                <div v-else-if="b.key === 'tags'" class="flex flex-wrap items-center gap-1.5 rounded-lg bg-surface-2/60 px-3 py-2.5">
                  <span v-for="(t, i) in tagList" :key="t" class="chip"
                    :class="b.max && i >= b.max ? 'opacity-45 line-through' : '!bg-accent-soft !text-accent'">{{ t }}</span>
                  <p v-if="!tagList.length" class="text-sm leading-5 text-ink-3">{{ t('studio.ui.noTags') }}</p>
                </div>

                <div v-else-if="b.key === 'music'" class="flex items-center gap-2 rounded-lg bg-surface-2/60 px-3 py-2.5 text-sm">
                  <IconMusic :size="15" class="shrink-0 text-ink-3" />
                  <span v-if="item.article.music">{{ item.article.music }}</span>
                  <span v-else class="text-ink-3">{{ t('studio.ui.noMusic') }}</span>
                </div>

                <div v-else-if="b.key === 'weapp'" class="flex items-center gap-2 rounded-lg border border-line/70 bg-surface-2/50 px-3 py-2 text-sm">
                  <IconLink :size="15" class="shrink-0 text-ink-3" />
                  <input
                    v-model="editWeapp"
                    class="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-3"
                    :disabled="editSaving"
                    placeholder="#小程序://名称/口令"
                    @blur="saveOnBlur"
                  />
                  <CopyButton v-if="editWeapp.trim()" :text="editWeapp.trim()" :title="t('studio.ui.copyScript', { label: b.label })" />
                </div>

                <pre v-else-if="b.key === 'firstComment'"
                  class="whitespace-pre-wrap rounded-lg bg-surface-2/60 px-3 py-2.5 font-sans text-sm leading-6">{{ item.article.firstComment }}</pre>
              </section>
            </div>
          </div>

          
          <div v-if="refineOpen" class="mt-2 rounded-lg bg-surface-2/50 p-3.5">
            <div class="flex items-start gap-2">
              <textarea v-model="refineText" rows="2" class="input min-w-0 flex-1 !py-2 leading-6"
                :placeholder="t('studio.ui.refinePlaceholder')"
                @keydown.meta.enter.prevent="refineAsk" />
              <button class="btn shrink-0 !px-3 !py-2" :disabled="refineBusy || !refineText.trim()"
                :title="t('studio.ui.refine')" @click="refineAsk">
                <IconLoaderCircle v-if="refineBusy" :size="13" class="animate-spin" />
                <IconSparkles v-else :size="13" class="shrink-0" />
                {{ refineBusy ? t('studio.ui.refining') : t('studio.ui.refine') }}
              </button>
            </div>
            <p v-if="refineError" class="mt-2 text-sm font-medium leading-5 text-red-700">{{ refineError }}</p>
            <template v-if="refineEdits.length">
              <p class="mt-2.5 text-sm font-medium text-ink-2">
                {{ refineNote ? refineNote + ' ｜' : '' }}{{ t('studio.ui.refineNote', { n: refineEdits.length }) }}
              </p>
              <ul class="mt-2 flex max-h-[40vh] flex-col gap-2 overflow-y-auto">
                <li v-for="(e, i) in refineEdits" :key="i"
                  class="rounded-lg border border-line bg-surface p-2" :class="e.keep ? '!border-line-strong' : 'opacity-50'">
                  <label class="flex cursor-pointer items-center gap-2 text-sm font-medium">
                    <input v-model="e.keep" type="checkbox" class="h-3.5 w-3.5 shrink-0 accent-accent" />
                    <span class="chip !px-1.5 !py-0">{{ e.label }}</span>
                    <span>{{ e.where }}</span>
                    <span class="ml-auto text-ink-2">{{ t('studio.ui.changedPct', { n: e.ratio }) }}</span>
                  </label>
                  <p class="mt-1.5 max-h-[180px] overflow-y-auto whitespace-pre-wrap break-words px-1.5 py-1 text-sm leading-6">
                    <span v-for="(seg, j) in e.segs" :key="j"
                      :class="seg.t === 'del' ? 'bg-red-50 text-red-700 line-through'
                        : seg.t === 'ins' ? 'bg-green-50 px-0.5 text-green-700' : 'text-ink-2'">{{ seg.s }}</span>
                  </p>
                  <p v-if="e.why" class="mt-1 text-sm leading-4 text-ink-2">{{ t('studio.ui.why', { text: e.why }) }}</p>
                </li>
              </ul>
              <div class="mt-2">
                <button class="btn !px-3 !py-1.5" :disabled="refineBusy || !refineEdits.some((e) => e.keep)"
                  :title="t('studio.ui.saveAndUpdate')" @click="refineApply">
                  <IconRotateCw v-if="refineBusy" :size="13" class="animate-spin" />
                  {{ t('studio.ui.saveChanges') }}
                </button>
              </div>
            </template>
          </div>
        </div>

        </section>

        
        <aside class="relative flex min-w-0 flex-col md:col-span-2 xl:col-span-1">
          
          <button v-if="!isRemote && active && item && topicForm !== 'video'" class="btn-ghost absolute right-0 top-0 z-10 !px-1.5 !py-1"
            :aria-label="t('studio.ui.viewDraftBox')" :title="t('studio.ui.viewDraftBox')" @click="previewAccount = active.account">
            <IconEye :size="13" class="shrink-0" />
          </button>
          <div class="min-w-0 flex-1">
            <PlatformPreview v-if="item && displayPlatform" :article="item.article" :platform="displayPlatform"
              :account="topicForm === 'video' ? undefined : active?.account" :format="topicForm" />
            <p v-else class="px-1 py-6 text-sm leading-6 text-ink-3">{{ t('studio.ui.noPreview') }}</p>
          </div>
        </aside>
    </div>

    
    <div v-if="barLive" class="sticky bottom-0 z-10 bg-canvas/95 py-2.5 backdrop-blur-sm">
      <div v-if="compactDraftResult && !draftNoticeDismissed && !pushDetailsOpen && !isRemote"
        class="absolute bottom-full right-0 mb-3 flex w-64 max-w-full items-start gap-2.5 rounded-xl border border-line-strong bg-surface-2 p-3.5 shadow-neo-lg"
        role="status">
        <IconInfo :size="18" class="mt-0.5 shrink-0"
          :class="draftConflicts.length ? 'draft-review-color' : 'text-red-600'" />
        <div class="min-w-0 flex-1">
          <template v-if="draftConflicts.length">
            <p class="text-sm font-semibold text-ink">{{ t('studio.ui.conflictsTitle', { n: draftConflicts.length }) }}</p>
            <p class="mt-1 text-aux text-ink-2">{{ t('studio.ui.conflictsSub') }}</p>
          </template>
          <template v-else>
            <p class="text-sm font-semibold text-ink">{{ t('studio.ui.partialTitle') }}</p>
            <p v-if="pushFailed[0]?.state === 'fail'" class="mt-1 text-aux text-ink-2">{{ pushFailLabel(pushFailed[0]) }}</p>
          </template>
        </div>
        <button type="button" class="btn-ghost -m-1 shrink-0 !p-1" :aria-label="t('studio.ui.closeTip')" :title="t('studio.ui.closeTip')"
          @click="draftNoticeDismissed = true">
          <IconX :size="13" />
        </button>
      </div>
      <div v-if="!compactDraftResult && !pushBusy && pushOutcome && barAction !== 'upload-video'" class="mb-2 flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm" role="status">
        <span class="font-medium">{{ t('studio.ui.pushResult') }}</span>
        <span class="min-w-0 flex-1 text-ink-2">{{ pushOutcome }}</span>
        <button type="button" class="btn-ghost shrink-0" :aria-expanded="pushDetailsOpen" aria-controls="draft-save-details" @click="pushDetailsOpen = !pushDetailsOpen">
          {{ pushDetailsOpen ? t('studio.ui.collapseDetail') : t('studio.ui.viewDetail') }}
          <IconChevronDown :size="15" :class="pushDetailsOpen && 'rotate-180'" />
        </button>
      </div>
      <ul v-if="pushSteps.length && (pushRunning || (barAction !== 'upload-video' && (pushOutcome || draftConflicts.length) && pushDetailsOpen))" id="draft-save-details" class="mb-2 max-h-[30vh] divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface text-sm">
        <li v-for="s in pushSteps" :key="s.platform" class="px-3 py-1.5">
          <div class="flex items-center gap-2">
            <span class="flex w-4 shrink-0 justify-center">
              <IconLoaderCircle v-if="s.state === 'running'" :size="13" class="animate-spin" />
              <IconCircleCheck v-else-if="s.state === 'done'" :size="13" class="text-green-700" />
              <IconInfo v-else-if="canReplaceDraft(s)" :size="13" class="draft-review-color" />
              <IconCircleX v-else-if="s.state === 'fail'" :size="13" class="text-red-600" />
              <IconCircleAlert v-else :size="13" class="text-ink-3" />
            </span>
            <PlatformLogo :platform="accountById(s.platform)?.platform || s.platform" :size="13" />
            <span class="max-w-44 shrink-0 truncate font-medium" :title="accountLabel(s.platform)">{{ accountLabel(s.platform) }}</span>
            <span class="min-w-0 flex-1 truncate" :title="s.state === 'done' ? s.detail || '' : ''"
              :class="canReplaceDraft(s) ? 'draft-review-color' : s.state === 'fail' ? 'text-red-700' : s.state === 'done' ? 'text-green-700' : 'text-ink-2'">
              <template v-if="s.state === 'queued'">
                {{ t('studio.ui.waitSave') }}
              </template>
              <template v-else-if="s.state === 'running'">{{ s.stage || t('studio.ui.savingNow') }}</template>
              <template v-else-if="s.state === 'done'">{{ s.evidence }}</template>
              <template v-else-if="s.state === 'skipped'">{{ t('studio.ui.notSaved') }}</template>
              <template v-else>{{ pushFailLabel(s) }}</template>
            </span>
            <span v-if="s.startedAt" class="shrink-0 text-sm tabular-nums text-ink-3">{{ secsOf(s) }}s</span>
            
            <button v-if="(s.state === 'fail' || s.state === 'skipped') && !pushBusy && stepNeedsAuth(s)"
              class="btn shrink-0 !px-2 !py-0" :title="t('studio.ui.goAuth')"
              @click="goAccountsPage">
              <IconQrCode :size="13" class="shrink-0" /> {{ t('studio.ui.goAuth') }}
            </button>
            <button v-else-if="canReplaceDraft(s) && !pushBusy" type="button"
              class="btn shrink-0 !px-2 !py-0" @click="confirmDraftReplacement([s])">
              <IconRotateCw :size="13" class="shrink-0" /> {{ t('studio.ui.replaceDraft') }}
            </button>
            <button v-else-if="needsDraftVerification(s) && !pushBusy && backendOf(s.platform)"
              type="button" class="btn shrink-0 !px-2 !py-0" @click="openAccountBackend(s.platform, backendOf(s.platform))">
              <IconExternalLink :size="13" class="shrink-0" /> {{ t('studio.ui.checkDraft') }}
            </button>
            <button v-else-if="s.state === 'done' && !pushBusy && backendOf(s.platform)"
              type="button" class="btn shrink-0 !px-2 !py-0" @click="openAccountBackend(s.platform, backendOf(s.platform))">
              <IconExternalLink :size="13" class="shrink-0" /> {{ t('studio.ui.goPublish') }}
            </button>
            <button v-else-if="(s.state === 'fail' || s.state === 'skipped') && !pushBusy"
              class="btn shrink-0 !px-2 !py-0" :title="t('studio.ui.retryAccount', { platform: s.platform })"
              @click="retryStep(s)">
              <IconRotateCw :size="13" class="shrink-0" /> {{ t('studio.ui.retry') }}
            </button>
          </div>
          <p v-if="s.state === 'fail' && pushFailAction(s)" class="ml-[26px] text-xs leading-5 text-ink-2">{{ pushFailAction(s) }}</p>
        </li>
      </ul>

      
      <div v-if="genErrorHere" class="mb-1 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-1.5 text-sm">
        <IconCircleAlert :size="15" class="mt-0.5 shrink-0 text-red-700" />
        <span class="min-w-0 flex-1 font-medium text-red-800">{{ gen.genError.value }}</span>
        <button class="shrink-0 rounded-md p-0.5 text-red-700 hover:text-red-800" :aria-label="t('studio.authKnown')" :title="t('studio.authKnown')"
          @click="gen.dismissError()">
          <IconX :size="15" />
        </button>
      </div>

      
      <div v-if="gen.busy.value" class="flex items-center gap-2 py-0.5 text-sm font-medium">
        <IconLoaderCircle :size="15" class="animate-spin shrink-0" />
        <span class="min-w-0 flex-1 truncate">{{ t('studio.ui.genRunning', { text: gen.runningText.value }) }}{{ gen.progress.value ? '：' + gen.progress.value : '' }}</span>
        <span class="shrink-0 tabular-nums font-medium text-ink-2">
          {{ genStopping ? t('studio.ui.stopping') : t('studio.ui.elapsed', { time: mmss(gen.elapsed.value) }) }}
        </span>
        <button
          class="shrink-0 rounded-md p-0.5 text-ink-3 hover:text-ink"
          :class="genStopping && 'cursor-not-allowed opacity-50'"
          :title="genStopping ? t('studio.ui.stopping') : t('studio.ui.stopGen', { text: gen.runningText.value })"
          :aria-label="t('studio.ui.stopGen', { text: gen.runningText.value })"
          @click="stopGenJob"
        >
          <IconSquare :size="13" />
        </button>
      </div>

      <template v-else>
        
        <div v-if="pushFail?.text && !pushSteps.length && barAction !== 'upload-video'" class="mb-2 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm leading-5">
          <IconCircleAlert :size="15" class="mt-0.5 shrink-0 text-red-600" />
          <span class="min-w-0 flex-1 font-medium text-red-700">{{ pushFail.text }}</span>
          <button class="shrink-0 rounded-md p-0.5 text-ink-3 hover:text-ink" :aria-label="t('studio.authKnown')" :title="t('studio.authKnown')" @click="dismissPushResult()"><IconX :size="15" /></button>
        </div>

        
        <div class="flex flex-wrap items-center gap-2 pb-1">
          
          <div class="flex flex-wrap items-center gap-y-1.5 text-xs text-ink-3">
            <template v-for="(seg, i) in pipeSegs" :key="seg.label">
              <span
                class="inline-flex items-center gap-1.5"
                :class="seg.current ? 'font-medium text-ink' : seg.done ? 'text-ink-2' : 'text-ink-3'"
                :title="seg.skip ? t('studio.ui.segSkipTip') : seg.done ? t('studio.ui.segDoneTip') : t('studio.ui.segTodoTip')"
              >
                <span
                  class="flex size-[18px] items-center justify-center rounded-full border text-[11px] tabular-nums"
                  :class="seg.current ? 'border-accent bg-accent-soft text-accent'
                    : seg.done ? 'border-green-600/50 bg-green-500/15 text-green-500'
                      : 'border-line-strong text-ink-3'"
                >
                  <IconCheck v-if="seg.done && !seg.current" :size="13" />
                  <template v-else>{{ i + 1 }}</template>
                </span>
                {{ seg.label }}
              </span>
              <span v-if="i < pipeSegs.length - 1" class="mx-1.5 h-px w-5 shrink-0"
                :class="seg.done ? 'bg-green-600/40' : 'bg-line'" aria-hidden="true" />
            </template>
          </div>

          
          <details v-if="item?.article.creation?.references.length" class="max-w-sm text-sm">
            <summary>{{ t('creationSettings.used', { count: item.article.creation.references.length }) }}</summary>
            <ul class="rounded-lg border border-line bg-surface p-3">
              <li v-for="reference in item.article.creation.references" :key="reference.id">{{ reference.title }}</li>
            </ul>
          </details>
          <ClientOnly v-if="isRemote" :what="t('studio.ui.remoteSave')" class="ml-auto" />
          <div v-else-if="compactDraftResult" class="ml-auto flex flex-wrap items-center justify-end gap-3">
            <button type="button" class="btn-ghost !gap-2"
              :class="draftConflicts.length ? 'draft-review-color' : 'text-red-600'"
              :aria-expanded="pushDetailsOpen" aria-controls="draft-save-details" @click="toggleDraftDetails">
              <IconInfo :size="15" class="shrink-0" />
              {{ draftResultCount }}
              <IconChevronDown :size="13" class="shrink-0" :class="!pushDetailsOpen && 'rotate-180'" />
            </button>
            <button type="button" class="btn btn-primary min-h-10 !gap-2 !px-4" @click="handleDraftResult">
              {{ draftConflicts.length ? t('studio.ui.handleDrafts') : retryableDraftSteps.length ? t('studio.ui.retrySave') : t('studio.ui.viewDetail') }}
              <IconChevronRight :size="15" />
            </button>
          </div>
          <div v-else-if="barAction !== 'none' && active && item" class="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
            <button v-if="!isRemote && !isPublished(active) && !isVoid(active)" type="button" class="btn-ghost"
              :aria-label="t('studio.ui.markPublished')" :title="t('studio.ui.markPublished')"
              @click="linkingArticle = item.article">
              <IconCircleCheck :size="15" />
            </button>

            <template v-if="barAction === 'skipped'">
              <span class="text-xs text-ink-3">{{ t('studio.ui.skippedLabel') }}</span>
              <button type="button" class="btn !px-3.5 !py-1.5" :disabled="statusBusy"
                @click="setVersionSkipped(active, false)">
                <IconRotateCw :size="15" class="shrink-0" />
                {{ t('studio.ui.unskipAccount', { account: accountLabel(active.account) }) }}
              </button>
            </template>

            <template v-else-if="barAction === 'create' && topicCard && group">
              <CreationSelectors v-model="studioCreation" fixed-form fixed-platform fixed-brand :disabled="gen.busy.value" />
              <AgentSelect :disabled="gen.busy.value" />
              <button class="btn btn-primary !px-3.5 !py-1.5" :disabled="gen.busy.value"
                :title="topicForm === 'video' ? t('studio.ui.makeFilm') : t('studio.ui.makeAll')"
                @click="startCreate(topicForm === 'video' ? videoPrompt(topicCard, group) : item.article.assetPending
                  ? recreateImagesPrompt(topicCard, group)
                  : writePrompt(topicCard, group))">
                <IconLoaderCircle v-if="gen.runningKind.value === 'create'" :size="15" class="animate-spin" />
                <IconSparkles v-else :size="15" class="shrink-0" />
                {{ gen.runningKind.value === 'create' ? t('studio.ui.genRunningAny') : topicForm === 'video' ? t('studio.ui.genVideo') : item.article.assetPending ? t('studio.ui.genCards') : t('studio.ui.genCopy') }}
              </button>
            </template>

            
            <template v-else-if="barAction === 'cards'">
              <button class="btn btn-primary !px-3.5 !py-1.5" :title="t('studio.ui.genImagesTitle', { account: active.account })" @click="gotoCards">
                <IconImages :size="15" class="shrink-0" /> {{ t('studio.ui.genImages') }}
              </button>
            </template>

            <template v-else-if="barAction === 'publish-video'">
              <button v-if="canPush(active)" class="btn !px-3.5 !py-1.5"
                :disabled="pushBusy" @click="pushVideoDraft(active)">
                <IconSend :size="15" /> {{ t('studio.ui.saveToDraftBox') }}
              </button>
              <button class="btn btn-primary !px-3.5 !py-1.5" :disabled="!!press || pushBusy" @click="pressSingle(active, 'publish')">
                {{ t('studio.ui.publishDirect') }} <IconSend :size="15" class="shrink-0" />
              </button>
            </template>

            <template v-else-if="barAction === 'upload-video'">
              <button v-if="backendOf(active.account)" type="button"
                class="btn btn-primary !px-3.5 !py-1.5" @click="openForPublishing(active.account, backendOf(active.account))">
                {{ t('studio.ui.uploadVideo', { account: active.account }) }} <IconExternalLink :size="15" class="shrink-0" />
              </button>
            </template>

            
            <template v-else-if="barAction === 'push' || barAction === 'repush'">
              <div class="relative flex shrink-0">
                <button class="btn btn-primary !py-1.5 !pl-3.5 !pr-1.5 rounded-r-none"
                  :disabled="pushBusy || loginChecking || (scopeOne && titleOverBy > 0)"
                  :title="scopeOne && titleOverBy > 0 ? t('studio.toast.titleOverShort', { n: titleOverBy })
                    : pushFailed.length ? t('studio.toast.pushFailed')
                    : blockedPush(versionsInScope(group)).length === todoPush(versionsInScope(group)).length ? t('studio.toast.pushBlocked')
                      : t('studio.toast.pushSchedule')"
                  @click="pushByScope(group)">
                  <IconLoaderCircle v-if="pushBusy || loginChecking" :size="15" class="animate-spin" />
                  <IconRotateCw v-else-if="pushFailed.length" :size="15" />
                  <IconSend v-else :size="15" />
                  {{ pushBtnText }}
                  <IconChevronDown :size="13" class="ml-1 shrink-0 opacity-70" />
                </button>
                
                <button v-if="pushRunning" class="btn !px-1.5 !py-1.5 rounded-l-none border-l border-line"
                  :aria-label="t('studio.ui.stopSave')" :title="t('studio.ui.stopSave')" @click="stopPushQueue">
                  <IconSquare :size="15" class="shrink-0" />
                </button>
                <button v-else class="btn !px-1.5 !py-1.5 rounded-l-none border-l border-line" :aria-label="topicForm === 'video' ? t('studio.ui.saveTime') : t('studio.ui.pickAccountTime')"
                  :title="topicForm === 'video' ? t('studio.ui.saveTime') : t('studio.ui.pickAccountTime')" @click="pushMenu = !pushMenu">
                  <span class="sr-only">{{ topicForm === 'video' ? t('studio.ui.saveTime') : t('studio.ui.pickAccountTime') }}</span>
                </button>
                <template v-if="pushMenu">
                  <div class="fixed inset-0 z-20" @click="pushMenu = false" />
                  <div class="absolute bottom-full right-0 z-30 mb-1 flex w-64 flex-col gap-0.5 rounded-lg border border-line bg-surface p-1.5 shadow-neo">
                    <template v-if="topicForm !== 'video'">
                      <p class="px-2 pt-0.5 text-sm leading-5 text-ink-3">{{ t('studio.ui.pickAccount') }}</p>
                      <button class="btn-ghost !justify-start" @click="pushScope = 'all'; pushMenu = false">
                        <IconCheck :size="13" class="shrink-0" :class="pushScope === 'all' ? 'opacity-100' : 'opacity-0'" />
                        {{ t('studio.ui.allAccountsShort') }}
                      </button>
                      
                      <button v-for="s in scopeGroups" :key="s.id" class="btn-ghost !justify-start"
                        @click="pushScope = `g:${s.id}`; pushMenu = false">
                        <IconCheck :size="13" class="shrink-0" :class="pushScope === `g:${s.id}` ? 'opacity-100' : 'opacity-0'" />
                        {{ s.name }}
                        <span class="ml-auto shrink-0 text-[13px] tabular-nums text-ink-3">{{ s.total }}</span>
                      </button>
                      <button v-if="active && canPush(active)" class="btn-ghost !justify-start"
                        @click="pushScope = 'one'; pushMenu = false">
                        <IconCheck :size="13" class="shrink-0" :class="scopeOne ? 'opacity-100' : 'opacity-0'" />
                        {{ t('studio.ui.onlyAccount', { account: active.account }) }}
                      </button>
                      
                      <template v-if="scopeOne && !isRemote">
                        <p class="mt-1 px-2 text-sm leading-5 text-ink-3">{{ t('studio.ui.publishMode') }}</p>
                        <button v-for="o in pushModeOptions" :key="o.mode" class="btn-ghost !justify-start"
                          :disabled="!o.enabled"
                          :title="o.enabled ? '' : t('studio.ui.platformNoMode', { platform: active?.platform, mode: o.label })"
                          @click="pushMode = o.mode">
                          <IconCheck :size="13" class="shrink-0" :class="pushMode === o.mode ? 'opacity-100' : 'opacity-0'" />
                          {{ o.label }}
                        </button>
                      </template>
                    </template>
                    <p class="mt-1 px-2 text-sm leading-5 text-ink-3">{{ t('studio.ui.saveTime') }}</p>
                    <button class="btn-ghost !justify-start" @click="pushWhen = 'now'">
                      <IconCheck :size="13" class="shrink-0" :class="pushWhen === 'now' ? 'opacity-100' : 'opacity-0'" />
                      {{ t('studio.ui.saveNow') }}
                    </button>
                    <button class="btn-ghost !justify-start" @click="pushWhen = 'later'">
                      <IconCheck :size="13" class="shrink-0" :class="pushWhen === 'later' ? 'opacity-100' : 'opacity-0'" />
                      {{ t('studio.ui.saveLater') }}
                    </button>
                    <label v-if="pushWhen === 'later'" class="mb-0.5 flex items-center gap-1.5 pl-6 text-sm text-ink-2">
                      {{ t('studio.ui.scheduleToShort') }}
                      <input v-model="publishDate" type="date" :min="TODAY" class="input !px-2 !py-1" />
                    </label>
                    <p v-if="topicForm !== 'video'" class="mt-1 border-t border-line px-2 pt-1 text-sm leading-5 text-ink-3">{{ pushScopeHint() }}</p>
                    <button v-if="topicForm !== 'video' && active && canPush(active)" class="btn-ghost !justify-start"
                      @click="pushMenu = false; pushOne(active)">
                      <IconRotateCw :size="13" class="shrink-0" /> {{ t('studio.ui.repushAccount', { account: active.account }) }}
                    </button>
                  </div>
                </template>
              </div>
            </template>

            
            <template v-else-if="barAction === 'publish'">
              <span v-if="checkingPublication === accountById(active.account)?.key" role="status" class="text-xs text-ink-2">
                {{ t('calendar.records.checking') }}
              </span>
              <button v-if="hasOtherVideoDraftAccounts" class="btn !px-3.5 !py-1.5"
                :disabled="pushBusy" @click="pushVideoDraft(active)">
                <IconSend :size="15" /> {{ t('studio.ui.saveToOther') }}
              </button>
              <button v-if="canPush(active) && !isPublished(active)"
                class="btn !px-3.5 !py-1.5" :disabled="pushBusy"
                :title="t('studio.ui.repushDraftTitle')"
                @click="topicForm === 'video' ? pushVideoDraft(active, true) : pushOne(active)">
                <IconRotateCw :size="15" class="shrink-0" /> {{ t('studio.ui.repushDraftTitle') }}
              </button>
              <template v-if="scopePressable || scopeSchedulable">
                <button v-if="scopeSchedulable" class="btn !px-3.5 !py-1.5" :disabled="!!press"
                  :title="t('studio.ui.scheduleFor', { scope: scopeLabelText })"
                  @click="startPress(group, 'schedule')">
                  {{ form.actions.schedule }}
                </button>
                <button v-if="scopePressable" class="btn btn-primary !px-3.5 !py-1.5" :disabled="!!press"
                  :title="scopeOne ? t('studio.ui.checkThenPublishOne', { account: active?.account }) : t('studio.ui.checkThenPublishMany')"
                  @click="startPress(group, 'publish')">
                  {{ form.actions.publish }}
                </button>
              </template>
              <button v-else type="button"
                class="btn btn-primary !px-3.5 !py-1.5" :title="t('studio.ui.openDraftBox', { account: active.account })"
                @click="openForPublishing(active.account, backendOf(active.account))">
                {{ form.actions.publish }}
                <IconExternalLink :size="13" class="shrink-0" />
              </button>
            </template>
          </div>
        </div>
      </template>
    </div>
  </div>

  
  <div v-else class="flex flex-col">
    
    <div v-if="showAgentHint" class="mb-3 flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
      <IconSparkles :size="16" class="shrink-0 text-ink-3" />
      <p class="min-w-0 flex-1 text-sm text-ink-2">
        {{ t('studio.ui.agentHint') }}
      </p>
      <button class="btn shrink-0 !px-3 !py-1.5 text-[13px]" @click="settingsPanel = 'config'">{{ t('studio.ui.goConnect') }}</button>
      <button class="btn-ghost shrink-0 !px-1.5 !py-1" :aria-label="t('studio.ui.dontShow')" :title="t('studio.ui.dontShow')" @click="dismissAgentHint">
        <IconCircleX :size="14" />
      </button>
    </div>
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('studio.ui.searchPlaceholder')" :label="t('studio.ui.searchLabel')" />
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="flex flex-wrap items-center gap-1">
          <button
            v-for="s in stages"
            :key="s"
            class="seg"
            :class="filter === s ? 'is-selected' : ''"
            :aria-pressed="filter === s"
            :disabled="!counts[s]"
            @click="selectedStage = s"
          >{{ STAGE_TEXT[s] }} <span class="ml-1 font-medium tabular-nums">{{ counts[s] }}</span></button>
        </div>

        <div class="ml-auto flex flex-wrap items-center gap-2">
          <FilterSelect v-model="fPlatform" :placeholder="t('studio.ui.filterPlatform')" :options="platformOptions" />
          <FilterSelect v-model="fGroup" :placeholder="t('studio.ui.filterGroup')" :options="groupOptions" />
          <FilterSelect v-model="fProduct" :placeholder="t('studio.ui.filterBrand')" :options="productOptions" />
          <FilterSelect v-model="fSchedule" :placeholder="t('studio.ui.filterSchedule')" :options="scheduleOptions" />
          <button v-if="filterOn" class="btn-ghost !px-2" :aria-label="t('studio.ui.clearFilters')" :title="t('studio.ui.clearFilters')" @click="clearFilters">
            <IconCircleX :size="15" />
          </button>
        </div>
      </div>
    </div>

    <div v-if="!shown.length" class="flex flex-col items-center gap-3 py-16 text-center">
      <IconScrollText :size="28" class="text-ink-3" />
      <p class="text-sm text-ink-2">{{ filterOn ? t('studio.ui.noMatchWorks') : t('studio.ui.noWorks') }}</p>
      <button v-if="filterOn" class="btn" @click="clearFilters">{{ t('studio.ui.clearFilters') }}</button>
      <button v-else class="btn" @click="goFavorites">{{ t('studio.ui.openFavorites') }}</button>
    </div>

    
    <CoverWall v-if="shown.length" :items="visible" :item-key="(r) => r.g.key">
      <template #default="{ item: { g, stage } }">
        <NoteCard
          :seed="g.key"
          :heading="g.title"
          :cover-image="topicCoverOf(g)"
          :format="formatOf(g).format"
          :page-count="formatOf(g).pageCount"
          :video-url="topicVideoOf(g)"
          :title="t('studio.ui.stageContinue', { stage: STAGE_TEXT[stage] })"
          @click="selectedKey = g.key"
        >
          <template #chip>
            <CardChip v-if="publishedSummary(g).done > 0" pill :label="t('studio.ui.partialPublishedChip', publishedSummary(g))">{{ t('studio.ui.partialPublishedChip', publishedSummary(g)) }}</CardChip>
            <CardChip v-if="missingCards(g).length" tone="warn" :label="t('studio.ui.imagesMissingChip')"><IconCircleAlert :size="13" /></CardChip>
          </template>
          <template #foot>
            
            <span class="flex min-w-0 items-center gap-1.5">
              <PlatformStatus v-for="v in g.versions" :key="v.account"
                :platform="v.platform" :account="v.account" :state="versionState(v)" :size="14" on-dark />
            </span>
            <span class="ml-auto shrink-0">{{ g.date || t('studio.ui.unscheduled') }}</span>
          </template>
        </NoteCard>
      </template>
    </CoverWall>

    
    <div ref="sentinelEl" class="flex h-12 items-center justify-center">
      <span v-if="loadingMore" class="flex items-center gap-2 text-sm text-ink-3">
        <IconLoaderCircle :size="15" class="animate-spin" />
        {{ t('studio.ui.loading') }}
      </span>
    </div>
  </div>

  <PublishedLinkModal v-if="linkingArticle" :article="linkingArticle" @close="linkingArticle = null" />
  <PublishModal v-if="press" v-bind="press" @close="press = null" @published="onPublished" />

  <PushDraftModal v-if="pushDraft" :groups="pushDraft.groups" :initial="pushDraft.initial" :initial-group="pushDraft.initialGroup"
    :video-title="pushDraft.videoTitle"
    :date-label="pushWhen === 'later' ? t('studio.ui.scheduleDate', { date: pushDate.slice(5).replace('-', '/') }) : ''"
    @close="pushDraft = null" @confirm="confirmPushDraft" />

  
  <DetailModal v-if="basisOpen && (topicCard || item)" @close="basisOpen = false">
    <template #title>
      <span class="font-medium">{{ t('studio.ui.refTitle') }}</span>
      <span v-if="topicCard" class="ml-1.5 font-normal text-ink-3">
        {{ topicCard.script ? t('studio.ui.charsCount', { n: topicCard.script.length }) : t('studio.ui.noScript') }} ·
        {{ topicCard.analysis ? t('studio.ui.tornDown') : t('studio.ui.notTorn') }}
      </span>
    </template>

    <div class="grid grid-cols-1 gap-5 lg:grid-cols-2">
      
      <section v-if="topicCard">
        <div class="mb-2 flex items-center gap-1.5">
          <h2 class="text-sm font-semibold">{{ t('studio.ui.teardownTitle') }}</h2>
          <span v-if="topicCard.analyzedAt" class="text-sm font-normal text-ink-3">{{ topicCard.analyzedAt }}</span>
          <template v-if="topicCard.analysis && topicCard.sourceFile">
            <button
              class="btn-ghost ml-auto !px-1.5"
              :disabled="gen.busy.value"
              :aria-label="t('studio.ui.retakeTitle')"
              :title="t('studio.ui.retakeTitle')"
              @click="gen.teardown(topicCard.sourceFile!).then((e) => e && toast(e))"
            >
              <IconLoaderCircle v-if="gen.runningKind.value === 'teardown'" :size="15" class="animate-spin" />
              <IconRotateCw v-else :size="15" />
            </button>
          </template>
          <button v-else-if="topicCard.sourceFile" class="btn ml-auto !px-2.5 !py-1" :disabled="gen.busy.value"
            :title="t('studio.ui.teardownSource')" @click="gen.teardown(topicCard.sourceFile!).then((e) => e && toast(e))">
            <IconLoaderCircle v-if="gen.runningKind.value === 'teardown'" :size="13" class="animate-spin" />
            <IconSparkles v-else :size="13" class="shrink-0" />
            {{ gen.runningKind.value === 'teardown' ? t('studio.ui.tearing') : t('studio.ui.teardown') }}
          </button>
          <button v-if="topicCard.sourceFile"
            class="btn-ghost !px-1.5"
            :disabled="!topicCard.script.trim()"
            :aria-label="copiedKey === 'teardown' ? t('studio.ui.copiedTeardown') : t('studio.ui.copyTeardown')"
            :title="copiedKey === 'teardown' ? t('studio.ui.copied') : t('studio.ui.copyTeardownTip')"
            @click="copyText(teardownPrompt(topicCard), 'teardown')"
          >
            <IconCheck v-if="copiedKey === 'teardown'" :size="15" />
            <IconCopy v-else :size="15" />
          </button>
        </div>
        <dl v-if="topicCard.analysis" class="flex flex-col divide-y divide-line text-sm">
          <div v-for="sec in ANALYSIS_SECTIONS" :key="sec.key" class="flex gap-3 py-2.5">
            <dt class="w-14 shrink-0 text-ink-3">{{ sec.label }}</dt>
            <dd class="min-w-0 flex-1 leading-6">{{ topicCard.analysis![sec.key] }}</dd>
          </div>
        </dl>
        <p v-else-if="!topicCard.sourceFile" class="py-6 text-center text-sm text-ink-3">{{ t('studio.ui.noSourceNote') }}</p>
      </section>

      
      <section v-if="topicCard">
        <div class="mb-2 flex items-center gap-2">
          <h2 class="text-sm font-semibold">{{ t('studio.ui.sourceTitle') }}</h2>
          <span v-if="topicCard.script" class="text-sm font-normal text-ink-3">
            {{ topicCard.format === 'video' ? t('studio.ui.voiceScript') : topicCard.format === 'image' ? t('studio.ui.imageText') : t('studio.ui.sourceTitle') }}
          </span>
          <button v-if="topicCard.script" class="btn-ghost ml-auto !px-1.5 !py-1" :aria-label="topicForm === 'video' ? t('studio.ui.copyVideoScript') : t('studio.ui.copyImageScript')" :title="topicForm === 'video' ? t('studio.ui.copyVideoScript') : t('studio.ui.copyImageScript')"
            @click="copyScriptText(topicCard)">
            <IconCheck v-if="copiedKey === 'script'" :size="15" />
            <IconCopy v-else :size="15" />
          </button>
        </div>
        <div v-if="topicCard.script" class="max-h-[46vh] space-y-3 overflow-y-auto rounded-lg border border-line bg-surface-2 p-3">
          <div v-for="(b, bi) in scriptBlocks" :key="bi">
            <p v-if="b.title" class="mb-1 text-sm font-medium leading-5 text-ink-3">{{ b.title }}</p>
            <p class="whitespace-pre-wrap text-sm leading-6">{{ b.body }}</p>
          </div>
        </div>
        <div v-else-if="topicCard.sourceFile" class="rounded-lg border border-dashed border-line p-4">
          <p class="mb-2 text-sm text-ink-3">{{ t('studio.ui.scriptFetching') }}</p>
          <button class="btn !px-3 !py-1" :disabled="scriptBusy" @click="captureScript(topicCard)">
            <IconLoaderCircle v-if="scriptBusy" :size="13" class="animate-spin" />
            {{ scriptBusy ? t('studio.ui.genScript') : t('studio.ui.regenScript') }}
          </button>
          <p v-if="scriptError" class="mt-2 text-sm font-medium text-red-600">{{ scriptError }}</p>
        </div>
        <p v-else class="py-6 text-center text-sm text-ink-3">{{ t('studio.ui.noSourceNote') }}</p>
      </section>

      
      <dl v-if="item && recordRows.length" class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-line pt-4 text-sm lg:col-span-2">
        <template v-for="r in recordRows" :key="r.label">
          <dt class="text-ink-3">{{ r.label }}</dt>
          <dd class="leading-6">{{ r.value }}</dd>
        </template>
      </dl>
    </div>
  </DetailModal>
  <PublishPreviewModal v-if="previewAccount && group" :versions="group.versions" :initial="previewAccount"
    @close="previewAccount = null" />
  <ExportModal v-if="exportOpen && deck" :slug="deck.slug" :title="deck.title" :images="deck.images"
    @close="exportOpen = false" />
  <CloneViralModal v-if="recreateOpen && recreateSource && recreateDraft" :source="recreateSource" :recreate="recreateDraft"
    @close="recreateOpen = false" @applied="recreateOpen = false; toast(t('studio.toast.applied'), 'ok')" />
</template>

<style scoped>
.draft-review-color {
  color: light-dark(var(--color-amber-700), var(--color-amber-300));
}
</style>
