<script setup lang="ts">
import AgentSelect from './AgentSelect.vue'
import { agentChoice } from '../lib/agentChoice'

import { computed, nextTick, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { articles, capItems, isGuest, isRemote, PLATFORM_META, readings, settingsPanel, STATUS_TEXT, viral } from '../data/store'
import { chatImageUrl } from '../lib/useChat'
import type { ChatImage, ChatRef } from '../lib/useChat'
import { engineLoaded, engineRows, refreshEngine, routeUsable } from '../lib/useEngine'
import { FileText as IconFileText, Images as IconImages, LoaderCircle as IconLoaderCircle, Plus as IconPlus, Search as IconSearch, Send as IconSend, Sparkles as IconSparkles, WandSparkles as IconWandSparkles, X as IconX } from 'lucide-vue-next'

const props = defineProps<{
  busy: boolean
  
  stopping?: boolean
  
  hero?: boolean
}>()
const emit = defineEmits<{ (e: 'submit', payload: { text: string; refs: ChatRef[]; images: ChatImage[] }): void; (e: 'stop'): void }>()

const { t } = useI18n()
const text = defineModel<string>({ default: '' })
const refs = ref<ChatRef[]>([])
const ta = ref<HTMLTextAreaElement | null>(null)
const menu = ref<'' | 'asset' | 'skill'>('')

const canSend = computed(() => !!text.value.trim() && !props.busy && agentOn.value)
const isSkill = (r: ChatRef) => r.file.startsWith('.agents/skills/')


const short = (s: string) => (s || '').replace(/\s+/g, ' ').trim().slice(0, 26)


const assetGroups = computed(() => [
  {
    label: t('chat.composer.assetGroupViral'),
    items: [...viral]
      .sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt)))
      .slice(0, 20)
      .map((v) => ({
        label: short(v.title),
        file: `content/${v.file}`,
        note: `${PLATFORM_META[v.platform]?.label ?? v.platform}${v.likes ? ` · ${t('chat.composer.likesSuffix', { n: v.likes })}` : ''}`,
        cover: v.coverImage,
      })),
  },
  {
    label: t('chat.composer.assetGroupInspiration'),
    items: [...readings]
      .sort((a, b) => String(b.collectedAt || b.postedAt || '').localeCompare(String(a.collectedAt || a.postedAt || '')))
      .slice(0, 20)
      .map((r) => ({ label: short(r.title), file: `content/${r.file}`, note: r.platform || r.source || '', cover: r.coverImage })),
  },
  {
    label: t('chat.composer.assetGroupArticles'),
    items: [...articles]
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 20)
      .map((a) => ({
        label: short(a.title),
        file: `content/${a.file}`,
        note: a.account || STATUS_TEXT[a.status] || '',
        cover: a.card?.urls?.[0] ?? '',
      })),
  },
])


const skillRows = computed<ChatRef[]>(() =>
  capItems.value
    .filter((s) => s.kind === 'skill' && s.ref && s.label)
    .map((s) => ({ label: s.label, file: `.agents/skills/${s.ref}/SKILL.md` })),
)


const assetTab = ref(0)
const qAsset = ref('')
const qSkill = ref('')
const assetSearch = ref<HTMLInputElement | null>(null)
const skillSearch = ref<HTMLInputElement | null>(null)
const hit = (r: { label: string; note?: string }, q: string) => `${r.label} ${r.note ?? ''}`.toLowerCase().includes(q)

function toggle(k: typeof menu.value) {
  menu.value = menu.value === k ? '' : k
  if (!menu.value) return
  fitMenu()
  if (k === 'asset') { qAsset.value = ''; void nextTick(() => assetSearch.value?.focus()) }
  if (k === 'skill') { qSkill.value = ''; void nextTick(() => skillSearch.value?.focus()) }
}


const barEl = ref<HTMLDivElement | null>(null)
const menuMax = ref(360)
function fitMenu() {
  const bar = barEl.value?.getBoundingClientRect()
  if (!bar) return
  menuMax.value = Math.max(180, Math.floor(props.hero ? innerHeight - bar.bottom - 16 : bar.top - 16))
}


function closeMenu() {
  menu.value = ''
  void nextTick(() => ta.value?.focus())
}

const assetShown = computed(() => {
  const q = qAsset.value.trim().toLowerCase()
  const items = assetGroups.value[assetTab.value]?.items ?? []
  return q ? items.filter((r) => hit(r, q)) : items
})

