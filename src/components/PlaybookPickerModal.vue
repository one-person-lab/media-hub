<script setup lang="ts">

import { errLine } from '../utils/failText'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { playbooks, productProfiles, playbookProduct, holdSelfWrite, type Playbook } from '../data/store'
import { useToast } from '../lib/useToast'
import SelectMenu from './SelectMenu.vue'
import { ArrowLeft as IconArrowLeft, ChevronRight as IconChevronRight, CircleCheck as IconCircleCheck, Flame as IconFlame, LoaderCircle as IconLoaderCircle, X as IconX } from 'lucide-vue-next'

const emit = defineEmits<{ close: []; goStudio: [] }>()
const { t } = useI18n()
const { toast } = useToast()


const norm = (s: string) => String(s || '').trim().replace(/(小程序|App|app|网站)$/, '')
const wan = (n: number) => (n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : String(n || ''))


const shown = computed(() =>
  playbookProduct.value ? playbooks.filter((p) => p.applies.includes(playbookProduct.value)) : playbooks,
)


const wb = ref<Playbook | null>(null)
const product = ref('')
const productOptions = computed(() =>
  productProfiles.map((p) => ({ value: p.name, label: `${p.name}${p.status ? `（${p.status}）` : ''}` })),
)
const shots = ref<string[]>([])
const title = ref('')
const copy = ref<Record<string, string>>({})

const plan = ref<{ ok: boolean; errors: string[]; gates: { ok: boolean; text: string }[]; slug: string; cardRel: string; mdRel: string } | null>(null)
const planning = ref(false)
const writing = ref(false)
const writeErr = ref('')

const done = ref<{ slug: string; cardRel: string; mdRel: string; pageCount: number; rendered: number[]; renderError: string } | null>(null)

const profile = computed(() => productProfiles.find((p) => p.name === product.value) || null)

const needShots = computed(() => (wb.value?.pages || []).reduce((n, pg) => n + (pg.shots || 0), 0))

function openWizard(p: Playbook) {
  wb.value = p
  done.value = null
  writeErr.value = ''
  const first = p.applies.find((n) => productProfiles.some((x) => x.name === n)) || ''
  product.value = first
  title.value = ''
  copy.value = {}
  shots.value = []
}
function backToList() {
  wb.value = null
  plan.value = null
}

function dismiss() {
  if (wb.value && !done.value) backToList()
  emit('close')
}


watch(product, () => {
  const p = profile.value
  shots.value = (p?.screens || []).slice(0, needShots.value).map((s) => s.path)
  resetCopy()
})
watch(wb, (p) => {
  if (p) resetCopy()
})


function resetCopy() {
  const pb = wb.value
  const prefill = !!pb && !!profile.value && norm(profile.value.name) === norm(pb.sample.product)
  const out: Record<string, string> = {}
  pb?.pages.forEach((pg, i) => {
    
    out[`${i + 1}.tag`] = prefill ? String(pg.preset?.tag ?? '') : ''
    if (!prefill) return
    const t = pb.sample.texts[i] || {}
    for (const slot of pg.edit) if (t[slot]) out[`${i + 1}.${slot}`] = t[slot]
  })
  copy.value = out
  title.value = ''
}

function toggleShot(path: string) {
  const i = shots.value.indexOf(path)
  if (i >= 0) shots.value.splice(i, 1)
  else shots.value.push(path)
}
const picked = (path: string) => shots.value.includes(path)


const body = () => ({
  playbookSlug: wb.value?.slug || '',
  product: product.value,
  shots: shots.value,
  copy: copy.value,
  title: title.value.trim() || undefined,
})


let timer: ReturnType<typeof setTimeout> | undefined
watch([product, shots, copy, title], () => {
  if (!wb.value || done.value) return
  clearTimeout(timer)
  timer = setTimeout(askPlan, 400)
}, { deep: true })
onBeforeUnmount(() => clearTimeout(timer))


function onEsc(e: KeyboardEvent) {
  if (e.key === 'Escape') dismiss()
}
onMounted(() => window.addEventListener('keydown', onEsc))
onBeforeUnmount(() => window.removeEventListener('keydown', onEsc))

