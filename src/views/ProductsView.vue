<script setup lang="ts">

import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  articles, productProfiles, targetTypes, targetTypeOf, playbookProduct, playbookPick,
  brandColorSlots, brandQuota, cardThemes, holdSelfWrite, resync,
  type ProductProfile, type TargetType,
} from '../data/store'
import SearchField from '../components/SearchField.vue'
import SelectMenu from '../components/SelectMenu.vue'
import CreationSettings from '../components/CreationSettings.vue'
import DetailDrawer from '../components/DetailDrawer.vue'
import type { DrawerItem } from '../components/DetailDrawer.vue'
import { vDialog } from '../lib/useDialog'
import { useToast } from '../lib/useToast'
import { openUpgradeGate } from '../lib/useCredits'
import {
  Check as IconCheck, ChevronDown as IconChevronDown, ChevronsUpDown as IconChevronsUpDown,
  ChevronUp as IconChevronUp, Globe as IconGlobe, Image as IconImage, Link2 as IconLink2,
  FolderOpen as IconFolderOpen, LoaderCircle as IconLoaderCircle, MapPin as IconMapPin, Palette as IconPalette,
  Pencil as IconPencil, Plus as IconPlus, Smartphone as IconSmartphone, Store as IconStore,
  Type as IconType, X as IconX,
} from 'lucide-vue-next'

const emit = defineEmits<{ go: [id: string] }>()
const { t } = useI18n()
const { toast } = useToast()
const referenceBrand = ref('')

const src = (path: string) => `/${path.replace(/^public\//, '')}`

const logoSrc = (path: string) => `/__chat-image?f=${encodeURIComponent(path)}`
const colorLabel = (key: string) => brandColorSlots.find((s) => s.key === key)?.label || key
const fontLabel = (key?: string) => cardThemes.fonts.find((f) => f.key === key)?.label || ''
const fontOptions = computed(() => cardThemes.fonts.map((f) => ({ value: f.key, label: f.label })))
const fontStackOf = (key?: string) => cardThemes.fonts.find((f) => f.key === key)?.stack || ''
const colorsOf = (p: ProductProfile) => Object.entries(p.colors || {})

const RATIO_CLASS: Record<string, string> = {
  '9/19': 'aspect-[9/19]',
  '3/4': 'aspect-[3/4]',
  '1/1': 'aspect-square',
  '4/3': 'aspect-[4/3]',
  '16/10': 'aspect-[16/10]',
}
const ratioClass = (ratio: string) => RATIO_CLASS[ratio] ?? 'aspect-[4/3]'


function statsOf(name: string) {
  const dates = articles
    .filter((a) => a.product === name && a.status === 'published')
    .map((a) => a.date || '')
    .sort((x, y) => y.localeCompare(x))
  return { pushed: dates.length, last: dates[0] || '' }
}

function subOf(p: ProductProfile) {
  const type = targetTypeOf(p.type)?.label || ''
  const kind = p.kind && p.kind !== type ? p.kind : ''
  return [type, kind].filter(Boolean).join(' · ') || '—'
}

const rows = computed(() => productProfiles.map((p) => ({ p, ...statsOf(p.name) })))


const typeFilter = ref('')
const q = ref('')
const tabs = computed(() => {
  const present = new Set(productProfiles.map((p) => p.type || 'app'))
  return targetTypes.filter((t) => present.has(t.key)).map((t) => ({ key: t.key, label: t.label }))
})


type Col = 'order' | 'pushed' | 'last'
const sort = ref<{ key: Col; dir: 1 | -1 }>({ key: 'order', dir: 1 })
function sortBy(key: Col) {
  sort.value = { key, dir: sort.value.key === key ? ((sort.value.dir * -1) as 1 | -1) : key === 'order' ? 1 : -1 }
}

const shown = computed(() => {
  const kw = q.value.trim().toLowerCase()
  const list = rows.value.filter(({ p }) => {
    if (typeFilter.value && (p.type || 'app') !== typeFilter.value) return false
    if (!kw) return true
    return `${p.name} ${p.kind || ''} ${p.entry || ''} ${p.weapp || ''} ${(p.facts || []).join(' ')} ${p.oneLiner || ''}`
      .toLowerCase()
      .includes(kw)
  })
  const { key, dir } = sort.value
  if (key === 'order') return dir === 1 ? list : [...list].reverse()
  return [...list].sort((a, b) =>
    key === 'pushed' ? (a.pushed - b.pushed) * dir : (a.last || '').localeCompare(b.last || '') * dir,
  )
})


const openName = ref('')
const drawerItems = computed<DrawerItem[]>(() =>
  shown.value.map(({ p }) => ({
    id: p.name,
    title: p.name,
    coverImage: p.screens?.[0] ? src(p.screens[0].path) : undefined,
    images: (p.screens || []).map((s) => src(s.path)),
  })),
)
const sel = computed(() => productProfiles.find((p) => p.name === openName.value) ?? null)
const curType = computed(() => targetTypeOf(sel.value?.type))
const hasKit = computed(() => !!sel.value && (!!sel.value.logo || colorsOf(sel.value).length > 0 || !!sel.value.font))
const selStats = computed(() => (sel.value ? statsOf(sel.value.name) : { pushed: 0, last: '' }))

