<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { readings, holdSelfWrite, lastFavoriteAt } from '../data/store'
import type { Reading } from '../data/store'
import FilterSelect from '../components/FilterSelect.vue'
import SearchField from '../components/SearchField.vue'
import NoteCard from '../components/NoteCard.vue'
import CoverWall from '../components/CoverWall.vue'
import CardChip from '../components/CardChip.vue'
import DetailDrawer from '../components/DetailDrawer.vue'
import type { DrawerItem } from '../components/DetailDrawer.vue'
import CaptureDetail from '../components/CaptureDetail.vue'
import type { CaptureSource } from '../components/CaptureDetail.vue'
import FavoritesConfigModal from '../components/FavoritesConfigModal.vue'
import CloneViralModal from '../components/CloneViralModal.vue'
import SyncButton from '../components/SyncButton.vue'
import { useToast } from '../lib/useToast'
import { useGenerate } from '../lib/useGenerate'
import { Check as IconCheck, CheckCheck as IconCheckCheck, CircleAlert as IconCircleAlert, CircleX as IconCircleX, Flame as IconFlame, LoaderCircle as IconLoaderCircle, Puzzle as IconPuzzle, SlidersHorizontal as IconSlidersHorizontal, Star as IconStar, Trash2 as IconTrash2 } from 'lucide-vue-next'

const { t } = useI18n()
const { toast } = useToast()
const goFavorites = () => (location.hash = '#/favorites')

