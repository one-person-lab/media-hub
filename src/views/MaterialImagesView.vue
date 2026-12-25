<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  absorbBroadcasts, cardPacks, cardThemes, candidateCardTemplates, materialTemplatePick,
  articles, isRemote, productProfiles, selectableCardTemplates, styleOfTheme, type CardTemplate,
} from '../data/store'
import { renderTemplateThumbs } from '../lib/useTemplateThumbs'
import { settleCloneVisual } from '../lib/cloneVisual'
import { countText } from '../utils/count'
import { isFavoriteTemplate, isFrequentTemplate, rankTemplates, toggleFavoriteTemplate } from '../lib/templatePreferences'
import FilterSelect from '../components/FilterSelect.vue'
import SelectMenu from '../components/SelectMenu.vue'
import DetailModal from '../components/DetailModal.vue'
import SearchField from '../components/SearchField.vue'
import HarvestModal from '../components/HarvestModal.vue'
import { useToast } from '../lib/useToast'
import { Bookmark, Check as IconCheck, Copy as IconCopy, Palette, ArrowUp as IconArrowUp, Flame as IconFlame, Image as IconImage, MousePointerClick as IconCursor, RotateCw as IconRotateCw, Trash2 as IconTrash2 } from 'lucide-vue-next'
import { copyToClipboard } from '../utils/clipboard'

const emit = defineEmits<{ go: [id: string] }>()
const { t } = useI18n()
const { toast } = useToast()

const views = computed(() => [
  { key: 'all', label: t('materialImages.viewAll') }, { key: 'frequent', label: t('materialImages.viewFrequent') },
  { key: 'favorites', label: t('materialImages.viewFavorites') }, { key: 'brand', label: t('materialImages.viewBrand') },
] as const)
const view = ref<string>('all')
const published = computed(() => {
  const result = new Map<string, { posts: number; views: number; measured: number; interactions: number }>()
  for (const article of articles) {
    const key = article.card?.data?.template
    if (!key || !(article.stage === 'published' || article.publishedPlatforms?.length || Object.keys(article.detected || {}).length || article.metrics?.link)) continue
    if (!article.metrics) continue
    const row = result.get(key) || { posts: 0, views: 0, measured: 0, interactions: 0 }
    row.posts++
    if (article.metrics.views != null) {
      row.views += article.metrics.views
      row.measured++
    }
    row.interactions += (article.metrics.likes || 0) + (article.metrics.comments || 0)
      + (article.metrics.collects || 0) + (article.metrics.shares || 0)
    result.set(key, row)
  }
  return result
})
const allTemplates = computed(() => [...selectableCardTemplates(), ...candidateCardTemplates()]
  .filter((t) => t.kind !== 'reference'))

const contentTypes = computed(() =>
  cardPacks.packs.slice().sort((a, b) => a.order - b.order).map((p) => ({ key: p.key, label: p.label })),
)

const ctLabel = (tpl: CardTemplate) => contentTypes.value.find((c) => c.key === tpl.contentType)?.label || t('materialImages.uncategorized')
const styleLabel = (tpl: CardTemplate) => {
  if (tpl.style) return cardThemes.styles.find((x) => x.key === tpl.style)?.label || tpl.style
  return styleOfTheme(tpl.theme)?.label || themeOf(tpl)?.label || ''
}
const ct = ref('')
const q = ref('')
const sort = ref('rec')
const themeOf = (tpl: CardTemplate) => cardThemes.themes.find((x) => x.key === tpl.theme)
const heatOf = (tpl: CardTemplate) => published.value.get(tpl.key)?.interactions || 0


function matches(t: CardTemplate, kw: string) {
  const hay = `${t.label} ${ctLabel(t)} ${styleLabel(t)} ${themeOf(t)?.label || ''} ${(t.shape || []).join(' ')} ${t.source?.title || ''}`.toLowerCase()
  return hay.includes(kw)
}
const filterBy = (arr: CardTemplate[]) => {
  const kw = q.value.trim().toLowerCase()
  const rows = arr.filter(
    (t) => (!ct.value || t.contentType === ct.value) && (!kw || matches(t, kw)),
  )
  return sort.value === 'hot'
    ? rows.sort((a, b) => heatOf(b) - heatOf(a))
    : rankTemplates(rows, view.value === 'frequent')
}
const list = computed(() => filterBy(allTemplates.value.filter((t) => {
  if (t.status === 'candidate') return false
  if (view.value === 'brand') return !!t.brand
  if (view.value === 'frequent') return isFrequentTemplate(t.key)
  if (view.value === 'favorites') return isFavoriteTemplate(t.key)
  return !t.brand
})))
const cands = computed(() => view.value === 'all' ? filterBy(candidateCardTemplates().filter((t) => !t.brand)) : [])
const filtered = computed(() => !!(ct.value || q.value.trim()))
const isCandidate = (tpl: CardTemplate) => tpl.status === 'candidate'
const groups = computed(() => [
  { key: 'active', title: '', items: list.value },
  ...(cands.value.length ? [{ key: 'candidate', title: t('materialImages.candidateGroup'), items: cands.value }] : []),
])


