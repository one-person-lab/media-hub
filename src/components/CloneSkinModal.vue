<script setup lang="ts">

import { errLine } from '../utils/failText'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { cardThemes, holdSelfWrite } from '../data/store'
import SelectMenu from './SelectMenu.vue'
import { candidateTheme, nearestExisting, readImage, structureHint, type Reading, type StructureHint } from '../lib/cardClone'
import { bodyLayoutForShape, detectShape, LAYOUT_SHAPE, type CardData } from '../lib/cardDesign'
import { ArrowLeftRight as IconArrowLeftRight, Ban as IconBan, Check as IconCheck, LoaderCircle as IconLoaderCircle, Upload as IconUpload, X as IconX } from 'lucide-vue-next'


const props = defineProps<{
  data?: CardData
  shots?: string[]
  source?: { title?: string; platform?: string; noteId?: string }
}>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'saved', templateKey: string): void }>()
const { t } = useI18n()

const call = computed(() => detectShape(props.data || {}))

const layoutOpts = computed(() =>
  cardThemes.layouts.filter((l) => l.themeReady && l.family === 'value' && l.layout !== 'cover'),
)
const layoutSelectOptions = computed(() =>
  layoutOpts.value.map((l) => ({
    value: l.layout,
    label: `${l.label}${hint.value?.layout === l.layout ? t('cloneSkin.layoutFromImage') : ''}`,
  })),
)

const shot = ref<{ url: string; name: string } | null>(null)
const reading = ref<Reading | null>(null)
const cand = ref<ReturnType<typeof candidateTheme> | null>(null)
const dup = ref<ReturnType<typeof nearestExisting> | null>(null)
const hint = ref<StructureHint | null>(null)
const body = ref('items')
const reuseTheme = ref(false)
const name = ref('')
const busy = ref('')
const err = ref('')
const pages = ref<{ layout: string; url: string }[]>([])

const SWATCHES = computed<[string, string][]>(() => [
  ['--page', t('cloneSkin.swatches.page')],
  ['--surface', t('cloneSkin.swatches.surface')],
  ['--ink', t('cloneSkin.swatches.ink')],
  ['--accent', t('cloneSkin.swatches.accent')],
  ['--rule', t('cloneSkin.swatches.rule')],
])
const shapeLabel = computed(() => (hint.value?.layout === 'split' ? t('cloneSkin.shape.split') : hint.value?.layout === 'steps' ? t('cloneSkin.shape.steps') : t('cloneSkin.shape.own')))
const layoutLabel = computed(() => layoutOpts.value.find((l) => l.layout === body.value)?.label || body.value)

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && !busy.value) emit('close')
}
async function paste(e: ClipboardEvent) {
  const f = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'))?.getAsFile()
  if (f) await take(f)
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  document.addEventListener('paste', paste)
  
  if (notePages.value.length === 1) useShot(notePages.value[0])
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.removeEventListener('paste', paste)
  if (shot.value) URL.revokeObjectURL(shot.value.url)
})


async function take(file: File, label?: string) {
  const url = URL.createObjectURL(file)
  if (shot.value) URL.revokeObjectURL(shot.value.url)
  shot.value = { url, name: (label || file.name.replace(/\.[^.]+$/, '')).slice(0, 24) }
  reading.value = null
  pages.value = []
  err.value = ''
  busy.value = t('cloneSkin.busy.read')
  try {
    const im = new Image()
    im.src = url
    await new Promise((r, j) => { im.onload = r; im.onerror = () => j(new Error(t('cloneSkin.errors.imageOpen'))) })
    const scale = Math.min(1, 1000 / Math.max(im.naturalWidth, im.naturalHeight))
    const w = Math.max(1, Math.round(im.naturalWidth * scale))
    const h = Math.max(1, Math.round(im.naturalHeight * scale))
    const cv = document.createElement('canvas')
    cv.width = w
    cv.height = h
    const ctx = cv.getContext('2d')
    if (!ctx) throw new Error(t('cloneSkin.errors.canvas'))
    ctx.drawImage(im, 0, 0, w, h)
    const r = readImage(ctx.getImageData(0, 0, w, h))
    reading.value = r
    if (!name.value) name.value = shot.value.name
    const c = candidateTheme(r, name.value || shot.value.name, cardThemes.fontStack)
    cand.value = c
    const d = nearestExisting(r, c.tokens, cardThemes.themes)
    dup.value = d
    reuseTheme.value = d.duplicate
    hint.value = structureHint(r)
    body.value = hint.value.layout || bodyLayoutForShape(call.value.shape)
  } catch (e) {
    err.value = errLine(e, t('cloneSkin.errors.read'))
  } finally {
    busy.value = ''
  }
}


