<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { lastViralAt, viral, PLATFORM_META, holdSelfWrite, isRemote } from '../data/store'
import type { ViralItem } from '../data/store'
import SearchField from '../components/SearchField.vue'
import FilterSelect from '../components/FilterSelect.vue'
import PlatformLogo from '../components/PlatformLogo.vue'
import NoteCard from '../components/NoteCard.vue'
import CoverWall from '../components/CoverWall.vue'
import CardChip from '../components/CardChip.vue'
import DetailDrawer from '../components/DetailDrawer.vue'
import type { DrawerItem } from '../components/DetailDrawer.vue'
import CaptureDetail from '../components/CaptureDetail.vue'
import type { CaptureSource } from '../components/CaptureDetail.vue'
import ClientOnly from '../components/ClientOnly.vue'
import ViralScopeModal from '../components/ViralScopeModal.vue'
import ViralSearchModal from '../components/ViralSearchModal.vue'
import CloneViralModal from '../components/CloneViralModal.vue'
import CloneSkinModal from '../components/CloneSkinModal.vue'
import { useGenerate } from '../lib/useGenerate'
import { useToast } from '../lib/useToast'
import { useI18n } from 'vue-i18n'
import { Check as IconCheck, CircleAlert as IconCircleAlert, CircleX as IconCircleX, Flame as IconFlame, Images as IconImages, LoaderCircle as IconLoaderCircle, SlidersHorizontal as IconSlidersHorizontal, Star as IconStar, Trash2 as IconTrash2 } from 'lucide-vue-next'

const { t } = useI18n()
const { toast } = useToast()
const goFavorites = () => (location.hash = '#/favorites')


const scopeOpen = ref(false)


const searchOpen = ref(false)
function onSearchDone(saved: number) {
  searchOpen.value = false
  toast(t('viral.view.added', { n: saved }), 'ok')
}


const gen = useGenerate()
function runTeardown(v: ViralItem) {
  gen.teardown(`content/${v.file}`).then((e) => e && toast(e))
}


const pool = computed(() => viral.filter((v) => !v.saved))

const platforms = computed(() => [...new Set(pool.value.map((v) => v.platform))])
const labelOf = (p: string) => PLATFORM_META[p]?.label ?? p


const q = ref('')

const sort = ref<'new' | 'hot'>('new')
const sorts = computed(() => [
  { id: 'new' as const, label: t('viral.view.sortNewest') },
  { id: 'hot' as const, label: t('viral.view.sortHot') },
])
const plat = ref('')
const fmt = ref('')
const platOptions = computed(() => [
  { value: '', label: t('viral.view.allPlatforms') },
  ...(platforms.value.length > 1 ? platforms.value.map((p) => ({ value: p, label: t('viral.view.platCount', { label: labelOf(p), n: pool.value.filter((v) => v.platform === p).length }), logo: labelOf(p) })) : []),
])
const fmtOptions = computed(() => [
  { value: '', label: t('viral.view.allTypes') },
  { value: 'image', label: t('common.formatImage') },
  { value: 'video', label: t('common.formatVideo') },
])

const days = ref('')
const dayOptions = computed(() => [
  { value: '', label: t('viral.view.allDays') },
  { value: '3', label: t('viral.view.days3') },
  { value: '7', label: t('viral.view.days7') },
  { value: '30', label: t('viral.view.days30') },
])
function publishedWithin(v: ViralItem, n: number) {
  const t = Date.parse(v.publishedAt || '')
  return Number.isFinite(t) && Date.now() - t <= n * 864e5
}

const filterOn = computed(() => !!(plat.value || fmt.value || days.value || q.value))
function clearFilters() {
  plat.value = ''
  fmt.value = ''
  days.value = ''
  q.value = ''
}


function heatOf(v: ViralItem) {
  return v.heat || 0
}


