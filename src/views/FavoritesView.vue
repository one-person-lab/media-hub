<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { readings, viral, holdSelfWrite, gotoStudio, playbookPick, PLATFORM_META } from '../data/store'
import type { Reading, ReadingAnalysis, ViralItem } from '../data/store'
import SearchField from '../components/SearchField.vue'
import FilterSelect from '../components/FilterSelect.vue'
import NoteCard from '../components/NoteCard.vue'
import CoverWall from '../components/CoverWall.vue'
import CardChip from '../components/CardChip.vue'
import DetailDrawer from '../components/DetailDrawer.vue'
import type { DrawerItem } from '../components/DetailDrawer.vue'
import CaptureDetail from '../components/CaptureDetail.vue'
import type { CaptureSource } from '../components/CaptureDetail.vue'
import CloneViralModal from '../components/CloneViralModal.vue'
import PlaybookPickerModal from '../components/PlaybookPickerModal.vue'
import { useToast } from '../lib/useToast'
import { useGenerate } from '../lib/useGenerate'
import {
  ArrowRight as IconArrowRight, Check as IconCheck, CircleAlert as IconCircleAlert, CircleX as IconCircleX,
  Flame as IconFlame, Layers as IconLayers, LoaderCircle as IconLoaderCircle, Star as IconStar,
  StarOff as IconStarOff, WandSparkles as IconWandSparkles,
} from 'lucide-vue-next'

const emit = defineEmits<{ go: [id: string] }>()

/** 我的收藏：从灵感库与爆款采集里挑出来、认了要拿来创作的那一层。
 *  两条采集线的卡字段名不一样（源片 videoUrl / videoFile，入库 collectedAt / publishedAt），这里合成一张表。 */
interface SavedCard {
  /** 抽屉与弹层都按这一个键认卡：两条线的 id 会撞（同一条笔记被两边各采一份） */
  key: string
  from: 'reading' | 'viral'
  title: string
  /** 采集卡相对仓库根的路径，服务端只认这个 */
  file: string
  platform: string
  format: string
  likes: string | null
  collects: string | null
  comments: string | null
  authorLabel: string
  postedAt: string | null
  /** 进这一屏的时间：手动收藏看 savedAt，建过卡的老卡回落到入库日 */
  savedAt: string
  coverImage: string
  images: string[]
  videoUrl: string
  url: string
  desc: string
  tags: string
  script: string
  analysis: ReadingAnalysis | null
  analyzedAt: string | null
  /** 已经由它建过作品卡：下一站是创作台，不再在这里出「一键同款」 */
  topicId: string
}

const platformLabel = (v: ViralItem) => PLATFORM_META[v.platform]?.label || v.platform

function fromReading(r: Reading): SavedCard {
  return {
    key: `reading:${r.id}`, from: 'reading', title: r.title, file: r.file,
    platform: r.platform, format: r.format, likes: r.likes, collects: r.collects, comments: r.comments,
    authorLabel: r.source === 'favorite' ? `${r.platform}收藏 @${r.author}` : r.author || '链接采集',
    postedAt: r.postedAt, savedAt: r.savedAt || r.collectedAt,
    coverImage: r.coverImage, images: r.images, videoUrl: r.videoUrl, url: r.url,
    desc: r.desc, tags: r.tags, script: r.script, analysis: r.analysis, analyzedAt: r.analyzedAt,
    topicId: r.convertedTopic,
  }
}

function fromViral(v: ViralItem): SavedCard {
  return {
    key: `viral:${v.id}`, from: 'viral', title: v.title, file: v.file,
    platform: platformLabel(v), format: v.format, likes: v.likes, collects: v.collects, comments: v.comments,
    authorLabel: v.author, postedAt: v.publishedAt, savedAt: v.savedAt || v.capturedAt,
    coverImage: v.coverImage, images: v.images, videoUrl: v.videoFile, url: v.url,
    desc: v.desc, tags: v.tags, script: v.script, analysis: v.analysis, analyzedAt: v.analyzedAt,
    topicId: v.convertedTopic,
  }
}

