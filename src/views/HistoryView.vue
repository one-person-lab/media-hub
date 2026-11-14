<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { topics, originCardOf, gotoStudio, workByTopic, STATUS_TEXT, topicGroups, dropTopicLocal, holdSelfWrite } from '../data/store'
import type { Reading, TopicCard, ViralItem } from '../data/store'
import SearchField from '../components/SearchField.vue'
import FilterSelect from '../components/FilterSelect.vue'
import NoteCard from '../components/NoteCard.vue'
import CoverWall from '../components/CoverWall.vue'
import DetailDrawer from '../components/DetailDrawer.vue'
import type { DrawerItem } from '../components/DetailDrawer.vue'
import TopicDetail from '../components/TopicDetail.vue'
import { ArrowRight as IconArrowRight, CircleX as IconCircleX, Flame as IconFlame, LoaderCircle as IconLoaderCircle, Trash2 as IconTrash2 } from 'lucide-vue-next'
import { useConfirm } from '../lib/useConfirm'
import { useToast } from '../lib/useToast'
import { errLine } from '../utils/failText'

/** 创作历史 = 已经建过卡的内容现在的下落。灵感库与爆款采集都只留没建过卡的那部分，
 *  用过的从这里回看；一条作品只出现一次，封面、源图与源片都从它的来源采集卡带出来。
 *  这一档住在创作站（回看的是自己写过的东西），不在收集站（2026-11-05）。 */

/** 来源采集卡归成三档，供筛选与卡面出处用 */
type Origin = 'favorite' | 'inspiration' | 'viral' | 'archived'
const originOf = (t: TopicCard): Reading | ViralItem | null => originCardOf(t.sourceFile)
const originOfCard = (src: Reading | ViralItem | null): Origin =>
  !src ? 'archived' : 'videoFile' in src ? 'viral' : src.source === 'favorite' ? 'favorite' : 'inspiration'
const ORIGIN_LABEL: Record<Origin, string> = {
  favorite: '灵感库 · 收藏',
  inspiration: '灵感库',
  viral: '爆款采集',
  archived: '来源已归档',
}
/** 两条采集线的源片字段名不同（灵感卡 videoUrl / 爆款卡 videoFile） */
const originVideo = (src: Reading | ViralItem | null) =>
  !src ? '' : 'videoUrl' in src ? src.videoUrl : src.videoFile

const q = ref('')
const fStage = ref('')
const fOrigin = ref('')
const fFormat = ref('')

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))]
/** 历史是回看，默认不筛，全阶段都在；阶段读数只认各版稿的真实进度，作品卡文件里那行「状态」已经退役成留痕 */
const STAGE_ORDER = ['草稿', '待发布', '已发布']
const stageOptions = computed(() => {
  const got = uniq(entries.value.map((e) => e.stageText))
  return [...STAGE_ORDER.filter((s) => got.includes(s)), ...got.filter((s) => !STAGE_ORDER.includes(s))]
})
const originFilterOptions = computed(() => [
  { value: '', label: '全部来源' },
  ...(Object.keys(ORIGIN_LABEL) as Origin[]).map((k) => ({
    value: k,
    label: `${ORIGIN_LABEL[k]} ${entries.value.filter((e) => e.origin === k).length}`,
  })),
])
const formatOptions = [
  { value: '', label: '全部形式' },
  { value: 'image', label: '图文' },
  { value: 'video', label: '视频' },
]

const filtering = computed(() => !!(q.value || fOrigin.value || fStage.value || fFormat.value))
function clearFilters() {
  q.value = ''
  fOrigin.value = ''
  fStage.value = ''
  fFormat.value = ''
}

/** 一次核对发布结果，卡墙与抽屉共用同一份。
 *  建卡日本身没留痕（采集卡的 convertedTopic 只存作品卡 id），能比的只有各版稿最后一次动笔的日期：
 *  默认最近写过的在最前，还没落过稿的沉底。 */
