<script setup lang="ts">

import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import type { Article } from '../data/store'
import { setHoldAutoRefresh, cardLayoutByName, materialTemplatePick, selectableCardTemplates, type CardPack, type CardTemplate } from '../data/store'
import { recordTemplateUse } from '../lib/templatePreferences'
import { applyTemplate } from '../lib/cardDesign'
import { applyPack } from '../lib/cardPacks'
import TemplatePicker from './TemplatePicker.vue'
import FilmPlayer from './FilmPlayer.vue'
import { ChevronLeft as IconChevronLeft, ChevronRight as IconChevronRight, Images as IconImages, Layers as IconLayers, X as IconX } from 'lucide-vue-next'


const { t } = useI18n()
const props = defineProps<{ article: Article; bare?: boolean; readonly?: boolean }>()

const card = computed(() => props.article.card)
const pages = computed(() => card.value?.urls ?? [])


const zoom = ref(-1)
const picker = ref(false)

const pickerPreset = ref('')


const bust = ref<Record<number, number>>({})
const imgSrc = (i: number) => pages.value[i] + (bust.value[i] ? `?v=${bust.value[i]}` : '')


const loaded = ref<Record<number, boolean>>({})
function markLoaded(i: number) {
  loaded.value = { ...loaded.value, [i]: true }
}

watch(() => props.article.id, () => { zoom.value = -1; picker.value = false; pickerPreset.value = ''; loaded.value = {} })


watch(
  [() => card.value?.data, materialTemplatePick],
  ([data, key]) => {
    if (props.readonly || !data || !key) return
    pickerPreset.value = key
    picker.value = true
    materialTemplatePick.value = ''
  },
  { immediate: true },
)

function step(d: number) {
  zoom.value = Math.min(Math.max(0, zoom.value + d), pages.value.length - 1)
}

function onKey(e: KeyboardEvent) {
  if (!pages.value.length || zoom.value < 0) return
  if (e.key === 'Escape') zoom.value = -1
  if (e.key === 'ArrowLeft') step(-1)
  if (e.key === 'ArrowRight') step(1)
}
onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))

const saving = ref(false)
const status = ref('')