const localStatus = ref<Record<string, string>>({})
const bust = ref<Record<string, number>>({})
const statusOf = (tpl: CardTemplate) => localStatus.value[tpl.key] || tpl.thumb?.status || 'missing'

const firstThumb = (tpl: CardTemplate) => tpl.coverThumb || tpl.thumb?.url || ''
const srcOf = (url: string, key: string) => (url || '') + (bust.value[key] ? `?v=${bust.value[key]}` : '')

const copiedTplKey = ref('')
let copyTplTimer: ReturnType<typeof setTimeout> | undefined
async function copyTplKey(tpl: CardTemplate) {
  try {
    await copyToClipboard(tpl.key)
  } catch {
    toast(t('copyButton.fail'), 'fail')
    return
  }
  copiedTplKey.value = tpl.key
  clearTimeout(copyTplTimer)
  copyTplTimer = setTimeout(() => (copiedTplKey.value = ''), 1500)
}

const busy = ref('')
const status = ref('')
const staleKeys = computed(() => [...list.value, ...cands.value].filter((t) => statusOf(t) !== 'ready').map((t) => t.key))

async function renderStale(keys: string[]) {
  if (!keys.length || busy.value) return
  busy.value = keys.join(',')
  status.value = ''
  try {
    const { rendered, failed } = await renderTemplateThumbs(keys)
    const ts = Date.now()
    for (const k of rendered) {
      localStatus.value = { ...localStatus.value, [k]: 'ready' }
      bust.value = { ...bust.value, [k]: ts }
    }
    busy.value = ''
    if (failed.length) status.value = t('materialImages.toastPartialFail')
  } catch (e) {
    busy.value = ''
    status.value = errLine(e, t('materialImages.toastThumbFail'))
  }
}


const harvestOpen = ref(false)
function onHarvested(saved: number, dup: number) {
  harvestOpen.value = false
  if (saved && dup) toast(t('materialImages.toastHarvestedDup', { saved, dup }), 'ok')
  else if (saved) toast(t('materialImages.toastHarvested', { saved }), 'ok')
  else if (dup) toast(t('materialImages.toastHarvestedAllDup', { dup }), 'ok')
}


const openKey = ref('')
const open = computed(() => allTemplates.value.find((t) => t.key === openKey.value) || null)
const detail = computed(() => {
  const tpl = open.value
  if (!tpl) return null
  return {
    key: tpl.key,
    label: tpl.label,
    ready: statusOf(tpl) === 'ready',
    stats: published.value.get(tpl.key),
    shots: [
      { cap: t('materialImages.shotCover'), url: srcOf(tpl.coverThumb || '', tpl.key) },
      { cap: t('materialImages.shotBody'), url: srcOf(tpl.thumb?.url || '', tpl.key) },
      { cap: t('materialImages.shotClosing'), url: srcOf(tpl.closingThumb || '', tpl.key) },
    ],
  }
})

function useInStudio(tpl: CardTemplate) {
  materialTemplatePick.value = tpl.key
  openKey.value = ''
  emit('go', 'studio-image')
}

const brandForm = ref(false)
const brandName = ref('')
const brandTail = ref(false)
const brandSaving = ref(false)
const brandOptions = computed(() => productProfiles.map((p) => ({ value: p.name, label: p.name })))
function editBrand(tpl: CardTemplate) {
  brandName.value = tpl.brand?.name || brandOptions.value[0]?.value || ''
  brandTail.value = tpl.brand?.tail ?? false
  brandForm.value = true
}
async function saveBrand() {
  const tpl = open.value
  if (!tpl || !brandName.value || brandSaving.value) return
  brandSaving.value = true
  status.value = ''
  try {
    const result = await fetch('/__image-template', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: tpl.brand ? tpl.key : undefined, base: tpl.key, name: brandName.value, tail: brandTail.value }),
    }).then((r) => r.json())
    if (!result.ok) throw new Error(result.error)
    brandForm.value = false
    localStatus.value = { ...localStatus.value, [result.key]: 'stale' }
    view.value = 'brand'
    openKey.value = result.key
    await renderStale([result.key])
  } catch (e) {
    status.value = errLine(e, t('materialImages.toastBrandFail'))
  } finally {
    brandSaving.value = false
  }
}
function closeDetail() {
  brandForm.value = false
  openKey.value = ''
}