const all = computed(() => [...readings.filter((r) => r.saved).map(fromReading), ...viral.filter((v) => v.saved).map(fromViral)])

/* ---------- 筛选：来源那一档回答「这张脸是从哪条线采集的」，细筛按平台与形式 ---------- */
const q = ref('')
const fFrom = ref('')
const fPlatform = ref('')
const fFormat = ref('')

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))]
const platformOptions = computed(() => [
  { value: '', label: '全部平台' },
  ...uniq(all.value.map((c) => c.platform)).map((p) => ({ value: p, label: p })),
])
const formatOptions = [
  { value: '', label: '全部形式' },
  { value: 'image', label: '图文' },
  { value: 'video', label: '视频' },
]
const fromOptions = computed(() => [
  { value: '', label: `全部来源 ${all.value.length}` },
  { value: 'reading', label: `灵感库 ${all.value.filter((c) => c.from === 'reading').length}` },
  { value: 'viral', label: `爆款采集 ${all.value.filter((c) => c.from === 'viral').length}` },
])

const filtering = computed(() => !!(q.value || fPlatform.value || fFormat.value) || !!fFrom.value)
function clearFilters() {
  q.value = ''
  fFrom.value = ''
  fPlatform.value = ''
  fFormat.value = ''
}

function heatOf(x: string | null) {
  const m = (x || '').match(/^([\d.]+)\s*([万亿])?/)
  if (!m) return 0
  const n = parseFloat(m[1])
  return Number.isFinite(n) ? n * (m[2] === '万' ? 1e4 : m[2] === '亿' ? 1e8 : 1) : 0
}

const shown = computed(() => {
  const kw = q.value.trim().toLowerCase()
  const rows = all.value.filter(
    (c) =>
      (!fFrom.value || c.from === fFrom.value) &&
      (!fPlatform.value || c.platform === fPlatform.value) &&
      (!fFormat.value || c.format === fFormat.value) &&
      (!kw || `${c.title} ${c.authorLabel} ${c.tags}`.toLowerCase().includes(kw)),
  )
  return [...rows].sort((a, b) => b.savedAt.localeCompare(a.savedAt) || heatOf(b.likes) - heatOf(a.likes))
})

const cards = computed(() => shown.value)
const drawerItems = computed<DrawerItem[]>(() =>
  shown.value.map((c) => ({
    id: c.key, title: c.title, url: c.url, coverImage: c.coverImage, images: c.images, videoUrl: c.videoUrl,
  })),
)

/* ---------- 触底加载：与灵感库同一档，一次铺 24 张 ---------- */
const PAGE = 24
const limit = ref(PAGE)
const loadingMore = ref(false)
const visible = computed(() => cards.value.slice(0, limit.value))
const hasMore = computed(() => cards.value.length > limit.value)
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
watch(cards, () => (limit.value = PAGE))
onMounted(() => {
  io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && loadMore(), { rootMargin: '320px' })
  if (sentinelEl.value) io.observe(sentinelEl.value)
})
onBeforeUnmount(() => io?.disconnect())

/* ==================== 详情：整屏抽屉，右栏与灵感库同一屏 ==================== */
const openId = ref<string | null>(null)
const selected = computed(() => shown.value.find((c) => c.key === openId.value) || null)
const cur = computed(() => selected.value as SavedCard)
const curSource = computed<CaptureSource>(() => {
  const c = cur.value
  return { desc: c.desc, tags: c.tags, script: c.script, images: c.images, analysis: c.analysis, analyzedAt: c.analyzedAt }
})

const { toast } = useToast()

function unsave(c: SavedCard) {
  holdSelfWrite()
  fetch('/__saved', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: `content/${c.file}`, on: false }),
  })
    .then((r) => r.json())
    .then((o) => {
      if (!o.ok) return toast(o.error || '失败')
      toast('已移出收藏')
      openId.value = null
    })
}

