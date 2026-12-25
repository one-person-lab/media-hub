<script setup lang="ts">

import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { absorbBroadcasts, candidateCardTemplates, cardPacks, cardTemplates, type CardPack, type CardTemplate } from '../data/store'
import { settleCloneVisual } from '../lib/cloneVisual'
import { recommendTemplate, applyTemplate, type CardData } from '../lib/cardDesign'
import { applyPack as applyPackToCard, packMatches, packOutline } from '../lib/cardPacks'
import { renderTemplateThumbs } from '../lib/useTemplateThumbs'
import { isFavoriteTemplate, isFrequentTemplate, rankTemplates, toggleFavoriteTemplate } from '../lib/templatePreferences'
import FilterSelect from './FilterSelect.vue'
import CloneSkinModal from './CloneSkinModal.vue'
import { Bookmark, ArrowLeftRight as IconArrowLeftRight, ArrowUp as IconArrowUp, Check as IconCheck, Image as IconImage, RotateCw as IconRotateCw, Sparkles as IconSparkles, Trash2 as IconTrash2, X as IconX } from 'lucide-vue-next'

const { t } = useI18n()
const props = defineProps<{ data: CardData; preset?: string }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'apply', tpl: CardTemplate, changed: number[]): void
  (e: 'apply-pack', pack: CardPack, changed: number[]): void
}>()

const mode = ref<'pack' | 'template'>('template')
const packs = computed(() => cardPacks.packs.slice().sort((a, b) => a.order - b.order))
const packPicked = ref(packs.value[0]?.key || '')
const chosenPack = computed(() => packs.value.find((p) => p.key === packPicked.value) || null)
const packPreview = computed(() => (chosenPack.value ? applyPackToCard(props.data, chosenPack.value) : null))
const packCurrent = computed(() => (chosenPack.value ? packMatches(props.data, chosenPack.value) : false))
const outline = computed(() => (chosenPack.value ? packOutline(chosenPack.value) : []))

function applyPackNow() {
  if (!chosenPack.value || !packPreview.value) return
  emit('apply-pack', chosenPack.value, packPreview.value.changed)
}



const active = computed(() => rankTemplates(
  cardTemplates.templates.filter((t) => (!t.status || t.status === 'active') && t.kind !== 'reference'),
))
const cands = computed(() => candidateCardTemplates())
const rec = computed(() => recommendTemplate(props.data))
const pageCount = computed(() => (props.data.pages || []).length)

const current = computed(() => props.data.template || '')


const shape = ref('')
const all = computed(() => [...active.value, ...cands.value])
const shapes = computed(() => {
  const seen: string[] = []
  for (const t of all.value) for (const s of t.shape || []) if (!seen.includes(s)) seen.push(s)
  return seen
})
const byShape = (rows: CardTemplate[]) => (shape.value ? rows.filter((t) => (t.shape || []).includes(shape.value)) : rows)
const view = ref(props.preset ? 'all' : 'frequent')
const list = computed(() => {
  const rows = byShape(active.value)
  if (view.value === 'favorites') return rows.filter((t) => isFavoriteTemplate(t.key))
  if (view.value === 'all') return rows
  const used = rows.filter((t) => isFrequentTemplate(t.key))
  const preferred = used.length ? rankTemplates(used, true) : rows.filter((t) => !t.brand).slice(0, 6)
  const selected = rows.find((t) => t.key === picked.value)
  return selected && !preferred.includes(selected) ? [selected, ...preferred] : preferred
})
const visibleCands = computed(() => view.value === 'all' ? byShape(cands.value) : [])


const presetKey = computed(() =>
  props.preset && all.value.some((t) => t.key === props.preset) ? props.preset : '',
)
const picked = ref(
  presetKey.value || (active.value.some((t) => t.key === current.value) ? current.value : ''),
)
const chosen = computed(() => all.value.find((t) => t.key === picked.value) || null)

const preview = computed(() => (chosen.value ? applyTemplate(props.data, chosen.value) : null))

const status = ref('')