async function save(body: Record<string, any>, busyText: string, doneText: (r: any, rendered: number[]) => string, onRendered?: () => void) {
  saving.value = true
  status.value = busyText
  setHoldAutoRefresh(true)
  try {
    const r = await fetch('/__card', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((x) => x.json())
    if (!r.ok) throw new Error(r.error || t('assetPreview.errSaveShort'))
    const rendered: number[] = r.rendered?.length ? r.rendered : pages.value.map((_, i) => i + 1)
    const ts = Date.now()
    const nextLoaded = { ...loaded.value }
    for (const n of rendered) {
      bust.value = { ...bust.value, [n - 1]: ts }
      delete nextLoaded[n - 1]
    }
    loaded.value = nextLoaded
    if (!r.renderError) onRendered?.()
    status.value = r.renderError ? errLine(r.renderError, t('assetPreview.errRender')) : doneText(r, rendered)
  } catch (e) {
    status.value = errLine(e, t('assetPreview.errSave'))
  } finally {
    saving.value = false
    setHoldAutoRefresh(false)
  }
}


function renderAll() {
  save(
    { jsonRel: card.value!.jsonRel, data: card.value!.data, renderAll: true },
    t('assetPreview.busyRenderAll'),
    (r, rendered) => t('assetPreview.doneRenderAll', { n: r.pageCount ?? rendered.length }),
  )
}



const layoutLabel = (i: number) => {
  const l = String(card.value?.data?.pages?.[i]?.layout ?? '')
  return cardLayoutByName(l)?.label || l || t('assetPreview.noLayout')
}


function chooseTemplate(tpl: CardTemplate, changed: number[]) {
  picker.value = false
  const { data } = applyTemplate(card.value!.data!, tpl)
  save(
    { jsonRel: card.value!.jsonRel, data, renderAll: true },
    t('assetPreview.busyApply', { name: tpl.label }),
    (_r, rendered) =>
      t('assetPreview.doneApply', { name: tpl.label, n: rendered.length }) +
      (changed.length ? t('assetPreview.doneApplyReflowed', { pages: changed.join('、') }) : ''),
    () => recordTemplateUse(tpl.key),
  )
}


function choosePack(pack: CardPack, changed: number[]) {
  picker.value = false
  const { data } = applyPack(card.value!.data!, pack)
  save(
    { jsonRel: card.value!.jsonRel, data, renderAll: true },
    t('assetPreview.busyPack', { name: pack.label }),
    (_r, rendered) =>
      t('assetPreview.donePack', { name: pack.label, n: rendered.length }) +
      (changed.length ? t('assetPreview.donePackChanged', { pages: changed.join('、') }) : t('assetPreview.donePackSame')),
  )
}


const autoApplied = ref<Record<string, boolean>>({})
watch(
  [() => card.value?.data, () => card.value?.declaredTemplate, saving],
  ([data, key]) => {
    if (props.readonly || !data || !key || saving.value || !card.value?.jsonRel) return
    if (String((data as any).template || '')) return
    const rel = card.value.jsonRel
    if (autoApplied.value[rel]) return
    const tpl = selectableCardTemplates().find((t) => t.key === key)
    if (!tpl || tpl.kind === 'reference') return
    autoApplied.value = { ...autoApplied.value, [rel]: true }
    const { data: next, changed } = applyTemplate(data as any, tpl)
    save(
      { jsonRel: rel, data: next, renderAll: true },
      t('assetPreview.busyAuto', { name: tpl.label }),
      (_r, rendered) => t('assetPreview.doneAuto', { name: tpl.label, n: rendered.length }) +
        (changed.length ? t('assetPreview.doneApplyReflowed', { pages: changed.join('、') }) : ''),
      () => recordTemplateUse(tpl.key),
    )
  },
  { immediate: true },
)

</script>

<template>
  <div class="flex flex-col gap-3">
    
    <div v-if="pages.length" :class="bare ? 'overflow-hidden' : 'card !p-0 overflow-hidden'">
      
      <div
        v-if="bare"
        class="flex gap-2.5 overflow-x-auto pb-1.5"
      >
        <button
          v-for="(u, i) in pages"
          :key="u"
          class="relative aspect-[3/4] w-[104px] shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2 transition-colors hover:border-line-strong"
          :title="t('assetPreview.zoomTitle', { n: i + 1 })"
          @click="zoom = i"
        >
          <div v-if="!loaded[i]" class="cover-skeleton absolute inset-0" />
          <img
            :src="imgSrc(i)"
            :alt="t('assetPreview.pageAlt', { title: article.title, n: i + 1 })"
            class="absolute inset-0 h-full w-full object-cover"
            loading="lazy"
            @load="markLoaded(i)"
          />
          <span class="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-white">
            {{ i + 1 }}{{ i === 0 ? t('assetPreview.coverBadge') : '' }}
          </span>
        </button>
      </div>
      <div v-else class="grid grid-cols-2 gap-2 p-2">
        <button
          v-for="(u, i) in pages"
          :key="u"
          class="relative aspect-[3/4] overflow-hidden rounded-lg border bg-surface-2 transition-shadow"
          :class="'border-line hover:border-line-strong'"
          :title="t('assetPreview.zoomTitle', { n: i + 1 })"
          @click="zoom = i"
        >
          <div v-if="!loaded[i]" class="cover-skeleton absolute inset-0" />
          <img
            :src="imgSrc(i)"
            :alt="t('assetPreview.pageAlt', { title: article.title, n: i + 1 })"
            class="absolute inset-0 h-full w-full object-cover"
            loading="lazy"
            @load="markLoaded(i)"
          />
          <span class="absolute bottom-1.5 left-1.5 rounded-md bg-black/55 px-1.5 py-0.5 text-sm tabular-nums text-white">
            {{ i + 1 }}{{ i === 0 ? t('assetPreview.coverBadge') : '' }}
          </span>
        </button>
      </div>
      <p v-if="status" class="px-3 pb-2 text-sm leading-5 font-medium text-ink-3">{{ status }}</p>
    </div>

    
    <div v-else-if="card?.data" :class="bare ? 'rounded-lg border border-dashed border-line p-4' : 'card !border-dashed !p-4'">
      <div class="mb-2 flex items-center gap-1.5 text-sm font-medium">
        <IconLayers :size="15" class="shrink-0" />
        {{ t('assetPreview.notRendered', { n: card.pageCount }) }}
      </div>
      <button v-if="!readonly" class="btn btn-primary" :disabled="saving" @click="renderAll">
        <IconImages :size="13" class="shrink-0" />{{ saving ? t('assetPreview.generating') : t('assetPreview.renderAll') }}
      </button>
      <p v-if="status" class="mt-2 text-sm leading-5 text-ink-2">{{ status }}</p>
    </div>

    
    <div v-else-if="card && !card.video" :class="[bare ? 'rounded-lg border border-dashed border-line p-4' : 'card !border-dashed !p-4', 'text-sm leading-5 text-ink-2']">
      {{ t('assetPreview.brokenFile') }}
    </div>

    <div v-else-if="!card" :class="[bare ? 'rounded-lg border border-dashed border-line p-4' : 'card !border-dashed !p-4', 'text-sm leading-5 text-ink-2']">
      {{ t('assetPreview.textOnly') }}
    </div>

    
    <div v-if="card?.video" :class="bare ? 'overflow-hidden' : 'card !p-0 overflow-hidden'">
      
      <FilmPlayer v-if="card.videoUrl" :src="card.videoUrl" class="m-3" />
      <p v-else class="p-3 text-sm leading-5 text-ink-2">
        {{ t('assetPreview.videoUnavailable') }}
      </p>
    </div>

    
    <div v-if="zoom >= 0" class="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6" @click="zoom = -1">
      <button
        v-if="pages.length > 1"
        type="button"
        class="absolute left-5 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-25"
        :disabled="zoom <= 0"
        aria-label="上一页"
        title="上一页（←）"
        @click.stop="step(-1)"
      >
        <IconChevronLeft :size="22" />
      </button>
      <img
        :src="imgSrc(zoom)"
        :alt="t('assetPreview.pageAlt', { title: article.title, n: zoom + 1 })"
        class="max-h-full max-w-[calc(100vw-9rem)] w-auto rounded-lg object-contain shadow-neo"
        @click.stop
      />
      <button
        v-if="pages.length > 1"
        type="button"
        class="absolute right-5 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-25"
        :disabled="zoom >= pages.length - 1"
        aria-label="下一页"
        title="下一页（→）"
        @click.stop="step(1)"
      >
        <IconChevronRight :size="22" />
      </button>
      <span class="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-black/65 px-3 py-1 text-sm tabular-nums text-white backdrop-blur">
        {{ t('assetPreview.zoomCounter', { cur: zoom + 1, total: pages.length, layout: layoutLabel(zoom) }) }}
      </span>
      <button class="btn absolute right-5 top-5 !px-2 !py-1.5" :aria-label="t('assetPreview.close')" :title="t('assetPreview.closeEsc')" @click.stop="zoom = -1">
        <IconX :size="15" />
      </button>
    </div>

    <TemplatePicker
      v-if="picker && card?.data"
      :data="card.data"
      :preset="pickerPreset"
      @close="picker = false"
      @apply="chooseTemplate"
      @apply-pack="choosePack"
    />
  </div>
</template>