const skillShown = computed(() => {
  const q = qSkill.value.trim().toLowerCase()
  return q ? skillRows.value.filter((r) => hit(r, q)) : skillRows.value
})


const menuDir = computed(() => (props.hero ? 'top-full mt-2' : 'bottom-full mb-2'))


const localAgentSelected = computed(() => !isRemote.value && !isGuest.value && ['claude', 'codebuddy', 'codex'].includes(agentChoice.value))
const visionOn = computed(() => localAgentSelected.value || routeUsable('vision'))
const agentOn = computed(() => localAgentSelected.value || routeUsable('agent'))

function addRef(r: ChatRef) {
  if (!refs.value.some((x) => x.file === r.file)) refs.value = [...refs.value, r].slice(-6)
  menu.value = ''
  void nextTick(() => ta.value?.focus())
}
const removeRef = (file: string) => (refs.value = refs.value.filter((r) => r.file !== file))


type Picked = ChatImage & { url: string }
const images = ref<Picked[]>([])
const fileInput = ref<HTMLInputElement | null>(null)
const attaching = ref(false)
const attachError = ref('')
const MAX_IMAGES = 4
const MAX_BYTES = 8 * 1024 * 1024

const toDataUrl = (f: File) => new Promise<string>((done, fail) => {
  const fr = new FileReader()
  fr.onload = () => done(String(fr.result))
  fr.onerror = () => fail(new Error(t('chat.composer.errReadImage')))
  fr.readAsDataURL(f)
})

const MB = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`

async function attach(files: File[]) {
  const pics = files.filter((f) => f.type.startsWith('image/'))
  if (!pics.length) return
  attachError.value = ''
  attaching.value = true
  for (const f of pics) {
    if (images.value.length >= MAX_IMAGES) { attachError.value = t('chat.composer.errTooMany', { n: MAX_IMAGES }); break }
    if (f.size > MAX_BYTES) { attachError.value = t('chat.composer.errTooLarge', { size: MB(f.size) }); continue }
    try {
      const o = await (await fetch('/__chat-upload', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: await toDataUrl(f) }),
      })).json()
      if (!o?.ok) { attachError.value = o?.error || t('chat.composer.errSave'); continue }
      images.value = [...images.value, { label: f.name || t('chat.composer.screenshotFallback'), file: String(o.file), url: chatImageUrl(String(o.file)) }]
    } catch {
      attachError.value = t('chat.composer.errServiceDown')
    }
  }
  attaching.value = false
  void nextTick(() => ta.value?.focus())
}


function onPaste(e: ClipboardEvent) {
  if (!visionOn.value) return
  const items = Array.from(e.clipboardData?.items || []).filter((i) => i.type.startsWith('image/'))
  if (!items.length) return
  e.preventDefault()
  void attach(items.map((i) => i.getAsFile()).filter((f): f is File => !!f))
}

function onPick(e: Event) {
  const el = e.target as HTMLInputElement
  void attach(Array.from(el.files || []))
  el.value = ''
}

const removeImage = (file: string) => {
  images.value = images.value.filter((i) => i.file !== file)
  attachError.value = ''
}


const openEngine = () => {
  menu.value = ''
  settingsPanel.value = 'engine'
}


function grow() {
  const el = ta.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(Math.max(el.scrollHeight, props.hero ? 84 : 0), 300)}px`
}

async function submit() {
  const v = text.value.trim()
  if (!v || props.busy || !agentOn.value) return
  const sent = refs.value
  const sentImages = images.value.map(({ label, file }) => ({ label, file }))
  text.value = ''
  refs.value = []
  images.value = []
  attachError.value = ''
  await nextTick()
  grow()
  emit('submit', { text: v, refs: sent, images: sentImages })
}

function onKey(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === '/') return void (e.preventDefault(), toggle('skill'))
  if (e.key === '@') return void (e.preventDefault(), toggle('asset'))
  if (e.key === 'Escape') return void (menu.value = '')
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    void submit()
  }
}

defineExpose({ focus: () => nextTick(() => ta.value?.focus()) })
onMounted(() => { void refreshEngine(); ta.value?.focus() })
</script>

