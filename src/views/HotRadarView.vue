<script setup lang="ts">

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
import { useI18n } from 'vue-i18n'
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
} from 'lucide-vue-next'

const { t } = useI18n()
const { toast } = useToast()
const labelOf = (p: string) => PLATFORM_META[p]?.label ?? p


function noteTag(v: ViralItem): string {
  return (v.tags || '').split(/[\s,，]+/).map((t) => t.replace(/^#/, '').trim()).find(Boolean) || ''
}


const rows = computed(() => radarRows(viral))
const pool = computed(() => rows.value.filter((r) => !r.item.saved))


const scopeOpen = ref(false)
const goFavorites = () => (location.hash = '#/favorites')
const searchOpen = ref(false)
function onSearchDone(saved: number) {
  searchOpen.value = false
  toast(t('viral.view.added', { n: saved }), 'ok')
}


const q = ref('')
const sort = ref<'factor' | 'hot' | 'new'>('factor')
const sorts = computed(() => [
  { id: 'factor' as const, label: t('viral.hot.sortFactor') },
  { id: 'hot' as const, label: t('viral.hot.sortHot') },
  { id: 'new' as const, label: t('viral.hot.sortNewest') },
])
const plat = ref('')
const days = ref('')
const darkHorseFilter = ref<boolean | null>(null)
const onlyDarkHorse = computed({
  get: () => darkHorseFilter.value ?? pool.value.some((row) => row.factor >= DARK_HORSE),
  set: (value: boolean) => { darkHorseFilter.value = value },
})

const platOptions = computed(() => [
  { value: '', label: t('viral.hot.allPlatforms') },
  ...[...new Set(pool.value.map((r) => r.item.platform))].map((p) => ({
    value: p,
    label: t('viral.hot.platCount', { label: labelOf(p), n: pool.value.filter((r) => r.item.platform === p).length }),
    logo: labelOf(p),
  })),
])
const dayOptions = computed(() => [
  { value: '', label: t('viral.hot.allDays') },
  { value: '30', label: t('viral.hot.days30') },
  { value: '90', label: t('viral.hot.days90') },
  { value: '365', label: t('viral.hot.days365') },
])

const filterOn = computed(() => !!(plat.value || days.value || q.value.trim() || darkHorseFilter.value === true))
function clearFilters() {
  plat.value = ''
  days.value = ''
  q.value = ''
  onlyDarkHorse.value = false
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


const openId = ref<string | null>(null)
const selected = computed(() => rows.value.find((r) => r.item.id === openId.value) ?? null)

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



function starNote(v: ViralItem) {
  holdSelfWrite()
  fetch('/__saved', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: `content/${v.file}` }),
  })
    .then((r) => r.json())
    .then((o) => {
      if (!o.ok) return toast(o.action || errLine(o.error, t('viral.hot.failFavorite')), 'fail')
      toast(t('viral.hot.favorited'), 'ok')
      openId.value = null
    })
    .catch((e) => toast(errLine(e, t('viral.hot.failService')), 'fail'))
}


const cloneFor = ref<string | null>(null)
const cloneRow = computed(() => rows.value.find((r) => r.item.id === cloneFor.value) ?? null)
function openClone(v: ViralItem) {
  if (!v.script) return
  cloneFor.value = v.id
}
</script>