const busy = ref('')
const bust = ref<Record<string, number>>({})
const localStatus = ref<Record<string, string>>({})
const statusOf = (t: CardTemplate) => localStatus.value[t.key] || t.thumb?.status || 'missing'
const imageSrc = (t: CardTemplate, url: string) => url + (bust.value[t.key] ? `?v=${bust.value[t.key]}` : '')
const thumbSrc = (t: CardTemplate) => imageSrc(t, t.coverThumb || t.thumb?.url || '')
const staleKeys = computed(() => all.value.filter((t) => statusOf(t) !== 'ready').map((t) => t.key))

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
    if (failed.length) status.value = t('templatePicker.toastPartialFail')
  } catch (e) {
    busy.value = ''
    status.value = errLine(e, t('templatePicker.toastThumbFail'))
  }
}

function pick(t: CardTemplate) {
  picked.value = t.key
  status.value = ''
  if (statusOf(t) !== 'ready' && !busy.value) renderStale([t.key])
}


function useRec(t: CardTemplate) {
  shape.value = ''
  view.value = 'frequent'
  pick(t)
}

function apply() {
  if (!chosen.value || !preview.value) return
  emit('apply', chosen.value, preview.value.changed)
}


const cloneOpen = ref(false)
async function settleClone(tpl: CardTemplate, mode: 'promote' | 'drop') {
  if (busy.value) return
  busy.value = `${mode}:${tpl.key}`
  status.value = ''
  try {
    await settleCloneVisual(mode, tpl.key)
    status.value = mode === 'promote' ? t('templatePicker.toastPromoted', { label: tpl.label }) : t('templatePicker.toastDropped', { label: tpl.label })
    if (mode === 'drop' && picked.value === tpl.key) picked.value = ''
  } catch (e) {
    status.value = errLine(e, t('templatePicker.toastFail'))
  } finally {
    busy.value = ''
  }
}

function onCloned(key: string) {
  cloneOpen.value = false
  status.value = ''
  picked.value = key
  view.value = 'all'
}


const isClone = (t: CardTemplate | null) => !!t && !t.brand && (!!t.source || t.status === 'candidate')

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