async function askPlan() {
  if (!product.value || !wb.value) { plan.value = null; return }
  planning.value = true
  try {
    const r = await (await fetch('/__same-style', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'plan', ...body() }),
    })).json()
    if (!r.ok) throw new Error(r.error || t('playbook.errors.calc'))
    const p = r.plan
    plan.value = { ok: p.ok, errors: p.errors, gates: p.gates, slug: p.slug, cardRel: p.cardRel, mdRel: p.mdRel }
  } catch (e) {
    plan.value = null
    toast(errLine(e, t('playbook.errors.check')))
  } finally {
    planning.value = false
  }
}

async function generate() {
  const pb = wb.value
  if (!pb || !plan.value?.ok || writing.value) return
  writing.value = true
  writeErr.value = ''
  
  
  holdSelfWrite()
  const beat = setInterval(holdSelfWrite, 20_000)
  try {
    const r = await (await fetch('/__same-style', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'write', ...body() }),
    })).json()
    if (!r.ok) throw new Error(r.error || t('playbook.errors.generate'))
    done.value = {
      slug: r.written.slug,
      cardRel: r.written.cardRel,
      mdRel: r.written.mdRel,
      pageCount: r.written.pageCount,
      rendered: r.rendered || [],
      renderError: r.renderError || '',
    }
    toast(t('playbook.toast.generated', { n: r.written.pageCount }))
  } catch (e) {
    writeErr.value = errLine(e, t('playbook.errors.generate'))
  } finally {
    clearInterval(beat)
    writing.value = false
  }
}

const SLOT_LABEL_KEYS: Record<string, string> = {
  title: 'playbook.slots.title',
  echo: 'playbook.slots.echo',
  items: 'playbook.slots.items',
  cells: 'playbook.slots.cells',
  names: 'playbook.slots.names',
  caption: 'playbook.slots.caption',
}
const SLOT_HINT_KEYS: Record<string, string> = {
  title: 'playbook.hints.title',
  echo: 'playbook.hints.echo',
  items: 'playbook.hints.items',
  cells: 'playbook.hints.cells',
  names: 'playbook.hints.names',
  caption: 'playbook.hints.caption',
}
function slotLabel(slot: string) {
  return SLOT_LABEL_KEYS[slot] ? t(SLOT_LABEL_KEYS[slot]) : slot
}
function slotHint(slot: string) {
  return SLOT_HINT_KEYS[slot] ? t(SLOT_HINT_KEYS[slot]) : ''
}
</script>