const entryIcon = computed(() => {
  switch (sel.value?.type || 'app') {
    case 'website': return IconGlobe
    case 'shop': return IconStore
    case 'store': return IconMapPin
    case 'app': return IconSmartphone
    default: return IconLink2
  }
})


const DOMAIN_RE = /(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:cn|com|net|org|io|dev|app|ai|me|co|cc|site|online|top|xyz|info|hk)(?:\/[^\s（）()，。；]*)?/i
function entryParts(text: string): { text: string; href?: string }[] {
  const m = DOMAIN_RE.exec(text)
  if (!m) return [{ text }]
  const raw = m[0]
  return [
    { text: text.slice(0, m.index) },
    { text: raw, href: /^https?:\/\//i.test(raw) ? raw : `https://${raw}` },
    { text: text.slice(m.index + raw.length) },
  ].filter((p) => p.text)
}


function ensureVisible(name: string) {
  if (shown.value.some((r) => r.p.name === name)) return
  typeFilter.value = ''
  q.value = ''
}
function open(name: string) {
  ensureVisible(name)
  openName.value = name
}
watch(openName, (name) => {
  edit.value = false
  err.value = ''
  const want = name ? `/products/${encodeURIComponent(name)}` : '/products'
  if (location.hash.replace(/^#/, '') !== want) location.hash = want
})

const nameFromHash = () => decodeURIComponent(location.hash.replace(/^#\/?/, '').split('/')[1] || '')
function onHash() {
  const name = nameFromHash()
  if (!name) openName.value = ''
  else if (name !== openName.value && productProfiles.some((p) => p.name === name)) open(name)
}


type Draft = {
  name: string
  type: string
  kind: string
  status: string
  oneLiner: string
  audience: string
  entry: string
  weapp: string
  facts: string
  screens: { path: string; label: string }[]
  logo: string
  colors: Record<string, string>
  font: string
}
const emptyDraft = (): Draft => ({ name: '', type: 'app', kind: '', status: '', oneLiner: '', audience: '', entry: '', weapp: '', facts: '', screens: [], logo: '', colors: {}, font: '' })
const edit = ref(false)
const draft = ref<Draft>(emptyDraft())
const draftType = computed<TargetType | undefined>(() => targetTypeOf(draft.value.type))

function pickType(key: string) {
  if (draft.value.type === key) return
  draft.value.type = key
  draft.value.status = ''
}

const originalName = ref('')
const saving = ref(false)
const err = ref('')

const images = ref<string[]>([])

const of = (p: ProductProfile): Draft => ({
  name: p.name,
  type: p.type || 'app',
  kind: p.kind || '',
  status: p.status || '',
  oneLiner: p.oneLiner || '',
  audience: p.audience || '',
  entry: p.entry || '',
  weapp: p.weapp || '',
  facts: (p.facts || []).join('\n'),
  screens: (p.screens || []).map((s) => ({ path: s.path, label: s.label || '' })),
  logo: p.logo || '',
  colors: { ...(p.colors || {}) },
  font: p.font || '',
})


function startEdit(p: ProductProfile, field = '') {
  originalName.value = p.name
  draft.value = of(p)
  err.value = ''
  edit.value = true
  if (!field) return
  nextTick(() => {
    const el = document.querySelector<HTMLElement>(`[data-field="${field}"]`)
    if (!el) return
    if (el.matches('input, textarea, select, button')) el.focus()
    else el.scrollIntoView({ block: 'nearest' })
  })
}
function cancelEdit() {
  edit.value = false
  err.value = ''
}

async function loadImages() {
  try {
    const o = await (await fetch('/__product')).json()
    if (o?.ok) images.value = (o.images || []) as string[]
  } catch {  }
}

const picked = (path: string) => !!draft.value.screens.find((s) => s.path === path)

const pickList = computed(() => [...draft.value.screens.map((s) => s.path), ...images.value.filter((i) => !picked(i))])
function toggleImage(path: string) {
  const i = draft.value.screens.findIndex((s) => s.path === path)
  if (i >= 0) draft.value.screens.splice(i, 1)
  else draft.value.screens.push({ path, label: '' })
}
const labelOf = (path: string) => path.split('/').pop()!.replace(/\.[a-z]+$/i, '')


const logoFile = ref<HTMLInputElement | null>(null)
const logoBusy = ref(false)
function clearColor(key: string) {
  delete draft.value.colors[key]
}
async function uploadLogo(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  logoBusy.value = true
  err.value = ''
  try {
    const data = await new Promise<string>((ok, fail) => {
      const r = new FileReader()
      r.onload = () => ok(String(r.result))
      r.onerror = () => fail(new Error(t('products.toast.imageReadFail')))
      r.readAsDataURL(file)
    })
    const r = await (await fetch('/__product', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'logo', data }),
    })).json()
    if (!r.ok) throw new Error(r.error || t('products.toast.logoUploadFail'))
    draft.value.logo = r.file as string
  } catch (e) {
    err.value = errLine(e, t('products.toast.logoUploadFail'))
  } finally {
    logoBusy.value = false
    input.value = ''
  }
}

async function post(body: Record<string, unknown>) {
  const r = await (await fetch('/__product', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })).json()
  if (!r.ok) throw new Error(r.error || t('products.toast.saveFail'))
  return r.product as ProductProfile
}

async function save() {
  saving.value = true
  err.value = ''
  try {
    const p = await post({
      originalName: originalName.value || undefined,
      product: {
        name: draft.value.name,
        type: draft.value.type,
        kind: draft.value.kind,
        status: draft.value.status,
        oneLiner: draft.value.oneLiner,
        audience: draft.value.audience,
        entry: draft.value.entry,
        weapp: draft.value.weapp,
        facts: draft.value.facts.split('\n').map((s) => s.trim()).filter(Boolean),
        screens: draft.value.screens,
        logo: draft.value.logo,
        colors: draft.value.colors,
        font: draft.value.font,
      },
    })
    holdSelfWrite()
    await resync()
    ensureVisible(p.name)
    openName.value = p.name
    edit.value = false
    toast(t('products.toast.saved', { name: p.name }))
  } catch (e) {
    err.value = errLine(e, t('products.toast.saveFail'))
  } finally {
    saving.value = false
  }
}


const createOpen = ref(false)
const newName = ref('')
const newType = ref('app')
const createErr = ref('')
async function createBrand() {
  const name = newName.value.trim()
  if (!name) return
  saving.value = true
  createErr.value = ''
  try {
    const p = await post({ product: { name, type: newType.value } })
    holdSelfWrite()
    await resync()
    createOpen.value = false
    newName.value = ''
    newType.value = 'app'
    open(p.name)
    nextTick(() => {
      const fresh = productProfiles.find((x) => x.name === p.name)
      if (fresh) startEdit(fresh)
    })
  } catch (e) {
    createErr.value = errLine(e, t('products.toast.createFail'))
  } finally {
    saving.value = false
  }
}

function toPlaybooks(name: string) {
  playbookProduct.value = name
  playbookPick.value = true
  emit('go', 'favorites')
}



function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (createOpen.value) {
    e.stopPropagation()
    createOpen.value = false
  } else if (edit.value) {
    e.stopPropagation()
    cancelEdit()
  }
}
onMounted(() => {
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('hashchange', onHash)
  loadImages()
  const name = nameFromHash()
  if (name && productProfiles.some((p) => p.name === name)) open(name)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('hashchange', onHash)
})
</script>