<template>
  <div class="w-full min-w-0">
    <div
      class="composer relative w-full rounded-[24px] border bg-surface transition-colors"
      :class="[hero ? 'p-5' : 'p-4', menu ? 'border-accent' : 'border-line focus-within:border-accent']"
    >
      <div v-if="menu" class="fixed inset-0 z-20" @click="menu = ''" />

      
      <textarea
        ref="ta"
        v-model="text"
        :rows="hero ? 3 : 1"
        :placeholder="t('chat.composer.placeholder')"
        class="w-full resize-none bg-transparent text-[15px] leading-[1.65] text-ink outline-none placeholder:text-ink-3"
        @input="grow"
        @keydown="onKey"
        @paste="onPaste"
      />

      
      <div v-if="images.length || attachError" class="mt-2.5 flex flex-wrap items-center gap-2">
        <span
          v-for="im in images"
          :key="im.file"
          class="relative inline-grid h-[52px] w-[52px] shrink-0 place-items-center overflow-hidden rounded-inset border border-line"
        >
          <img :src="im.url" :alt="im.label" class="h-full w-full object-cover">
          <button
            class="absolute right-0.5 top-0.5 grid h-4 w-4 place-items-center rounded-full bg-ink/70 text-surface transition-colors hover:bg-ink"
            :aria-label="t('chat.composer.removeImageLabel', { name: im.label })"
            @click="removeImage(im.file)"
          >
            <IconX :size="13" />
          </button>
        </span>
        <span v-if="attaching" class="inline-flex items-center gap-1.5 text-[13px] text-ink-3">
          <IconLoaderCircle :size="13" class="animate-spin" />{{ t('chat.composer.attaching') }}
        </span>
        <span v-if="attachError" class="text-[13px] text-red-600">{{ attachError }}</span>
      </div>

      
      <div v-if="refs.length" class="mt-2.5 flex flex-wrap gap-1.5">
        <span
          v-for="r in refs"
          :key="r.file"
          class="inline-flex max-w-[280px] items-center gap-1.5 rounded-full bg-surface-2 py-1 pl-2.5 pr-1.5 text-[13px] text-ink"
        >
          <component :is="isSkill(r) ? IconWandSparkles : IconFileText" :size="13" class="shrink-0 text-ink-3" />
          <span class="min-w-0 truncate">{{ r.label }}</span>
          <button
            class="grid h-4 w-4 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-line hover:text-ink"
            :aria-label="t('chat.composer.removeRefLabel', { name: r.label })"
            @click="removeRef(r.file)"
          >
            <IconX :size="13" />
          </button>
        </span>
      </div>

      <div ref="barEl" class="mt-3 flex items-center justify-between gap-3">
        <div class="flex min-w-0 flex-wrap items-center gap-1">
          
          <button
            v-if="visionOn"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            :title="images.length ? t('chat.composer.attachTitleCount', { n: images.length }) : t('chat.composer.attachTitle')"
            @click="fileInput?.click()"
          >
            <IconPlus :size="15" />
            {{ t('chat.composer.add') }}
          </button>
          <input v-if="visionOn" ref="fileInput" type="file" accept="image/*" multiple class="hidden" @change="onPick">

          <div class="relative">
            <button
              class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors"
              :class="menu === 'asset' ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
              @click="toggle('asset')"
            >
              <IconImages :size="15" />
              {{ t('chat.composer.assetButton') }}
            </button>
            <div
              v-if="menu === 'asset'"
              class="absolute left-0 z-30 flex w-[400px] flex-col rounded-2xl border border-line bg-surface p-1.5 shadow-neo"
              :class="menuDir"
              :style="{ maxHeight: `${menuMax}px` }"
            >
              <div class="flex shrink-0 items-center gap-4 px-2.5 pb-2 pt-1">
                <button
                  v-for="(g, i) in assetGroups"
                  :key="g.label"
                  class="text-[14px] font-medium transition-colors"
                  :class="assetTab === i ? 'text-ink' : 'text-ink-3 hover:text-ink'"
                  @click="assetTab = i; qAsset = ''"
                >
                  {{ g.label }}
                </button>
              </div>
              <div class="mx-2.5 mb-1 h-px shrink-0 bg-line" />
              <div class="mb-1 flex shrink-0 items-center gap-2 px-2.5 py-1.5 text-ink-3">
                <IconSearch :size="15" class="shrink-0" />
                <input
                  ref="assetSearch"
                  v-model="qAsset"
                  class="w-full min-w-0 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
                  :placeholder="t('chat.composer.assetSearchPlaceholder')"
                  :aria-label="t('chat.composer.assetSearchLabel', { group: assetGroups[assetTab]?.label ?? '' })"
                  @keydown.esc="closeMenu()"
                >
              </div>
              <div class="min-h-0 flex-1 overflow-y-auto">
                <button
                  v-for="r in assetShown"
                  :key="r.file"
                  class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[14px] text-ink transition-colors hover:bg-surface-2"
                  @click="addRef(r)"
                >
                  <img
                    v-if="r.cover"
                    :src="r.cover"
                    :alt="r.label"
                    loading="lazy"
                    class="h-11 w-11 shrink-0 rounded-lg border border-line object-cover"
                  >
                  
                  <span v-else class="h-11 w-11 shrink-0" aria-hidden="true" />
                  <span class="min-w-0 flex-1 truncate">{{ r.label }}</span>
                  <span class="shrink-0 text-[13px] text-ink-3">{{ r.note }}</span>
                </button>
                <div v-if="!assetShown.length" class="px-2.5 py-2 text-[13px] text-ink-3">
                  {{ qAsset ? t('chat.composer.assetEmptyFiltered') : t('chat.composer.assetEmpty') }}
                </div>
              </div>
            </div>
          </div>

          <div class="relative">
            <button
              class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors"
              :class="menu === 'skill' ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
              @click="toggle('skill')"
            >
              <IconWandSparkles :size="15" />
              {{ t('chat.composer.skillButton') }}
            </button>
            <div
              v-if="menu === 'skill'"
              class="absolute left-0 z-30 flex max-h-[360px] w-[320px] flex-col rounded-2xl border border-line bg-surface p-1.5 shadow-neo"
              :class="menuDir"
              :style="{ maxHeight: `${menuMax}px` }"
            >
              <div class="mb-1 flex shrink-0 items-center gap-2 px-2.5 py-1.5 text-ink-3">
                <IconSearch :size="15" class="shrink-0" />
                <input
                  ref="skillSearch"
                  v-model="qSkill"
                  class="w-full min-w-0 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
                  :placeholder="t('chat.composer.assetSearchPlaceholder')"
                  :aria-label="t('chat.composer.skillSearchLabel')"
                  @keydown.esc="closeMenu()"
                >
              </div>
              <div class="min-h-0 flex-1 overflow-y-auto">
                <button
                  v-for="r in skillShown"
                  :key="r.file"
                  class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[14px] text-ink transition-colors hover:bg-surface-2"
                  @click="addRef(r)"
                >
                  <IconWandSparkles :size="15" class="shrink-0 text-ink-3" />
                  {{ r.label }}
                </button>
                <div v-if="!skillShown.length" class="px-2.5 py-2 text-[13px] text-ink-3">{{ qSkill ? t('chat.composer.skillEmptyFiltered') : t('chat.composer.skillEmpty') }}</div>
              </div>
            </div>
          </div>

          <AgentSelect v-if="!isRemote && !isGuest" :disabled="busy" />

          <button v-if="engineLoaded && !isGuest && !engineRows.length && !localAgentSelected"
            class="btn-ghost" :title="t('chat.composer.engineTitle')" :aria-label="t('chat.composer.engineTitle')" @click="openEngine">
            <IconSparkles :size="15" />
          </button>

          <slot name="meta" />
        </div>

        <div class="flex shrink-0 items-center gap-3">
          
          <button
            v-if="busy"
            class="grid h-[42px] w-[42px] place-items-center rounded-full bg-accent text-accent-ink transition-opacity hover:bg-accent-hover"
            :class="stopping && 'cursor-not-allowed opacity-50'"
            :disabled="stopping"
            :title="stopping ? t('chat.composer.stopTitleStopping') : t('chat.composer.stopTitle')"
            :aria-label="t('chat.composer.stopLabel')"
            @click="emit('stop')"
          >
            <span class="block h-3 w-3 rounded-[2px] bg-current" />
          </button>
          <button
            v-else
            class="grid h-[42px] w-[42px] place-items-center rounded-full transition-colors"
            :class="canSend ? 'bg-accent text-accent-ink hover:bg-accent-hover' : 'cursor-not-allowed bg-surface-2 text-ink-3'"
            :disabled="!canSend"
            :title="agentOn ? t('chat.composer.sendTitle') : t('chat.composer.sendTitleNoAgent')"
            :aria-label="t('chat.composer.sendLabel')"
            @click="submit"
          >
            <IconSend :size="22" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