<template>
  <div v-dialog="wb ? t('playbook.dialog.use', { name: wb.name }) : t('playbook.dialog.apply')" class="modal modal--center" @click.self="dismiss">
    <div class="card modal-card max-w-5xl">
      <div class="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
        <button v-if="wb && !done" class="btn-ghost !px-1.5" :aria-label="t('playbook.list.back')" :title="t('playbook.list.back')" @click="backToList">
          <IconArrowLeft :size="15" />
        </button>
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm font-medium text-ink">{{ wb ? wb.name : t('playbook.list.title') }}</div>
          <div class="text-sm text-ink-3">{{ wb ? t('playbook.list.pages', { n: wb.pages.length }) : t('playbook.list.count', { n: shown.length }) }}</div>
        </div>
        <button class="btn shrink-0 !px-2 !py-1" :aria-label="t('playbook.list.close')" :title="t('playbook.list.close')" @click="dismiss">
          <IconX :size="15" />
        </button>
      </div>

      
      <div v-if="!wb" class="modal-body overflow-y-auto p-5">
        <div class="flex flex-wrap items-center gap-1.5">
          <button class="seg" :class="!playbookProduct && 'is-selected'" @click="playbookProduct = ''">
            {{ t('playbook.list.all', { n: playbooks.length }) }}
          </button>
          <button
            v-for="p in productProfiles.filter((x) => playbooks.some((b) => b.applies.includes(x.name)))"
            :key="p.name"
            class="seg"
            :class="playbookProduct === p.name && 'is-selected'"
            @click="playbookProduct = p.name"
          >
            {{ p.name }}
          </button>
        </div>

        <div v-if="shown.length" class="mt-4 grid gap-4 sm:grid-cols-2">
          <article
            v-for="b in shown"
            :key="b.slug"
            class="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-line bg-surface transition-[border-color,box-shadow] duration-300 hover:border-line-strong hover:shadow-lg"
            @click="openWizard(b)"
          >
            
            <div class="relative flex h-52 items-stretch gap-1.5 bg-canvas p-2">
              <img
                v-for="(u, i) in b.sample.urls.slice(0, 3)"
                :key="u"
                :src="`/${u}`"
                :alt="t('playbook.list.cardAlt', { n: i + 1 })"
                loading="lazy"
                class="h-full min-w-0 flex-1 rounded-md border border-line bg-surface object-cover object-top"
              />
              <div v-if="!b.sample.urls.length" class="flex flex-1 items-center justify-center rounded-md border border-dashed border-line text-sm text-ink-3">
                {{ t('playbook.list.noSample', { n: b.pages.length }) }}
              </div>
              <div class="pointer-events-none absolute inset-x-0 bottom-0 flex h-24 items-end justify-center bg-gradient-to-t from-[rgba(17,14,23,0.72)] via-[rgba(17,14,23,0.32)] to-transparent pb-4 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                <span class="btn btn-primary !py-1.5 !px-3 text-sm shadow-lg">
                  {{ t('playbook.list.use') }}
                  <IconChevronRight :size="13" class="shrink-0" />
                </span>
              </div>
            </div>

            <div class="flex flex-1 flex-col gap-2 p-4">
              <h2 class="flex items-center gap-2 text-[15px] font-medium text-ink">
                <span class="truncate">{{ b.name }}</span>
                <span class="chip shrink-0" :class="b.sample.urls.length ? 'status-published' : 'status-not-start'">
                  {{ b.sample.urls.length ? t('playbook.list.sampleDone', { n: b.sample.urls.length }) : t('playbook.list.structureOnly') }}
                </span>
              </h2>
              <p class="line-clamp-2 text-sm leading-6 text-ink-2" :title="b.why">{{ b.structure }}</p>
              <p class="mt-auto flex items-center gap-1.5 border-t border-line pt-3 text-sm text-ink-3">
                <IconFlame :size="13" class="shrink-0 text-orange-400" />
                <span class="shrink-0 tabular-nums">{{ t('playbook.list.likes', { n: wan(b.source.likes) }) }}</span>
                <span class="shrink-0">·</span>
                <span class="truncate" :title="t('playbook.list.sourceTip', { title: b.source.title, applies: b.applies.join(' / ') })">{{ t('playbook.list.from', { title: b.source.title }) }}</span>
              </p>
            </div>
          </article>
        </div>
        <p v-else class="mt-4 text-sm text-ink-2">{{ t('playbook.list.empty') }}</p>
      </div>

      
      <div v-else-if="done" class="modal-body flex flex-col gap-4 overflow-y-auto p-5">
        <p class="text-sm leading-6 text-ink">
          {{ t('playbook.done.summary', { name: wb.name, product, pages: done.pageCount, rendered: done.rendered.length }) }}
        </p>
        <div v-if="done.rendered.length" class="flex gap-2.5 overflow-x-auto">
          <img
            v-for="n in done.pageCount"
            :key="n"
            :src="`/cards/${done.slug}/${String(n).padStart(2, '0')}.png`"
            :alt="t('playbook.done.pageAlt', { n })"
            class="h-56 w-40 shrink-0 rounded-md border border-line bg-canvas object-cover object-top"
            loading="lazy"
          />
        </div>
        <p v-if="done.renderError" class="text-sm leading-6 text-red-600">
          {{ t('playbook.done.partial', { error: done.renderError }) }}
        </p>
        <div class="flex justify-end gap-2">
          <button class="btn-ghost" @click="backToList">{{ t('playbook.done.again') }}</button>
          <button class="btn btn-primary" @click="emit('goStudio')">{{ t('playbook.done.goStudio') }}</button>
        </div>
      </div>

      
      <div v-else class="modal-body grid min-h-0 grid-cols-1 gap-4 overflow-y-auto p-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div class="flex flex-col gap-3">
          <section class="rounded-lg border border-line bg-canvas p-3.5">
            <h3 class="text-sm font-medium text-ink">{{ t('playbook.step1.title') }}</h3>
            <SelectMenu v-model="product" class="mt-2 w-full" :options="productOptions" :placeholder="t('playbook.step1.placeholder')" :label="t('playbook.step1.brand')" />
            <p v-if="profile" class="mt-2 text-sm leading-6 text-ink-2">
              {{ t('playbook.step1.entry', { value: profile.entry || t('playbook.step1.empty') }) }}<br>
              {{ t('playbook.step1.facts', { value: (profile.facts || []).join(' · ') || t('playbook.step1.empty') }) }}
            </p>
            <p v-if="profile && !wb.applies.includes(profile.name)" class="mt-1 text-sm text-red-600">
              {{ t('playbook.step1.notApply', { name: profile.name }) }}
            </p>
          </section>

          <section class="rounded-lg border border-line bg-canvas p-3.5">
            <h3 class="flex items-baseline gap-2 text-sm font-medium text-ink">
              {{ t('playbook.step2.title') }}
              <span class="text-sm font-normal text-ink-3">{{ t('playbook.step2.need', { need: needShots, selected: shots.length }) }}</span>
            </h3>
            <div v-if="profile?.screens?.length" class="mt-2 grid grid-cols-4 gap-2">
              <button
                v-for="s in profile.screens"
                :key="s.path"
                type="button"
                class="relative overflow-hidden rounded-md border-2"
                :class="picked(s.path) ? 'border-accent' : 'border-transparent opacity-70 hover:opacity-100'"
                :aria-label="s.label"
                :title="s.path"
                @click="toggleShot(s.path)"
              >
                <img :src="`/${s.path.replace(/^public\//, '')}`" :alt="s.label" class="aspect-[3/4] w-full bg-canvas object-cover object-top" loading="lazy" />
                <span v-if="picked(s.path)" class="absolute bottom-0 left-0 right-0 truncate bg-accent px-1 py-0.5 text-left text-[11px] text-accent-ink">
                  {{ s.label || t('playbook.step2.unnamed') }}
                </span>
              </button>
            </div>
            <p v-else-if="profile" class="mt-2 text-sm text-red-600">{{ t('playbook.step2.noImages') }}</p>
            <p class="mt-2 text-sm leading-6 text-ink-3">{{ t('playbook.step2.fillImages') }}</p>
          </section>

          <section class="rounded-lg border border-line bg-canvas p-3.5">
            <h3 class="text-sm font-medium text-ink">{{ t('playbook.step3.title') }}</h3>
            <label class="mt-2 block text-sm text-ink-2">
              {{ t('playbook.step3.draftTitle') }}
              <input v-model="title" class="input mt-1 w-full" :placeholder="t('playbook.step3.brandPlaceholder', { product: product || t('playbook.step1.brand'), name: wb.name })" />
            </label>
            <p v-if="!copy[`${1}.title`]" class="mt-2 text-sm leading-6 text-ink-3">
              {{ t('playbook.step3.sampleNote', { product: wb.sample.product || t('playbook.step1.brand'), note: norm(product) === norm(wb.sample.product) ? t('playbook.step3.sampleFilled') : t('playbook.step3.checkBrand') }) }}
            </p>
            <div v-for="(pg, i) in wb.pages" :key="i" class="mt-3 border-t border-line pt-2.5">
              <div class="text-sm font-medium text-ink">{{ t('playbook.step3.pageTitle', { n: i + 1, role: pg.role }) }}</div>
              <label class="mt-1.5 block">
                <span class="text-sm text-ink-3">{{ t('playbook.step3.tagLabel') }}</span>
                <input v-model="copy[`${i + 1}.tag`]" class="input mt-0.5 w-full" :placeholder="t('playbook.step3.tagPlaceholder')" />
              </label>
              <label v-for="slot in pg.edit" :key="slot" class="mt-1.5 block">
                <span class="text-sm text-ink-3">{{ slotLabel(slot) }} · {{ slotHint(slot) }}</span>
                <textarea v-if="slot !== 'title'" v-model="copy[`${i + 1}.${slot}`]" rows="2" class="input mt-0.5 w-full" />
                <textarea v-else v-model="copy[`${i + 1}.${slot}`]" rows="2" class="input mt-0.5 w-full" :placeholder="t('playbook.step3.titlePlaceholder')" />
              </label>
            </div>
          </section>
        </div>

        <div class="flex min-h-0 flex-col gap-3">
          <section class="rounded-lg border border-line p-3.5">
            <h3 class="flex items-baseline justify-between text-sm font-medium text-ink">
              {{ t('playbook.preview.title') }}
              <span class="text-sm font-normal text-ink-3">{{ t('playbook.preview.meta', { n: wb.pages.length }) }}</span>
            </h3>
            <div class="mt-2.5 flex gap-2.5 overflow-x-auto">
              <figure v-for="(pg, i) in wb.pages" :key="i" class="w-24 shrink-0">
                <img
                  v-if="wb.sample.urls[i]"
                  :src="`/${wb.sample.urls[i]}`"
                  :alt="t('playbook.preview.alt', { n: i + 1 })"
                  class="h-32 w-24 rounded-md border border-line bg-canvas object-cover object-top"
                  loading="lazy"
                />
                <div v-else class="flex h-32 w-24 items-center justify-center rounded-md border border-dashed border-line text-sm text-ink-3">
                  {{ t('playbook.preview.noSample') }}
                </div>
                <figcaption class="mt-1 text-center text-sm leading-5 text-ink-2">
                  {{ i + 1 }} {{ pg.role }}
                  <span v-if="pg.shots" class="text-ink-3">{{ t('playbook.preview.images', { n: pg.shots }) }}</span>
                </figcaption>
              </figure>
            </div>
          </section>

          <section class="flex-1 rounded-lg border border-line p-3.5">
            <h3 class="flex items-baseline justify-between text-sm font-medium text-ink">
              {{ t('playbook.check.title') }}
              <span v-if="planning" class="flex items-center gap-1 text-sm font-normal text-ink-3">
                <IconLoaderCircle :size="13" class="animate-spin" />{{ t('playbook.check.checking') }}
              </span>
            </h3>
            <p v-if="!product" class="mt-2 text-sm text-ink-2">{{ t('playbook.check.pickBrand') }}</p>
            <template v-else-if="plan">
              <ul class="mt-2 flex flex-col gap-1.5">
                <li v-for="(g, i) in plan.gates" :key="i" class="flex gap-2 text-sm leading-6 text-ink-2">
                  <IconCircleCheck :size="15" class="mt-1.5 shrink-0 text-accent" />
                  <span>{{ g.text }}</span>
                </li>
              </ul>
              <ul v-if="plan.errors.length" class="mt-2 flex flex-col gap-1.5">
                <li v-for="(e, i) in plan.errors" :key="i" class="text-sm leading-6 text-red-600">{{ t('playbook.check.error', { error: e }) }}</li>
              </ul>
            </template>
            <p v-else class="mt-2 text-sm text-ink-2">{{ t('playbook.check.serviceDown') }}</p>

            <p v-if="writeErr" class="mt-2 text-sm leading-6 text-red-600">{{ t('playbook.check.notGenerated', { error: writeErr }) }}</p>

            <div class="mt-3 flex items-center justify-end gap-2 border-t border-line pt-3">
              <button class="btn-ghost" @click="dismiss">{{ t('playbook.actions.cancel') }}</button>
              <button
                class="btn btn-primary flex items-center gap-1.5"
                :disabled="!plan?.ok || writing || !product"
                :title="plan && !plan.ok ? t('playbook.actions.fixErrors') : ''"
                @click="generate"
              >
                <IconLoaderCircle v-if="writing" :size="15" class="shrink-0 animate-spin" />
                {{ writing ? t('playbook.actions.generating') : t('playbook.actions.generate', { n: wb.pages.length }) }}
                <IconChevronRight v-if="!writing" :size="13" />
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>