const notePages = computed(() => props.shots || [])
async function useShot(url: string) {
  if (busy.value) return
  err.value = ''
  busy.value = t('cloneSkin.busy.fetch')
  try {
    const r = await fetch(url)
    if (!r.ok) throw new Error(t('cloneSkin.errors.fetch'))
    const file = new File([await r.blob()], (url.split('/').pop() || 'shot').replace(/\?.*$/, ''))
    await take(file, props.source?.title)
  } catch (e) {
    err.value = errLine(e, t('cloneSkin.errors.fetch'))
  } finally {
    busy.value = ''
  }
}

function onPick(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (f) take(f)
}
function onDrop(e: DragEvent) {
  const f = e.dataTransfer?.files?.[0]
  if (f && f.type.startsWith('image/')) take(f)
}


function reset() {
  if (shot.value) URL.revokeObjectURL(shot.value.url)
  shot.value = null
  reading.value = null
  cand.value = null
  dup.value = null
  hint.value = null
  pages.value = []
  err.value = ''
  name.value = ''
  reuseTheme.value = false
}

async function renderPreview() {
  if (!cand.value || busy.value) return
  busy.value = t('cloneSkin.busy.preview')
  err.value = ''
  holdSelfWrite()
  try {
    const layouts = ['cover', body.value].filter((v, i, a) => a.indexOf(v) === i)
    const r = await fetch('/__clone-visual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'preview', layouts, tokens: cand.value.tokens }),
    }).then((x) => x.json())
    if (!r.ok) throw new Error(r.error || t('cloneSkin.errors.preview'))
    pages.value = r.pages
  } catch (e) {
    err.value = errLine(e, t('cloneSkin.errors.preview'))
  } finally {
    busy.value = ''
  }
}