const acting = ref('')
async function settle(tpl: CardTemplate, mode: 'promote' | 'drop') {
  if (acting.value) return
  acting.value = `${mode}:${tpl.key}`
  status.value = ''
  try {
    if (tpl.brand && mode === 'drop') {
      const result = await fetch('/__image-template', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: tpl.key, archive: true }),
      }).then((r) => r.json())
      if (!result.ok) throw new Error(result.error)
    } else await settleCloneVisual(mode, tpl.key)
    status.value = mode === 'promote' ? t('materialImages.toastPromoted', { label: tpl.label }) : t('materialImages.toastDropped', { label: tpl.label })
    if (mode === 'drop') openKey.value = ''
  } catch (e) {
    status.value = errLine(e, t('materialImages.toastFail'))
  } finally {
    acting.value = ''
  }
}


let releaseAbsorb: (() => void) | null = null
watch(
  () => !!(openKey.value || busy.value),
  (on) => {
    if (on && !releaseAbsorb) releaseAbsorb = absorbBroadcasts()
    else if (!on && releaseAbsorb) {
      releaseAbsorb()
      releaseAbsorb = null
    }
  },
)
onUnmounted(() => releaseAbsorb?.())
</script>

<template>
  <div class="flex flex-col gap-4 pb-10">
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('materialImages.searchPlaceholder')" :label="t('materialImages.searchLabel')" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <button class="btn-ghost !px-2" :aria-label="t('materialImages.harvest')" :title="t('materialImages.harvest')" @click="harvestOpen = true">
            <IconFlame :size="15" />
          </button>
          <button
            v-if="staleKeys.length"
            class="btn-ghost !px-2"
            :class="busy ? 'opacity-60' : ''"
            :disabled="!!busy"
            :aria-label="t('materialImages.refreshThumbs')"
            :title="t('materialImages.refreshThumbs')"
            @click="renderStale(staleKeys)"
          >
            <IconRotateCw :size="15" :class="busy ? 'animate-spin' : ''" />
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button v-for="v in views" :key="v.key" class="seg" :class="view === v.key && 'is-selected'"
          :aria-pressed="view === v.key" @click="view = v.key">{{ v.label }}</button>
        <div class="ml-auto flex items-center gap-2">
          <FilterSelect v-model="ct" :placeholder="t('materialImages.filterType')"
            :options="[{ value: '', label: t('materialImages.allContent') }, ...contentTypes.map((c) => ({ value: c.key, label: c.label }))]" />
          <FilterSelect v-model="sort" :placeholder="t('materialImages.filterSort')"
            :options="[{ value: 'rec', label: t('materialImages.sortRec') }, { value: 'hot', label: t('materialImages.sortHot') }]" />
        </div>
      </div>

    </div>

    <p v-if="status && !detail" class="chip !h-auto !whitespace-normal !px-3 !py-2 text-sm leading-5">{{ status }}</p>

    <div v-if="!list.length && !cands.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
      <IconImage :size="28" class="mx-auto text-ink-3" />
      <p class="mt-3 text-sm text-ink-2">
        {{ filtered ? t('materialImages.emptyNoMatch') : view === 'favorites' ? t('materialImages.emptyFavorites') : view === 'brand' ? t('materialImages.emptyBrand') : view === 'frequent' ? t('materialImages.emptyFrequent') : t('materialImages.emptyNone') }}
      </p>
    </div>

    <section v-else class="flex flex-col gap-6">
      <div v-for="g in groups" :key="g.key" class="flex flex-col gap-2">
        <p v-if="g.title" class="text-aux text-ink-3">{{ g.title }}</p>
        <div class="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          <div
            v-for="tpl in g.items"
            :key="tpl.key"
            class="tcard group relative overflow-hidden rounded-bento border bg-surface shadow-neo"
            :class="isCandidate(tpl) ? 'border-dashed border-line' : 'border-line'"
          >
            <button class="block w-full text-left" @click="openKey = tpl.key">
              <span class="thumb block">
                <img v-if="statusOf(tpl) === 'ready'" :src="srcOf(firstThumb(tpl), tpl.key)" :alt="tpl.label" loading="lazy" />
                <span v-else class="placeholder">
                  <IconImage :size="22" />
                  {{ statusOf(tpl) === 'stale' ? t('materialImages.staleThumb') : t('materialImages.noThumb') }}
                </span>
                <span v-if="!tpl.brand && tpl.source?.likes" class="heat">
                  <IconFlame :size="13" />{{ countText(tpl.source.likes) }}
                </span>
              </span>
              <span class="flex flex-col gap-0.5 px-3 py-2.5">
                <span class="truncate text-sm font-medium text-ink">{{ tpl.label }}</span>
                <span class="truncate text-aux text-ink-3">
                  <template v-if="isCandidate(tpl)">{{ t('materialImages.sourcePrefix', { platform: tpl.source?.platform || t('materialImages.sourceFallback') }) }}</template>
                  <template v-else>
                    {{ ctLabel(tpl) }}<template v-if="styleLabel(tpl)"> · {{ styleLabel(tpl) }}</template>
                  </template>
                </span>
              </span>
            </button>
            <button v-if="!isCandidate(tpl)" class="absolute right-10 top-2 btn bg-surface !p-2"
              :class="copiedTplKey === tpl.key ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'"
              :aria-label="t('materialImages.copyKey')"
              :title="`${t('materialImages.copyKey')}：${tpl.key}`"
              @click="copyTplKey(tpl)">
              <IconCheck v-if="copiedTplKey === tpl.key" :size="15" class="text-success" />
              <IconCopy v-else :size="15" />
            </button>
            <button v-if="!isCandidate(tpl)" class="absolute right-2 top-2 btn bg-surface !p-2"
              :class="isFavoriteTemplate(tpl.key) ? '!bg-surface-2' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'"
              :aria-pressed="isFavoriteTemplate(tpl.key)"
              :aria-label="isFavoriteTemplate(tpl.key) ? t('materialImages.unfav') : t('materialImages.fav')"
              :title="isFavoriteTemplate(tpl.key) ? t('materialImages.unfav') : t('materialImages.fav')"
              @click="toggleFavoriteTemplate(tpl.key)"><Bookmark :size="15" /></button>
            <span v-if="isCandidate(tpl)"  class="flex items-center gap-1 border-t border-line px-2 py-1">
              <button
                class="btn-ghost flex !px-2 !py-0.5 items-center gap-1"
                :disabled="!!acting"
                :title="t('materialImages.promoteTip')"
                @click="settle(tpl, 'promote')"
              >
                <IconArrowUp :size="13" class="shrink-0" />{{ t('materialImages.promote') }}
              </button>
              <button
                class="btn-ghost flex !px-2 !py-0.5 items-center gap-1"
                :disabled="!!acting"
                :title="t('materialImages.removeTemplate')"
                @click="settle(tpl, 'drop')"
              >
                <IconTrash2 :size="13" class="shrink-0" />{{ t('materialImages.drop') }}
              </button>
            </span>
          </div>
        </div>
      </div>
    </section>

    <DetailModal v-if="detail" @close="closeDetail">
      <template #title>{{ detail.label }}</template>
      <div class="flex flex-col gap-4">
        <div class="grid grid-cols-3 gap-3">
          <figure v-for="shot in detail.shots" :key="shot.cap" class="m-0">
            <div class="thumb overflow-hidden rounded-inset border border-line">
              <img v-if="detail.ready" :src="shot.url" :alt="shot.cap" />
              <span v-else class="placeholder">
                <IconImage :size="22" />
                <button v-if="shot.cap === t('materialImages.shotCover') && !isRemote" class="btn !p-2" :disabled="!!busy"
                  :title="t('materialImages.refreshThumbs')" :aria-label="t('materialImages.refreshThumbs')" @click="renderStale([detail.key])">
                  <IconRotateCw :size="15" :class="busy && 'animate-spin'" />
                </button>
              </span>
            </div>
            <figcaption class="mt-1.5 text-sm">{{ shot.cap }}<span v-if="shot.cap === t('materialImages.shotClosing')"> · {{ open?.brand?.tail ? t('materialImages.tailDefault') : t('materialImages.tailOptional') }}</span></figcaption>
          </figure>
        </div>

        <p v-if="detail.stats" class="text-aux text-ink-3">
          {{ t('materialImages.publishedStats', { posts: detail.stats.posts }) }}<span v-if="detail.stats.measured">{{ t('materialImages.viewsStats', { n: countText(detail.stats.views) }) }}</span>
          <span v-if="detail.stats.interactions">{{ t('materialImages.interactionsStats', { n: countText(detail.stats.interactions) }) }}</span>
        </p>
        <p v-else class="text-aux text-ink-3">{{ t('materialImages.noStats') }}</p>
        <p v-if="status" role="status" class="text-sm">{{ status }}</p>
        <div v-if="brandForm" class="flex flex-wrap items-end gap-3">
          <div class="min-w-40">
            <div class="mb-1 text-sm">{{ t('materialImages.brandLabel') }}</div>
            <SelectMenu v-model="brandName" :options="brandOptions" :placeholder="t('materialImages.pickBrand')" />
          </div>
          <label class="flex items-center gap-2 py-2 text-sm">
            <input v-model="brandTail" type="checkbox" />{{ t('materialImages.tailDefaultCheck') }}
          </label>
          <button class="btn btn-primary" :disabled="brandSaving || !brandName" @click="saveBrand">{{ t('materialImages.saveBrand') }}</button>
        </div>

        <div v-else class="flex flex-wrap items-center gap-2">
          <button
            class="btn btn-primary !px-3 !py-1.5 flex items-center gap-1.5"
            @click="open && useInStudio(open)"
          >
            <IconCursor :size="13" />
            {{ t('materialImages.useTemplate') }}
          </button>
          <button v-if="open" class="btn-ghost !px-2" :title="`${t('materialImages.copyKey')}：${open.key}`"
            :aria-label="t('materialImages.copyKey')" @click="copyTplKey(open)">
            <IconCheck v-if="copiedTplKey === open.key" :size="15" class="text-success" />
            <IconCopy v-else :size="15" />
          </button>
          <button v-if="open && !isCandidate(open)" class="btn-ghost !px-2" :aria-pressed="isFavoriteTemplate(open.key)"
            :title="isFavoriteTemplate(open.key) ? t('materialImages.unfav') : t('materialImages.fav')"
            :aria-label="isFavoriteTemplate(open.key) ? t('materialImages.unfav') : t('materialImages.fav')" @click="toggleFavoriteTemplate(open.key)">
            <Bookmark :size="15" />
          </button>
          <button v-if="open && !isRemote && brandOptions.length && !isCandidate(open)" class="btn-ghost !px-2"
            :title="open.brand ? t('materialImages.editBrand') : t('materialImages.saveAsBrand')"
            :aria-label="open.brand ? t('materialImages.editBrand') : t('materialImages.saveAsBrand')" @click="editBrand(open)">
            <Palette :size="15" />
          </button>
          <button
            v-if="open && isCandidate(open)"
            class="btn !px-3 !py-1.5 flex items-center gap-1.5"
            :disabled="!!acting"
            @click="open && settle(open, 'promote')"
          >
            <IconArrowUp :size="13" />{{ t('materialImages.promote') }}
          </button>
          <button
            v-if="open?.source || open?.brand"
            class="btn-ghost ml-auto !px-2.5 !py-1 !text-red-600 flex items-center gap-1.5"
            :disabled="!!acting"
            @click="open && settle(open, 'drop')"
          >
            <IconTrash2 :size="13" />{{ t('materialImages.removeTemplate') }}
          </button>
        </div>
      </div>
    </DetailModal>

    <HarvestModal v-if="harvestOpen" @close="harvestOpen = false" @done="onHarvested" />
  </div>
</template>

<style scoped>
.tcard:hover {
  transform: translateY(-2px);
  transition: transform 0.14s ease;
}
.thumb {
  position: relative;
  aspect-ratio: 1242 / 1660;
  background: var(--app-surface-2, #f2f2f2);
}
.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
  display: block;
}
.placeholder {
  display: flex;
  width: 100%;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 12px;
  color: var(--app-ink-3, #999);
}
/* 采集来的模板把源笔记的点赞数钉在封面上：这一屏是按「它爆过」挑的，不点亮等于白采 */
.heat {
  position: absolute;
  bottom: 6px;
  left: 6px;
  display: flex;
  align-items: center;
  gap: 3px;
  border-radius: 999px;
  background: rgba(17, 14, 23, 0.72);
  padding: 1px 7px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: #f5fbff;
}
</style>
