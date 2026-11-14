<script setup lang="ts">
/**
 * 创作台 = 作品的工作队列。图文与视频各占顶栏一档页签，同一组件按 form 只筛自己那一档（2026-11-04）。
 * 一条作品一张卡（各平台一版同名稿）；点开是一页独立的详情页，不弹层。
 * 详情页照主流发布页排：页顶一排渠道页签（发去哪几个账号），中间一个三栏外壳——
 * 左=这一版要发出去的标题与正文、右=平台里看到的真图；
 * 页底那条动作钉住步骤轨，队列进度与「下一件事」都在那儿。一屏只有一个主动作。
 */
import { errLine } from '../utils/failText'
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import {
  topicGroups, accounts, accountById, accountLabel, loginVerdict, isAccountDeadCode, TODAY, laneState,
  ANALYSIS_SECTIONS,
  cardOf as findCard, setHoldAutoRefresh, motherOf, studioKeyFromHash, studioHashFor, pushJobProbe, hasPushBridge, isRemote, topicFormat,
  holdSelfWrite, resync, stopRunningJob, accountGroups, groupOf, groupName, dropTopicLocal,
  publishModesOf, publishModeOf, PUBLISH_MODES, PUBLISH_MODE_LABEL, type PublishMode,
} from '../data/store'
import type { LoginVerdict, TopicGroup, TopicItem, TopicVersion, TopicCard, Article, PushJob, PushStep, LaneState } from '../data/store'
import AssetPreview from '../components/AssetPreview.vue'
import PlatformPreview from '../components/PlatformPreview.vue'
import { formOf } from '../lib/platformForm'
import PlatformLogo from '../components/PlatformLogo.vue'
import PlatformStatus from '../components/PlatformStatus.vue'
import RichText from '../components/RichText.vue'
import NoteCard from '../components/NoteCard.vue'
import CoverWall from '../components/CoverWall.vue'
import CardChip from '../components/CardChip.vue'
import SearchField from '../components/SearchField.vue'
import FilterSelect from '../components/FilterSelect.vue'
import PublishModal from '../components/PublishModal.vue'
import type { PressTarget } from '../components/PublishModal.vue'
import PushDraftModal from '../components/PushDraftModal.vue'
import type { PushDraftGroup, PushDraftTarget } from '../components/PushDraftModal.vue'
import PublishPreviewModal from '../components/PublishPreviewModal.vue'
import ClientOnly from '../components/ClientOnly.vue'
import FilmWorkbench from '../components/FilmWorkbench.vue'
import DetailModal from '../components/DetailModal.vue'
import ExportModal from '../components/ExportModal.vue'
import { useGenerate } from '../lib/useGenerate'
import { diffWords, diffRatio } from '../lib/diffText'
import type { DiffSeg } from '../lib/diffText'
import { useConfirm } from '../lib/useConfirm'
import { useToast } from '../lib/useToast'
import { slugOf as asciiSlug, draftBrief, createPrompt } from '../../scripts/delegate-prompt.mjs'
import { ArrowLeft as IconArrowLeft, Check as IconCheck, ChevronDown as IconChevronDown, CircleAlert as IconCircleAlert, CircleCheck as IconCircleCheck, CircleX as IconCircleX, Copy as IconCopy, Download as IconDownload, ExternalLink as IconExternalLink, Eye as IconEye, Images as IconImages, Link as IconLink, LoaderCircle as IconLoaderCircle, MoreHorizontal as IconMoreHorizontal, Music as IconMusic, Plus as IconPlus, QrCode as IconQrCode, RotateCw as IconRotateCw, ScrollText as IconScrollText, Send as IconSend, Sparkles as IconSparkles, Square as IconSquare, Trash2 as IconTrash2, WandSparkles as IconWandSparkles, X as IconX } from 'lucide-vue-next'

/** 创作台两级状态，全部由已发生的事实推出来（写完 / 草稿已保存 / 已发出），不靠人工标记：
 *  草稿   = 还差稿没写或没全推齐草稿箱 → 该动笔、补图、存草稿
 *  待发布 = 每一版都写完了且都在草稿箱里，发出去几版也算这一档——剩下的照样在这儿点
 *  已发布 = 全部版本已发出 → 自动离开这里，去「发布日历」按时间看。 */
type Stage = 'draft' | 'todo'

/** 顶栏那两档页签把创作分成两条线：这一屏只看走本档的作品。
 *  来源卡还没定它是图文还是视频的，两档都进得来，进来就按这一档走。 */
const props = withDefaults(defineProps<{ form?: 'image' | 'video' }>(), { form: 'image' })

const isWritten = (v: TopicVersion) => !!v.item && v.item.status !== 'not_start'
const isPushed = (v: TopicVersion) => {
  const a = v.item
  if (!a) return false
  if (a.status === 'published') return true
  // 只认这一版自己的标记：账号 id 是现行规则，平台名是旧稿遗留；别号的标记不算它进过草稿箱
  const pushed = a.article.draftPushed
  return !!(pushed[v.account] || pushed[v.platform])
}
const isPublished = (v: TopicVersion) => v.item?.status === 'published'

/** 这一版的发布状态，与发布日历同一把尺（laneState）：已发布 / 已存草稿 / 没存草稿 / 还没写。
 *  卡面与渠道页签都拿它点那颗状态点，让人一眼看出哪些平台还没发。 */
const versionState = (v: TopicVersion): LaneState =>
  laneState({ account: v.account, label: accountLabel(v.account), platform: v.platform, article: v.item?.article ?? null })

const stageOf = (g: TopicGroup): Stage | 'done' => {
  const vs = g.versions
  if (!vs.length) return 'draft'
  if (vs.every(isPublished)) return 'done'
  return vs.every((v) => isPublished(v) || (isWritten(v) && isPushed(v))) ? 'todo' : 'draft'
}

const STAGE_TEXT: Record<Stage, string> = { draft: '草稿', todo: '待发布' }

const stages: Stage[] = ['draft', 'todo']

const filter = ref<Stage>('draft')
/** 打开的作品记在地址栏第二段（#/studio-image/<短码>）：图卡重渲后本地服务会整页刷新，刷新完要回到同一条 */
const selectedKey = ref<string | null>(studioKeyFromHash())
// 已在创作台时从别处跳来（右上角任务浮层）：hash 第一段没变、整页不会刷新，这里就地切过去
function onStudioHash() {
  const k = studioKeyFromHash()
  if (k && k !== selectedKey.value) selectedKey.value = k
}
window.addEventListener('hashchange', onStudioHash)
onBeforeUnmount(() => window.removeEventListener('hashchange', onStudioHash))

/** 停在创作台的作品（两级状态各归各的）；全部发完的整条退出，去发布日历看。
 *  先按这一屏的形态筛：图文与视频不混在同一个队列里。 */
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
const countOf = (s: Stage) => staged.value.filter((x) => x.stage === s).length

/* ==================== 列表的细筛与分页（规则照灵感库那一条吸顶头） ====================
 * 只筛创作台真有的三个维度：发去哪几个账号、挂的哪个品牌、排没排期。
 * 形态不在这里——它是顶栏那两档页签，一台秤只称一次。阶段也不在——它是页签下面那三档。 */
const q = ref('')
const fPlatform = ref('')
const fProduct = ref('')
const fSchedule = ref('')

const platformOptions = computed(() => {
  const set = new Set<string>()
  for (const { g } of staged.value) for (const v of g.versions) set.add(v.platform)
  return [{ value: '', label: '全部平台' }, ...[...set].map((p) => ({ value: p, label: p }))]
})
const productOptions = computed(() => {
  const set = new Set<string>()
  for (const { g } of staged.value) for (const v of g.versions) {
    const p = v.item?.article.product
    if (p) set.add(p)
  }
  return [{ value: '', label: '全部品牌' }, ...[...set].map((p) => ({ value: p, label: p }))]
})
const scheduleOptions = [
  { value: '', label: '全部排期' },
  { value: 'today', label: '今天发' },
  { value: 'week', label: '七天内' },
  { value: 'none', label: '未排期' },
]
/** 排期档比的是日历日：稿上的 date 就是要发的那天，未排期是「还差定日子」那一档 */
function schedMatch(d: string | null) {
  if (fSchedule.value === 'none') return !d
  if (!d) return false
  if (fSchedule.value === 'today') return d === TODAY
  const days = (a: string, b: string) => Math.floor((Date.parse(b) - Date.parse(a)) / 864e5)
  return days(TODAY, d) >= 0 && days(TODAY, d) <= 6
}

const filterOn = computed(() => !!(fPlatform.value || fProduct.value || fSchedule.value))
function clearFilters() {
  fPlatform.value = ''
  fProduct.value = ''
  fSchedule.value = ''
}

/** 这一档空了但别的档有货：空态直接把人送到那一档去，不给一句「没有作品」就完事 */
const otherStage = computed<Stage | null>(() => stages.find((s) => s !== filter.value && countOf(s) > 0) || null)
const otherStageText = computed(() => {
  const s = otherStage.value
  return s ? `去看${STAGE_TEXT[s]}的 ${countOf(s)} 条` : ''
})
function jumpToOtherStage() {
  const s = otherStage.value
  if (s) filter.value = s
}
const goFavorites = () => (location.hash = '#/favorites')

const shown = computed(() => {
  const kw = q.value.trim().toLowerCase()
  const rows = staged.value.filter(({ g, stage }) => {
    if (stage !== filter.value) return false
    if (fPlatform.value && !g.versions.some((v) => v.platform === fPlatform.value)) return false
    if (fProduct.value && !g.versions.some((v) => v.item?.article.product === fProduct.value)) return false
    if (fSchedule.value && !schedMatch(g.date)) return false
    if (kw) {
      const hay = `${g.title} ${g.versions.map((v) => `${v.account} ${v.item?.article.product || ''} ${v.item?.article.source || ''}`).join(' ')}`
      if (!hay.toLowerCase().includes(kw)) return false
    }
    return true
  })
  // 最近动过笔的在前，同一天再比排期日：刚写完的稿就该在视线里，不是等人翻到最后一页
  return [...rows].sort(
    (a, b) =>
      (b.g.touchedAt || '').localeCompare(a.g.touchedAt || '') ||
      (a.g.date || '9999').localeCompare(b.g.date || '9999'),
  )
})

/** 一次铺 24 张，滚到底前 320px 就取下一批（与灵感库同一条） */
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
  // 推送时选了直接发布/定时发布：存草稿收工那次刷新回来后，接着开就地发布弹层
  resumePressIntent()
})
onBeforeUnmount(() => io?.disconnect())

const group = computed<TopicGroup | null>(() =>
  topicGroups().find((g) => g.key === selectedKey.value) || null,
)

/* 右栏只看结果：图卡长什么样、发出去前还差什么。 */
const exportOpen = ref(false)
/** 这一条作品渲出来的那套图卡：哪一版先有图就用哪一版（视频那条线不出图卡） */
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
/** 作品落在哪一档页签下，跟着它走图文还是视频；还没定的一律留在人进来这一档 */
function syncStudioHash(k: string | null) {
  const cur = props.form === 'video' ? 'studio-video' : 'studio-image'
  const target = k ? studioHashFor(k, cur).slice(1) : `/${cur}`
  if (location.hash !== `#${target}`) location.hash = target
}
const active = computed<TopicVersion | null>(() => {
  const vs = group.value?.versions ?? []
  // 按账号 id 选版本：同平台多号时「抖音」与「抖音-二号」是两条版本，靠 id 区分
  return vs.find((v) => v.account === wanted.value) || vs.find((v) => v.item) || vs[0] || null
})
const item = computed<TopicItem | null>(() => active.value?.item || null)
/** 这一版属于哪个平台：中栏的字段表与右栏的预览壳都按那张表摆 */
const form = computed(() => formOf(active.value?.platform || '', active.value?.account || ''))
const tagList = computed(() => (item.value?.article.tags || '').split(/\s+/).filter(Boolean))
const pageCount = computed(() => item.value?.article.card?.urls.length || 0)
/** 这条作品走图文还是视频：卡上或来源卡定了就认它，还没定的跟着当前那一档页签（没有第三种选择） */
const topicForm = computed(() => (group.value ? topicFormat(group.value) || props.form : ''))
/** 这一版真带了的字段才摆出来：首评、小程序链接是选填，空栏位比不摆更像没写完 */
const shownBlocks = computed(() =>
  form.value.blocks.filter((b) => {
    // 视频那条线不发图：配图那一栏是图文发布页的东西，摆在片子上面只会让人以为还要渲一套卡
    if (b.key === 'images' && topicForm.value === 'video') return false
    if (b.key === 'firstComment') return !!item.value?.article.firstComment
    if (b.key === 'weapp') return !!(item.value?.article.landing?.byPlatform?.['公众号']?.url || item.value?.article.landing?.primary)
    return true
  }),
)
/** 标题/正文两栏的上限跟平台表走，脚本截断用的是同一份数 */
const titleLimit = computed(() => form.value.blocks.find((b) => b.key === 'title')?.max || 0)
const bodyLimit = computed(() => form.value.blocks.find((b) => b.key === 'body')?.max || 0)
/** 话题上限也在这张表上（快手图文只收前 4 个），存草稿脚本按同一份数裁 */
const tagLimit = computed(() => form.value.blocks.find((b) => b.key === 'tags')?.max || 0)
const tagOverBy = computed(() => (tagLimit.value ? Math.max(0, tagList.value.length - tagLimit.value) : 0))
/** 公众号那一栏挂的就是这条内容自己的落地链接（UTM campaign 按条归因） */
const landingUrl = computed(() => item.value?.article.landing?.byPlatform?.['公众号']?.url || item.value?.article.landing?.primary || '')

