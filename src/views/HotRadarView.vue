<script setup lang="ts">
/** 热点雷达：把采回来的全部内容放同一把尺子上量，只回答「哪几条明显比平常能打、现在该先做哪条」。
 *  爆款采集那一屏是收进来的全部原卡；这一屏不看采集时命中的关键词，也不按它分组或筛选。
 *  分母是全部内容的中位互动分（算法与理由在 lib/hotRadar.ts），收藏、复刻、采集条件都走收集站原有那条链。 */
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { viral, PLATFORM_META, holdSelfWrite, isRemote, lastViralAt } from '../data/store'
import type { ViralItem } from '../data/store'
import { radarRows, heatText, factorText, publishedWithin, DARK_HORSE } from '../lib/hotRadar'
import type { HotRow } from '../lib/hotRadar'
import SearchField from '../components/SearchField.vue'
import FilterSelect from '../components/FilterSelect.vue'
import PlatformLogo from '../components/PlatformLogo.vue'
import DetailDrawer from '../components/DetailDrawer.vue'
import type { DrawerItem } from '../components/DetailDrawer.vue'
import ClientOnly from '../components/ClientOnly.vue'
import ViralScopeModal from '../components/ViralScopeModal.vue'
import ViralSearchModal from '../components/ViralSearchModal.vue'
import CloneViralModal from '../components/CloneViralModal.vue'
import { useToast } from '../lib/useToast'
import { errLine } from '../utils/failText'
import {
  Bookmark as IconBookmark,
  ChevronDown as IconChevronDown,
  CircleX as IconCircleX,
  Flame as IconFlame,
  Heart as IconHeart,
  LoaderCircle as IconLoaderCircle,
  MessageCircle as IconMessageCircle,
  SlidersHorizontal as IconSlidersHorizontal,
  Star as IconStar,
  TrendingUp as IconTrendingUp,
  WandSparkles as IconWandSparkles,
} from 'lucide-vue-next'

const { toast } = useToast()
const labelOf = (p: string) => PLATFORM_META[p]?.label ?? p