const entries = computed(() => {
  const work = workByTopic()
  return topics
    .filter((t) => t.sourceFile)
    .map((t) => {
      const src = originOf(t)
      const w = work.get(t.id)
      return {
        t,
        touchedAt: w?.touchedAt || '',
        stageText: w?.stage ? STATUS_TEXT[w.stage] : '草稿',
        origin: originOfCard(src),
        coverImage: src?.coverImage || '',
        images: src?.images || [],
        videoUrl: originVideo(src),
      }
    })
    .sort((a, b) => b.touchedAt.localeCompare(a.touchedAt))
})

const shown = computed(() => {
  const kw = q.value.trim().toLowerCase()
  return entries.value.filter(
    (e) =>
      (!fOrigin.value || e.origin === fOrigin.value) &&
      (!fStage.value || e.stageText === fStage.value) &&
      (!fFormat.value || e.t.format === fFormat.value) &&
      (!kw || `${e.t.title} ${e.t.source} ${ORIGIN_LABEL[e.origin]}`.toLowerCase().includes(kw)),
  )
})
const countOfStage = (s: string) => entries.value.filter((e) => e.stageText === s).length

const openId = ref<string | null>(null)
const selected = computed(() => entries.value.find((e) => e.t.id === openId.value) || null)
/** 抽屉的右栏只在选中时有内容，槽里直接取这一份，省得每段都判空 */
const cur = computed(() => selected.value!.t)
const curStageText = computed(() => selected.value?.stageText || '')
const curImages = computed(() => selected.value?.images || [])

const drawerItems = computed<DrawerItem[]>(() =>
  shown.value.map((e) => ({
    id: e.t.id,
    title: e.t.title,
    url: e.t.sourceUrl,
    coverImage: e.coverImage,
    images: e.images,
    videoUrl: e.videoUrl,
  })),
)

/* ---------- 触底加载：与灵感库同一档，一次铺 24 张 ---------- */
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
})
onBeforeUnmount(() => io?.disconnect())

/** 全部版本都发出去的作品已经离开创作台的墙，跳过去看的是它的详情；还没发完的才是接着做 */
const jumpLabel = (stageText: string) => (stageText === '已发布' ? '去创作台看这条' : '去创作台接着做')

const { confirm } = useConfirm()
const { toast } = useToast()

/** 删除与创作台同一规则：整条作品移除，各版稿一起删、作品卡归档；还没落过稿的卡只归档卡 */
async function removeWork(t: TopicCard) {
  const g = topicGroups().find((x) => x.topicFile === t.file || x.key === t.id) || null
  const versions = g ? g.versions.filter((v) => v.item) : []
  const ok = await confirm({
    title: `删掉「${t.title}」`,
    message:
      (versions.length
        ? `这条作品 ${versions.length} 版稿会一起删掉（${versions.map((v) => v.account).join('、')}），`
        : '这条作品还没落过稿，') +
      '删掉后历史里不再出现，不能恢复。' +
      (selected.value?.stageText === '已发布' ? '平台上已发出的内容不受影响。' : ''),
    confirmText: '删掉',
    cancelText: '取消',
  })
  if (!ok) return
  holdSelfWrite()
  try {
    const resp = g
      ? await fetch(`/__draft?${new URLSearchParams({ scope: 'topic', key: g.key, rel: g.topicFile || t.file })}`, { method: 'DELETE' })
      : await fetch(`/__topic?file=${encodeURIComponent(`content/${t.file}`)}`, { method: 'DELETE' })
    const out = await resp.json()
    if (!out.ok) return toast(out.error || '没删成', 'fail')
    toast('已删除，不再出现在列表里', 'ok')
    dropTopicLocal(t.id)
    if (g) dropTopicLocal(g.key)
    openId.value = null
  } catch (e) {
    toast(errLine(e, '没删成'), 'fail')
  }
}
</script>