/** 短文案版（抖音/快手/视频号/公众号）默认只展示真正发出去的那一段；
 *  长正文母本按需要才摊开——它不发布，摆在最显眼的位置会盯错东西。 */
const showMother = ref(false)
watch(() => active.value?.account, () => { showMother.value = false })
const mother = computed(() => {
  const a = item.value?.article
  if (!a) return null
  const siblings = (group.value?.versions ?? []).map((v) => v.item?.article).filter(Boolean) as Article[]
  return motherOf(siblings, a)
})

/** 这条作品的作品卡：创作台从这里带出「复刻依据」（原文脚本 + 爆款拆解）与两段创作提示词。
 *  文件留在 作品/ 不删——就是为了让这里读得回来。
 *  核对发布结果规则（同名 → 靠「灵感来源」反查）收在 store 的 cardOf，发布日历用同一个。 */
const cardOf = (g: TopicGroup) => findCard(g.key, g.versions.map((v) => v.item?.article.source))
const topicCard = computed(() => (group.value ? cardOf(group.value) : null))

/* ==================== 详情页的流水线：整页只摊开「下一件要做的事」 ====================
 * 四段读数全部由已发生的事实推出来，不引入新状态。素材段只读数、不成段——
 * 补图就在左侧预览里做，另开一段只会让人以为那里有按钮。 */
const pipeline = computed(() => {
  const g = group.value
  if (!g) return null
  const f = formatOf(g)
  const isFilm = f.format === 'video'
  const total = g.versions.length
  const need = g.versions.filter((v) => v.item?.article.card)
  const rendered = need.filter((v) => v.item!.article.card!.urls.length)
  return {
    total,
    write: doneCount(g),
    form: f.format,
    cards: isFilm ? { need: 0, ok: 0 } : { need: need.length, ok: rendered.length },
    film: isFilm ? { need: 1, ok: f.hasVideo ? 1 : 0 } : { need: 0, ok: 0 },
    pushed: pushedCount(g),
    published: pubCount(g),
  }
})

/** 当前阶段 = 步骤轨上第一件没干完的事 */
const pipeCurrent = computed(() => {
  const p = pipeline.value
  if (!p) return 0
  if (p.write < p.total) return 0
  if (p.cards.need !== p.cards.ok || p.film.need !== p.film.ok) return 1
  if (p.pushed < p.total) return 2
  return 3
})

/** 步骤轨四段：一条线只回答「这一步走完没有」，当前段涂黄，不带读数。
 *  名字用平台后台里那句话：图文看文案和配图，视频看脚本和成片；后两段都是草稿箱与发布。
 *  skip ≠ done：图文作品一份图卡都没声明时是「还没轮到有」，画成绿点会让人以为图渲完了。 */
const pipeSegs = computed(() => {
  const p = pipeline.value
  if (!p) return []
  const noCard = !p.cards.need
  const film = p.film.need
  const media = film
    ? { label: '成片', done: p.film.ok === p.film.need, skip: false }
    : { label: '配图', done: !noCard && p.cards.ok === p.cards.need, skip: noCard }
  return [
    { label: film ? '脚本' : '文案', done: p.write === p.total, skip: false },
    media,
    { label: '存草稿', done: p.pushed === p.total, skip: false },
    { label: '发布', done: p.published === p.total, skip: false },
  ].map((seg, i) => ({ ...seg, current: i === pipeCurrent.value }))
})

/** 底栏那颗主动作只看「当前这一版下一件要干的事」：一屏一个，而且永远点得动。
 *  没建版先新建，没稿先出稿，图没渲先渲图，进了草稿箱才谈发布——
 *  不把「发布」摆成一颗点不动的灰按钮，让人去猜它还差哪一步。 */
const activeMove = computed<'none' | 'build' | 'create' | 'cards' | 'push' | 'publish'>(() => {
  const v = active.value
  if (!v) return 'none'
  if (!v.item) return 'build'
  if (v.item.kind === 'draft' || !v.item.article.copy?.trim()) return 'create'
  if (topicForm.value !== 'video' && v.item.article.card && !v.item.article.card.urls.length) return 'cards'
  if (!isPushed(v)) return 'push'
  return 'publish'
})
/** 新建这一版是稿子跟前的事（卡片空态自己带获取方式），不进动作条 */
const barAction = computed(() => (activeMove.value === 'build' || activeMove.value === 'none' ? 'none' : activeMove.value))

// 按账号 id 取后台地址：同平台多号时各号的 backend 相同，但按 id 取才不依赖「平台→主号」的隐式映射
const backendOf = (account: string) => accountById(account)?.backend || ''

/* ==================== 就地发布：弹层里核对平台回读的那一版，按下才让脚本点平台的「发布」 ====================
 * 能不能就地发布、能不能定时，照平台能力表（config/platforms.json 的 publishModes，store 的 publishModesOf）：
 * 不再在这里硬写一份平台名单，免得和服务端校验、账号页置灰各说各话。
 * 目前只接实测过草稿箱回读的小红书；公众号/视频号/快手/抖音只支持存草稿，动作条退回「打开后台」。 */
const pressable = (platform: string) => publishModesOf(platform).includes('publish')
/** 定时那一档只接实测过控件的平台：翻开开关、填上时间、核对读回的值，缺一样脚本就不点 */
const schedulable = (platform: string) => publishModesOf(platform).includes('schedule')
const press = ref<{ targets: PressTarget[]; label: string; how: 'publish' | 'schedule'; auto: boolean } | null>(null)

/** 这一趟要发的每一版：范围里的版（进了草稿箱的那些）排成队，没接就地发布的那几家也带上，
 *  它们在弹层里只占一行「到后台人工点」，不占浏览器。 */
function pressTargets(g: TopicGroup, how: 'publish' | 'schedule'): PressTarget[] {
  return versionsInScope(g)
    .filter((v): v is TopicVersion & { item: TopicItem } => !!v.item && isPushed(v))
    .map((v) => ({
      account: v.account,
      platform: v.platform,
      rel: `content/${v.item.article.file}`,
      backend: backendOf(v.account),
      pressable: pressable(v.platform) && (how !== 'schedule' || schedulable(v.platform)),
    }))
}

/** 发布按范围起排：范围收到「只这一版」时保留人工核对那一道，是分组就自动发完。 */
function startPress(g: TopicGroup, how: 'publish' | 'schedule') {
  const ts = pressTargets(g, how)
  if (!ts.length) return toast('所选范围内还没有已存草稿的版本')
  if (!ts.some((t) => t.pressable)) {
    const url = ts[0]?.backend
    if (url) window.open(url, '_blank', 'noopener')
    else toast('这些平台暂不支持就地发布，请到平台后台发布')
    return
  }
  press.value = { targets: ts, label: scopeLabelText.value, how, auto: !scopeOne.value }
}

/** 只发当前这一版：推送时选了直接发布/定时发布，存草稿收工后接上来开弹层。
 *  永远保留人工核对那一道（auto:false），脚本不会自己点平台的「发布」。 */
function pressSingle(v: TopicVersion, how: 'publish' | 'schedule') {
  if (!v.item) return
  const t: PressTarget = {
    account: v.account,
    platform: v.platform,
    rel: `content/${v.item.article.file}`,
    backend: backendOf(v.account),
    pressable: pressable(v.platform) && (how !== 'schedule' || schedulable(v.platform)),
  }
  if (!t.pressable) {
    if (t.backend) window.open(t.backend, '_blank', 'noopener')
    else toast('这个平台暂不支持就地发布，请到平台后台发布')
    return
  }
  press.value = { targets: [t], label: v.account, how, auto: false }
}

/* 推送时选的发布方式要递过存草稿收工后那次整页刷新：写进 sessionStorage，刷新回来再开就地发布弹层。
 * 只存「哪个账号 + 哪一档」，稿子路径刷新后从清单里现认——刷新前数据已等到「草稿已保存」落定。 */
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
/** 刷新回来接上发布意图：那一版真进了草稿箱才开弹层；没进箱（推砸了）就什么都不做，意图随即清掉 */
function resumePressIntent() {
  const intent = readPressIntent()
  if (!intent) return
  sessionStorage.removeItem(PRESS_INTENT_KEY)
  const v = group.value?.versions.find((x) => x.account === intent.account)
  if (!v || !v.item || !isPushed(v)) return
  pressSingle(v, intent.how)
}

/** 这个范围里到底有没有发得出去的版：一家都没接就地发布时，动作条退回「打开后台」那颗外链 */
const scopePressable = computed(() => (group.value ? pressTargets(group.value, 'publish').some((t) => t.pressable) : false))
const scopeSchedulable = computed(() => (group.value ? pressTargets(group.value, 'schedule').some((t) => t.pressable) : false))
/** 发布预览：按账号逐个看脚本会往草稿箱里填什么。只读，不排期、不推。 */
const previewAccount = ref<string | null>(null)

/** 就地发布成功：脚本已在稿上落「就地已发」标记，服务端跑完会重建数据并推 SSE，这一格自己翻成已发布。
 *  这里再就地拉一次新数据抢个即时；晨间回认只兜底补平台链接与 ID，不再让人去点第二步检测。 */
function onPublished() {
  void resync()
}

/** 参考资料（原文脚本 + 爆款拆解 + 这一稿的记录）只在弹层里看：
 *  摊在页面上，每一屏都要先滚过两屏原料，才摸得着真正要发出去的那份稿。 */
const basisOpen = ref(false)

/** 记录字段只摆有值的那几行：空字段一排破折号等于把「这条没填」说五遍 */
const recordRows = computed(() => {
  const a = item.value?.article
  if (!a) return []
  return [
    { label: '日期', value: a.date },
    { label: '写给谁', value: a.identity },
    { label: '想达到什么', value: a.intent },
    { label: '怎么开头', value: a.openingType },
  ].filter((r) => String(r.value ?? '').trim())
})

/** 脚本按「### 第 N 页」切段显示：markdown 记号不摆到界面上，页号当小标题自己占一行 */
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