/** 卡上这枚话题取原笔记自带的第一个：分类信息来自内容本身，不用采集时命中的定位词 */
function noteTag(v: ViralItem): string {
  return (v.tags || '').split(/[\s,，]+/).map((t) => t.replace(/^#/, '').trim()).find(Boolean) || ''
}

/** 基线按全量卡算一次：收进「我的收藏」的卡不进榜，但仍算分母，
 *  否则别人点一下收藏，剩下每一条的倍数都会跟着跳。 */
const rows = computed(() => radarRows(viral))
const pool = computed(() => rows.value.filter((r) => !r.item.saved))

/* ---------- 进货口：雷达读的就是爆款采回来的那批，规则与临时搜索都在这一屏 ---------- */
const scopeOpen = ref(false)
const searchOpen = ref(false)
function onSearchDone(saved: number) {
  searchOpen.value = false
  toast(`已收进 ${saved} 条`, 'ok')
}

/* ---------- 筛选与排序：与爆款采集同一套读数规则 ---------- */
const q = ref('')
const sort = ref<'factor' | 'hot' | 'new'>('factor')
const sorts = [
  { id: 'factor' as const, label: '爆款系数' },
  { id: 'hot' as const, label: '热度' },
  { id: 'new' as const, label: '最新' },
]
const plat = ref('')
const days = ref('')
/** 默认只摆黑马：机器先给答案，人想看全量再自己关掉 */
const onlyDarkHorse = ref(true)

const platOptions = computed(() => [
  { value: '', label: '全部平台' },
  ...[...new Set(pool.value.map((r) => r.item.platform))].map((p) => ({
    value: p,
    label: `${labelOf(p)} ${pool.value.filter((r) => r.item.platform === p).length}`,
    logo: labelOf(p),
  })),
])
const dayOptions = [
  { value: '', label: '全部时间' },
  { value: '30', label: '近30天' },
  { value: '90', label: '近90天' },
  { value: '365', label: '近1年' },
]

const filterOn = computed(() => !!(plat.value || days.value || q.value))
function clearFilters() {
  plat.value = ''
  days.value = ''
  q.value = ''
}

const shown = computed(() => {
  const kw = q.value.trim().toLowerCase()
  const list = pool.value.filter((r) => {
    const v = r.item
    if (onlyDarkHorse.value && r.factor < DARK_HORSE) return false
    if (plat.value && v.platform !== plat.value) return false
    if (days.value && !publishedWithin(v, Number(days.value))) return false
    if (kw && !`${v.title} ${v.author} ${v.tags}`.toLowerCase().includes(kw)) return false
    return true
  })
  if (sort.value === 'hot') return [...list].sort((a, b) => (b.item.heat || 0) - (a.item.heat || 0))
  if (sort.value === 'new') return [...list].sort((a, b) => (b.item.publishedAt || '').localeCompare(a.item.publishedAt || ''))
  return [...list].sort((a, b) => b.factor - a.factor)
})

/* ---------- 触底加载：与爆款采集同一档，一次铺 20 条 ---------- */
const PAGE = 20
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

/* ---------- 详情：整屏抽屉，右栏摊开这条的原文与拆解 ---------- */
const openId = ref<string | null>(null)
const selected = computed(() => rows.value.find((r) => r.item.id === openId.value) ?? null)
/** 抽屉只在选中时渲染，槽里直接取这一份 */
const cur = computed(() => selected.value as HotRow)
const drawerItems = computed<DrawerItem[]>(() =>
  shown.value.map((r) => ({
    id: r.item.id,
    title: r.item.title,
    url: r.item.url,
    coverImage: r.item.coverImage,
    images: r.item.images,
    videoUrl: r.item.videoFile,
  })),
)

const tags = computed(() =>
  (cur.value.item.tags || '').split(/[\s,，]+/).map((t) => t.replace(/^#/, '').trim()).filter(Boolean),
)
/** 正文里话题写成「#名字[话题]#」，芯片已经列过一遍，这里只留作者自己写的那句话 */
const descText = computed(() => {
  let out = (cur.value.item.desc || '').replace(/#[^#\s]*?\[话题\]#?/g, '')
  for (const t of tags.value) out = out.split(`#${t}`).join('')
  return out.replace(/[ \t]+\n/g, '\n').trim()
})
const descOpen = ref(false)
const scriptOpen = ref(false)
watch(openId, () => {
  descOpen.value = false
  scriptOpen.value = false
})

/* ---------- 动作 ---------- */
/** 星标＝收进我的收藏：只打一个标记，卡留在爆款采集原地，去「我的收藏」接着做 */
function starNote(v: ViralItem) {
  holdSelfWrite()
  fetch('/__saved', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: `content/${v.file}` }),
  })
    .then((r) => r.json())
    .then((o) => {
      if (!o.ok) return toast(o.action || errLine(o.error, '收进我的收藏失败，请重试'), 'fail')
      toast('已收进我的收藏', 'ok')
      openId.value = null
    })
    .catch((e) => toast(errLine(e, '服务无响应，请重启应用后重试'), 'fail'))
}

/** 一键同款：从榜上直接起复刻，不必先绕回爆款采集 */
const cloneFor = ref<string | null>(null)
const cloneRow = computed(() => rows.value.find((r) => r.item.id === cloneFor.value) ?? null)
function openClone(v: ViralItem) {
  if (!v.script) return
  cloneFor.value = v.id
}
</script>

<template>
  <div class="flex flex-col">
    <!-- 吸顶头与收集站其余几页同一条：第一行搜索与进货动作，第二行左排序右筛选 -->
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" placeholder="搜标题、作者、话题" label="搜热点" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <ClientOnly v-if="isRemote" :what="'搜爆款'" />
          <button v-else class="btn-ghost !px-2" aria-label="搜爆款" title="搜爆款" @click="searchOpen = true">
            <IconFlame :size="15" />
          </button>
          <button class="btn-ghost !px-2" aria-label="采集条件" title="采集条件" @click="scopeOpen = true">
            <IconSlidersHorizontal :size="15" />
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="flex flex-wrap items-center gap-1">
          <button
            v-for="s in sorts"
            :key="s.id"
            class="seg"
            :class="sort === s.id && 'is-selected'"
            @click="sort = s.id"
          >{{ s.label }}</button>
        </div>

        <div class="ml-auto flex flex-wrap items-center gap-2">
          <FilterSelect v-if="platOptions.length > 2" v-model="plat" placeholder="平台" :options="platOptions" />
          <FilterSelect v-model="days" placeholder="时间" :options="dayOptions" />
          <button
            class="seg shrink-0"
            :class="onlyDarkHorse && 'is-selected'"
            :title="`只看爆款系数达到 ${DARK_HORSE} 倍的`"
            @click="onlyDarkHorse = !onlyDarkHorse"
          >
            <IconTrendingUp :size="13" />
            只看黑马
          </button>
          <button v-if="filterOn" class="btn-ghost !px-2" aria-label="清除筛选" title="清除筛选" @click="clearFilters">
            <IconCircleX :size="15" />
          </button>
        </div>
      </div>
    </div>

    <p v-if="!shown.length && filterOn" class="py-16 text-center text-sm text-ink-2">
      没有符合条件的内容——
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="clearFilters">清掉筛选</button>
      看全部。
    </p>
    <p v-else-if="!shown.length && onlyDarkHorse" class="py-16 text-center text-sm text-ink-2">
      这一批里还没有明显超过平常水平的内容——
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="onlyDarkHorse = false">看全部</button>。
    </p>
    <p v-else-if="!shown.length && !pool.length && viral.length" class="py-16 text-center text-sm text-ink-2">
      爆款采集都选过了，用过的都在创作历史里。
    </p>
    <p v-else-if="!shown.length" class="py-16 text-center text-sm text-ink-2">
      还没有爆款卡片
    </p>

    <!-- 榜单：一屏两条，每条把「凭什么算黑马」的读数摆全 -->
    <div v-if="shown.length" class="grid gap-3 xl:grid-cols-2">
      <article
        v-for="r in visible"
        :key="r.item.id"
        class="card cursor-pointer !p-3 transition-colors hover:border-line-strong"
        @click="openId = r.item.id"
      >
        <div class="flex items-start gap-3">
          <img
            v-if="r.item.coverImage"
            :src="r.item.coverImage"
            :alt="r.item.title"
            loading="lazy"
            class="h-[92px] w-[92px] shrink-0 rounded-xl object-cover"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-start gap-2">
              <span
                class="chip shrink-0 !gap-1 font-medium tabular-nums text-ink"
                :title="`互动分 ${heatText(r.item.heat)} ÷ 全部内容的中位互动分 ${heatText(r.baseline)}`"
              >
                <IconFlame :size="13" class="text-orange-500" />
                {{ factorText(r.factor) }}
              </span>
              <span v-if="!onlyDarkHorse && r.factor >= DARK_HORSE" class="chip shrink-0 !gap-1">
                <IconTrendingUp :size="13" />
                黑马
              </span>
              <button
                class="btn-ghost ml-auto shrink-0 !px-1.5"
                aria-label="收进我的收藏"
                title="收进我的收藏"
                @click.stop="starNote(r.item)"
              >
                <IconStar :size="15" />
              </button>
            </div>
            <h3 class="mt-2 line-clamp-2 text-sm font-medium leading-5 text-ink">{{ r.item.title }}</h3>
            <div class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
              <span class="max-w-[10rem] truncate">{{ r.item.author || '未知作者' }}</span>
              <span class="tabular-nums">{{ r.item.publishedAt || '—' }}</span>
              <span v-if="noteTag(r.item)" class="chip !py-0">#{{ noteTag(r.item) }}</span>
              <PlatformLogo :platform="labelOf(r.item.platform)" :size="12" />
            </div>
          </div>
        </div>

        <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm tabular-nums text-ink-2">
          <span class="flex items-center gap-1"><IconHeart :size="13" />{{ r.item.likes || '—' }}</span>
          <span class="flex items-center gap-1"><IconBookmark :size="13" />{{ r.item.collects || '—' }}</span>
          <span class="flex items-center gap-1"><IconMessageCircle :size="13" />{{ r.item.comments || '—' }}</span>
          <span class="ml-auto text-ink-3" title="全部内容的中位互动分">中位 {{ heatText(r.baseline) }}</span>
        </div>

        <div class="mt-3">
          <button
            class="btn-ai h-9 w-full"
            :disabled="!r.item.script"
            :title="r.item.script ? '一键同款' : '这条还没有原文'"
            @click.stop="openClone(r.item)"
          >
            <IconWandSparkles :size="18" class="shrink-0" />
            一键同款
          </button>
        </div>
      </article>
    </div>

    <div ref="sentinelEl" class="flex h-12 items-center justify-center">
      <span v-if="loadingMore" class="flex items-center gap-2 text-sm text-ink-3">
        <IconLoaderCircle :size="15" class="animate-spin" />
        加载中
      </span>
    </div>
  </div>

  <!-- ============ 详情：整屏抽屉，原文与拆解在这一屏原地看 ============ -->
  <DetailDrawer
    :items="drawerItems"
    :current="openId || ''"
    label="热点详情"
    @select="(id) => (openId = id)"
    @close="openId = null"
  >
    <template #meta>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
        <span
          class="flex items-center gap-1 font-medium tabular-nums text-ink"
          :title="`互动分 ${heatText(cur.item.heat)} ÷ 全部内容的中位互动分 ${heatText(cur.baseline)}`"
        >
          <IconFlame :size="15" class="shrink-0 text-orange-500" />
          {{ factorText(cur.factor) }}
        </span>
        <span class="tabular-nums" title="全部内容的中位互动分">中位 {{ heatText(cur.baseline) }}</span>
        <span class="flex items-center gap-1 tabular-nums"><IconHeart :size="13" />{{ cur.item.likes || '—' }}</span>
        <span class="flex items-center gap-1 tabular-nums"><IconBookmark :size="13" />{{ cur.item.collects || '—' }}</span>
        <span class="flex items-center gap-1 tabular-nums"><IconMessageCircle :size="13" />{{ cur.item.comments || '—' }}</span>
        <span>{{ cur.item.author || '未知作者' }}</span>
        <span class="flex items-center gap-1.5"><PlatformLogo :platform="labelOf(cur.item.platform)" :size="14" />{{ labelOf(cur.item.platform) }}</span>
        <span class="tabular-nums">发布 {{ cur.item.publishedAt || '—' }}</span>
        <span v-if="noteTag(cur.item)" class="chip !py-0">#{{ noteTag(cur.item) }}</span>
      </div>
    </template>

    <template #default>
      <p v-if="cur.item.analysis?.why" class="mt-4 rounded-lg border border-line bg-accent-soft px-3.5 py-3 text-[15px] font-medium leading-6 text-ink">
        {{ cur.item.analysis.why }}
      </p>

      <section v-if="descText || tags.length" class="mt-4">
        <h3 class="text-aux font-medium text-ink-3">{{ descText ? '发布文案' : '话题' }}</h3>
        <p
          v-if="descText"
          class="mt-1.5 whitespace-pre-line break-words text-sm leading-6 text-ink-2"
          :class="!descOpen && descText.length > 120 && 'line-clamp-4'"
        >{{ descText }}</p>
        <button
          v-if="descText.length > 120"
          class="btn-ghost mt-1 !px-0 text-sm"
          :aria-label="descOpen ? '收起正文' : '展开正文'"
          @click="descOpen = !descOpen"
        >
          {{ descOpen ? '收起' : '展开' }}
          <IconChevronDown :size="15" class="transition-transform" :class="descOpen && 'rotate-180'" />
        </button>
        <div v-if="tags.length" class="mt-2 flex flex-wrap gap-1.5">
          <span v-for="t in tags" :key="t" class="chip">#{{ t }}</span>
        </div>
      </section>

      <section class="mt-4">
        <div class="flex items-center gap-2">
          <h3 class="text-aux font-medium text-ink-3">原文</h3>
          <span v-if="cur.item.script" class="ml-auto text-aux tabular-nums text-ink-3">{{ cur.item.script.length }} 字</span>
        </div>
        <p
          v-if="cur.item.script"
          class="mt-1.5 whitespace-pre-line break-words text-sm leading-6 text-ink-2"
          :class="!scriptOpen && cur.item.script.length > 240 && 'line-clamp-6'"
        >{{ cur.item.script }}</p>
        <p v-else class="mt-1.5 text-sm text-ink-3">这条还没有原文</p>
        <button
          v-if="cur.item.script.length > 240"
          class="btn-ghost mt-1 !px-0 text-sm"
          :aria-label="scriptOpen ? '收起原文' : '展开原文'"
          @click="scriptOpen = !scriptOpen"
        >
          {{ scriptOpen ? '收起' : '展开' }}
          <IconChevronDown :size="15" class="transition-transform" :class="scriptOpen && 'rotate-180'" />
        </button>
      </section>
    </template>

    <template #footer>
      <button class="btn shrink-0 !h-11 !w-11 !px-0" title="收进我的收藏" aria-label="收进我的收藏" @click="starNote(cur.item)">
        <IconStar :size="18" />
      </button>
      <button class="btn-ai h-11 min-w-0 flex-1" :disabled="!cur.item.script" :title="cur.item.script ? '一键同款' : '这条还没有原文'" @click="openClone(cur.item)">
        <IconWandSparkles :size="18" class="shrink-0" />
        一键同款
      </button>
    </template>
  </DetailDrawer>

  <!-- ============ 进货口弹层 ============ -->
  <ViralSearchModal v-if="searchOpen" @close="searchOpen = false" @done="onSearchDone" />
  <ViralScopeModal v-if="scopeOpen" scope="viral" :run-at="lastViralAt" @close="scopeOpen = false" />

  <!-- ============ 一键同款：从榜上直接起复刻 ============ -->
  <CloneViralModal
    v-if="cloneRow"
    :source="{
      file: `content/${cloneRow.item.file}`,
      title: cloneRow.item.title,
      platform: labelOf(cloneRow.item.platform),
      format: cloneRow.item.format,
      author: cloneRow.item.author,
      likes: cloneRow.item.likes,
      coverImage: cloneRow.item.coverImage,
      images: cloneRow.item.images,
      video: cloneRow.item.videoFile ? `/${cloneRow.item.videoFile}` : '',
    }"
    @close="cloneFor = null"
  />
</template>