const idFromHash = () => {
  const seg = location.hash.replace(/^#\/?/, '').split('/')[1] || ''
  return seg ? decodeURIComponent(seg) : ''
}
const openId = ref<string | null>(idFromHash() || null)

window.addEventListener('hashchange', () => {
  const id = idFromHash()
  if (id !== openId.value) openId.value = id || null
})
watch(openId, (id) => {
  const target = id ? `/inspiration/${encodeURIComponent(id)}` : '/inspiration'
  if (location.hash !== `#${target}`) location.hash = target
})

const selected = computed(() => readings.find((r) => r.id === openId.value) || null)

const cur = computed(() => selected.value as Reading)

const curSource = computed<CaptureSource>(() => {
  const r = cur.value
  return {
    desc: r.desc, tags: r.tags, script: r.script, images: r.images, analysis: r.analysis, analyzedAt: r.analyzedAt,
    title: r.title, likes: r.likes, collects: r.collects, comments: r.comments,
  }
})


const isUsed = (r: Reading) => !!r.convertedTopic

const pool = computed(() => readings.filter((r) => !r.saved || isUsed(r)))

const selectedState = ref<string | null>(null)
const state = computed({
  get: () => selectedState.value ?? (pool.value.length && pool.value.every(isUsed) ? 'all' : ''),
  set: (value: string) => { selectedState.value = value },
})
const stateOptions = computed(() => [
  { value: '', label: t('inspiration.stateUnused') },
  { value: 'used', label: t('inspiration.stateUsed') },
  { value: 'all', label: t('common.all') },
])
const base = computed(() =>
  pool.value.filter((r) => (state.value === 'used' ? isUsed(r) : state.value === 'all' ? true : !isUsed(r))),
)


const group = ref('')
const isFavorite = (r: Reading) => r.source === 'favorite'


const sort = ref<'new' | 'hot'>('new')
const sorts = computed(() => [
  { id: 'new' as const, label: t('inspiration.sortNew') },
  { id: 'hot' as const, label: t('inspiration.sortHot') },
])


const groupOptions = computed(() => {
  const favorite = base.value.filter(isFavorite).length
  const curated = base.value.length - favorite
  return [
    { value: '', label: t('inspiration.groupAll') },
    { value: 'curated', label: t('inspiration.groupCurated', { n: curated }) },
    ...(readings.some(isFavorite) ? [{ value: 'favorite', label: t('inspiration.groupFavorite', { n: favorite }) }] : []),
  ]
})

const plat = ref('')
const platformOf = (r: Reading) => (r.platform === '小红书' || r.platform === '抖音' ? r.platform : '')
const platOptions = computed(() => {
  const set = new Set<string>()
  for (const r of base.value) {
    const p = platformOf(r)
    if (p) set.add(p)
  }
  return [{ value: '', label: t('inspiration.platAll') }, ...[...set].map((p) => ({ value: p, label: p, logo: p }))]
})

const fmt = ref('')
const fmtOptions = computed(() => [
  { value: '', label: t('inspiration.fmtAll') },
  { value: 'image', label: t('inspiration.fmtImage') },
  { value: 'video', label: t('inspiration.fmtVideo') },
])


const days = ref('')
const dayOptions = computed(() => [
  { value: '', label: t('inspiration.daysAll') },
  { value: '3', label: t('inspiration.days3') },
  { value: '7', label: t('inspiration.days7') },
  { value: '30', label: t('inspiration.days30') },
])
function collectedWithin(r: Reading, n: number) {
  const t = Date.parse(r.collectedAt || '')
  return Number.isFinite(t) && Date.now() - t <= n * 864e5
}

const q = ref('')

const filterOn = computed(() => !!(group.value || plat.value || fmt.value || days.value || q.value.trim() || selectedState.value !== null))
function clearFilters() {
  group.value = ''
  plat.value = ''
  fmt.value = ''
  days.value = ''
  q.value = ''
  selectedState.value = null
}


function heatOf(r: Reading) {
  const m = (r.likes || '').match(/^([\d.]+)\s*([万亿])?/)
  if (!m) return 0
  const n = parseFloat(m[1])
  return Number.isFinite(n) ? n * (m[2] === '万' ? 1e4 : m[2] === '亿' ? 1e8 : 1) : 0
}


const newestFirst = (a: Reading, b: Reading) =>
  (b.collectedAt || '').localeCompare(a.collectedAt || '')
  || (a.favOrder ?? Number.MAX_SAFE_INTEGER) - (b.favOrder ?? Number.MAX_SAFE_INTEGER)

const shown = computed(() => {
  const kw = q.value.trim().toLowerCase()
  const rows = base.value.filter((r) => {
    if (group.value === 'favorite' && !isFavorite(r)) return false
    if (group.value === 'curated' && isFavorite(r)) return false
    if (plat.value && platformOf(r) !== plat.value) return false
    if (fmt.value && r.format !== fmt.value) return false
    if (days.value && !collectedWithin(r, Number(days.value))) return false
    if (kw && !`${r.title} ${r.author} ${r.tags} ${r.excerpt}`.toLowerCase().includes(kw)) return false
    return true
  })
  if (sort.value === 'hot') return [...rows].sort((a, b) => heatOf(b) - heatOf(a))
  return [...rows].sort(newestFirst)
})


const drawerItems = computed<DrawerItem[]>(() =>
  shown.value.map((r) => ({
    id: r.id,
    title: r.title,
    url: r.url,
    coverImage: r.coverImage,
    images: r.images,
    videoUrl: r.videoUrl,
  })),
)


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


function authorOf(r: Reading) {
  const s = r.source || ''
  if (s === 'favorite') return t('inspiration.authorFavorite', { platform: r.platform, author: r.author })
  if (!s || s === 'link') return t('inspiration.authorLink')
  return s.replace(/^(小红书|抖音)\s*@?/, '')
}


function starNote(r: Reading) {
  holdSelfWrite()
  fetch('/__saved', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: `content/${r.file}` }),
  })
    .then((resp) => resp.json())
    .then((o) => {
      if (!o.ok) return toast(o.error || t('inspiration.toastOpFail'))
      toast(t('inspiration.toastAddedFav'))
      openId.value = null
    })
}


const cloneFor = ref<string | null>(null)
watch(openId, (id) => { if (id !== cloneFor.value) cloneFor.value = null })

function openClone(r: Reading) {
  openId.value = r.id
  if (!r.script) return toast(t('inspiration.toastNoScriptYet'), 'fail')
  cloneFor.value = r.id
}