/* ---------- 一键同款：拆这一条的结构 → 挂我的号和品牌 → 进创作台 ---------- */
const cloneFor = ref<string | null>(null)
watch(openId, (id) => { if (id !== cloneFor.value) cloneFor.value = null })

function openClone(c: SavedCard) {
  if (!c.script) return toast('这条还没有原文', 'fail')
  openId.value = c.key
  cloneFor.value = c.key
}

/** 原文与拆解都在采集那一步自动跑；这一屏只兜没跑成的：补一次脚本、补一次拆解 */
const scriptBusy = ref('')
function rerunScript(c: SavedCard) {
  scriptBusy.value = c.key
  fetch('/__script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: `content/${c.file}` }),
  })
    .then((r) => r.json())
    .then((o) => toast(o.ok ? `已出稿 ${o.chars} 字` : `出稿失败：${o.error || '生成失败，请稍后重试'}`, o.ok ? 'ok' : 'fail'))
    .catch(() => toast('生成失败，请稍后重试', 'fail'))
    .finally(() => (scriptBusy.value = ''))
}

const gen = useGenerate()
function runTeardown(c: SavedCard) {
  gen.teardown(`content/${c.file}`).then((e) => e && toast(e))
}

/* 方案库住在这一屏：先定「按哪条结构讲」，再出图卡与草稿 */
const pickerOpen = ref(false)
if (playbookPick.value) {
  playbookPick.value = false
  pickerOpen.value = true
}
const reloadPage = () => location.reload()
</script>