async function save() {
  if (!cand.value || busy.value) return
  busy.value = t('cloneSkin.busy.save')
  err.value = ''
  holdSelfWrite()
  try {
    const r = await fetch('/__clone-visual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'save',
        name: name.value || shot.value?.name || t('cloneSkin.defaultName'),
        tokens: cand.value.tokens,
        baseTheme: reuseTheme.value ? dup.value?.top?.key || '' : '',
        layouts: { cover: 'cover', body: body.value, closing: 'closing' },
        shape: [call.value.shape || LAYOUT_SHAPE[body.value] || '清单'],
        source: props.source || { title: shot.value?.name || '' },
        swatches: { page: reading.value?.page, ink: reading.value?.ink, accent: reading.value?.accent },
      }),
    }).then((x) => x.json())
    if (!r.ok) throw new Error(r.error || t('cloneSkin.errors.save'))
    busy.value = t('cloneSkin.busy.thumb')
    holdSelfWrite()
    await fetch('/__template-thumb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templates: [r.templateKey] }),
    }).then((x) => x.json())
    emit('saved', r.templateKey)
    emit('close')
    holdSelfWrite()
  } catch (e) {
    err.value = errLine(e, t('cloneSkin.errors.save'))
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-dialog="t('cloneSkin.title')" class="modal">
      <div class="absolute inset-0 bg-black/35" @click="!busy && emit('close')" />
      <div class="card modal-card relative z-10 max-w-4xl">
        <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div class="flex items-center gap-2 text-sm font-medium">
            <IconArrowLeftRight :size="15" />
            {{ t('cloneSkin.title') }}
            <span v-if="reading" class="text-ink-3">{{ t('cloneSkin.layoutHint', { shape: shapeLabel, layout: layoutLabel }) }}</span>
          </div>
          <button class="btn shrink-0 !px-2.5 !py-1" :title="t('cloneSkin.closeEsc')" :aria-label="t('cloneSkin.close')" @click="emit('close')">
            <IconX :size="15" />
          </button>
        </div>

        <div class="modal-body space-y-4 p-5">
          
          <div v-if="!shot && notePages.length > 1" class="space-y-3">
            <p class="text-sm font-medium">{{ t('cloneSkin.pickPage', { n: notePages.length }) }}</p>
            <div class="grid grid-cols-4 gap-2 sm:grid-cols-6">
              <button
                v-for="(u, i) in notePages"
                :key="u"
                class="page"
                :disabled="!!busy"
                :title="t('cloneSkin.pageAlt', { n: i + 1 })"
                :aria-label="t('cloneSkin.pickPageLabel', { n: i + 1 })"
                @click="useShot(u)"
              >
                <img :src="u" :alt="t('cloneSkin.pageAlt', { n: i + 1 })" loading="lazy" />
              </button>
            </div>
            <label class="drop drop-sm grid place-items-center gap-1.5 rounded-lg px-4 py-5 text-center" @dragover.prevent @drop.prevent="onDrop">
              <input type="file" accept="image/*" class="hidden" @change="onPick" />
              </label>
          </div>

          <p v-else-if="!shot && busy" class="chip !h-auto !whitespace-normal !px-3 !py-2 text-sm leading-5">
            <IconLoaderCircle :size="13" class="mr-1 inline animate-spin align-[-2px]" />
            {{ busy }}
          </p>

          <label
            v-else-if="!shot"
            :title="t('cloneSkin.dropHint')"
            class="drop grid place-items-center gap-2 rounded-lg px-6 py-14 text-center"
            @dragover.prevent
            @drop.prevent="onDrop"
          >
            <input type="file" accept="image/*" class="hidden" @change="onPick" />
            <IconUpload :size="22" class="text-ink-3" />
            <span class="text-sm text-ink-3">{{ t('cloneSkin.reference') }}</span>
          </label>

          <div v-else class="grid gap-4 md:grid-cols-[minmax(0,1fr)_320px]">
            <div class="space-y-3">
              <div class="cmp grid gap-2" :class="pages.length ? 'grid-cols-3' : 'grid-cols-1'">
                <figure class="m-0">
                  <img :src="shot.url" class="frame" :alt="t('cloneSkin.reference')" />
                  <figcaption class="cap">{{ t('cloneSkin.reference') }}</figcaption>
                </figure>
                <figure v-for="p in pages" :key="p.url" class="m-0">
                  <img :src="p.url" class="frame" :alt="p.layout" />
                  <figcaption class="cap">{{ p.layout === 'cover' ? t('cloneSkin.ourCover') : t('cloneSkin.ourLayout', { layout: layoutLabel }) }}</figcaption>
                </figure>
              </div>
              <p v-if="err" class="chip !h-auto !whitespace-normal !px-3 !py-2 text-sm leading-5">{{ err }}</p>
            </div>

            <div class="space-y-3">
              <div class="rounded-lg bg-surface-2 px-3 py-2.5">
                <input v-model="name" class="w-full bg-transparent text-sm font-medium outline-none" :placeholder="t('cloneSkin.namePlaceholder')" maxlength="24" />
                <div class="mt-2 flex flex-wrap gap-1.5">
                  <span v-for="[k, lab] in SWATCHES" :key="k" class="sw">
                    <i :style="{ background: cand?.tokens[k] || '#fff' }" />
                    {{ lab }} {{ cand?.tokens[k] }}
                  </span>
                </div>
              </div>

              <div v-if="reading">
                <p class="mb-1 text-sm font-medium">{{ t('cloneSkin.readTitle') }}</p>
                <ul class="ev space-y-1">
                  <li v-for="(s, i) in reading.evidence" :key="i">{{ s }}</li>
                </ul>
                <ul v-if="reading.warnings.length" class="ev mt-1.5 space-y-1">
                  <li v-for="(s, i) in reading.warnings" :key="i" class="text-red-700"><IconBan :size="13" class="inline align-[-1px]" /> {{ s }}</li>
                </ul>
              </div>

              <div v-if="dup && reading">
                <p v-if="dup.duplicate" class="text-sm leading-5">
                  {{ t('cloneSkin.dupSimilar', { label: dup.top?.label, distance: ((dup.top?.distance || 0) * 100).toFixed(1) }) }}
                  <label class="mt-1 flex items-start gap-1.5">
                    <input v-model="reuseTheme" type="checkbox" class="mt-0.5" />
                    <span>{{ t('cloneSkin.reuseTheme') }}</span>
                  </label>
                </p>
                <p v-else class="text-sm leading-5 text-ink-2">
                  {{ t('cloneSkin.dupNew', { label: dup.top?.label, distance: ((dup.top?.distance || 0) * 100).toFixed(1) }) }}
                </p>
              </div>

              <label class="block">
                <span class="text-sm text-ink-2">{{ t('cloneSkin.bodyLayout') }}</span>
                <SelectMenu v-model="body" class="mt-1 w-full" :options="layoutSelectOptions" :label="t('cloneSkin.bodyLayout')" />
              </label>
            </div>
          </div>
        </div>

        <div v-if="shot" class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3">
          <button v-if="!pages.length" class="btn !px-3 !py-1.5" :disabled="!!busy || !cand" @click="renderPreview">
            <IconLoaderCircle v-if="busy" :size="13" class="animate-spin" />
            {{ busy || t('cloneSkin.preview') }}
          </button>
          <button v-else class="btn !px-3 !py-1.5" :disabled="!!busy" @click="renderPreview">{{ t('cloneSkin.regenerate') }}</button>
          <button v-if="pages.length" class="btn btn-primary !px-3 !py-1.5" :disabled="!!busy" @click="save">
            <IconCheck :size="13" />
            {{ t('cloneSkin.save') }}
          </button>
          <button class="btn btn-ghost !px-3 !py-1.5" :disabled="!!busy" @click="reset">{{ t('cloneSkin.changeImage') }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.drop {
  border: 1.5px dashed var(--app-line, #ddd);
  cursor: pointer;
  display: flex;
}
.drop:hover {
  border-color: var(--app-ink-3, #999);
}
.drop-sm {
  border-width: 1px;
}
.page {
  display: block;
  overflow: hidden;
  border-radius: 8px;
  border: 1.5px solid var(--app-line, #ddd);
  background: var(--app-surface-2, #f2f2f2);
}
.page:hover:not(:disabled) {
  border-color: var(--app-ink, #111);
}
.page img {
  aspect-ratio: 1242 / 1660;
  width: 100%;
  object-fit: cover;
  object-position: top;
  display: block;
}
.frame {
  width: 100%;
  aspect-ratio: 1242 / 1660;
  object-fit: contain;
  background: var(--app-surface-2, #f2f2f2);
  border-radius: 8px;
  display: block;
}
.cap {
  margin-top: 4px;
  font-size: 12px;
  color: var(--app-ink-3, #999);
  text-align: center;
}
.sw {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px 2px 3px;
  border-radius: 999px;
  background: var(--app-page, #fff);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.sw i {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  display: block;
}
.ev {
  font-size: 12px;
  line-height: 18px;
  color: var(--app-ink-2, #666);
  list-style: none;
  margin: 0;
  padding: 0;
}
.ev li::before {
  content: '·';
  margin-right: 5px;
}
</style>