function archiveNote(r: Reading) {
  holdSelfWrite()
  fetch(`/__note?file=${encodeURIComponent(`content/${r.file}`)}`, { method: 'DELETE' })
    .then((resp) => resp.json())
    .then((o) => {
      if (!o.ok) return toast(o.error || t('inspiration.toastOpFail'))
      toast(t('inspiration.toastArchived'))
      openId.value = null
    })
}


const scriptBusy = ref('')
function rerunScript(r: Reading) {
  scriptBusy.value = r.id
  fetch('/__script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: `content/${r.file}` }),
  })
    .then((resp) => resp.json())
    .then((o) => toast(o.ok ? t('inspiration.toastGenChars', { n: o.chars }) : t('inspiration.toastGenFail', { error: o.error || t('inspiration.toastGenFailRetry') }), o.ok ? 'ok' : 'fail'))
    .catch(() => toast(t('inspiration.toastGenFailRetry'), 'fail'))
    .finally(() => (scriptBusy.value = ''))
}


const gen = useGenerate()
function runTeardown(r: Reading) {
  gen.teardown(`content/${r.file}`).then((e) => e && toast(e))
}


const goCollectGuide = () => (location.hash = '#/collect-guide')


const configOpen = ref(false)
</script>

<template>
  <div class="flex flex-col">
    
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('inspiration.searchPlaceholder')" :label="t('inspiration.searchLabel')" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <SyncButton quiet task="favorites" :at="lastFavoriteAt" :run-label="t('inspiration.syncFavorites')" />
          <button class="btn-ghost !px-2" :aria-label="t('inspiration.collectConfig')" :title="t('inspiration.collectConfig')" @click="configOpen = true">
            <IconSlidersHorizontal :size="15" />
          </button>
          <button class="btn-ghost !px-2" :aria-label="t('inspiration.collectPlugin')" :title="t('inspiration.collectPlugin')" @click="goCollectGuide">
            <IconPuzzle :size="15" />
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
          <FilterSelect v-model="state" :placeholder="t('inspiration.filterState')" :options="stateOptions" />
          <FilterSelect v-model="group" :placeholder="t('inspiration.filterSource')" :options="groupOptions" />
          <FilterSelect v-model="days" :placeholder="t('inspiration.filterTime')" :options="dayOptions" />
          <FilterSelect v-model="plat" :placeholder="t('inspiration.filterPlatform')" :options="platOptions" />
          <FilterSelect v-model="fmt" :placeholder="t('inspiration.filterType')" :options="fmtOptions" />
          <button v-if="filterOn" class="btn-ghost !px-2" :aria-label="t('common.clearFilters')" :title="t('common.clearFilters')" @click="clearFilters">
            <IconCircleX :size="15" />
          </button>
        </div>
      </div>
    </div>

    <div v-if="!shown.length" class="flex flex-col items-center gap-3 py-16 text-center">
      <IconPuzzle :size="28" class="text-ink-3" />
      <p class="text-sm text-ink-2">
        {{ filterOn ? t('inspiration.emptyNoMatch') : readings.length ? t('inspiration.emptyMoved') : t('inspiration.emptyNone') }}
      </p>
      <button v-if="filterOn" class="btn" @click="clearFilters">{{ t('common.clearFilters') }}</button>
      <button v-else-if="readings.length" class="btn" @click="goFavorites">{{ t('inspiration.openFavorites') }}</button>
      <button v-else class="btn" @click="goCollectGuide">{{ t('inspiration.openPlugin') }}</button>
    </div>

    
    <CoverWall v-if="shown.length" :items="visible" :item-key="(r) => r.id">
      <template #default="{ item: r }">
      <NoteCard
        :seed="r.id"
        :heading="r.title"
        :cover-image="r.coverImage"
        :format="r.format"
        :page-count="r.images.length"
        :likes="r.likes"
        :video-url="r.videoUrl"
        @click="openId = r.id"
      >
        <template #chip>
          <CardChip v-if="isUsed(r)" :label="t('inspiration.chipUsed')"><IconCheckCheck :size="13" /></CardChip>
          <CardChip v-else-if="r.analysis" :label="t('inspiration.chipAnalyzed')"><IconCheck :size="13" /></CardChip>
          <CardChip v-else-if="!r.script" tone="warn" :label="t('inspiration.chipNoScript')"><IconCircleAlert :size="13" /></CardChip>
        </template>
        <template #actions>
          <button
            class="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[rgba(255,255,255,0.12)] text-[#F5FBFF] transition-colors duration-300 hover:bg-[rgba(255,255,255,0.22)]"
            :title="t('inspiration.star')"
            :aria-label="t('inspiration.star')"
            @click.stop="starNote(r)"
          >
            <IconStar :size="22" />
          </button>
          <button
            class="btn-ai h-11 min-w-0 flex-1"
            :class="!r.script && 'opacity-45'"
            :title="r.script ? t('inspiration.clone') : t('inspiration.cloneNoScript')"
            @click.stop="openClone(r)"
          >
            {{ t('inspiration.clone') }}
          </button>
        </template>
      </NoteCard>
      </template>
    </CoverWall>

    
    <div ref="sentinelEl" class="flex h-12 items-center justify-center">
      <span v-if="loadingMore" class="flex items-center gap-2 text-sm text-ink-3">
        <IconLoaderCircle :size="15" class="animate-spin" />
        {{ t('inspiration.loading') }}
      </span>
    </div>
  </div>

  
  <DetailDrawer
    :items="drawerItems"
    :current="openId || ''"
    :label="t('inspiration.drawerLabel')"
    @select="(id) => (openId = id)"
    @close="openId = null"
  >
    <template #meta>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
        <span class="flex items-center gap-1 tabular-nums text-ink" :title="t('inspiration.statsTitle', { likes: cur.likes || t('inspiration.na'), collects: cur.collects || t('inspiration.na'), comments: cur.comments || t('inspiration.na') })">
          <IconFlame :size="15" class="shrink-0 text-orange-400" />
          {{ cur.likes || '—' }} {{ t('inspiration.likesSuffix') }}<template v-if="cur.collects"> · {{ cur.collects }} {{ t('inspiration.collectsSuffix') }}</template><template v-if="cur.comments"> · {{ cur.comments }} {{ t('inspiration.commentsSuffix') }}</template>
        </span>
        <span>{{ authorOf(cur) }}</span>
        <span v-if="cur.postedAt">{{ cur.postedAt }}</span>
      </div>
    </template>

    <template #default="{ page, goPage }">
      <CaptureDetail
        :source="curSource"
        :file="cur.file"
        :page="page"
        :script-busy="scriptBusy === cur.id"
        :teardown-busy="gen.runningKind.value === 'teardown'"
        @refresh-script="rerunScript(cur)"
        @teardown="runTeardown(cur)"
        @go-page="goPage"
      />
    </template>

    <template #footer>
      <button class="btn-ghost shrink-0 !h-11 !w-11 !px-0 !text-red-600" :title="t('inspiration.archiveTitle')" :aria-label="t('inspiration.archive')" @click="archiveNote(cur)">
        <IconTrash2 :size="18" />
      </button>
      <button
        class="btn shrink-0 !h-11 !w-11 !px-0"
        :title="t('inspiration.star')"
        :aria-label="t('inspiration.star')"
        @click="starNote(cur)"
      >
        <IconStar :size="18" />
      </button>
      <button class="btn-ai h-11 min-w-0 flex-1" :class="!cur.script && 'opacity-45'" :title="cur.script ? t('inspiration.clone') : t('inspiration.cloneNoScript')" @click="openClone(cur)">
        {{ t('inspiration.clone') }}
      </button>
    </template>
  </DetailDrawer>

  
  <CloneViralModal
    v-if="selected && cloneFor === selected.id"
    :source="{
      file: `content/${selected.file}`, title: selected.title, platform: selected.platform,
      format: selected.format, author: selected.author, likes: selected.likes,
      collects: selected.collects, comments: selected.comments,
      coverImage: selected.coverImage, images: selected.images, video: selected.videoUrl,
      script: selected.script, analysis: selected.analysis,
    }"
    @close="cloneFor = null"
  />

  <FavoritesConfigModal v-if="configOpen" @close="configOpen = false" />
</template>