<template>
  <div class="flex flex-col">
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" placeholder="搜标题、作者、话题" label="搜索收藏" />
        <button class="btn-ghost ml-auto shrink-0 !px-2" aria-label="套用方案" title="套用方案" @click="pickerOpen = true">
          <IconLayers :size="15" class="shrink-0" />
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="flex flex-wrap items-center gap-1">
          <button
            v-for="o in fromOptions"
            :key="o.value"
            class="seg"
            :class="fFrom === o.value ? 'is-selected' : ''"
            @click="fFrom = o.value"
          >{{ o.label }}</button>
        </div>

        <div class="ml-auto flex flex-wrap items-center gap-2">
          <FilterSelect v-model="fPlatform" placeholder="平台" :options="platformOptions" />
          <FilterSelect v-model="fFormat" placeholder="形式" :options="formatOptions" />
          <button v-if="filtering" class="btn-ghost !px-2" aria-label="清除筛选" title="清除筛选" @click="clearFilters">
            <IconCircleX :size="15" />
          </button>
        </div>
      </div>
    </div>

    <p v-if="!shown.length && filtering" class="py-16 text-center text-sm text-ink-2">
      这个组合下没有收藏——
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="clearFilters">清掉筛选</button>
      看全部。
    </p>
    <p v-else-if="!shown.length" class="py-16 text-center text-sm text-ink-2">
      还没有收藏的内容——
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="emit('go', 'inspiration')">去灵感库挑</button>
      或
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="emit('go', 'viral')">去爆款采集挑</button>。
    </p>

    <CoverWall v-if="shown.length" :items="visible" :item-key="(c) => c.key">
      <template #default="{ item: c }">
      <NoteCard
        :seed="c.key"
        :heading="c.title"
        :cover-image="c.coverImage"
        :format="c.format"
        :page-count="c.images.length"
        :likes="c.likes"
        :video-url="c.videoUrl"
        :title="c.topicId ? '已在创作台 · 点卡片过去' : '点开看原文与操作'"
        @click="c.topicId ? gotoStudio(c.topicId) : (openId = c.key)"
      >
        <template #chip>
          <CardChip v-if="c.analysis" label="来源已拆解"><IconCheck :size="13" /></CardChip>
          <CardChip v-else-if="!c.script" tone="warn" label="这条还没有原文"><IconCircleAlert :size="13" /></CardChip>
        </template>
        <template #actions>
          <button
            v-if="c.topicId"
            class="btn-ai h-11 min-w-0 flex-1"
            title="去创作台接着做这条"
            @click.stop="gotoStudio(c.topicId)"
          >
            <IconArrowRight :size="18" class="shrink-0" />
            去创作台接着做
          </button>
          <template v-else>
            <button
              class="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[rgba(255,255,255,0.12)] text-[#F5FBFF] transition-colors duration-300 hover:bg-[rgba(255,255,255,0.22)]"
              title="移出收藏"
              aria-label="移出收藏"
              @click.stop="unsave(c)"
            >
              <IconStarOff :size="22" />
            </button>
            <button
              class="btn-ai h-11 min-w-0 flex-1"
              :class="!c.script && 'opacity-45'"
              :title="c.script ? '一键同款' : '这条还没有原文'"
              @click.stop="openClone(c)"
            >
              <IconWandSparkles :size="18" class="shrink-0" />
              一键同款
            </button>
          </template>
        </template>
      </NoteCard>
      </template>
    </CoverWall>

    <div ref="sentinelEl" class="flex h-12 items-center justify-center">
      <span v-if="loadingMore" class="flex items-center gap-2 text-sm text-ink-3">
        <IconLoaderCircle :size="15" class="animate-spin" />
        加载中
      </span>
    </div>
  </div>

  <DetailDrawer
    :items="drawerItems"
    :current="openId || ''"
    label="收藏详情"
    @select="(id) => (openId = id)"
    @close="openId = null"
  >
    <template #meta>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
        <span class="flex items-center gap-1 tabular-nums text-ink" :title="`点赞 ${cur.likes || '无'} · 收藏 ${cur.collects || '无'} · 评论 ${cur.comments || '无'}`">
          <IconFlame :size="15" class="shrink-0 text-orange-400" />
          {{ cur.likes || '—' }} 赞<template v-if="cur.collects"> · {{ cur.collects }} 藏</template><template v-if="cur.comments"> · {{ cur.comments }} 评</template>
        </span>
        <span>{{ cur.platform }}</span>
        <span>{{ cur.authorLabel }}</span>
      </div>
    </template>

    <template #default="{ page, goPage }">
      <CaptureDetail
        :source="curSource"
        :page="page"
        :script-busy="scriptBusy === cur.key"
        :teardown-busy="gen.runningKind.value === 'teardown'"
        @refresh-script="rerunScript(cur)"
        @teardown="runTeardown(cur)"
        @go-page="goPage"
      />
    </template>

    <template #footer>
      <button class="btn shrink-0 !h-11 !w-11 !px-0" title="移出收藏" aria-label="移出收藏" @click="unsave(cur)">
        <IconStar :size="18" />
      </button>
      <button v-if="cur.topicId" class="btn-ai h-11 min-w-0 flex-1" title="去创作台接着做这条" @click="gotoStudio(cur.topicId)">
        <IconArrowRight :size="18" class="shrink-0" />
        去创作台接着做
      </button>
      <button v-else class="btn-ai h-11 min-w-0 flex-1" :class="!cur.script && 'opacity-45'" :title="cur.script ? '一键同款' : '这条还没有原文'" @click="openClone(cur)">
        <IconWandSparkles :size="18" class="shrink-0" />
        一键同款
      </button>
    </template>
  </DetailDrawer>

  <CloneViralModal
    v-if="selected && cloneFor === selected.key"
    :source="{
      file: `content/${selected.file}`, title: selected.title, platform: selected.platform,
      format: selected.format, author: selected.authorLabel, likes: selected.likes,
      coverImage: selected.coverImage, images: selected.images, video: selected.videoUrl,
    }"
    @close="cloneFor = null"
  />

  <PlaybookPickerModal v-if="pickerOpen" @close="pickerOpen = false" @go-studio="pickerOpen = false; reloadPage()" />
</template>