/** 图卡没渲出来时，动作条那颗按钮只把人送到渲染位跟前——出图要逐页跑，不当一键按下 */
function gotoCards() {
  document.querySelector('[data-block="images"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

/** 标题栏读数：常驻报「几/上限」，超了直接说超几个字，不只变红（GPT 第 16 轮判 4） */
const titleOverBy = computed(() => {
  const lim = titleLimit.value
  return lim && titleNow.value.length > lim ? titleNow.value.length - lim : 0
})
/** 正文栏读数同一条规则：平台后台那个框右下角就是这么计数的 */
const copyOverBy = computed(() => {
  const lim = bodyLimit.value
  return lim && editCopy.value.length > lim ? editCopy.value.length - lim : 0
})
/** 平台规则异常：带外链的文字在部分平台会被限流。只在真带的时候报一句，跟在正文框底下 */
const copyHasLink = computed(() => /https?:\/\//.test(`${editCopy.value} ${item.value?.article.caption || ''}`))

/** 顶栏「⋯」：低频又危险的操作不占常驻位，三份提示词也收在这里 */
const menuOpen = ref(false)
/** 存草稿段的「⌄」：范围（整组 / 只这一版）与重试都挂在这里 */
const pushMenu = ref(false)
/** 推送与发布的范围只有一个状态：主按钮上的字跟着它走，不让人猜上一次推的是哪一版（GPT 第 14 轮判 3）。
 *  'all' = 这一题的每一版；'g:<组 id>' = 只推这个分组里的号（授权页左栏那一列）；'one' = 只当前这一版。 */
const pushScope = ref<string>('all')
/** 推送时间也进 ⌄：默认今天推；选「定时保存」才露日期，选完主按钮上就写着排到哪天（GPT 第 15 轮判 2） */
const pushWhen = ref<'now' | 'later'>('now')
/** 批量存草稿弹层：这一题的分组与各号状态快照，勾选在弹层里做，确认才交排 */
const pushDraft = ref<{ groups: PushDraftGroup[]; initial: string[] } | null>(null)
function backToList() {
  selectedKey.value = null
}

/** 列表卡封面：图文用哪版渲染出的第一页真图；视频用成片首帧小样；都没有才色块大字 */
function coverOf(g: TopicGroup) {
  for (const v of g.versions) {
    const c = v.item?.article.card
    if (c?.urls.length) return c.urls[0]
  }
  for (const v of g.versions) {
    const c = v.item?.article.card
    if (c?.videoCover) return c.videoCover
  }
  return ''
}

/** 一条作品只做一种形态：图文出图卡稿，视频出视频成片（平台外渲染，界面只收成品）。
 *  形态判据在 store 的 topicFormat（顶栏页签、深链、这一屏的筛法共用一份），这里只补它两个读数。 */
function formatOf(g: TopicGroup) {
  const format = topicFormat(g)
  const pages = g.versions.find((v) => v.item?.article.card?.urls.length)?.item?.article.card?.urls.length || 0
  const hasVideo = g.versions.some((v) => !!v.item?.article.card?.video)
  return { format, pageCount: format === 'image' ? pages : 0, hasVideo }
}

/** 卡面 hover 静音播的是这一条已渲出的成片：与形态角标同源，取第一个有素材的版 */
function videoOf(g: TopicGroup) {
  for (const v of g.versions) {
    const u = v.item?.article.card?.videoUrl
    if (u) return u
  }
  return ''
}

/** 卡底赞·藏·评：与灵感库同规则——展示来源爆款笔记的数据（创作台自己的稿还没发，无数据可看） */
function srcStatsOf(g: TopicGroup) {
  const t = cardOf(g)
  return { likes: t?.likes ?? '', collects: t?.collects ?? '', comments: t?.comments ?? '' }
}

const { toast } = useToast()

/** 写完的号数（正文非空）：卡面用它说还差几个账号 */
function doneCount(g: TopicGroup) {
  return g.versions.filter(isWritten).length
}

/** 已推进平台草稿箱的版本数：区分「还在写」和「写完等你去点发布」 */
function pushedCount(g: TopicGroup) {
  return g.versions.filter(isPushed).length
}

/** 已发布的版本数（部分平台先发出去了）：卡上标 N/M 已发布 */
function pubCount(g: TopicGroup) {
  return g.versions.filter(isPublished).length
}

/** 缺的那一版：建版式的端点会跳过已有稿、只新建缺失那一版。
 *  交排的是账号 id——同平台多号时「抖音」与「抖音-二号」各建各的稿，拿平台名顶替会建到主号头上。 */
function addVersion(g: TopicGroup, account: string) {
  const card = cardOf(g)
  if (!card) return toast('找不到这张作品卡，回「我的收藏」重新选一条')
  holdSelfWrite()
  fetch('/__topic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rel: `content/${card.file}`, platforms: [...g.versions.map((v) => v.account), account] }),
  })
    .then((r) => r.json())
    .then((o) => {
      if (!o.ok) return toast(o.error || '添加版本失败')
      if (group.value?.key === g.key) wanted.value = account
      toast(`已添加「${account}」版本`)
    })
}

/** 渠道页签旁的添加账号：只列这条作品还没有版本的号，点一下就地新建那一版 */
const addAccountOpen = ref(false)
const addableAccounts = computed(() => {
  const g = group.value
  if (!g) return []
  const have = new Set(g.versions.map((v) => v.account))
  return accounts.filter((a) => !have.has(a.id))
})

/** 删整份草稿：这条作品所有平台的稿一起删，作品卡也移出创作台；服务端一次做完，不留半截 */
async function deleteWholeDraft() {
  const g = group.value
  if (!g) return
  const versions = g.versions.filter((v) => v.item)
  if (!versions.length) return
  const ok = await confirm({
    title: `删掉「${g.title}」`,
    message: `这条作品 ${versions.length} 版稿会一起删掉（${versions.map((v) => v.account).join('、')}），作品卡也不再出现在创作台。删掉后不能恢复。`,
    confirmText: '删掉整份草稿',
    cancelText: '取消',
  })
  if (!ok) return
  // 服务端删完会重建数据并广播：按界面自己发起的写处理，就地换表，
  // 别让整页刷新把刚退出详情的人又送回同一条作品
  holdSelfWrite()
  try {
    const q = new URLSearchParams({ scope: 'topic', key: g.key })
    if (g.topicFile) q.set('rel', g.topicFile)
    const resp = await fetch(`/__draft?${q}`, { method: 'DELETE' })
    const out = await resp.json()
    if (!out.ok) return toast(out.error || '没删成', 'fail')
    toast(`已删掉这条作品的 ${out.count} 版稿`, 'ok')
    dropTopicLocal(g.key) // 立刻从列表摘掉：重建要一两秒，别让人点完还看见这条
    syncStudioHash(null) // 先清掉地址栏的作品短码：后面真有整页刷新也不会回到这一条
    selectedKey.value = null // 退出详情回列表
  } catch (e) {
    toast(errLine(e, '没删成'), 'fail')
  }
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(`已复制：${label}`, 'ok')
  } catch {
    toast('复制失败，请手动选择文本', 'fail')
  }
}

/* 图文还是视频不在这一屏"定"：来源采集卡定了它，来源没有的跟着进来那一档页签；
 * 稿子真出了图卡或成片，store 的 topicFormat 就把它钉死在那一条线上。 */

/* 内置生成：主路径直接调 /__generate（拆解走 chat 模型，创作走本机 Agent CLI）；复制提示词降为备用获取方式 */
const gen = useGenerate()
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

async function startCreate(prompt: string) {
  const err = await gen.agentTask('create', prompt, group.value?.title || '', group.value?.key || '')
  if (err) toast(err)
}

/* ==================== 手改这一版：标题与正文就是平台发布页上那两个框，一直能改 ====================
 * 不再分「看稿 / 编辑」两态：平台后台的发布页从来都是直接填的。
 * 写进文件只在离开焦点时做——一边打字一边写文件会把每次退格都存一遍。 */
const editTitle = ref('')
const editCopy = ref('')
const editSaving = ref(false)
const editError = ref('')
const titleNow = computed(() => editTitle.value)
const editDirty = computed(() => {
  const a = item.value?.article
  if (!a) return false
  return editTitle.value !== a.title || editCopy.value !== (a.copy || '')
})
// 切版本、以及数据刷新后回到同一条作品，两个框都要对齐到这一版真正发出去的文字
watch(item, (it) => {
  editTitle.value = it?.article.title || ''
  editCopy.value = it?.article.copy || ''
  editError.value = ''
}, { immediate: true })
function saveOnBlur() {
  if (editDirty.value && !editSaving.value) editSave()
}
async function editSave() {
  const a = item.value?.article
  if (!a || editSaving.value) return
  if (!editTitle.value.trim()) { editError.value = '标题还空着'; return }
  if (!editCopy.value.trim()) { editError.value = '正文空着，发出去是空白'; return }
  editSaving.value = true
  editError.value = ''
  holdSelfWrite()
  try {
    const r = await (await fetch('/__article', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rel: `content/${a.file}`, title: editTitle.value, copy: editCopy.value }),
    })).json()
    if (!r.ok) { editError.value = r.error || '没存下'; return }
    toast('已存下', 'ok')
  } catch (e) {
    editError.value = errLine(e, '没存下')
  } finally {
    editSaving.value = false
  }
}

/* ==================== 局部优化：一句意见，命中的整段重写一遍 ====================
 * 「局部」说的是动手范围，不是眼光：换掉一个例子会让承接句、配文、首评、图卡那一行一起失焦，
 * 所以一次把所有版的可改段 + 图卡行 + 来源脚本都交出去，要求牵连处一并捋顺——只改一版会留下说岔话的版。
 * 写进文件是整段替换（模型交整段新文字，原文我们从盘上读），界面用词级 diff 把动过的地方标出来。 */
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

/** 这一条作品当前可改的所有文字：各版稿 + 去重后的图卡 json（一份卡服务五版） */
function refineTargetsOf(g: TopicGroup) {
  const ts: { kind: 'md' | 'card'; rel: string; label: string }[] = []
  const cards = new Set<string>()
  for (const v of g.versions) {
    const a = v.item?.article
    if (!a) continue
    ts.push({ kind: 'md', rel: `content/${a.file}`, label: v.account })
    const j = a.card?.jsonRel
    if (j && !cards.has(j)) { cards.add(j); ts.push({ kind: 'card', rel: j, label: '图卡' }) }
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
  if (!targets.length) { refineError.value = '稿子还都是空的，先完成创作'; return }
  refineBusy.value = true
  refineError.value = ''
  refineNote.value = ''
  refineEdits.value = []
  try {
    const o = await fetch('/__refine', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'plan', instruction: refineText.value, targets,
        basis: topicCard.value?.script || '',
      }),
    }).then((r) => r.json())
    if (!o.ok) { refineError.value = o.error || '模型没给改写'; return }
    refineEdits.value = (o.edits || []).map((e: RefineEdit) => ({
      ...e, keep: true, segs: diffWords(e.before, e.after), ratio: diffRatio(e.before, e.after),
    }))
    refineNote.value = o.note || ''
    if (!refineEdits.value.length) refineError.value = refineNote.value || '没在这些稿里找到对应的位置，说得更具体一点再试'
  } catch (e) {
    refineError.value = errLine(e, '方案没出来')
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
    if (!o.ok) { refineError.value = o.error || '保存失败'; return }
    const failed = (o.results || []).filter((r: { error?: string }) => r.error)
    const okCount = (o.results || []).length - failed.length
    // 写进完就是整页刷新，内存里的提示活不过那一秒——递进推送结果那条横幅（它本来就是为刷新准备的）
    pushResult.value = {
      ok: !failed.length,
      text: `${okCount} 段已保存${o.rendered?.length ? `，图卡已更新第 ${o.rendered.join('、')} 页` : ''}`
        + (failed.length ? `；${failed.length} 段没保存上：${failed.map((f: { error: string }) => f.error).join(' / ')}` : ''),
    }
    sessionStorage.setItem('mh-push-result', JSON.stringify(pushResult.value))
  } catch (e) {
    refineError.value = errLine(e, '没保存上')
  } finally {
    refineBusy.value = false
  }
}

/* ==================== 创作：一条作品只走一条线——图文生成稿与图卡，视频生成稿后在视频编辑器出片 ====================
 * 「复刻依据」（脚本 + 拆解）和创作提示词都要在创作台齐活，人不必回收集站找原料。 */

/** 视频编辑器挂在这一条作品上：工程名、成片要回挂的主稿、新工程第一版稿子从哪份文案起手。
 *  片名用作品卡文件名（中文留着，一支片子对得上一条作品），尺子与 scripts/film-project.mjs 同一把。 */
const filmSlug = computed(() => {
  const card = topicCard.value
  if (!card) return ''
  const name = (card.file.split('/').pop() || card.title).replace(/\.md$/, '')
  return name.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'film'
})
const filmTopic = computed(() => {
  const rels = group.value ? draftRels(group.value) : []
  return rels.find((r) => r.account.includes('小红书'))?.rel || rels[0]?.rel || ''
})
const filmSeed = computed(() => {
  const g = group.value
  if (!g) return ''
  const v = g.versions.find((x) => x.item && x.account.includes('小红书')) || g.versions.find((x) => x.item)
  return String(v?.item?.article.copy || '').trim()
})

/** 各版稿的实际路径（已排期的带日期前缀、在 已排期/ 下，只能用真实 file，不能按文件名猜） */
function draftRels(g: TopicGroup) {
  return g.versions.filter((v): v is TopicVersion & { item: TopicItem } => !!v.item)
    .map((v) => ({ account: v.account, rel: `content/${v.item.article.file}` }))
}

/** 提示词正文在 scripts/delegate-prompt.mjs——创作台与创作委托共用一份口径。
 *  目标账号永远按 config/accounts.json 全量列：存量作品只建过一版空稿时，
 *  提示词也得把缺的几版补齐——只顺着已有稿数写，就是「创作只有小红书一版」的根因。 */
function promptTargets(g: TopicGroup) {
  const byAccount = new Map(draftRels(g).map((r) => [r.account, r.rel]))
  return accounts.map((a) => {
    const id = a.id || a.platform
    return { account: id, rel: byAccount.get(id) }
  })
}

/** 图文作品：各版文案之外还要一份图卡，并把真图渲出来供发布与验收 */
function writePrompt(card: TopicCard, g: TopicGroup): string {
  return createPrompt({ cardFile: card.file, slug: asciiSlug(card.file), targets: promptTargets(g), form: 'image' })
}

/** 视频作品：文案之外只要一条成片。成片在创作台下方的视频编辑器里出，不交给平台外的脚本。
 *  第 8、9 步不走共用的 videoTail——那一段是给创作委托的机器走的口播成片链，人这边在编辑器里点。 */
function videoPrompt(card: TopicCard, g: TopicGroup): string {
  const slug = asciiSlug(card.file)
  return [
    ...draftBrief({ cardFile: card.file, targets: promptTargets(g), form: 'video' }),
    `8. 这条作品不写图卡 json、不渲图卡。`,
    `9. 视频不用你操心：稿子、配音、画面、成片都在创作台「视频创作」这一档的视频编辑器里点，${slug} 这支片子已经在那儿建好工程了。你要交代的只有第 1–7 步那份文案与标题。`,
  ].join('\n')
}