let releaseAbsorb = () => {}
onMounted(() => {
  releaseAbsorb = absorbBroadcasts()
  window.addEventListener('keydown', onKey)
  
  const row = all.value.find((x) => x.key === picked.value)
  if (row && statusOf(row) !== 'ready') renderStale([row.key])
})
onBeforeUnmount(() => {
  releaseAbsorb()
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  
  <Teleport to="body">
    <div v-dialog="t('templatePicker.dialogLabel')" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-3xl">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div class="flex items-center gap-2 text-sm font-medium">
          <IconImage :size="15" />
          {{ t('templatePicker.title') }}
        </div>
        <span class="flex items-center gap-2">
          <button
            class="btn-ghost shrink-0 !px-2"
:aria-label="t('templatePicker.cloneFromRef')"
            :title="t('templatePicker.cloneFromRefTip')"
            @click="cloneOpen = true"
          >
            <IconArrowLeftRight :size="15" />
          </button>
          <button
            v-if="staleKeys.length"
            class="btn-ghost shrink-0 !px-2"
            :class="busy ? 'opacity-60' : ''"
            :disabled="!!busy"
:aria-label="t('templatePicker.refreshThumbs')"
            :title="t('templatePicker.refreshCount', { n: staleKeys.length })"
            @click="renderStale(staleKeys)"
          >
            <IconRotateCw :size="15" :class="busy ? 'animate-spin' : ''" />
          </button>
          <button class="btn-ghost shrink-0 !px-2" :title="t('templatePicker.closeEsc')" :aria-label="t('templatePicker.close')" @click="emit('close')">
            <IconX :size="15" />
          </button>
        </span>
      </div>

      <div class="modal-body space-y-4 p-5">
        <div class="flex flex-wrap items-center gap-1.5">
          <button class="seg" :class="mode === 'pack' && 'is-selected'" @click="mode = 'pack'">{{ t('templatePicker.modePack') }}</button>
          <button class="seg" :class="mode === 'template' && 'is-selected'" @click="mode = 'template'">{{ t('templatePicker.modeTemplate') }}</button>
        </div>

        <template v-if="mode === 'pack'">
          <p v-if="!packs.length" class="text-sm leading-5 text-ink-2">{{ t('templatePicker.noPacks') }}</p>
          <template v-else>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="p in packs"
                :key="p.key"
                class="packcard overflow-hidden rounded-lg"
                :class="p.key === packPicked ? 'is-selected' : ''"
                @click="packPicked = p.key"
              >
                <span class="packstrip">
                  <img
                    v-for="s in p.preview"
                    :key="s.url"
                    :src="s.url"
                    :alt="t('templatePicker.packPageAlt', { name: p.label, n: s.page })"
                    loading="lazy"
                  />
                  <span v-if="!p.preview.length" class="packempty">{{ t('templatePicker.packNoPreview') }}</span>
                </span>
                <span class="block px-2.5 py-2">
                  <span class="block text-sm font-medium">{{ p.label }}</span>
                  <span class="block text-sm text-ink-3">{{ t('templatePicker.packPageCount', { n: p.sequence.length }) }} · {{ p.audience.slice(0, 2).join(' / ') }}</span>
                </span>
              </button>
            </div>

            <div v-if="chosenPack" class="rounded-lg bg-surface-2 px-3 py-2.5">
              <p class="text-sm leading-5">{{ chosenPack.summary }}</p>
              <p class="mt-1 text-sm leading-5 text-ink-3">{{ chosenPack.rule }}</p>
            </div>

            <div v-if="outline.length" class="space-y-1">
              <p class="text-sm text-ink-3">{{ t('templatePicker.outlineTitle') }}</p>
              <ol class="space-y-1">
                <li v-for="x in outline" :key="x.page" class="flex items-baseline gap-2 text-sm">
                  <span class="w-6 shrink-0 tabular-nums text-ink-3">{{ x.page }}</span>
                  <span class="font-medium">{{ x.role.label }}</span>
                  <span class="text-ink-3">{{ x.role.layout }}</span>
                  <span v-if="x.role.asset === 'img'" class="chip !h-auto !px-1.5 !py-0.5">{{ t('templatePicker.needImage') }}</span>
                </li>
              </ol>
            </div>

            <div v-if="packPreview" class="rounded-lg bg-surface-2 px-3 py-2.5">
              <p class="text-sm leading-5 text-ink-2">
                {{ packPreview.changed.length ? t('templatePicker.reflowChanged', { pages: packPreview.changed.join('、') }) : t('templatePicker.reflowNone') }}
                <template v-if="packPreview.skipped.length">
                  {{ t('templatePicker.skipPages', { pages: packPreview.skipped.map((s) => t('templatePicker.skipOne', { n: s.page, why: s.why })).join('；') }) }}
                </template>
              </p>
            </div>
          </template>
        </template>

        <p v-if="mode === 'template' && !all.length" class="text-sm leading-5 text-ink-2">
          {{ t('templatePicker.noTemplates') }}
        </p>

        <template v-if="mode === 'template' && all.length">
          <div v-if="rec.template" class="rec">
            <IconSparkles :size="15" class="shrink-0" />
            <span class="min-w-0 flex-1">
              <template v-if="rec.template.key === current">{{ t('templatePicker.usingNow', { name: rec.template.label }) }}</template>
              <template v-else>{{ t('templatePicker.recommend', { name: rec.template.label }) }}</template>
            </span>
            <button
              v-if="rec.template.key !== current"
              class="btn btn-primary shrink-0 !px-3 !py-1"
              @click="useRec(rec.template)"
            >
              {{ t('templatePicker.autoMatch') }}
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button v-for="[key, label] in [['frequent', t('templatePicker.viewFrequent')], ['favorites', t('templatePicker.viewFavorites')], ['all', t('templatePicker.viewAll')]]"
              :key="key" class="seg" :class="view === key && 'is-selected'"
              :aria-pressed="view === key" @click="view = key || 'frequent'">{{ label }}</button>
            <FilterSelect v-model="shape" class="ml-auto" :placeholder="t('templatePicker.filterType')"
              :options="[{ value: '', label: t('templatePicker.allTypes') }, ...shapes.map((s) => ({ value: s, label: s }))]" />
          </div>

          <p v-if="status" class="chip !h-auto !whitespace-normal !px-3 !py-2 text-sm leading-5">{{ status }}</p>

          <p v-if="!list.length && !visibleCands.length" class="text-sm leading-5 text-ink-2">{{ view === 'favorites' ? t('templatePicker.emptyFavorites') : t('templatePicker.emptyNoMatch') }}</p>

          <div v-if="list.length" class="grid grid-cols-4 gap-3">
            <button
              v-for="tpl in list"
              :key="tpl.key"
              class="tcard overflow-hidden rounded-lg border text-left"
              :class="tpl.key === picked ? 'is-selected' : ''"
              @click="pick(tpl)"
            >
              <span class="thumb block">
                <img v-if="statusOf(tpl) === 'ready'" :src="thumbSrc(tpl)" :alt="tpl.label" loading="lazy" />
                <span v-else class="placeholder">
                  <IconImage :size="18" />
                  {{ statusOf(tpl) === 'stale' ? t('templatePicker.staleThumb') : t('templatePicker.noThumb') }}
                </span>
                <span v-if="tpl.key === current" class="now">{{ t('templatePicker.inUse') }}</span>
              </span>
              <span class="block px-2 py-1.5">
                <span class="block truncate text-sm font-medium">{{ tpl.label }}</span>
                <span class="block truncate text-sm text-ink-3">{{ tpl.shape.join(' · ') }}</span>
              </span>
            </button>
          </div>

          <div v-if="visibleCands.length" class="border-t border-line pt-3">
            <p class="mb-2 text-sm leading-5 text-ink-3">{{ t('templatePicker.candidateGroup') }}</p>
            <div class="grid grid-cols-4 gap-3">
              <div
                v-for="tpl in visibleCands"
                :key="tpl.key"
                class="tcard overflow-hidden rounded-lg border text-left"
                :class="tpl.key === picked ? 'is-selected' : ''"
              >
                <button class="block w-full text-left" @click="pick(tpl)">
                  <span class="thumb block">
                    <img v-if="statusOf(tpl) === 'ready'" :src="thumbSrc(tpl)" :alt="tpl.label" loading="lazy" />
                    <span v-else class="placeholder">
                      <IconImage :size="18" />
                      {{ statusOf(tpl) === 'stale' ? t('templatePicker.staleThumb') : t('templatePicker.noThumb') }}
                    </span>
                    <span v-if="tpl.key === current" class="now">{{ t('templatePicker.inUse') }}</span>
                  </span>
                  <span class="block px-2 py-1.5">
                    <span class="block truncate text-sm font-medium">{{ tpl.label }}</span>
                    <span class="block truncate text-sm text-ink-3">{{ tpl.shape.join(' · ') }}</span>
                  </span>
                </button>
                <span class="flex items-center gap-1 border-t border-line px-2 py-1">
                  <button
                    class="btn-ghost !px-2 !py-0.5"
                    :disabled="!!busy"
                    :title="t('templatePicker.promote')"
                    @click="settleClone(tpl, 'promote')"
                  >
                    <IconArrowUp :size="13" class="shrink-0" />{{ t('templatePicker.promote') }}
                  </button>
                  <button
                    class="btn-ghost !px-2 !py-0.5"
                    :disabled="!!busy"
                    :title="t('templatePicker.dropThis')"
                    @click="settleClone(tpl, 'drop')"
                  >
                    <IconTrash2 :size="13" class="shrink-0" />{{ t('templatePicker.drop') }}
                  </button>
                </span>
              </div>
            </div>
          </div>

          <div v-if="chosen && statusOf(chosen) === 'ready'" class="grid grid-cols-3 gap-2">
            <figure v-for="[label, url] in [[t('templatePicker.shotCover'), chosen.coverThumb], [t('templatePicker.shotBody'), chosen.thumb.url], [t('templatePicker.shotClosing'), chosen.closingThumb]]"
              v-show="url" :key="label" class="m-0">
              <img :src="imageSrc(chosen, url || '')" :alt="label" class="w-full rounded-inset border border-line" loading="lazy" />
              <figcaption class="mt-1 text-sm">{{ label }}</figcaption>
            </figure>
          </div>
          <div v-if="chosen && preview && preview.skipped.length" class="rounded-lg bg-surface-2 px-3 py-2.5">
            <p class="text-sm leading-5 text-ink-2">
              {{ t('templatePicker.keepLayout', { pages: preview.skipped.map((s) => s.page).join('、') }) }}
            </p>
          </div>
        </template>
      </div>

      <div v-if="mode === 'pack' && chosenPack" class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        <button class="btn btn-primary !px-3 !py-1.5" :disabled="!!busy" @click="applyPackNow">
          <IconCheck :size="13" />
          <template v-if="packCurrent">{{ t('templatePicker.applyPackCurrent', { name: chosenPack.label, n: pageCount }) }}</template>
          <template v-else>{{ t('templatePicker.applyPackNew', { name: chosenPack.label, n: pageCount }) }}</template>
        </button>
        <span class="text-sm text-ink-3">{{ t('templatePicker.packPageCount', { n: chosenPack.sequence.length }) }} · {{ chosenPack.theme }}</span>
      </div>
      <div v-else-if="chosen" class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        <button class="btn btn-primary !px-3 !py-1.5" :disabled="!!busy" @click="apply">
          <IconCheck :size="13" />
          <template v-if="chosen.key === current">{{ t('templatePicker.applyCurrent', { name: chosen.label, n: pageCount }) }}</template>
          <template v-else>{{ t('templatePicker.applyNew', { name: chosen.label, n: pageCount }) }}</template>
        </button>
        <span class="text-sm text-ink-3">{{ t('templatePicker.eta', { n: Math.max(1, Math.round(pageCount * 0.25)) }) }}</span>
        <button
          v-if="chosen.status !== 'candidate'" class="btn-ghost !px-2" :aria-pressed="isFavoriteTemplate(chosen.key)"
          :title="isFavoriteTemplate(chosen.key) ? t('templatePicker.unfav') : t('templatePicker.fav')"
          :aria-label="isFavoriteTemplate(chosen.key) ? t('templatePicker.unfav') : t('templatePicker.fav')" @click="toggleFavoriteTemplate(chosen.key)">
          <Bookmark :size="15" />
        </button>
        <button
          v-if="isClone(chosen)"
          class="btn-ghost ml-auto !px-2.5 !py-1 !text-red-600"
          :disabled="!!busy"
          :title="t('templatePicker.dropTemplate')"
          @click="settleClone(chosen, 'drop')"
        >
          <IconTrash2 :size="13" class="shrink-0" />
          {{ t('templatePicker.removeThisTemplate') }}
        </button>
      </div>
      </div>
    </div>

    <CloneSkinModal v-if="cloneOpen" :data="props.data" @close="cloneOpen = false" @saved="onCloned" />
  </Teleport>
</template>

<style scoped>
.rec {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--app-accent, #111) 8%, transparent);
  font-size: 13px;
  line-height: 20px;
}
/* 内容类型包是一套页面角色，不是一张图，所以预览图给三条：封面、中间页、收尾页。
   三条并排就能看出这套包的脾气（黑白重排版 / 米黄货架感 / 深色数据页……），
   比「7 页 · 知识博主」这行字有用得多。 */
.packcard {
  display: block;
  text-align: left;
  border: 1px solid var(--app-line, #e5e5e5);
  background: transparent;
}
.packcard:hover { border-color: var(--app-ink, #111); }
.packcard.is-selected { outline: 2px solid var(--app-ink, #111); outline-offset: 1px; }
.packstrip {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1px;
  background: var(--app-line, #e5e5e5);
}
.packstrip img {
  display: block;
  width: 100%;
  aspect-ratio: 1242 / 1660;
  object-fit: cover;
  object-position: top;
  background: var(--app-surface-2, #f2f2f2);
}
.packempty {
  grid-column: 1 / -1;
  display: flex;
  min-height: 92px;
  align-items: center;
  justify-content: center;
  background: var(--app-surface-2, #f2f2f2);
  font-size: 12px;
  color: var(--app-ink-3, #999);
}
.tcard:hover {
  transform: translateY(-2px);
  transition: transform 0.14s ease;
}
.tcard.is-selected {
  outline: 2px solid var(--app-ink);
  outline-offset: 1px;
}
.thumb {
  position: relative;
  aspect-ratio: 1242 / 1660;
  background: var(--app-surface-2, #f2f2f2);
}
/* 「在用」压在缩略图左上角：一屏 12 张，不看名字也得知道哪张是现在这张稿子的皮 */
.now {
  position: absolute;
  left: 6px;
  top: 6px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--app-ink, #111);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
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
  gap: 6px;
  font-size: 12px;
  color: var(--app-ink-3, #999);
}
</style>