<template>
  <div class="flex flex-col">
    <!-- 吸顶头与灵感库同一条（样式在 style.css 的 .station-toolbar）：动作收在详情里，第一行只留搜索与筛选 -->
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" placeholder="搜标题、来源、出处" label="搜索历史" />
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="flex flex-wrap items-center gap-1">
          <button class="seg" :class="fStage === '' && 'is-selected'" @click="fStage = ''">
            全部 <span class="font-medium tabular-nums">{{ entries.length }}</span>
          </button>
          <button
            v-for="s in stageOptions"
            :key="s"
            class="seg"
            :class="fStage === s && 'is-selected'"
            @click="fStage = s"
          >
            {{ s }} <span class="font-medium tabular-nums">{{ countOfStage(s) }}</span>
          </button>
        </div>

        <div class="ml-auto flex flex-wrap items-center gap-2">
          <FilterSelect v-model="fOrigin" placeholder="来源" :options="originFilterOptions" />
          <FilterSelect v-model="fFormat" placeholder="形式" :options="formatOptions" />
          <button v-if="filtering" class="btn-ghost !px-2" aria-label="清除筛选" title="清除筛选" @click="clearFilters">
            <IconCircleX :size="15" />
          </button>
        </div>
      </div>
    </div>

    <p v-if="!shown.length && filtering" class="py-16 text-center text-sm text-ink-2">
      这个组合下没有记录——
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="clearFilters">清掉筛选</button>
      看全部。
    </p>
    <p v-else-if="!shown.length" class="py-16 text-center text-sm text-ink-2">
      还没有用过的内容
    </p>

    <!-- 封面墙：卡面数值与 hover 动效都在 NoteCard；历史卡的脸也是来源采集卡的脸 -->
    <CoverWall v-if="shown.length" :items="visible" :item-key="(e) => e.t.id">
      <template #default="{ item: e }">
      <NoteCard
        :seed="e.t.id"
        :heading="e.t.title"
        :cover-image="e.coverImage"
        :format="e.t.format"
        :page-count="e.images.length"
        :likes="e.t.likes"
        :video-url="e.videoUrl"
        title="点开看当初的拆解与选题自检"
        @click="openId = e.t.id"
      >
        <template #chip>
          <span
            class="absolute left-3 top-3 rounded bg-[rgba(17,14,23,0.7)] px-1 py-0.5 text-sm font-semibold leading-4 text-[#F5FBFF]"
            :title="`来自${ORIGIN_LABEL[e.origin]}`"
          >{{ e.stageText }}</span>
        </template>
        <template #actions>
          <button class="btn-ai h-11 min-w-0 flex-1" :title="jumpLabel(e.stageText)" @click.stop="gotoStudio(e.t.id)">
            <IconArrowRight :size="18" class="shrink-0" />
            {{ jumpLabel(e.stageText) }}
          </button>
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

  <!-- ============ 详情：整屏抽屉回看（正文与创作台同一屏），删除在页脚，与创作台同一规则 ============ -->
  <DetailDrawer
    :items="drawerItems"
    :current="openId || ''"
    label="历史记录详情"
    @select="(id) => (openId = id)"
    @close="openId = null"
  >
    <template #meta>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
        <span class="flex items-center gap-1 tabular-nums text-ink" :title="`来源爆款：点赞 ${cur.likes || '无'} · 收藏 ${cur.collects || '无'} · 评论 ${cur.comments || '无'}`">
          <IconFlame :size="15" class="shrink-0 text-orange-400" />
          依据热度 {{ cur.likes || '—' }}
        </span>
        <span>{{ curStageText }}</span>
        <span>{{ cur.product || '不关联品牌' }}</span>
        <span v-if="cur.platforms.length">{{ cur.platforms.join('、') }}</span>
      </div>
    </template>

    <template #default="{ page, goPage }">
      <TopicDetail :topic="cur" :images="curImages" :page="page" :go-page="goPage" :editable="false" />
    </template>

    <template #footer>
      <button class="btn-ai h-11 min-w-0 flex-1" :title="jumpLabel(curStageText)" @click="gotoStudio(cur.id)">
        <IconArrowRight :size="18" class="shrink-0" />
        {{ jumpLabel(curStageText) }}
      </button>
      <button class="btn-ghost shrink-0 !h-11 !w-11 !px-0 !text-red-600" title="删除" aria-label="删除" @click="removeWork(cur)">
        <IconTrash2 :size="18" />
      </button>
    </template>
  </DetailDrawer>
</template>