/** 脚本在采集入库时本机自动出；缺源料的旧卡在这里就地重跑一次 */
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
      if (!o.ok) { scriptError.value = o.error || '生成失败，请稍后重试'; return toast(`出稿失败：${o.error || '生成失败，请稍后重试'}`, 'fail') }
      toast(`已出稿 ${o.chars} 字`, 'ok')
    })
    .catch(() => toast('生成失败，请稍后重试', 'fail'))
    .finally(() => (scriptBusy.value = false))
}

async function copyScriptText(card: TopicCard) {
  try {
    await navigator.clipboard.writeText(card.script)
    toast('已复制原文', 'ok')
  } catch {
    toast('复制失败，请手动选择文本', 'fail')
  }
}

function teardownPrompt(card: TopicCard): string {
  return [
    `你是这个自媒体仓库的创作助手。当前工作目录 = media-hub 仓库根。`,
    ``,
    `任务：拆解这条作品的来源采集卡，把结论写进采集卡本身（作品卡只读不写）。`,
    `- 作品卡：content/${card.file}`,
    `- 来源采集卡：${card.sourceFile}（原文链接看它的 frontmatter url）`,
    ``,
    `步骤：`,
    `1. 先读 content/Knowledge/爆款拆解.md（拆解框架，以及结论写在哪）和 content/Knowledge/00-定位.md（判断主题能不能换成我们自己的）。`,
    `2. 采集卡没有「## 脚本」段就先补取原文（创作台详情里点「补取原文」，或自己开 ego-browser 打开原笔记：视频要全程口播逐字稿、图文要把每一页图上的文字全部读出来按页序写进卡里），连每一页的原图和高赞评论一起存。拆只认脚本，不许凭标题猜内容。`,
    `3. 按 content/Knowledge/爆款拆解.md 逐项拆：先写 why（爆款核心原因，必须用「」引一句原帖最狠的原话，并写清我们能超越它的着力点），再拆五层；五层每层都要带证据（原话、页数、赞藏评哪个远高于另外两个），别写"内容不错""有共鸣"这种废话。它还靠别的成立的（证据链、时效），补在对应那一层里。`,
    `4. 把拆解结论写进采集卡 frontmatter 的 analysis: 块（why/subject/hook/structure/emotion/mechanism），加 analyzedAt: 今天日期。写完即可——工作台会自动刷新，创作台「参考资料」弹层自动带上这份拆解。`,
  ].join('\n')
}

/* ==================== 发布到草稿：日期在这里定，排期 + 存草稿由下面的按钮直接执行 ==================== */
const publishDate = ref(TODAY)

/** 图卡必须创作环节就渲染好：缺图的版出现时拦存草稿获取方式，回创作台补图验收。视频那条线不出图卡，不看它。 */
function missingCards(g: TopicGroup) {
  if (topicFormat(g) === 'video') return []
  return g.versions.filter((v) => v.item?.article.card && !v.item.article.card.urls.length)
}

/** 这一题还有几版没进过草稿箱：大按钮的读数与禁用态都看它（传进来的是当前范围内的那几版） */
const todoPush = (vs: TopicVersion[]) => vs.filter((v) => canPush(v) && !isPushed(v))

/** 这一步在我们这条链上就叫「保存到草稿箱」。平台后台那句「暂存离开」是它自己发布页上的叫法，
 *  搬过来没人认得出它就是「把这一版送存草稿」，也就没人明白发布为什么还点不动。 */
const PUSH_LABEL = '保存到草稿箱'

/** 范围与时间落在主按钮的字上：按组时报组名、只推一个账号时报账号名，排了期就写哪天（GPT 第 14 轮判 3、第 15 轮判 2） */
const scopeOne = computed(() => pushScope.value === 'one' && !!active.value && canPush(active.value))
const scopeGroupId = computed(() => (pushScope.value.startsWith('g:') ? pushScope.value.slice(2) : ''))
/** 范围菜单只列这一题真有几版的组：在这题上没版的组不占一行 */
const scopeGroups = computed(() => {
  const g = group.value
  if (!g) return []
  return accountGroups
    .map((x) => ({ id: x.id, name: x.name, total: g.versions.filter((v) => groupOf(v.account) === x.id).length }))
    .filter((x) => x.total > 0)
})
const scopeLabelText = computed(() => (
  scopeOne.value && active.value
    ? active.value.account
    : scopeGroupId.value ? groupName(scopeGroupId.value) : '全部账号'
))
/** 落在当前范围里的那几版：分组按号所在组筛，'one' 只当前这一版 */
function versionsInScope(g: TopicGroup): TopicVersion[] {
  if (scopeOne.value && active.value) return [active.value]
  const gid = scopeGroupId.value
  if (gid) return g.versions.filter((v) => groupOf(v.account) === gid)
  return g.versions
}
const pushDate = computed(() => (pushWhen.value === 'later' ? publishDate.value || TODAY : TODAY))
const pushScopeHint = () => {
  const who = scopeOne.value ? `「${active.value!.account}」` : scopeGroupId.value ? `「${groupName(scopeGroupId.value)}」` : '全部账号'
  const what = scopeOne.value && pushMode.value !== 'draft' ? PUBLISH_MODE_LABEL[pushMode.value] : '存草稿'
  return `${who} · ${what} · ${pushWhen.value === 'later' ? `排到 ${pushDate.value}` : '不排期'}`
}
/** 发布台底部那颗的字：动作名是平台后台的叫法，后面缀上这次的例外（哪个组、只推哪个账号、排到哪天）。
 *  不报「几版」：分母跟着平台增减，一键推的是全部能推的，报数只让人多做一次减法 */
const saveLabelTail = computed(() => {
  const parts: string[] = []
  if (pushScope.value !== 'all') parts.push(scopeLabelText.value)
  if (pushWhen.value === 'later') parts.push(`排到 ${pushDate.value.slice(5).replace('-', '/')}`)
  return parts.join(' · ')
})
function pushByScope(g: TopicGroup) {
  if (scopeOne.value) return pushOne(active.value!)
  return pushAll(g)
}
// 换到推不动的那一版时不带着旧范围走：回到整组，别悄悄沿用
watch(active, (v) => { if (pushScope.value === 'one' && (!v || !canPush(v))) pushScope.value = 'all' })

/* ---- 逐条发布方式覆盖：只推当前这一版时，可以挑一档不同于账号默认的 ----
 * 默认照账号的默认发布方式（账号页设的那个）；换版、换范围就重新认一次。
 * 分组/全部账号推送一律先存草稿（各账号的默认在它自己的发布那一步生效），所以这一档选择只给单版。
 * 平台不支持的那几档置灰（能力表与账号页同一份 publishModesOf）。 */
const pushMode = ref<PublishMode>('draft')
const activeModes = computed(() => publishModesOf(active.value?.platform || ''))
const pushModeOptions = computed(() => PUBLISH_MODES.map((m) => ({ mode: m, label: PUBLISH_MODE_LABEL[m], enabled: activeModes.value.includes(m) })))
watch([active, pushScope], () => {
  pushMode.value = scopeOne.value && active.value ? publishModeOf(accountById(active.value.account)) : 'draft'
}, { immediate: true })
/** 主按钮的字：单版选了直接发布/定时发布就说「保存并发布」，否则就是保存到草稿箱 */
const pushActionLabel = computed(() => {
  if (scopeOne.value && pushMode.value === 'publish') return '保存并发布'
  if (scopeOne.value && pushMode.value === 'schedule') return '保存并定时发布'
  return PUSH_LABEL
})

/* ==================== 逐版「能不能推」：脚本在不在本机 + 登录证据 ====================
 * 判据只有一份，在 data/store 的 loginVerdict：页面上的字与起串前的预检必须同进同退。
 * 登录态不单独开浏览器去探：publish-check 每晚能读到鉴权列表，即已登录的证据（一次五开后台本身就是风控面）。
 * 界面只取 action 那三个字组：后台那句「登录态掉了」和「去工作台重新扫码」都不上版面——
 * 差什么由图标说，怎么补由按钮说。 */
function loginChipOf(account: string): { level: LoginVerdict['level']; action: string } {
  if (!hasPushBridge(account)) {
    return { level: 'blocked', action: isRemote.value ? '要在客户端推' : '要人工发' }
  }
  const v = loginVerdict(account)
  return { level: v.level, action: v.level === 'blocked' ? '要授权' : '可存草稿' }
}

/** 这个账号的登录证据不支持存草稿。本机压根没有推送桥的号不算在这里——
 *  那种号不走这条链，五个页签全挂红点等于没说。
 *  页签上不写字：一排挂五句「登录掉了」是把后台状态抄进界面，既不是这一步的动作，也不是只有这里能看到的读数。 */
const authBlocked = (v: TopicVersion) => hasPushBridge(v.account) && loginVerdict(v.account).level === 'blocked'
const authDown = (v: TopicVersion) => !!v.item && isWritten(v) && authBlocked(v)

/** 待推且有明确证据推不动的版：掉线、没扫码、本机没脚本。
 *  「没测出来」（浏览器被接管、正忙、超时）不算在这里——那种读数挡不住一个好号，2026-10-24 快手实测。
 *  传进来的是当前范围（整题 / 某个分组 / 只这一版）里的那几版。 */
const blockedPush = (vs: TopicVersion[]) =>
  vs.filter((v) => canPush(v) && !isPushed(v) && loginChipOf(v.account).level === 'blocked')

/* ==================== 存草稿：整串交给服务端队列（/__push），页面只渲染进度 ====================
 * 队列活在服务端：刷新、切页、关窗都不会把剩下的版本丢在半路（一次仍只推一版，共用浏览器与参数文件）。 */
const { confirm } = useConfirm()
/** 刷新会冲掉内存状态，推送结果用 sessionStorage 递到刷新后的横幅。
 *  读时不清 key：队列收尾的 gen:data 会再触发一次 SSE 整页刷新，清了就等于横幅闪一下自己没了。 */
const pushResult = ref<{ ok: boolean; text: string; detail?: string } | null>(
  JSON.parse(sessionStorage.getItem('mh-push-result') || 'null'),
)
function dismissPushResult() {
  pushResult.value = null
  sessionStorage.removeItem('mh-push-result')
}
/** 只有砸了的那一笔才留一行红字；成功的那句靠界面自己变样子说 */
const pushFail = computed(() => (pushResult.value && !pushResult.value.ok ? pushResult.value : null))

/* 队列的界面侧模型（PushJob / PushStep）住在 data/store，与「看板」页共用一份 */

const pushJob = ref<PushJob | null>(null)
const pushSteps = computed<PushStep[]>(() => pushJob.value?.steps ?? [])
/** 全部推完但 gen:data 还没重建完：这段时间按钮保持禁用，否则用户会拿旧数据再推一遍 */
const pushWaitingData = ref(false)
const pushingPlatform = computed(() => pushSteps.value.find((s) => s.state === 'running')?.platform || '')
const pushBusy = computed(() => pushWaitingData.value || !!pushJob.value?.running)
/** 队列真在跑的那一段（数据刷新那截不算）：只有它可停 */
const pushRunning = computed(() => !!pushJob.value?.running && !pushWaitingData.value)
const pushSettled = computed(() => pushSteps.value.filter((s) => s.state !== 'queued' && s.state !== 'running').length)
/** 推完一轮后还留着的失败项：底栏读数旁边那颗「重试失败项」只看它，不看正在跑的 */
const pushFailed = computed(() => pushBusy.value ? [] : pushSteps.value.filter((s) => s.state === 'fail' || s.state === 'skipped'))

/** 上一笔生成砸了的那句原因，只摆在它所属的那条作品上：人回来一眼看到，点头才清 */
const genErrorHere = computed(() =>
  !!gen.genError.value && !!gen.errorKey.value && gen.errorKey.value === group.value?.key)

/** 动作条只在有动作可做、或有话要说时钉住：全发完了还留一条空杠就是噪音 */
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
/** 跑着的版按墙上时间计秒，已落定的用服务端记的起止 */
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

/* 跑着的两路都要能就地按停（规矩：scripts/run-jobs.mjs——有读数就必须有停止）。
   存草稿是「这一版推完就收手」，绝不掐在平台发布页半路；生成是那一条 Agent 任务收 SIGTERM。 */
const genStopping = ref(false)
watch(() => gen.busy.value, (on) => { if (!on) genStopping.value = false })
async function stopGenJob() {
  if (genStopping.value) return
  const r = await stopRunningJob('gen')
  if (r.ok) genStopping.value = true
  else toast(r.error || '停止请求没送到本地服务')
}
async function stopPushQueue() {
  const r = await stopRunningJob('push')
  if (!r.ok) toast(r.error || '停止请求没送到本地服务')
}

/** 接上服务端正在跑的队列：挂进度、盯住刷新，跑完再落横幅 */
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
    return /* 服务瞬断，下一轮再问 */
  }
  if (!o.job) return
  pushJob.value = { ...o.job }
  if (!o.job.running) {
    stopPushWatch()
    await finishPush(o.job)
  }
}