<template>
  <div class="flex flex-col gap-4 pb-10 pt-12">
    
    <div class="station-toolbar top-12">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('products.searchPlaceholder')" :label="t('products.searchLabel')" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <button class="btn-ghost !px-2" :aria-label="t('products.createBrand')" :title="t('products.createBrand')" @click="brandQuota !== null && productProfiles.length >= brandQuota ? openUpgradeGate('persona') : createOpen = true">
            <IconPlus :size="15" />
          </button>
        </div>
      </div>
      <div v-if="tabs.length > 1" class="flex flex-wrap items-center gap-1">
        <button class="seg" :class="!typeFilter && 'is-selected'" @click="typeFilter = ''">{{ t('common.all') }}</button>
        <button
          v-for="t in tabs"
          :key="t.key"
          class="seg"
          :class="t.key === typeFilter && 'is-selected'"
          @click="typeFilter = t.key"
        >{{ t.label }}</button>
      </div>
    </div>

    <div class="overflow-x-auto">
      <table class="w-full min-w-[820px] text-left text-sm">
        <thead>
          <tr class="bg-surface-2">
            <th class="px-4 py-3 font-medium text-ink-2">
              <button
                class="inline-flex items-center gap-1 font-medium hover:text-ink"
                :class="sort.key === 'order' ? 'text-ink' : 'text-ink-2'"
                :title="t('products.table.sortOrderTip')"
                @click="sortBy('order')"
              >
                {{ t('products.table.brand') }}
                <IconChevronDown v-if="sort.key === 'order' && sort.dir === -1" :size="13" />
                <IconChevronUp v-else-if="sort.key === 'order'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="opacity-40" />
              </button>
            </th>
            <th class="w-24 whitespace-nowrap px-4 py-3 font-medium text-ink-2">{{ t('products.table.status') }}</th>
            <th class="w-[190px] px-4 py-3 font-medium text-ink-2">{{ t('products.table.entry') }}</th>
            <th class="w-20 whitespace-nowrap px-4 py-3 text-right font-medium text-ink-2">{{ t('products.table.facts') }}</th>
            <th class="w-20 whitespace-nowrap px-4 py-3 text-right font-medium text-ink-2">{{ t('products.table.images') }}</th>
            <th class="w-24 whitespace-nowrap px-4 py-3 text-right font-medium text-ink-2">
              <button
                class="inline-flex items-center gap-1 font-medium hover:text-ink"
                :class="sort.key === 'pushed' ? 'text-ink' : 'text-ink-2'"
                :title="t('products.table.sortPushedTip')"
                @click="sortBy('pushed')"
              >
                {{ t('products.table.published') }}
                <IconChevronDown v-if="sort.key === 'pushed' && sort.dir === -1" :size="13" />
                <IconChevronUp v-else-if="sort.key === 'pushed'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="opacity-40" />
              </button>
            </th>
            <th class="w-32 whitespace-nowrap px-4 py-3 text-right font-medium text-ink-2">
              <button
                class="inline-flex items-center gap-1 font-medium hover:text-ink"
                :class="sort.key === 'last' ? 'text-ink' : 'text-ink-2'"
                :title="t('products.table.sortLastTip')"
                @click="sortBy('last')"
              >
                {{ t('products.table.lastPublish') }}
                <IconChevronDown v-if="sort.key === 'last' && sort.dir === -1" :size="13" />
                <IconChevronUp v-else-if="sort.key === 'last'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="opacity-40" />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="{ p, pushed, last } in shown"
            :key="p.name"
            class="cursor-pointer border-b border-line transition-colors last:border-0 hover:bg-surface-2"
            :title="t('products.table.viewDetail')"
            @click="open(p.name)"
          >
            <td class="px-4 py-3">
              <div class="flex min-w-0 items-center gap-3">
                <span class="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-surface-2">
                  <img
                    v-if="p.logo"
                    :src="logoSrc(p.logo)"
                    :alt="p.name"
                    loading="lazy"
                    class="h-full w-full object-contain p-1"
                  />
                  <img
                    v-else-if="p.screens?.[0]"
                    :src="src(p.screens[0].path)"
                    :alt="p.name"
                    loading="lazy"
                    class="h-full w-full object-cover object-top"
                  />
                  <IconImage v-else :size="15" class="text-ink-3" />
                </span>
                <div class="min-w-0">
                  <div class="truncate font-medium text-ink">{{ p.name }}</div>
                  <div class="truncate text-sm text-ink-2">
                    {{ subOf(p) }}
                  </div>
                </div>
              </div>
            </td>
            <td class="whitespace-nowrap px-4 py-3 text-ink-2">{{ p.status || '—' }}</td>
            <td class="px-4 py-3">
              <div class="max-w-[190px] truncate text-ink-2">{{ p.entry || '—' }}</div>
            </td>
            <td class="whitespace-nowrap px-4 py-3 text-right font-metric tabular-nums" :class="p.facts?.length ? 'text-ink-2' : 'text-ink-3'">
              {{ p.facts?.length ? t('products.factsCount', { n: p.facts.length }) : '—' }}
            </td>
            <td class="whitespace-nowrap px-4 py-3 text-right font-metric tabular-nums" :class="p.screens?.length ? 'text-ink-2' : 'text-ink-3'">
              {{ p.screens?.length ? t('products.imagesCount', { n: p.screens.length }) : '—' }}
            </td>
            <td class="whitespace-nowrap px-4 py-3 text-right font-metric font-medium tabular-nums text-ink">{{ pushed }}</td>
            <td class="whitespace-nowrap px-4 py-3 text-right font-metric tabular-nums" :class="last ? 'text-ink-2' : 'text-ink-3'">{{ last || '—' }}</td>
          </tr>
          <tr v-if="!shown.length">
            <td colspan="7" class="px-4 py-14 text-center text-sm text-ink-2">
              <template v-if="productProfiles.length">{{ t('products.empty.noMatch') }}</template>
              <template v-else>
                {{ t('products.empty.noBrands') }}
                <div class="mx-auto mt-3 w-fit">
                  <button class="btn btn-primary flex items-center gap-1.5 !px-3 !py-1 text-sm" @click="brandQuota !== null && productProfiles.length >= brandQuota ? openUpgradeGate('persona') : createOpen = true">
                    <IconPlus :size="15" />
                    {{ t('products.createBrand') }}
                  </button>
                </div>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    
    <DetailDrawer
      :items="drawerItems"
      :current="openName"
      :label="t('products.drawer.label')"
      @select="(id) => (openName = id)"
      @close="openName = ''"
    >
      <template #empty-media>
        <div class="flex h-[46vh] w-[min(340px,66%)] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[rgba(255,255,255,0.28)] px-6 text-center">
          <IconImage :size="28" class="text-[rgba(245,251,255,0.5)]" />
          <p class="text-sm text-[rgba(245,251,255,0.75)]">{{ t('products.drawer.noImages') }}</p>
          <button v-if="!edit" class="btn shrink-0 !px-3 !py-1 text-sm" @click="startEdit(sel!)">{{ t('products.drawer.addImages') }}</button>
        </div>
      </template>

      <template #icon>
        <span class="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-surface-2">
          <img v-if="sel!.logo" :src="logoSrc(sel!.logo)" :alt="sel!.name" class="h-full w-full object-contain p-1" />
          <img v-else-if="sel!.screens?.[0]" :src="src(sel!.screens[0].path)" :alt="sel!.name" class="h-full w-full object-cover object-top" />
          <IconImage v-else :size="15" class="text-ink-3" />
        </span>
      </template>

      <template #actions>
        <button v-if="!edit && sel" class="btn-ghost !px-2" :title="t('creationSettings.brandDocs')" :aria-label="t('creationSettings.brandDocs')" @click="referenceBrand = sel.name"><IconFolderOpen :size="15" /></button>
        <button
          v-if="!edit"
          class="btn-ghost shrink-0 !px-2"
          :aria-label="t('products.drawer.editProfile')"
          :title="t('products.drawer.editProfile')"
          @click="startEdit(sel!)"
        >
          <IconPencil :size="15" />
        </button>
      </template>

      <template #meta>
        <div class="flex flex-wrap items-center gap-2 text-sm text-ink-2">
          <span v-if="sel!.status" class="chip !py-0.5 !text-aux" :class="sel!.status.startsWith('已') && 'status-published'">{{ sel!.status }}</span>
          <span>{{ curType?.label || t('products.drawer.fallbackApp') }}<template v-if="sel!.kind && sel!.kind !== curType?.label"> · {{ sel!.kind }}</template></span>
        </div>
      </template>

      <template #default>
        
        <div v-if="!edit" class="flex flex-col">
          <p v-if="sel!.oneLiner" class="mt-3 text-[15px] leading-6 text-ink">{{ sel!.oneLiner }}</p>
          <p v-if="sel!.audience" class="mt-3 whitespace-pre-wrap text-sm"><strong>{{ t('creationSettings.brandAudience') }}</strong> {{ sel!.audience }}</p>

          <div
            class="-mx-2 mt-4 flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-surface-2"
            :title="t('products.view.editEntry')"
            @click="startEdit(sel!, 'entry')"
          >
            <component :is="entryIcon" :size="15" class="mt-[5px] shrink-0 text-ink-3" />
            <p v-if="sel!.entry" class="min-w-0 text-sm leading-6 text-ink">
              <template v-for="(part, i) in entryParts(sel!.entry)" :key="i">
                <a
                  v-if="part.href"
                  :href="part.href"
                  target="_blank"
                  rel="noopener"
                  class="text-accent hover:underline"
                  @click.stop
                >{{ part.text }}</a>
                <template v-else>{{ part.text }}</template>
              </template>
            </p>
            <p v-else class="text-sm leading-6 text-ink-3">{{ t('products.view.notFilled') }}</p>
          </div>

          <div
            v-if="sel!.weapp || (sel!.kind || '').includes('小程序')"
            class="-mx-2 flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-surface-2"
            :title="t('products.view.editWeapp')"
            @click="startEdit(sel!, 'weapp')"
          >
            <IconLink2 :size="15" class="mt-[5px] shrink-0 text-ink-3" />
            <p v-if="sel!.weapp" class="min-w-0 break-all text-sm leading-6 text-ink">{{ sel!.weapp }}</p>
            <p v-else class="text-sm leading-6 text-ink-3">{{ t('products.view.notFilled') }}</p>
          </div>

          <section class="mt-5">
            <h3 class="text-section text-ink">{{ t('products.view.factsTitle') }}</h3>
            <ul
              v-if="sel!.facts?.length"
              class="-mx-2 mt-2 cursor-pointer rounded-md px-2 py-1 transition-colors hover:bg-surface-2"
              :title="t('products.view.editFacts')"
              @click="startEdit(sel!, 'facts')"
            >
              <li v-for="f in sel!.facts" :key="f" class="flex items-start gap-2.5 py-[3px] text-sm leading-6 text-ink-2">
                <span class="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-ink-3"></span>
                <span class="min-w-0">{{ f }}</span>
              </li>
            </ul>
            <p
              v-else
              class="-mx-2 mt-2 cursor-pointer rounded-md px-2 py-1 text-sm text-ink-3 transition-colors hover:bg-surface-2"
              :title="t('products.view.editFacts')"
              @click="startEdit(sel!, 'facts')"
            >{{ t('products.view.notFilled') }}</p>
          </section>

          <section class="mt-6">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-section text-ink">{{ t('products.view.kitTitle') }}</h3>
              <button
                v-if="!hasKit"
                type="button"
                class="btn-ghost shrink-0 !px-2"
                :aria-label="t('products.view.addKit')"
                :title="t('products.view.addKit')"
                @click="startEdit(sel!, 'logo')"
              >
                <IconPlus :size="15" />
              </button>
            </div>
            <div v-if="hasKit" class="mt-2 flex items-stretch overflow-hidden rounded-inset border border-line">
              <button
                type="button"
                class="flex shrink-0 items-center px-3 py-2.5 transition-colors hover:bg-surface-2"
                :title="t('products.view.editLogo')"
                :aria-label="t('products.view.editLogo')"
                @click="startEdit(sel!, 'logo')"
              >
                <img v-if="sel!.logo" :src="logoSrc(sel!.logo)" :alt="sel!.name" class="h-7 w-7 object-contain" />
                <IconImage v-else :size="18" class="text-ink-3" />
              </button>
              <button
                type="button"
                class="flex min-w-0 flex-1 flex-wrap content-center items-center gap-1.5 border-l border-line px-3 py-2.5 transition-colors hover:bg-surface-2"
                :title="t('products.view.editColors')"
                :aria-label="t('products.view.editColors')"
                @click="startEdit(sel!, 'colors')"
              >
                <template v-if="colorsOf(sel!).length">
                  <i
                    v-for="[k, v] in colorsOf(sel!)" :key="k"
                    class="h-5 w-5 shrink-0 rounded-[5px] border border-line"
                    :style="{ background: v }"
                    :title="`${colorLabel(k)} ${v}`"
                  ></i>
                </template>
                <IconPalette v-else :size="18" class="text-ink-3" />
              </button>
              <button
                type="button"
                class="flex shrink-0 items-center gap-2 border-l border-line px-3 py-2.5 transition-colors hover:bg-surface-2"
                :title="t('products.view.editFont')"
                :aria-label="t('products.view.editFont')"
                @click="startEdit(sel!, 'font')"
              >
                <template v-if="sel!.font">
                  <span class="text-lg leading-6 text-ink" :style="{ fontFamily: fontStackOf(sel!.font) }">Aa</span>
                  <span class="text-aux text-ink-3">{{ fontLabel(sel!.font) }}</span>
                </template>
                <IconType v-else :size="18" class="text-ink-3" />
              </button>
            </div>
            <button
              v-else
              type="button"
              class="mt-2 w-full rounded-inset border border-line px-3 py-2.5 text-left text-sm text-ink-3 transition-colors hover:bg-surface-2"
              :title="t('products.view.addKit')"
              @click="startEdit(sel!, 'logo')"
            >{{ t('products.view.kitEmpty') }}</button>
          </section>
        </div>

        
        <div v-else class="flex flex-col gap-5 py-1">
          <section>
            <h3 class="text-section text-ink">{{ t('products.edit.basicInfo') }}</h3>
            <div class="mt-2 overflow-hidden rounded-inset border border-line px-3">
              <div class="grid grid-cols-[92px_1fr] items-center gap-3 border-b border-line py-2">
                <label for="f-name" class="text-sm text-ink-2">{{ t('products.edit.name') }}</label>
                <input id="f-name" v-model="draft.name" data-field="name" maxlength="24" class="input w-full !py-1.5" />
              </div>
              <div class="grid grid-cols-[92px_1fr] items-start gap-3 border-b border-line py-2">
                <span class="pt-1 text-sm text-ink-2">{{ t('products.edit.type') }}</span>
                <div class="flex flex-wrap gap-1">
                  <button
                    v-for="t in targetTypes"
                    :key="t.key"
                    type="button"
                    class="seg !py-1"
                    :class="draft.type === t.key && 'is-selected'"
                    :aria-pressed="draft.type === t.key"
                    @click="pickType(t.key)"
                  >{{ t.label }}</button>
                </div>
              </div>
              <div class="grid grid-cols-[92px_1fr] items-center gap-3 border-b border-line py-2">
                <span class="text-sm text-ink-2">{{ t('products.edit.kindStatus') }}</span>
                <div class="grid gap-2 sm:grid-cols-2">
                  <input v-model="draft.kind" data-field="kind" maxlength="12" :aria-label="t('products.edit.kindAria')" class="input w-full !py-1.5" :placeholder="t('products.edit.kindPlaceholder')" />
                  <input v-model="draft.status" data-field="status" list="brand-status" maxlength="8" :aria-label="t('products.edit.statusAria')" class="input w-full !py-1.5" :placeholder="draftType?.statuses?.[0] || ''" />
                  <datalist id="brand-status">
                    <option v-for="s in draftType?.statuses || []" :key="s" :value="s" />
                  </datalist>
                </div>
              </div>
              <div class="grid grid-cols-[92px_1fr] items-center gap-3 border-b border-line py-2">
                <label for="f-one" class="text-sm text-ink-2">{{ t('products.edit.oneLiner') }}</label>
                <input id="f-one" v-model="draft.oneLiner" data-field="oneLiner" maxlength="60" class="input w-full !py-1.5" />
              </div>
              <div class="grid grid-cols-[92px_1fr] items-center gap-3 border-b border-line py-2">
                <label for="f-audience" class="text-sm text-ink-2">{{ t('creationSettings.brandAudience') }}</label>
                <textarea id="f-audience" v-model="draft.audience" maxlength="4000" rows="2" class="input w-full !py-1.5" />
              </div>
              <div class="grid grid-cols-[92px_1fr] items-center gap-3 border-b border-line py-2">
                <label for="f-entry" class="text-sm text-ink-2">{{ draftType?.entryLabel || t('products.edit.entryFallback') }}</label>
                <input id="f-entry" v-model="draft.entry" data-field="entry" maxlength="40" class="input w-full !py-1.5" :placeholder="draftType?.entryHint || ''" />
              </div>
              <div class="grid grid-cols-[92px_1fr] items-center gap-3 border-b border-line py-2">
                <label for="f-weapp" class="text-sm text-ink-2">{{ t('products.edit.weappAddr') }}</label>
                <input id="f-weapp" v-model="draft.weapp" data-field="weapp" class="input w-full !py-1.5" placeholder="#小程序://名称/口令" />
              </div>
              <div class="grid grid-cols-[92px_1fr] items-start gap-3 py-2">
                <label for="f-facts" class="pt-1 text-sm text-ink-2">{{ t('products.edit.factsTitle') }}</label>
                <textarea id="f-facts" v-model="draft.facts" data-field="facts" rows="3" class="input w-full !py-1.5" :placeholder="t('products.edit.factsPlaceholder')" />
              </div>
            </div>
          </section>

          <section>
            <h3 class="text-section text-ink">{{ t('products.view.kitTitle') }}</h3>
            <div class="mt-2 flex flex-col gap-3 rounded-inset border border-line p-3">
              <div class="flex items-center gap-2">
                <span class="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-inset border border-line bg-surface-2">
                  <img v-if="draft.logo" :src="logoSrc(draft.logo)" alt="Logo" class="h-full w-full object-contain p-1.5" />
                  <IconLoaderCircle v-else-if="logoBusy" :size="18" class="animate-spin text-ink-3" />
                  <IconImage v-else :size="18" class="text-ink-3" />
                </span>
                <button type="button" data-field="logo" class="btn-ghost flex items-center gap-1 !px-2 !py-1 text-sm" :disabled="logoBusy" @click="logoFile?.click()">
                  <IconPlus :size="13" />
                  {{ draft.logo ? t('products.edit.changeImage') : t('products.edit.addImage') }}
                </button>
                <button
                  v-if="draft.logo" type="button" class="btn-ghost !px-1.5 !py-1"
                  :aria-label="t('products.edit.removeLogo')" :title="t('products.edit.removeLogo')" @click="draft.logo = ''"
                >
                  <IconX :size="13" />
                </button>
                <input ref="logoFile" type="file" accept="image/png,image/jpeg,image/webp" class="hidden" @change="uploadLogo" />
              </div>

              <div data-field="colors">
                <div class="text-sm text-ink-2">{{ t('products.edit.colors') }}</div>
                <div class="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div v-for="s in brandColorSlots" :key="s.key" class="rounded-inset border border-line px-2 py-1.5">
                    <div class="truncate text-aux text-ink-3">{{ s.label }}</div>
                    <div v-if="draft.colors[s.key]" class="mt-1 flex items-center gap-1.5">
                      <input v-model="draft.colors[s.key]" type="color" class="h-6 w-6 shrink-0 cursor-pointer rounded-[4px] border border-line bg-transparent p-0" :aria-label="s.label" />
                      <span class="min-w-0 flex-1 truncate font-metric text-aux uppercase text-ink-2">{{ draft.colors[s.key] }}</span>
                      <button type="button" class="btn-ghost shrink-0 !px-1 !py-0.5" :aria-label="t('products.edit.removeColor', { label: s.label })" :title="t('products.edit.removeColor', { label: s.label })" @click="clearColor(s.key)">
                        <IconX :size="13" />
                      </button>
                    </div>
                    <button
                      v-else type="button" class="btn-ghost mt-1 flex items-center gap-1 !px-1 !py-0.5 text-sm"
                      @click="draft.colors[s.key] = '#ffffff'"
                    >
                      <IconPlus :size="13" />
                      {{ t('products.edit.addImage') }}
                    </button>
                  </div>
                </div>
              </div>

              <div class="grid grid-cols-[92px_1fr] items-center gap-3">
                <label for="f-font" class="text-sm text-ink-2">{{ t('products.edit.font') }}</label>
                <SelectMenu id="f-font" v-model="draft.font" class="w-full !py-1.5" :options="fontOptions" :placeholder="t('products.edit.fontPlaceholder')" :label="t('products.edit.font')" />
              </div>
            </div>
          </section>

          <section>
            <div class="flex items-baseline gap-2">
              <h3 class="text-section text-ink">{{ draftType?.slots[0]?.label || t('products.edit.imagesFallback') }}</h3>
              <span v-if="draft.screens.length" class="font-metric text-aux tabular-nums text-ink-3">{{ t('products.imagesCount', { n: draft.screens.length }) }}</span>
            </div>
            <div v-if="pickList.length" class="mt-2 grid max-h-64 grid-cols-5 gap-2 overflow-y-auto sm:grid-cols-6">
              <button
                v-for="img in pickList"
                :key="img"
                type="button"
                class="relative overflow-hidden rounded-inset border-2 bg-surface-2 transition-all"
                :class="[ratioClass(draftType?.slots[0]?.ratio || '9/19'), picked(img) ? 'border-accent' : 'border-transparent opacity-65 hover:opacity-100']"
                :aria-label="labelOf(img)"
                :aria-pressed="picked(img)"
                @click="toggleImage(img)"
              >
                <img :src="src(img)" :alt="labelOf(img)" class="h-full w-full object-cover object-top" loading="lazy" />
                <span
                  v-if="picked(img)"
                  class="absolute right-1 top-1 grid h-[18px] w-[18px] place-items-center rounded-full bg-accent text-accent-ink"
                >
                  <IconCheck :size="13" />
                </span>
              </button>
            </div>
            <p v-else class="mt-2 text-[13px] text-ink-3">{{ t('products.edit.noPickImages') }}</p>

            <div v-if="draft.screens.length" class="mt-3 flex max-h-64 flex-col gap-2 overflow-y-auto">
              <div
                v-for="(s, i) in draft.screens"
                :key="s.path"
                class="flex items-center gap-2.5 rounded-inset border border-line bg-surface-2/50 p-1.5 pr-2"
              >
                <img
                  :src="src(s.path)" :alt="labelOf(s.path)"
                  class="h-11 shrink-0 rounded-[4px] object-cover object-top"
                  :class="draftType?.slots[0]?.ratio === '9/19' ? 'w-8' : 'w-14'" loading="lazy"
                />
                <span class="w-5 shrink-0 font-metric text-aux tabular-nums text-ink-3">{{ i + 1 }}</span>
                <input v-model="s.label" maxlength="12" class="input min-w-0 flex-1 !py-1" :placeholder="labelOf(s.path)" />
                <button type="button" class="btn-ghost shrink-0 !px-1.5 !py-1" :aria-label="t('products.edit.removeThis')" :title="t('products.edit.removeThis')" @click="toggleImage(s.path)">
                  <IconX :size="13" />
                </button>
              </div>
            </div>
          </section>

          <p v-if="err" class="text-sm text-red-600">{{ err }}</p>
        </div>
      </template>

      <template #footer>
        <template v-if="!edit">
          <span v-if="selStats.pushed" class="font-metric text-aux tabular-nums text-ink-3">
            {{ t('products.footer.publishedStat', { n: selStats.pushed }) }}<template v-if="selStats.last"> · {{ t('products.footer.lastAt', { date: selStats.last }) }}</template>
          </span>
          <button class="btn btn-primary ml-auto !px-3 !py-1 text-sm" @click="toPlaybooks(sel!.name)">{{ t('products.footer.viewPlans') }}</button>
        </template>
        <template v-else>
          <button type="button" class="btn-ghost !px-3" @click="cancelEdit">{{ t('common.cancel') }}</button>
          <button
            type="button"
            class="btn btn-primary ml-auto flex items-center gap-1.5 !px-3 !py-1 text-sm"
            :disabled="saving || !draft.name.trim()"
            @click="save"
          >
            <IconLoaderCircle v-if="saving" :size="15" class="shrink-0 animate-spin" />
            {{ saving ? t('products.footer.saving') : t('products.footer.save') }}
          </button>
        </template>
      </template>
    </DetailDrawer>

    
    <div v-if="createOpen" v-dialog="t('products.create.title')" class="modal modal--center" @click.self="createOpen = false">
      <div class="card modal-card max-w-md !p-0 overflow-hidden">
        <div class="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
          <h2 class="min-w-0 flex-1 truncate text-[17px] font-semibold text-ink">{{ t('products.create.title') }}</h2>
          <button type="button" class="btn shrink-0 !px-2 !py-1" :aria-label="t('products.create.closeEsc')" :title="t('products.create.closeEsc')" @click="createOpen = false">
            <IconX :size="15" />
          </button>
        </div>
        <div class="modal-body flex flex-col gap-4 p-5">
          <label class="text-sm font-medium text-ink-2">
            {{ t('products.create.nameLabel') }}
            <input
              v-model="newName"
              maxlength="24"
              class="input mt-1 w-full"
              :placeholder="t('products.create.namePlaceholder')"
              @keydown.enter="createBrand"
            />
          </label>
          <div>
            <div class="text-sm font-medium text-ink-2">{{ t('products.edit.type') }}</div>
            <div class="mt-1.5 grid grid-cols-4 gap-1.5">
              <button
                v-for="t in targetTypes"
                :key="t.key"
                type="button"
                class="seg justify-center"
                :class="newType === t.key && 'is-selected'"
                :aria-pressed="newType === t.key"
                @click="newType = t.key"
              >{{ t.label }}</button>
            </div>
          </div>
          <p v-if="createErr" class="text-sm text-red-600">{{ createErr }}</p>
          <div class="flex justify-end gap-2 pt-1">
            <button type="button" class="btn-ghost !px-3" @click="createOpen = false">{{ t('common.cancel') }}</button>
            <button
              type="button"
              class="btn btn-primary flex items-center gap-1.5 !px-3 !py-1 text-sm"
              :disabled="saving || !newName.trim()"
              @click="createBrand"
            >
              <IconLoaderCircle v-if="saving" :size="15" class="shrink-0 animate-spin" />
              {{ t('products.create.submit') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
  <CreationSettings v-if="referenceBrand" :key="referenceBrand" :brand="referenceBrand" :name="referenceBrand" @close="referenceBrand = ''" />
</template>