<template>
  <div class="flex flex-col">
    
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('viral.hot.searchPlaceholder')" :label="t('viral.hot.searchLabel')" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <ClientOnly v-if="isRemote" :what="t('viral.hot.remoteWhat')" />
          <button v-else class="btn-ghost !px-2" :aria-label="t('viral.hot.searchAria')" :title="t('viral.hot.searchTitle')" @click="searchOpen = true">
            <IconFlame :size="15" />
          </button>
          <button class="btn-ghost !px-2" :aria-label="t('viral.hot.scopeAria')" :title="t('viral.hot.scopeTitle')" @click="scopeOpen = true">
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
          <FilterSelect v-if="platOptions.length > 2" v-model="plat" :placeholder="t('viral.hot.filterPlatform')" :options="platOptions" />
          <FilterSelect v-model="days" :placeholder="t('viral.hot.filterDays')" :options="dayOptions" />
          <button
            class="seg shrink-0"
            :class="onlyDarkHorse && 'is-selected'"
            :aria-pressed="onlyDarkHorse"
            :title="t('viral.hot.onlyDarkHorseTitle', { n: DARK_HORSE })"
            @click="onlyDarkHorse = !onlyDarkHorse"
          >
            <IconTrendingUp :size="13" />
            {{ t('viral.hot.onlyDarkHorse') }}
          </button>
          <button v-if="filterOn" class="btn-ghost !px-2" :aria-label="t('common.clearFilters')" :title="t('common.clearFilters')" @click="clearFilters">
            <IconCircleX :size="15" />
          </button>
        </div>
      </div>
    </div>

    <div v-if="!shown.length" class="flex flex-col items-center gap-3 py-16 text-center">
      <IconTrendingUp :size="28" class="text-ink-3" />
      <p class="text-sm text-ink-2">
        {{ filterOn ? t('viral.hot.emptyFiltered') : viral.length ? t('viral.hot.emptySaved') : t('viral.hot.emptyNone') }}
      </p>
      <button v-if="filterOn" class="btn" @click="clearFilters">{{ t('common.clearFilters') }}</button>
      <button v-else-if="viral.length" class="btn" @click="goFavorites">{{ t('viral.hot.goFavorites') }}</button>
      <button v-else class="btn" @click="scopeOpen = true">{{ t('viral.hot.scopeTitle') }}</button>
    </div>

    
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
                :title="t('viral.hot.factorTitle', { heat: heatText(r.item.heat), baseline: heatText(r.baseline) })"
              >
                <IconFlame :size="13" class="text-orange-500" />
                {{ factorText(r.factor) }}
              </span>
              <span v-if="!onlyDarkHorse && r.factor >= DARK_HORSE" class="chip shrink-0 !gap-1">
                <IconTrendingUp :size="13" />
                {{ t('viral.hot.chipDarkHorse') }}
              </span>
              <button
                class="btn-ghost ml-auto shrink-0 !px-1.5"
                :aria-label="t('viral.hot.favoriteAria')"
                :title="t('viral.hot.favoriteTitle')"
                @click.stop="starNote(r.item)"
              >
                <IconStar :size="15" />
              </button>
            </div>
            <h3 class="mt-2 line-clamp-2 text-sm font-medium leading-5 text-ink">{{ r.item.title }}</h3>
            <div class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
              <span class="max-w-[10rem] truncate">{{ r.item.author || t('viral.hot.authorUnknown') }}</span>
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
          <span class="ml-auto text-ink-3" :title="t('viral.hot.baselineTitle')">{{ t('viral.hot.baselineLabel', { n: heatText(r.baseline) }) }}</span>
        </div>

        <div class="mt-3">
          <button
            class="btn-ai h-9 w-full"
            :disabled="!r.item.script"
            :title="r.item.script ? t('viral.view.cloneTitle') : t('viral.view.cloneNoScript')"
            @click.stop="openClone(r.item)"
          >
            {{ t('viral.view.cloneTitle') }}
          </button>
        </div>
      </article>
    </div>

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
    :label="t('viral.hot.drawerLabel')"
    @select="(id) => (openId = id)"
    @close="openId = null"
  >
    <template #meta>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
        <span
          class="flex items-center gap-1 font-medium tabular-nums text-ink"
          :title="t('viral.hot.factorTitle', { heat: heatText(cur.item.heat), baseline: heatText(cur.baseline) })"
        >
          <IconFlame :size="15" class="shrink-0 text-orange-500" />
          {{ factorText(cur.factor) }}
        </span>
        <span class="tabular-nums" :title="t('viral.hot.baselineTitle')">{{ t('viral.hot.baselineLabel', { n: heatText(cur.baseline) }) }}</span>
        <span class="flex items-center gap-1 tabular-nums"><IconHeart :size="13" />{{ cur.item.likes || '—' }}</span>
        <span class="flex items-center gap-1 tabular-nums"><IconBookmark :size="13" />{{ cur.item.collects || '—' }}</span>
        <span class="flex items-center gap-1 tabular-nums"><IconMessageCircle :size="13" />{{ cur.item.comments || '—' }}</span>
        <span>{{ cur.item.author || t('viral.hot.authorUnknown') }}</span>
        <span class="flex items-center gap-1.5"><PlatformLogo :platform="labelOf(cur.item.platform)" :size="14" />{{ labelOf(cur.item.platform) }}</span>
        <span class="tabular-nums">{{ t('viral.view.publishedAt', { at: cur.item.publishedAt || '—' }) }}</span>
        <span v-if="noteTag(cur.item)" class="chip !py-0">#{{ noteTag(cur.item) }}</span>
      </div>
    </template>

    <template #default>
      <section v-if="descText || tags.length" class="mt-4">
        <h3 class="text-aux font-medium text-ink-3">{{ descText ? t('viral.hot.descTitle') : t('viral.hot.tagsTitle') }}</h3>
        <p
          v-if="descText"
          class="mt-1.5 whitespace-pre-line break-words text-sm leading-6 text-ink-2"
          :class="!descOpen && descText.length > 120 && 'line-clamp-4'"
        >{{ descText }}</p>
        <button
          v-if="descText.length > 120"
          class="btn-ghost mt-1 !px-0 text-sm"
          :aria-label="descOpen ? t('viral.hot.collapseDesc') : t('viral.hot.expandDesc')"
          @click="descOpen = !descOpen"
        >
          {{ descOpen ? t('viral.hot.collapse') : t('viral.hot.expand') }}
          <IconChevronDown :size="15" class="transition-transform" :class="descOpen && 'rotate-180'" />
        </button>
        <div v-if="tags.length" class="mt-2 flex flex-wrap gap-1.5">
          <span v-for="t in tags" :key="t" class="chip">#{{ t }}</span>
        </div>
      </section>

      <section class="mt-4">
        <div class="flex items-center gap-2">
          <h3 class="text-aux font-medium text-ink-3">{{ t('viral.hot.scriptTitle') }}</h3>
          <span v-if="cur.item.script" class="ml-auto text-aux tabular-nums text-ink-3">{{ t('viral.hot.scriptChars', { n: cur.item.script.length }) }}</span>
        </div>
        <p
          v-if="cur.item.script"
          class="mt-1.5 whitespace-pre-line break-words text-sm leading-6 text-ink-2"
          :class="!scriptOpen && cur.item.script.length > 240 && 'line-clamp-6'"
        >{{ cur.item.script }}</p>
        <p v-else class="mt-1.5 text-sm text-ink-3">{{ t('viral.hot.scriptNone') }}</p>
        <button
          v-if="cur.item.script.length > 240"
          class="btn-ghost mt-1 !px-0 text-sm"
          :aria-label="scriptOpen ? t('viral.hot.collapseScript') : t('viral.hot.expandScript')"
          @click="scriptOpen = !scriptOpen"
        >
          {{ scriptOpen ? t('viral.hot.collapse') : t('viral.hot.expand') }}
          <IconChevronDown :size="15" class="transition-transform" :class="scriptOpen && 'rotate-180'" />
        </button>
      </section>
    </template>

    <template #footer>
      <button class="btn shrink-0 !h-11 !w-11 !px-0" :title="t('viral.hot.favoriteTitle')" :aria-label="t('viral.hot.favoriteAria')" @click="starNote(cur.item)">
        <IconStar :size="18" />
      </button>
      <button class="btn-ai h-11 min-w-0 flex-1" :disabled="!cur.item.script" :title="cur.item.script ? t('viral.view.cloneTitle') : t('viral.view.cloneNoScript')" @click="openClone(cur.item)">
        {{ t('viral.view.cloneTitle') }}
      </button>
    </template>
  </DetailDrawer>

  
  <ViralSearchModal v-if="searchOpen" @close="searchOpen = false" @done="onSearchDone" />
  <ViralScopeModal v-if="scopeOpen" scope="viral" :run-at="lastViralAt" @close="scopeOpen = false" />

  
  <CloneViralModal
    v-if="cloneRow"
    :source="{
      file: `content/${cloneRow.item.file}`,
      title: cloneRow.item.title,
      platform: labelOf(cloneRow.item.platform),
      format: cloneRow.item.format,
      author: cloneRow.item.author,
      likes: cloneRow.item.likes,
      collects: cloneRow.item.collects,
      comments: cloneRow.item.comments,
      coverImage: cloneRow.item.coverImage,
      images: cloneRow.item.images,
      video: cloneRow.item.videoFile ? `/${cloneRow.item.videoFile}` : '',
      script: cloneRow.item.script,
      analysis: cloneRow.item.analysis,
    }"
    @close="cloneFor = null"
  />
</template>