/** 重试语义各平台不同（2026-09-25 实测），确认弹层里说清会发生什么 */
const REPUSH_HINT: Record<string, string> = {
  抖音: '草稿箱是单槽，会直接覆盖旧草稿',
  小红书: '会新增一条草稿，旧的那条要去平台草稿箱手动删除',
  公众号: '会新增一条贴图草稿，旧的那条要去草稿箱手动删除',
  快手: '没有网页草稿箱，会重新打开发布页把内容再填一遍',
  视频号: '会新增一条草稿，旧的那条要去草稿箱手动删除',
}

/** 已发布也允许重试（改了标题/补了图要覆盖旧草稿）；但「全部推」只推还没进过草稿箱的版本 */
const canPush = (v: TopicVersion) => !!v.item && isWritten(v)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** gen:data 有 1.2s 防抖 + 重建耗时，抢先刷新会读到旧数据——页签还是「待存草稿」，看着就像没推成。
 *  轮询到这些平台的「草稿已保存」真的出现在数据里才刷新。 */
async function waitForDataFresh(checks: PushStep[]) {
  const t0 = Date.now()
  while (Date.now() - t0 < 30_000) {
    try {
      const raw = await (await fetch('generated.json', { cache: 'no-store' })).json()
      if (checks.every((s) => raw.articles?.find((a: any) => a.file === s.file)?.draftPushed?.[s.platform])) return
    } catch { /* 正在重建，下一轮再试 */ }
    await sleep(1500)
  }
}

/** 队列结果写成横幅文字：sessionStorage 留一份，整页刷新后仍看得见刚才跑到哪 */
function showPushResult(job: PushJob) {
  const okList = job.steps.filter((s) => s.state === 'done')
  const badList = job.steps.filter((s) => s.state === 'fail')
  const leftList = job.steps.filter((s) => s.state === 'skipped')
  pushResult.value = {
    ok: !badList.length && !leftList.length,
    // 摘要说人话：几版进箱、哪几个平台要处理；技术原因（TypeError 原文那类）收进 detail 折叠展示
    // 成功这一句五家同一个说法：草稿箱计数那类过程数字只在队列那一行悬浮里，不拼进摘要
    text: badList.length || leftList.length
      ? `已推送 ${okList.length} 个 · ${badList.length + leftList.length} 个待处理`
        + (badList.length ? `：${badList.map((s) => s.platform).join('、')}` : '')
        + (job.stopped ? `。人按了停止，后面 ${leftList.length} 版没推` : '')
        + (job.aborted ? '。连错两次已中止，剩下的在下面接着推' : '')
        + (!job.aborted && okList.length ? `（${okList.map((s) => s.platform).join('、')} 已推送）` : '')
      : `已推送：${okList.map((s) => s.platform).join('、')}。`,
    detail: badList.length ? badList.map((s) => `${s.platform}：${s.error}`).join('\n') : undefined,
  }
  sessionStorage.setItem('mh-push-result', JSON.stringify(pushResult.value))
}

/** 队列跑完：有版本进箱才等界面数据重建到位后整页刷新（hash 记着作品 key，回来仍停在这条）；
 *  一版都没进箱时不刷——失败原因、脚本日志、「重试这一版」都留在原地的进度卡上 */
async function finishPush(job: PushJob) {
  showPushResult(job)
  setHoldAutoRefresh(false)
  const okList = job.steps.filter((s) => s.state === 'done')
  if (!okList.length) return
  pushWaitingData.value = true
  await waitForDataFresh(okList)
  location.reload()
}

/** 起一串推送：交排给服务端，界面从这一刻起只是渲染它的进度 */
async function startPush(items: { rel: string; platform: string }[]) {
  const o = await postJson('/__push', { items, date: pushDate.value })
    .catch(() => ({ ok: false, error: '生成失败，请稍后重试' }))
  // busy 时服务端会把正在跑的队列原样带回来：就地接上，不另起一串
  if (o.job?.running) return adoptPush(o.job)
  if (!o.ok) return toast(o.error || '启动推送失败')
  // 头一版在起手上就失败（缺脚本 / 正文为空）：队列已经收工，亮在页面上即可，不必刷页
  pushJob.value = o.job
  showPushResult(o.job)
}

const goAccountsPage = () => { location.hash = '#/accounts' }

/** 推不动的版点下去不空跑两分钟：只说差哪一步，确认就跳到能补那一屏的地方 */
async function goAuth(account: string, action: string) {
  const toAuth = action === '要授权'
  const ok = await confirm({
    title: `「${account}」现在推不动`,
    message: `${action}。`,
    confirmText: toAuth ? '去授权' : '知道了',
    cancelText: '先不推',
  })
  if (ok && toAuth) goAccountsPage()
}

async function pushOne(v: TopicVersion) {
  if (!v.item || !canPush(v) || pushBusy.value) return
  if (topicForm.value !== 'video' && v.item.article.card && !v.item.article.card.urls.length) return toast('图卡还没生成，先生成再推')
  const chip = loginChipOf(v.account)
  if (chip.level === 'blocked') return goAuth(v.account, chip.action)
  if (v.item.article.draftPushed[v.account]) {
    const ok = await confirm({
      title: `重新保存「${v.account}」`,
      message: REPUSH_HINT[v.platform] || '旧草稿需人工清理',
      confirmText: '重新推送',
    })
    if (!ok) return
  }
  // 逐条覆盖：这一版选了直接发布/定时发布，存草稿收工后接着开就地发布弹层（仍由人点头）。
  // 意图递过整页刷新；平台不支持那一档就回落存草稿，不写意图。其余情况清掉旧意图，免得误开。
  if (scopeOne.value && !isRemote && pushMode.value !== 'draft' && publishModesOf(v.platform).includes(pushMode.value)) {
    sessionStorage.setItem(PRESS_INTENT_KEY, JSON.stringify({ account: v.account, how: pushMode.value }))
  } else {
    sessionStorage.removeItem(PRESS_INTENT_KEY)
  }
  // 存草稿的目标是账号 id（不是平台）：同平台多号时「抖音」与「抖音-二号」各推各的号
  await startPush([{ rel: `content/${v.item.article.file}`, platform: v.account }])
}

/** 只重试失败的那一版：稿可能已被这一串排进 /已排期/，用 step 记的当前路径交回队列 */
async function retryStep(s: PushStep) {
  if (pushBusy.value) return
  await startPush([{ rel: s.file ? `content/${s.file}` : s.rel, platform: s.platform }])
}

/** 把这串里没推成的接着推完：主动作那颗就是它（范围里没进过草稿箱的版本一次交回队列），
 *  这里只负责把「重试」与「去授权」分清楚。
 *  号已经登着就重新给「重试」，不许再把人往授权页送第三趟。 */
const stepNeedsAuth = (s: PushStep) => isAccountDeadCode(s.code) && loginVerdict(s.platform).level === 'blocked'

/** 批量存草稿开分组选择弹层：勾哪几个组就推哪几个组，只推勾选组里能推的版。
 *  推不动 / 已存草稿 / 还没写稿的号在弹层里带着状态摆出来，不参与勾选也不进队列——
 *  撞一次推不动的号要两分钟，还可能把整串带进「连错两版中止」。 */
async function pushAll(g: TopicGroup) {
  if (pushBusy.value) return
  if (missingCards(g).length) return toast('还有图卡没生成，先补齐再推')
  const groups: PushDraftGroup[] = accountGroups
    .map((x) => ({
      id: x.id,
      name: x.name,
      targets: g.versions
        .filter((v) => groupOf(v.account) === x.id)
        .map((v) => {
          const state: PushDraftTarget['state'] = !canPush(v) ? 'unwritten'
            : isPushed(v) ? 'pushed'
              : loginChipOf(v.account).level === 'blocked' ? 'blocked' : 'todo'
          return {
            account: v.account,
            label: accountLabel(v.account),
            platform: v.platform,
            state,
            note: state === 'pushed' ? '已存草稿'
              : state === 'blocked' ? loginChipOf(v.account).action
                : state === 'unwritten' ? '还没写稿' : undefined,
          }
        }),
    }))
    .filter((x) => x.targets.length)
  const all = groups.flatMap((x) => x.targets)
  if (!all.some((t) => t.state === 'todo')) {
    const bad = all.filter((t) => t.state === 'blocked')
    if (!bad.length) return
    const ok = await confirm({
      title: '这几个账号推不动',
      message: bad.map((t) => `${t.label}：${t.note}`).join('\n'),
      confirmText: '去授权',
      cancelText: '先不推',
    })
    if (ok) goAccountsPage()
    return
  }
  // 按当前范围预选；范围里一版能推的都没有就回落勾上所有有货的组，别开出一屏空勾
  const preset = scopeGroupId.value ? [scopeGroupId.value] : groups.map((x) => x.id)
  const initial = preset.some((id) => groups.find((x) => x.id === id)?.targets.some((t) => t.state === 'todo'))
    ? preset
    : groups.filter((x) => x.targets.some((t) => t.state === 'todo')).map((x) => x.id)
  pushDraft.value = { groups, initial }
}

/** 弹层勾了什么这一趟就推什么：交排时按事实再筛一遍（弹层开着时状态可能已变），只把能推的版交队列 */
async function confirmPushDraft(accounts: string[]) {
  const g = group.value
  pushDraft.value = null
  if (!g) return
  const vs = g.versions.filter((v): v is TopicVersion & { item: TopicItem } =>
    accounts.includes(v.account) && canPush(v) && !isPushed(v))
  if (!vs.length) return
  await startPush(vs.map((v) => ({ rel: `content/${v.item.article.file}`, platform: v.account })))
}