const fmtDur = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`

const shown = computed(() => {
  const kw = q.value.trim().toLowerCase()
  const rows = pool.value.filter((v) => {
    if (plat.value && v.platform !== plat.value) return false
    if (fmt.value && v.format !== fmt.value) return false
    if (days.value && !publishedWithin(v, Number(days.value))) return false
    if (kw && !`${v.title} ${v.author} ${v.keyword}`.toLowerCase().includes(kw)) return false
    return true
  })
  if (sort.value === 'hot') return [...rows].sort((a, b) => heatOf(b) - heatOf(a))
  return [...rows].sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''))
})


const openId = ref<string | null>(null)
const selected = computed(() => viral.find((v) => v.id === openId.value) || null)

const cur = computed(() => selected.value as ViralItem)

const drawerItems = computed<DrawerItem[]>(() =>
  shown.value.map((v) => ({
    id: v.id,
    title: v.title,
    url: v.url,
    coverImage: v.coverImage,
    images: v.images,
    videoUrl: v.videoFile,
  })),
)


const curSource = computed<CaptureSource>(() => {
  const v = cur.value
  return {
    desc: v.desc, tags: v.tags, script: v.script, images: v.images, analysis: v.analysis, analyzedAt: v.analyzedAt,
    title: v.title, likes: v.likes, collects: v.collects, comments: v.comments,
  }
})


const cloneFor = ref<string | null>(null)
const skinFor = ref<string | null>(null)
watch(openId, (id) => {
  if (id !== cloneFor.value) cloneFor.value = null
  if (id !== skinFor.value) skinFor.value = null
})


function openClone(v: ViralItem) {
  if (!v.script) return
  openId.value = v.id
  cloneFor.value = v.id
}


function openSkin(v: ViralItem) {
  if (!v.images.length) return
  openId.value = v.id
  skinFor.value = v.id
}
function onSkinSaved() {
  skinFor.value = null
  toast(t('viral.view.skinSaved'), 'ok')
}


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


function starNote(v: ViralItem) {
  holdSelfWrite()
  fetch('/__saved', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: `content/${v.file}` }),
  })
    .then((r) => r.json())
    .then((o) => {
      if (!o.ok) return toast(o.error || t('viral.view.failGeneric'), 'fail')
      toast(t('viral.view.favorited'))
      openId.value = null
    })
}


function removeViral(v: ViralItem) {
  holdSelfWrite()
  fetch(`/__viral?file=${encodeURIComponent(`content/${v.file}`)}`, { method: 'DELETE' })
    .then((r) => r.json())
    .then((o) => {
      if (!o.ok) return toast(o.error || t('viral.view.failGeneric'), 'fail')
      toast(t('viral.view.deleted'))
      openId.value = null
    })
}


const scriptBusy = ref('')
function captureScript(v: ViralItem) {
  if (scriptBusy.value) return
  scriptBusy.value = v.id
  fetch('/__script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: `content/${v.file}` }),
  })
    .then((r) => r.json())
    .then((o) => toast(o.ok ? t('viral.view.scriptOk', { n: o.chars }) : t('viral.view.scriptFail', { error: o.error || t('viral.view.scriptFailRetry') }), o.ok ? 'ok' : 'fail'))
    .catch(() => toast(t('viral.view.scriptFailRetry'), 'fail'))
    .finally(() => (scriptBusy.value = ''))
}

</script>

<template>
  <div class="flex flex-col">
    
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('viral.view.searchPlaceholder')" :label="t('viral.view.searchLabel')" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          
          <ClientOnly v-if="isRemote" :what="t('viral.view.remoteWhat')" />
          <button v-else class="btn-ghost !px-2" :aria-label="t('viral.view.searchAria')" :title="t('viral.view.searchTitle')" @click="searchOpen = true">
            <IconFlame :size="15" />
          </button>
          
          <button class="btn-ghost !px-2" :aria-label="t('viral.view.scopeAria')" :title="t('viral.view.scopeTitle')" @click="scopeOpen = true">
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
          <FilterSelect v-if="platOptions.length > 1" v-model="plat" :placeholder="t('viral.view.filterPlatform')" :options="platOptions" />
          <FilterSelect v-model="fmt" :placeholder="t('viral.view.filterFormat')" :options="fmtOptions" />
          <FilterSelect v-model="days" :placeholder="t('viral.view.filterDays')" :options="dayOptions" />
          <button v-if="filterOn" class="btn-ghost !px-2" :aria-label="t('common.clearFilters')" :title="t('common.clearFilters')" @click="clearFilters">
            <IconCircleX :size="15" />
          </button>
        </div>
      </div>
    </div>

    <p v-if="!shown.length && filterOn" class="py-16 text-center text-sm text-ink-2">
      {{ t('viral.view.emptyFiltered') }}
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="clearFilters">{{ t('common.resetFilters') }}</button>
      {{ t('history.viewAll') }}
    </p>
    <p v-else-if="!shown.length && !pool.length && viral.length" class="py-16 text-center text-sm text-ink-2">
      {{ t('viral.view.emptyAllFav') }}
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="goFavorites">{{ t('viral.view.goFavorites') }}</button>。
    </p>
    <p v-else-if="!shown.length" class="py-16 text-center text-sm text-ink-2">
      {{ t('viral.view.emptyNone') }}
    </p>

    
    <CoverWall v-if="shown.length" :items="visible" :item-key="(v) => v.id">
      <template #default="{ item: v }">
      <NoteCard
        :seed="v.id"
        :heading="v.title"
        :cover-image="v.coverImage"
        :format="v.format"
        :page-count="v.images.length"
        :likes="v.likes"
        :video-url="v.videoFile"
        @click="openId = v.id"
      >
        <template #chip>
          <CardChip v-if="v.analysis" :label="t('viral.view.chipAnalyzed')"><IconCheck :size="13" /></CardChip>
          <CardChip v-else-if="!v.script" tone="warn" :label="t('viral.view.chipNoScript')"><IconCircleAlert :size="13" /></CardChip>
        </template>
        <template #actions>
          <button
            class="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[rgba(255,255,255,0.12)] text-[#F5FBFF] transition-colors duration-300 hover:bg-[rgba(255,255,255,0.22)]"
            :title="t('viral.view.favoriteTitle')"
            :aria-label="t('viral.view.favoriteAria')"
            @click.stop="starNote(v)"
          >
            <IconStar :size="22" />
          </button>
          <button
            class="btn-ai h-11 min-w-0 flex-1"
            :disabled="!v.script"
            :title="v.script ? t('viral.view.cloneTitle') : t('viral.view.cloneNoScript')"
            @click.stop="openClone(v)"
          >
            {{ t('viral.view.cloneTitle') }}
          </button>
        </template>
      </NoteCard>
      </template>
    </CoverWall>

    
    <div ref="sentinelEl" class="flex h-12 items-center justify-center">
      <span v-if="loadingMore" class="flex items-center gap-2 text-sm text-ink-3">
        <IconLoaderCircle :size="15" class="animate-spin" />
        {{ t('common.loading') }}
      </span>
    </div>
  </div>

  
  <DetailDrawer
    :items="drawerItems"
    :current="openId || ''"
    :label="t('viral.view.drawerLabel')"
    @select="(id) => (openId = id)"
    @close="openId = null"
  >
    <template #meta>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
        <span class="flex items-center gap-1 tabular-nums text-ink" :title="t('viral.view.heatTitle', { likes: cur.likes || t('viral.view.heatNone'), collects: cur.collects || t('viral.view.heatNone'), comments: cur.comments || t('viral.view.heatNone') })">
          <IconFlame :size="15" class="shrink-0 text-orange-400" />
          {{ cur.likes || '—' }} {{ t('viral.view.likesSuffix') }}<template v-if="cur.collects"> · {{ cur.collects }} {{ t('viral.view.collectsSuffix') }}</template><template v-if="cur.comments"> · {{ cur.comments }} {{ t('viral.view.commentsSuffix') }}</template>
        </span>
        <span v-if="cur.durationSec" class="tabular-nums">{{ fmtDur(cur.durationSec) }}</span>
        <span>{{ cur.author || t('viral.view.authorUnknown') }}</span>
        <span class="flex items-center gap-1.5"><PlatformLogo :platform="labelOf(cur.platform)" :size="14" />{{ labelOf(cur.platform) }}</span>
        <span :title="t('viral.view.capturedAt', { at: cur.capturedAt })">{{ t('viral.view.publishedAt', { at: cur.publishedAt }) }}</span>
        <span v-if="cur.keyword">{{ t('viral.view.keywordLabel', { kw: cur.keyword }) }}</span>
      </div>
    </template>

    <template #default="{ page, goPage }">
      <CaptureDetail
        :source="curSource"
        :file="cur.file"
        :page="page"
        :script-busy="scriptBusy === cur.id"
        :teardown-busy="gen.runningKind.value === 'teardown'"
        @refresh-script="captureScript(cur)"
        @teardown="runTeardown(cur)"
        @go-page="goPage"
      />
    </template>

    <template #footer>
      <button class="btn-ghost shrink-0 !h-11 !w-11 !px-0 !text-red-600" :title="t('common.delete')" :aria-label="t('viral.view.deleteAria')" @click="removeViral(cur)">
        <IconTrash2 :size="18" />
      </button>
      <button
        class="btn shrink-0 !h-11 !w-11 !px-0"
        :title="t('viral.view.favoriteTitle')"
        :aria-label="t('viral.view.favoriteAria')"
        @click="starNote(cur)"
      >
        <IconStar :size="18" />
      </button>
      <button class="btn-ai h-11 min-w-0 flex-1" :disabled="!cur.script" :title="cur.script ? t('viral.view.cloneTitle') : t('viral.view.cloneNoScript')" @click="openClone(cur)">
        {{ t('viral.view.cloneTitle') }}
      </button>
      <button
        class="btn shrink-0 !h-11 !px-3"
        :disabled="!cur.images.length"
        :title="cur.images.length ? t('viral.view.skinTitle') : t('viral.view.skinNoImage')"
        @click="openSkin(cur)"
      >
        <IconImages :size="15" class="shrink-0" />
        {{ t('viral.view.skinBtn') }}
      </button>
    </template>
  </DetailDrawer>

  
  <ViralSearchModal v-if="searchOpen" @close="searchOpen = false" @done="onSearchDone" />

  
  <ViralScopeModal v-if="scopeOpen" scope="viral" :run-at="lastViralAt" @close="scopeOpen = false" />

  
  <CloneViralModal
    v-if="selected && cloneFor === selected.id"
    :source="{
      file: `content/${selected.file}`, title: selected.title, platform: labelOf(selected.platform),
      format: selected.format, author: selected.author, likes: selected.likes,
      collects: selected.collects, comments: selected.comments,
      coverImage: selected.coverImage, images: selected.images,
      video: selected.videoFile ? `/${selected.videoFile}` : '',
      script: selected.script, analysis: selected.analysis,
    }"
    @close="cloneFor = null"
  />

  
  <CloneSkinModal
    v-if="selected && skinFor === selected.id"
    :shots="selected.images"
    :source="{ title: selected.title, platform: labelOf(selected.platform), noteId: selected.id }"
    @close="skinFor = null"
    @saved="onSkinSaved"
  />
</template>