// 刷新或切回这一页时，服务端那串还在跑就接上进度；刚跑完且有失败版也接回来——失败原因与日志只活在这一串里。
// 用 store 模块级那次共享探查（pushJobProbe）：SSE 刷新挂起也是按它的结论放的，两边必须同一个答案——
// 各探各的会在毫秒级错位里一个说在跑一个说跑完，把挂起位卡死。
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
  <!-- ==================== 详情：一条作品 = 一个创作台 ====================
       版面照 Buffer 的 composer 走：左=渠道（各版 / 登录态），中=正文，右=真图预览，底=队列与主动作。
       以前是一串卡片自上而下排（创作段、页签、预览、正文、动作条），一屏里五块白底互相不说话；
       现在收成一个外壳三栏，选中哪一版，中栏与右栏一起跟着换。 -->
  <div v-if="group" class="flex flex-col gap-3">
    <!-- ==================== 页顶：一条吸顶头说「发到哪几个账号 / 能做什么」 ====================
         主流发布页（蚁小二、Buffer、小红书后台）都不在这一行摊内容标题——作品标题就是下面「标题」字段里那句话，
         摆两遍会让人盯错地方。渠道页签从卡片头顶升到这一行当页眉，走到哪一步交给页底那条轨。 -->
    <header class="station-toolbar !gap-0 pb-0">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line pb-0">
        <button class="btn-ghost shrink-0 !px-1.5 !py-1" aria-label="回创作台列表" title="回创作台列表" @click="backToList">
          <IconArrowLeft :size="15" class="shrink-0" /> 创作台
        </button>

        <!-- 渠道页签：一排切版本，图标和账号名横着排（平台后台的发布页就是这个位置），
             选中态只加一条下划线、图标不变粗。logo 右下那颗点报这一版发布状态（与卡面同一把尺），
             走到哪一步页底那条轨说，号掉线了再在这里挂一个红标。 -->
        <div class="flex min-w-0 flex-1 items-end gap-x-4">
          <div class="flex min-w-0 flex-1 items-end gap-x-4 overflow-x-auto">
            <button v-for="vv in group.versions" :key="vv.account" :data-chan="vv.account"
              class="relative flex shrink-0 items-center gap-1.5 whitespace-nowrap pb-2.5 pt-2 text-sm transition-colors"
              :class="vv.account === active?.account ? 'font-semibold text-ink' : 'text-ink-2 hover:text-ink'"
              :title="authDown(vv) ? `${vv.account}：登录掉了，要重新授权` : vv.account"
              @click="wanted = vv.account">
              <IconLoaderCircle v-if="pushingPlatform === vv.account" :size="15" class="shrink-0 animate-spin" />
              <PlatformStatus v-else :platform="vv.platform" :account="vv.account" :state="versionState(vv)" :size="15" />
              <span>{{ vv.account }}</span>
              <IconCircleAlert v-if="authDown(vv)" :size="13" class="shrink-0 text-red-600" />
              <span class="absolute inset-x-0 -bottom-px h-[3px] rounded-full transition-opacity"
                :class="vv.account === active?.account ? 'bg-accent' : 'opacity-0'" aria-hidden="true" />
            </button>
          </div>
          <!-- 添加账号：这条作品还没建版的号才出现；菜单挂在滚动条外面，不会被页签的横向滚动裁掉 -->
          <div v-if="addableAccounts.length" class="relative shrink-0 self-center">
            <button class="btn-ghost !px-1.5 !py-1" aria-label="添加账号" title="添加账号"
              @click="addAccountOpen = !addAccountOpen">
              <IconPlus :size="15" class="shrink-0" />
            </button>
            <template v-if="addAccountOpen">
              <div class="fixed inset-0 z-20" @click="addAccountOpen = false" />
              <div class="absolute right-0 top-full z-30 mt-1 flex w-44 flex-col gap-1 rounded-lg border border-line bg-surface p-1.5 shadow-neo">
                <button v-for="a in addableAccounts" :key="a.id" class="btn-ghost !justify-start"
                  @click="addAccountOpen = false; addVersion(group, a.id)">
                  <PlatformLogo :platform="a.platform" :size="13" /> {{ accountLabel(a.id) }}
                </button>
              </div>
            </template>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1.5">
          <button v-if="topicCard || item" class="btn shrink-0 !px-2 !py-1" aria-label="参考资料" title="参考资料"
            @click="basisOpen = true">
            <IconScrollText :size="15" class="shrink-0" />
          </button>
          <button v-if="deck" class="btn shrink-0 !px-2 !py-1" aria-label="导出图片" title="导出图片" @click="exportOpen = true">
            <IconDownload :size="15" class="shrink-0" />
          </button>
          <a v-if="topicCard?.sourceUrl" :href="topicCard.sourceUrl" target="_blank" rel="noopener"
            class="btn-ghost shrink-0 !px-2" aria-label="看原文" title="看原文">
            <IconExternalLink :size="15" class="shrink-0" />
          </a>
          <div class="relative shrink-0">
            <button class="btn !px-2 !py-1" aria-label="更多操作" title="更多操作" @click="menuOpen = !menuOpen">
              <IconMoreHorizontal :size="15" class="shrink-0" />
            </button>
            <template v-if="menuOpen">
              <div class="fixed inset-0 z-20" @click="menuOpen = false" />
              <div class="absolute right-0 top-full z-30 mt-1 flex w-44 flex-col gap-1 rounded-lg border border-line bg-surface p-1.5 shadow-neo">
                <!-- 复制提示词是给外部 Agent 用的备用获取方式：内置生成能用时不该占正文区两颗按钮 -->
                <button v-if="topicCard && group" class="btn-ghost !justify-start"
                  @click="copyText(topicForm === 'video' ? videoPrompt(topicCard, group) : writePrompt(topicCard, group), '创作提示词'); menuOpen = false">
                  <IconCopy :size="13" class="shrink-0" /> 复制写稿提示词
                </button>
                <button v-if="topicCard && !topicCard.analysis" class="btn-ghost !justify-start"
                  @click="copyText(teardownPrompt(topicCard), '拆解提示词'); menuOpen = false">
                  <IconCopy :size="13" class="shrink-0" /> 复制拆解提示词
                </button>
                <button v-if="group && group.versions.some((v) => v.item)"
                  class="btn-ghost !justify-start !text-red-700"
                  @click="menuOpen = false; deleteWholeDraft()">
                  <IconTrash2 :size="13" class="shrink-0" /> 删除整份草稿
                </button>
              </div>
            </template>
          </div>
        </div>
      </div>
    </header>

    <!-- ==================== 发布台：左=这个平台自己的发布表单，右=发出去在平台里长什么样 ====================
         页签升到页眉那一行了，这里只剩字段本体；
         字段按 src/lib/platformForm.ts 那张表摆——各平台自己的顺序、自己的叫法、自己的字数上限。 -->
    <div ref="createEl" class="grid grid-cols-1 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_312px]">
      <section class="card flex min-w-0 flex-col overflow-hidden !p-0">

        <div class="flex min-w-0 flex-1 flex-col">
          <!-- 这一版还没建出来 -->
          <div v-if="active && !active.item" class="flex flex-col items-start gap-3 p-6">
            <h2 class="text-[15px] font-semibold">「{{ active.account }}」还没有内容</h2>
            <p class="text-sm leading-6 text-ink-3">{{ group.title }}</p>
            <button class="btn btn-primary !px-4" @click="addVersion(group, active.account)">
              <IconPlus :size="15" class="shrink-0" /> 新建
            </button>
          </div>

          <!-- 空版式：正文还没写 -->
          <div v-else-if="item && item.kind === 'draft'" class="p-6">
            <h2 class="mb-2 text-[15px] font-semibold">{{ group.title }}</h2>
            <div class="mb-2 flex flex-wrap gap-2">
              <span class="chip status-not-start">草稿</span>
              <span class="chip">{{ active!.platform }}</span>
              <span v-if="item.article.source" class="chip">来自 {{ item.article.source }}</span>
            </div>
            <p class="text-sm leading-6 text-ink-2">正文还没写。</p>
          </div>

          <!-- 成稿：这一版就是那个平台自己的发布页——字段按 src/lib/platformForm.ts 摆，
               顺序、叫法、字数上限都跟后台一致；标题和正文一直能改，后台的发布页从不分「看稿 / 编辑」。 -->
          <div v-else-if="item" class="flex min-w-0 flex-col">
            <div class="max-w-[54rem] px-5 pb-5 pt-4">
              <section v-for="b in shownBlocks" :key="b.key" :data-block="b.key" class="mb-5 last:mb-0">
                <div class="mb-1.5 flex items-baseline justify-between gap-3">
                  <h3 class="text-sm font-medium">{{ b.label }}</h3>
                  <span v-if="b.key === 'title'" class="text-sm tabular-nums" :class="titleOverBy ? 'text-red-600' : 'text-ink-3'">
                    {{ titleNow.length }}<template v-if="b.max">/{{ b.max }}</template> 字<template v-if="titleOverBy"> · 超 {{ titleOverBy }} 字</template>
                  </span>
                  <span v-else-if="b.key === 'body'" class="text-sm tabular-nums" :class="copyOverBy ? 'text-red-600' : 'text-ink-3'">
                    {{ editCopy.length }}<template v-if="b.max">/{{ b.max }}</template> 字<template v-if="copyOverBy"> · 超 {{ copyOverBy }} 字</template>
                  </span>
                  <span v-else-if="b.key === 'images' && pageCount && b.max" class="text-sm tabular-nums text-ink-3">{{ pageCount }}/{{ b.max }}</span>
                  <span v-else-if="b.key === 'images' && pageCount" class="text-sm tabular-nums text-ink-3">{{ pageCount }} 张</span>
                  <span v-else-if="b.key === 'tags' && tagOverBy" class="text-sm tabular-nums text-red-600">
                    {{ tagList.length }}/{{ b.max }} · 超 {{ tagOverBy }} 个
                  </span>
                </div>

                <AssetPreview v-if="b.key === 'images'" :article="item.article" bare />

                <input v-else-if="b.key === 'title'" v-model="editTitle"
                  class="input w-full !px-3 !py-2 text-[18px] font-semibold leading-7 tracking-tight" :disabled="editSaving"
                  :placeholder="'写' + b.label" @blur="saveOnBlur" />

                <template v-else-if="b.key === 'body'">
                  <textarea v-model="editCopy" rows="12" class="input w-full resize-y !px-3 !py-2.5 text-[15px] leading-7"
                    :disabled="editSaving" :placeholder="'一行一句写下要发出去的' + b.label" @blur="saveOnBlur" />
                  <p v-if="editError" class="mt-1.5 text-sm leading-5 text-red-700">{{ editError }}</p>
                  <p v-else-if="editSaving" class="mt-1.5 text-sm leading-5 text-ink-3">正在保存…</p>
                  <p v-if="copyHasLink" class="mt-1.5 text-sm leading-5 text-amber-700">{{ active?.platform }} 的文字里带外链</p>
                  <!-- 改字这件事跟在字跟前：优化、以及那份不会发出去的完整文案，都收在这排图标里 -->
                  <div class="mt-1.5 flex items-center gap-1">
                    <button class="btn-ghost !px-2 !py-1" :class="refineOpen && 'is-selected'"
                      :aria-label="refineOpen ? '收起优化' : 'AI 优化'"
                      :title="refineOpen ? '收起优化' : '优化这几段'" @click="refineToggle">
                      <IconWandSparkles :size="15" class="shrink-0" />
                    </button>
                    <button v-if="mother || item.article.caption" class="btn-ghost !px-2 !py-1"
                      :aria-label="showMother ? '收起完整文案' : '查看完整文案'"
                      :title="showMother ? '收起完整文案' : '完整文案'" @click="showMother = !showMother">
                      <IconChevronDown :size="15" class="shrink-0 transition-transform" :class="showMother && '-rotate-180'" />
                    </button>
                  </div>
                  <div v-if="showMother && (mother || item.article.caption)"
                    class="mt-2 flex flex-col gap-2 rounded-lg border border-line bg-surface-2/50 p-3">
                    <RichText v-if="mother" :text="mother.text" class="text-sm text-ink-2" />
                    <p v-if="item.article.caption" class="text-sm leading-6 text-ink-2">{{ item.article.caption }}</p>
                  </div>
                </template>

                <!-- 话题：脚本把它拼在文案尾巴上进平台，这里只回读这一版带了哪几个。
                     超出这个平台上限的那几个划掉——存草稿脚本按同一张表裁，两边说的是一回事。 -->
                <div v-else-if="b.key === 'tags'" class="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface-2/50 px-3 py-2.5">
                  <span v-for="(t, i) in tagList" :key="t" class="chip"
                    :class="b.max && i >= b.max ? 'opacity-45 line-through' : '!bg-accent-soft !text-accent'">{{ t }}</span>
                  <p v-if="!tagList.length" class="text-sm leading-5 text-ink-3">没带话题。</p>
                </div>

                <div v-else-if="b.key === 'music'" class="flex items-center gap-2 rounded-lg border border-line bg-surface-2/50 px-3 py-2.5 text-sm">
                  <IconMusic :size="15" class="shrink-0 text-ink-3" />
                  <span v-if="item.article.music">{{ item.article.music }}</span>
                  <span v-else class="text-ink-3">没配乐</span>
                </div>

                <div v-else-if="b.key === 'weapp'" class="flex items-center gap-2 rounded-lg border border-line bg-surface-2/50 px-3 py-2.5 text-sm">
                  <IconLink :size="15" class="shrink-0 text-ink-3" />
                  <span v-if="landingUrl" class="break-all">{{ landingUrl }}</span>
                  <span v-else class="text-ink-3">不挂小程序</span>
                </div>

                <pre v-else-if="b.key === 'firstComment'"
                  class="whitespace-pre-wrap rounded-lg border border-line bg-surface-2/50 px-3 py-2.5 font-sans text-sm leading-6">{{ item.article.firstComment }}</pre>
              </section>
            </div>
          </div>

          <!-- 优化面板：一句意见 → 逐段新文字（词级标出动了哪）→ 勾选采纳才保存 -->
          <div v-if="refineOpen" class="border-t border-line bg-surface-2/40 px-5 py-2.5">
            <div class="flex items-start gap-2">
              <textarea v-model="refineText" rows="2" class="input min-w-0 flex-1 !py-2 leading-6"
                placeholder="说哪里不满意"
                @keydown.meta.enter.prevent="refineAsk" />
              <button class="btn shrink-0 !px-3 !py-2" :disabled="refineBusy || !refineText.trim()"
                title="改写" @click="refineAsk">
                <IconLoaderCircle v-if="refineBusy" :size="13" class="animate-spin" />
                <IconSparkles v-else :size="13" class="shrink-0" />
                {{ refineBusy ? '正在改写…' : '改写' }}
              </button>
            </div>
            <p v-if="refineError" class="mt-2 text-sm font-medium leading-5 text-red-700">{{ refineError }}</p>
            <template v-if="refineEdits.length">
              <p class="mt-2.5 text-sm font-medium text-ink-2">
                {{ refineNote ? refineNote + ' ｜' : '' }}改写了 {{ refineEdits.length }} 段，勾选要保留的
              </p>
              <ul class="mt-2 flex max-h-[40vh] flex-col gap-2 overflow-y-auto">
                <li v-for="(e, i) in refineEdits" :key="i"
                  class="rounded-lg border border-line bg-surface p-2" :class="e.keep ? '!border-line-strong' : 'opacity-50'">
                  <label class="flex cursor-pointer items-center gap-2 text-sm font-medium">
                    <input v-model="e.keep" type="checkbox" class="h-3.5 w-3.5 shrink-0 accent-accent" />
                    <span class="chip !px-1.5 !py-0">{{ e.label }}</span>
                    <span>{{ e.where }}</span>
                    <span class="ml-auto text-ink-2">动了 {{ e.ratio }}%</span>
                  </label>
                  <p class="mt-1.5 max-h-[180px] overflow-y-auto whitespace-pre-wrap break-words px-1.5 py-1 text-sm leading-6">
                    <span v-for="(seg, j) in e.segs" :key="j"
                      :class="seg.t === 'del' ? 'bg-red-50 text-red-700 line-through'
                        : seg.t === 'ins' ? 'bg-green-50 px-0.5 text-green-700' : 'text-ink-2'">{{ seg.s }}</span>
                  </p>
                  <p v-if="e.why" class="mt-1 text-sm leading-4 text-ink-2">理由：{{ e.why }}</p>
                </li>
              </ul>
              <div class="mt-2">
                <button class="btn !px-3 !py-1.5" :disabled="refineBusy || !refineEdits.some((e) => e.keep)"
                  title="保存并更新图片" @click="refineApply">
                  <IconRotateCw v-if="refineBusy" :size="13" class="animate-spin" />
                  保存修改
                </button>
              </div>
            </template>
          </div>
        </div>

        </section>

        <!-- ---------- 右：发出去在平台里长什么样（手机壳 / 图文消息卡，跟着这一版的渠道换） ---------- -->
        <aside class="card relative flex min-w-0 flex-col overflow-hidden !p-0 md:col-span-2 xl:col-span-1">
          <!-- 草稿箱里真正会填进哪几个字：预览归这一栏，不占页底动作条 -->
          <button v-if="!isRemote && active && item" class="btn-ghost absolute right-2 top-2 z-10 !px-1.5 !py-1"
            aria-label="查看草稿箱内容" title="查看草稿箱内容" @click="previewAccount = active.account">
            <IconEye :size="13" class="shrink-0" />
          </button>
          <div class="min-w-0 flex-1 p-2.5">
            <PlatformPreview v-if="item && active" :article="item.article" :platform="active.platform"
              :account="active.account" :format="topicForm" />
            <p v-else class="px-1 py-6 text-sm leading-6 text-ink-3">还没有内容可预览。</p>
          </div>
        </aside>
    </div>

    <!-- 视频这条线的创作区：稿子、配音、画面、小样、成片全在这屏点完 -->
    <FilmWorkbench v-if="topicForm === 'video' && topicCard && filmSlug" :key="filmSlug"
      :slug="filmSlug" :topic="filmTopic" :title="group?.title" :seed="filmSeed" class="mt-3" />

    <!-- ==================== 页底：队列与主动作 ====================
         队列是这一条作品唯一的状态区：逐版一行，失败的那行就地展开原因与日志。
         主动作永远只有一个（推 / 发），排期收在它左边。 -->
    <div v-if="barLive" class="sticky bottom-0 z-10 -mt-1 border-t border-line bg-canvas pt-2.5">
      <ul v-if="pushSteps.length" class="mb-2 max-h-[30vh] divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface text-sm">
        <li v-for="s in pushSteps" :key="s.platform" class="px-3 py-1.5">
          <div class="flex items-center gap-2">
            <span class="flex w-4 shrink-0 justify-center">
              <IconLoaderCircle v-if="s.state === 'running'" :size="13" class="animate-spin" />
              <IconCircleCheck v-else-if="s.state === 'done'" :size="13" class="text-green-700" />
              <IconCircleX v-else-if="s.state === 'fail'" :size="13" class="text-red-600" />
              <IconCircleAlert v-else :size="13" class="text-ink-3" />
            </span>
            <PlatformLogo :platform="s.platform" :size="14" />
            <span class="w-16 shrink-0 truncate font-medium">{{ s.platform }}</span>
            <span class="min-w-0 flex-1 truncate" :title="s.state === 'done' ? s.detail || '' : ''"
              :class="s.state === 'fail' ? 'text-red-700' : s.state === 'done' ? 'text-green-700' : 'text-ink-2'">
              <template v-if="s.state === 'queued'">
                {{ pushJob?.napUntil && pushJob.napUntil > nowTick ? `歇 ${Math.ceil((pushJob.napUntil - nowTick) / 1000)}s` : '排队中' }}
              </template>
              <template v-else-if="s.state === 'running'">保存中…</template>
              <template v-else-if="s.state === 'done'">{{ s.evidence }}</template>
              <template v-else-if="s.state === 'skipped'">连续失败 2 次，已停止</template>
              <template v-else>{{ s.error }}</template>
            </span>
            <span v-if="s.startedAt" class="shrink-0 text-sm tabular-nums text-ink-3">{{ secsOf(s) }}s</span>
            <!-- 号本身不行时不给「重试」：再重试一次还是撞在两分钟后的同一句报错上。
                 授权页扫完码回来读数就新了，这一行跟着换回「重试」，不让人白跑一趟授权。 -->
            <button v-if="(s.state === 'fail' || s.state === 'skipped') && !pushBusy && stepNeedsAuth(s)"
              class="btn shrink-0 !px-2 !py-0" title="去账号页重新授权"
              @click="goAccountsPage">
              <IconQrCode :size="13" class="shrink-0" /> 去授权
            </button>
            <button v-else-if="(s.state === 'fail' || s.state === 'skipped') && !pushBusy"
              class="btn shrink-0 !px-2 !py-0" :title="`重试「${s.platform}」`"
              @click="retryStep(s)">
              <IconRotateCw :size="13" class="shrink-0" /> 重试
            </button>
          </div>
          <p v-if="s.state === 'fail' && s.action" class="ml-[26px] text-xs leading-5 text-ink-2">{{ s.action }}</p>
          <details v-if="s.state === 'fail' && s.log" class="ml-[26px]">
            <summary class="cursor-pointer text-xs leading-5 text-ink-3">运行日志</summary>
            <pre class="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-surface-2 p-2 text-xs leading-4 text-ink-2">{{ s.log }}</pre>
          </details>
        </li>
      </ul>

      <!-- 上一笔生成砸了：那句原因跟着它所属的那条作品留着，不许只活在右下角那两秒半里 -->
      <div v-if="genErrorHere" class="mb-1 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-1.5 text-sm">
        <IconCircleAlert :size="15" class="mt-0.5 shrink-0 text-red-700" />
        <span class="min-w-0 flex-1 font-medium text-red-800">{{ gen.genError.value }}</span>
        <button class="shrink-0 rounded-md p-0.5 text-red-700 hover:text-red-800" aria-label="知道了" title="知道了"
          @click="gen.dismissError()">
          <IconX :size="15" />
        </button>
      </div>

      <!-- 内置生成跑在这条作品上时，进度得报在这儿 -->
      <div v-if="gen.busy.value" class="flex items-center gap-2 py-0.5 text-sm font-medium">
        <IconLoaderCircle :size="15" class="animate-spin shrink-0" />
        <span class="min-w-0 flex-1 truncate">{{ gen.runningText.value }}进行中{{ gen.progress.value ? '：' + gen.progress.value : '' }}</span>
        <span class="shrink-0 tabular-nums font-medium text-ink-2">
          {{ genStopping ? '已按停，正在收尾' : `已跑 ${mmss(gen.elapsed.value)}${gen.limitMs.value ? ` / 上限 ${Math.round(gen.limitMs.value / 60000)} 分` : ''}` }}
        </span>
        <button
          class="shrink-0 rounded-md p-0.5 text-ink-3 hover:text-ink"
          :class="genStopping && 'cursor-not-allowed opacity-50'"
          :title="genStopping ? '已经在收了' : `停止${gen.runningText.value}`"
          :aria-label="`停止${gen.runningText.value}`"
          @click="stopGenJob"
        >
          <IconSquare :size="13" />
        </button>
      </div>

      <template v-else>
        <!-- 上一笔只有砸了才留一行（刷新后从 sessionStorage 递回来）：保存到草稿箱成功时，
             轨上的点、页签和主动作自己会换样子，不需要再念一遍「已存草稿」。 -->
        <div v-if="pushFail && !pushSteps.length" class="mb-2 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm leading-5">
          <IconCircleAlert :size="15" class="mt-0.5 shrink-0 text-red-600" />
          <div class="min-w-0 flex-1">
            <span class="font-medium text-red-700">{{ pushFail.text }}</span>
            <details v-if="pushFail.detail" class="mt-0.5">
              <summary class="cursor-pointer text-xs text-ink-3">技术细节</summary>
              <pre class="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-surface-2 p-2 text-xs leading-4 text-ink-2">{{ pushFail.detail }}</pre>
            </details>
          </div>
          <button class="shrink-0 rounded-md p-0.5 text-ink-3 hover:text-ink" aria-label="知道了" title="知道了" @click="dismissPushResult()"><IconX :size="15" /></button>
        </div>

        <!-- 一条动作栏：右边只有一颗主动作。
             主动作只看「这一版下一件要干的事」，永远点得动——差哪一步由它自己说，不摆灰按钮让人猜。 -->
        <div class="flex flex-wrap items-center gap-2 pb-1">
          <!-- 进度轨钉在这里：一条线回答「这一步走完没有」，跟右边的主动作是同一句话 -->
          <div class="flex flex-wrap items-center gap-y-1.5 text-sm text-ink-2">
            <template v-for="(seg, i) in pipeSegs" :key="seg.label">
              <span class="flex items-center gap-1.5" :class="seg.current && 'font-medium text-accent'"
                :title="seg.skip ? '这一题不出配图' : seg.done ? '已完成' : '还没到'">
                <i class="block h-1.5 w-1.5 shrink-0 rounded-full"
                  :class="seg.skip ? 'bg-tone-idle'
                    : seg.done ? 'bg-tone-published'
                      : seg.current ? 'bg-accent ring-2 ring-accent/20' : 'bg-line-strong'" />
                {{ seg.label }}
              </span>
              <span v-if="i < pipeSegs.length - 1" class="mx-1.5 h-px w-6 shrink-0"
                :class="seg.done ? 'bg-tone-published/45' : 'bg-line'" aria-hidden="true" />
            </template>
          </div>

          <!-- 存草稿与发布要本机浏览器：网页版这台机器上没有你的浏览器，整组动作收在客户端提示里 -->
          <ClientOnly v-if="isRemote" what="存草稿与发布" class="ml-auto" />
          <div v-else-if="barAction !== 'none' && active && item" class="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
            <!-- 这一版还没成稿：图文写完顺手渲图卡，视频写完交给下面的视频编辑器出片 -->
            <template v-if="barAction === 'create' && topicCard && group">
              <button class="btn btn-primary !px-3.5 !py-1.5" :disabled="gen.busy.value"
                :title="topicForm === 'video' ? '一次写完各版文案与标题' : '一次写完并生成图片'"
                @click="startCreate(topicForm === 'video' ? videoPrompt(topicCard, group) : writePrompt(topicCard, group))">
                <IconLoaderCircle v-if="gen.runningKind.value === 'create'" :size="15" class="animate-spin" />
                <IconSparkles v-else :size="15" class="shrink-0" />
                {{ gen.runningKind.value === 'create' ? '正在写…' : topicForm === 'video' ? '写视频稿' : '写图文稿' }}
              </button>
            </template>

            <!-- 图卡没渲：把人送到渲染位跟前。出图逐页要跑，不在这儿一键替人决定 -->
            <template v-else-if="barAction === 'cards'">
              <button class="btn btn-primary !px-3.5 !py-1.5" :title="`「${active.account}」的图片还没生成`" @click="gotoCards">
                <IconImages :size="15" class="shrink-0" /> 生成图片
              </button>
            </template>

            <!-- 还没存草稿：主动作就是把这一版（或整组）送进去，范围与时间收在它的 ⌄ 里 -->
            <template v-else-if="barAction === 'push'">
              <div class="relative flex shrink-0">
                <button class="btn btn-primary !py-1.5 !pl-3.5 !pr-1.5 rounded-r-none" :disabled="pushBusy"
                  :title="pushFailed.length ? '有账号没保存到草稿箱'
                    : blockedPush(versionsInScope(group)).length === todoPush(versionsInScope(group)).length ? '有账号推不动'
                      : '按平台排期并保存到草稿箱'"
                  @click="pushByScope(group)">
                  <IconLoaderCircle v-if="pushBusy" :size="15" class="animate-spin" />
                  <IconRotateCw v-else-if="pushFailed.length" :size="15" />
                  <IconSend v-else :size="15" />
                  {{ pushBusy
                    ? (pushWaitingData ? '已存草稿，正在刷新数据…' : `正在保存 ${pushSettled}/${pushSteps.length}${pushingPlatform ? `（${pushingPlatform}）` : ''}…`)
                    : pushFailed.length ? `${pushActionLabel} · 重试` : `${pushActionLabel}${saveLabelTail ? ` · ${saveLabelTail}` : ''}` }}
                  <IconChevronDown :size="13" class="ml-1 shrink-0 opacity-70" />
                </button>
                <!-- 跑着的时候这一格换成停止（范围菜单在跑动中改没有意义），停法是「这一版推完就收手」 -->
                <button v-if="pushRunning" class="btn !px-1.5 !py-1.5 rounded-l-none border-l border-line"
                  aria-label="停止保存" title="停止保存" @click="stopPushQueue">
                  <IconSquare :size="15" class="shrink-0" />
                </button>
                <button v-else class="btn !px-1.5 !py-1.5 rounded-l-none border-l border-line" aria-label="选择账号与发布时间"
                  title="选择账号与发布时间" @click="pushMenu = !pushMenu">
                  <span class="sr-only">选择账号与发布时间</span>
                </button>
                <template v-if="pushMenu">
                  <div class="fixed inset-0 z-20" @click="pushMenu = false" />
                  <div class="absolute bottom-full right-0 z-30 mb-1 flex w-64 flex-col gap-0.5 rounded-lg border border-line bg-surface p-1.5 shadow-neo">
                    <p class="px-2 pt-0.5 text-sm leading-5 text-ink-3">选择账号</p>
                    <button class="btn-ghost !justify-start" @click="pushScope = 'all'; pushMenu = false">
                      <IconCheck :size="13" class="shrink-0" :class="pushScope === 'all' ? 'opacity-100' : 'opacity-0'" />
                      全部账号
                    </button>
                    <!-- 一个分组一行：授权页左栏那一列在这里原样搬过来，数字是这一题在这个组里有几版 -->
                    <button v-for="s in scopeGroups" :key="s.id" class="btn-ghost !justify-start"
                      @click="pushScope = `g:${s.id}`; pushMenu = false">
                      <IconCheck :size="13" class="shrink-0" :class="pushScope === `g:${s.id}` ? 'opacity-100' : 'opacity-0'" />
                      {{ s.name }}
                      <span class="ml-auto shrink-0 text-[13px] tabular-nums text-ink-3">{{ s.total }}</span>
                    </button>
                    <button v-if="active && canPush(active)" class="btn-ghost !justify-start"
                      @click="pushScope = 'one'; pushMenu = false">
                      <IconCheck :size="13" class="shrink-0" :class="scopeOne ? 'opacity-100' : 'opacity-0'" />
                      仅「{{ active.account }}」
                    </button>
                    <!-- 发布方式：只推这一版时才给，默认照账号的默认发布方式；平台不支持的那几档置灰 -->
                    <template v-if="scopeOne && !isRemote">
                      <p class="mt-1 px-2 text-sm leading-5 text-ink-3">发布方式</p>
                      <button v-for="o in pushModeOptions" :key="o.mode" class="btn-ghost !justify-start"
                        :disabled="!o.enabled"
                        :title="o.enabled ? '' : `${active?.platform}暂不支持${o.label}`"
                        @click="pushMode = o.mode">
                        <IconCheck :size="13" class="shrink-0" :class="pushMode === o.mode ? 'opacity-100' : 'opacity-0'" />
                        {{ o.label }}
                      </button>
                    </template>
                    <p class="mt-1 px-2 text-sm leading-5 text-ink-3">推送时间</p>
                    <button class="btn-ghost !justify-start" @click="pushWhen = 'now'">
                      <IconCheck :size="13" class="shrink-0" :class="pushWhen === 'now' ? 'opacity-100' : 'opacity-0'" />
                      立即保存
                    </button>
                    <button class="btn-ghost !justify-start" @click="pushWhen = 'later'">
                      <IconCheck :size="13" class="shrink-0" :class="pushWhen === 'later' ? 'opacity-100' : 'opacity-0'" />
                      定时保存
                    </button>
                    <label v-if="pushWhen === 'later'" class="mb-0.5 flex items-center gap-1.5 pl-6 text-sm text-ink-2">
                      排到
                      <input v-model="publishDate" type="date" :min="TODAY" class="input !px-2 !py-1" />
                    </label>
                    <p class="mt-1 border-t border-line px-2 pt-1 text-sm leading-5 text-ink-3">{{ pushScopeHint() }}</p>
                    <button v-if="active && canPush(active)" class="btn-ghost !justify-start"
                      @click="pushMenu = false; pushOne(active)">
                      <IconRotateCw :size="13" class="shrink-0" /> 重新保存「{{ active.account }}」
                    </button>
                  </div>
                </template>
              </div>
            </template>

            <!-- 进了草稿箱才谈发布：这一步按范围起排——选了分组就逐号发完，只当前这一版才要人对着截图点头 -->
            <template v-else-if="barAction === 'publish'">
              <template v-if="scopePressable">
                <button v-if="scopeSchedulable" class="btn !px-3.5 !py-1.5" :disabled="!!press"
                  :title="`为${scopeLabelText}设置定时发布`"
                  @click="startPress(group, 'schedule')">
                  {{ form.actions.schedule }}
                </button>
                <button class="btn btn-primary !px-3.5 !py-1.5" :disabled="!!press"
                  :title="scopeOne ? `核对${active?.account}草稿箱，由它点发布` : `逐个账号发出${scopeLabelText}，认出那一格才点`"
                  @click="startPress(group, 'publish')">
                  {{ form.actions.publish }}
                </button>
              </template>
              <a v-else :href="backendOf(active.account) || undefined" target="_blank" rel="noopener"
                class="btn btn-primary !px-3.5 !py-1.5" :title="`打开${active.account}后台草稿箱`">
                {{ form.actions.publish }}
                <IconExternalLink :size="13" class="shrink-0" />
              </a>
            </template>
          </div>
        </div>
      </template>
    </div>
  </div>

  <!-- ==================== 列表：一卡一条作品（版式照灵感库：吸顶头 + 封面墙 + 触底加载） ==================== -->
  <div v-else class="flex flex-col">
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" placeholder="搜标题、账号、品牌、来源" label="搜索创作中的作品" />
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="flex flex-wrap items-center gap-1">
          <button
            v-for="s in stages"
            :key="s"
            class="seg"
            :class="filter === s ? 'is-selected' : ''"
            :title="s === 'draft' ? '正在写或未全部保存' : s === 'todo' ? '均已存草稿' : '已发布一部分'"
            @click="filter = s"
          >{{ STAGE_TEXT[s] }} <span class="ml-1 font-medium tabular-nums">{{ countOf(s) }}</span></button>
        </div>

        <div class="ml-auto flex flex-wrap items-center gap-2">
          <FilterSelect v-model="fPlatform" placeholder="平台" :options="platformOptions" />
          <FilterSelect v-model="fProduct" placeholder="品牌" :options="productOptions" />
          <FilterSelect v-model="fSchedule" placeholder="排期" :options="scheduleOptions" />
          <button v-if="filterOn" class="btn-ghost !px-2" aria-label="清除筛选" title="清除筛选" @click="clearFilters">
            <IconCircleX :size="15" />
          </button>
        </div>
      </div>
    </div>

    <p v-if="!shown.length && filterOn" class="py-16 text-center text-sm text-ink-2">
      这个组合下没有作品——
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="clearFilters">清掉筛选</button>
      看全部。
    </p>
    <p v-else-if="!shown.length && otherStage" class="py-16 text-center text-sm text-ink-2">
      {{ STAGE_TEXT[filter] }}这一档清空了——
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="jumpToOtherStage">
        {{ otherStageText }}
      </button>。
    </p>
    <p v-else-if="!shown.length" class="py-16 text-center text-sm text-ink-2">
      还没有作品——
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="goFavorites">去我的收藏选一条</button>。
    </p>

    <!-- 封面墙：卡面与 hover 动效都在 NoteCard，这一层只管排布。
         整张卡都能点开（接着做这条），所以不铺操作按钮。 -->
    <CoverWall v-if="shown.length" :items="visible" :item-key="(r) => r.g.key">
      <template #default="{ item: { g, stage } }">
        <NoteCard
          :seed="g.key"
          :heading="g.title"
          :cover-image="coverOf(g)"
          :format="formatOf(g).format"
          :page-count="formatOf(g).pageCount"
          :likes="srcStatsOf(g).likes"
          :video-url="videoOf(g)"
          :title="`接着做这一条：${STAGE_TEXT[stage]}`"
          @click="selectedKey = g.key"
        >
          <template #chip>
            <!-- 阶段不上卡面：这一屏只看得到当前页签那一档，每张卡挂同一个「草稿」等于把页签抄一遍 -->
            <CardChip v-if="missingCards(g).length" tone="warn" label="图片还没生成，存草稿前先补"><IconCircleAlert :size="13" /></CardChip>
          </template>
          <template #foot>
            <!-- 各平台发布状态一眼可见：绿点已发、蓝点已存草稿、灰点没存草稿、压暗无点还没写 -->
            <span class="flex min-w-0 items-center gap-1.5">
              <PlatformStatus v-for="v in g.versions" :key="v.account"
                :platform="v.platform" :account="v.account" :state="versionState(v)" :size="14" on-dark />
            </span>
            <span class="ml-auto shrink-0">{{ g.date || '未排期' }}</span>
          </template>
        </NoteCard>
      </template>
    </CoverWall>

    <!-- 触底哨兵：常驻不消失，滚到这里就再铺一批 -->
    <div ref="sentinelEl" class="flex h-12 items-center justify-center">
      <span v-if="loadingMore" class="flex items-center gap-2 text-sm text-ink-3">
        <IconLoaderCircle :size="15" class="animate-spin" />
        加载中
      </span>
    </div>
  </div>

  <PublishModal v-if="press" v-bind="press" @close="press = null" @published="onPublished" />

  <PushDraftModal v-if="pushDraft" :groups="pushDraft.groups" :initial="pushDraft.initial"
    :date-label="pushWhen === 'later' ? `排到 ${pushDate.slice(5).replace('-', '/')}` : ''"
    @close="pushDraft = null" @confirm="confirmPushDraft" />

  <!-- ==================== 参考资料：脚本与拆解都收进弹层，正文区不留噪音 ==================== -->
  <DetailModal v-if="basisOpen && (topicCard || item)" @close="basisOpen = false">
    <template #title>
      <span class="font-medium">参考资料</span>
      <span v-if="topicCard" class="ml-1.5 font-normal text-ink-3">
        {{ topicCard.script ? `${topicCard.script.length} 字` : '缺原文' }} ·
        {{ topicCard.analysis ? '已拆解' : '未拆解' }}
      </span>
    </template>

    <div class="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <!-- 爆款拆解：五层一行一层，长文不摊开 -->
      <section v-if="topicCard">
        <div class="mb-2 flex items-center gap-2">
          <h2 class="text-sm font-semibold">爆款拆解</h2>
          <span v-if="topicCard.analysis" class="ml-auto flex items-center gap-1 text-sm font-normal text-ink-3">
            <IconSparkles :size="13" />{{ topicCard.analyzedAt }}
          </span>
          <button v-else-if="topicCard.sourceFile" class="btn ml-auto !px-2.5 !py-1" :disabled="gen.busy.value"
            title="拆解这条原文" @click="gen.teardown(topicCard.sourceFile!).then((e) => e && toast(e))">
            <IconLoaderCircle v-if="gen.runningKind.value === 'teardown'" :size="13" class="animate-spin" />
            <IconSparkles v-else :size="13" class="shrink-0" />
            {{ gen.runningKind.value === 'teardown' ? '拆解中…' : '拆解' }}
          </button>
        </div>
        <dl v-if="topicCard.analysis" class="flex flex-col divide-y divide-line text-sm">
          <div v-for="sec in ANALYSIS_SECTIONS" :key="sec.key" class="flex gap-3 py-2">
            <dt class="w-14 shrink-0 text-ink-3">{{ sec.label }}</dt>
            <dd class="min-w-0 flex-1 leading-6">{{ topicCard.analysis![sec.key] }}</dd>
          </div>
        </dl>
        <p v-else-if="!topicCard.sourceFile" class="py-6 text-center text-sm text-ink-3">这一条没有来源笔记。</p>

        <button v-if="topicCard.analysis" class="btn-ghost mt-2 !px-2 !py-0.5 text-sm font-normal text-ink-3"
          :disabled="gen.busy.value" title="重跑一次拆解" @click="gen.teardown(topicCard.sourceFile!).then((e) => e && toast(e))">
          <IconRotateCw :size="13" class="shrink-0" />重新拆解
        </button>
      </section>

      <!-- 原文脚本：整段可滚，复制走图标 -->
      <section v-if="topicCard">
        <div class="mb-2 flex items-center gap-2">
          <h2 class="text-sm font-semibold">原文</h2>
          <span v-if="topicCard.script" class="text-sm font-normal text-ink-3">
            {{ topicCard.format === 'video' ? '口播逐字稿' : topicCard.format === 'image' ? '图上文字' : '来源原文' }}
          </span>
          <button v-if="topicCard.script" class="btn-ghost ml-auto !px-1.5 !py-1" aria-label="复制完整原文" title="复制完整原文"
            @click="copyScriptText(topicCard)">
            <IconCopy :size="15" />
          </button>
        </div>
        <div v-if="topicCard.script" class="max-h-[46vh] space-y-3 overflow-y-auto rounded-lg border border-line bg-surface-2 p-3">
          <div v-for="(b, bi) in scriptBlocks" :key="bi">
            <p v-if="b.title" class="mb-1 text-sm font-medium leading-5 text-ink-3">{{ b.title }}</p>
            <p class="whitespace-pre-wrap text-sm leading-6">{{ b.body }}</p>
          </div>
        </div>
        <div v-else-if="topicCard.sourceFile" class="rounded-lg border border-dashed border-line p-4">
          <p class="mb-2 text-sm text-ink-3">原文还没取回来。</p>
          <button class="btn !px-3 !py-1" :disabled="scriptBusy" @click="captureScript(topicCard)">
            <IconLoaderCircle v-if="scriptBusy" :size="13" class="animate-spin" />
            {{ scriptBusy ? '取原文中…' : '补取原文' }}
          </button>
          <p v-if="scriptError" class="mt-2 text-sm font-medium text-red-600">{{ scriptError }}</p>
        </div>
        <p v-else class="py-6 text-center text-sm text-ink-3">这一条没有来源笔记。</p>
      </section>

      <!-- 记录：只有稿子带这些字段才占位，空值不摆一排破折号 -->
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
</template>
