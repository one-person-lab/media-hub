<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { knowledge, TODAY, type KnowledgeDoc, type MdBlock } from '../data/store'
import PageHeader from '../components/PageHeader.vue'
import SearchField from '../components/SearchField.vue'
import MdBlockView from '../components/MdBlockView.vue'
import { copyToClipboard } from '../utils/clipboard'
import { useToast } from '../lib/useToast'
import { Check as IconCheck, Copy as IconCopy, Search as IconSearch, Sparkles as IconSparkles, User as IconUser } from 'lucide-vue-next'



const active = ref(0)
const doc = computed(() => knowledge[active.value] ?? null)
const query = ref('')
const activeSec = ref(0)

const { t } = useI18n()
const { toast } = useToast()



interface Hit {
  k: KnowledgeDoc
  index: number
  secs: { name: string; i: number }[]
}

function blockText(blocks: MdBlock[]): string[] {
  const out: string[] = []
  for (const b of blocks) {
    if (b.text) out.push(b.text)
    if (b.items) out.push(...b.items)
    if (b.head) out.push(...b.head)
    if (b.rows) out.push(...b.rows.flat())
  }
  return out
}

const docText = (k: KnowledgeDoc) =>
  [k.title, ...blockText(k.intro), ...k.sections.flatMap((s) => [s.name, ...blockText(s.blocks)])].join('\n')

const hits = computed<Hit[]>(() => {
  const needle = query.value.trim().toLowerCase()
  const out: Hit[] = []
  knowledge.forEach((k, index) => {
    if (!needle) {
      out.push({ k, index, secs: [] })
      return
    }
    const secs = k.sections
      .map((s, i) => ({ name: s.name, i, text: `${s.name}\n${blockText(s.blocks)}`.toLowerCase() }))
      .filter((s) => s.text.includes(needle))
      .map(({ name, i }) => ({ name, i }))
    const atHead = `${k.title}\n${blockText(k.intro)}`.toLowerCase().includes(needle)
    if (atHead || secs.length) out.push({ k, index, secs })
  })
  return out
})



const wordCount = computed(() => (doc.value ? docText(doc.value).replace(/\s/g, '').length : 0))
const readMinutes = computed(() => Math.max(1, Math.round(wordCount.value / 400)))
const daysAgo = computed(() => {
  const u = doc.value?.updated
  if (!u) return null
  return Math.round((Date.parse(`${TODAY}T00:00:00Z`) - Date.parse(`${u}T00:00:00Z`)) / 86_400_000)
})

const copiedDoc = ref('')
let copiedTimer: ReturnType<typeof setTimeout> | undefined
function markCopied(tag: string) {
  copiedDoc.value = tag
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copiedDoc.value = ''), 1800)
}

async function copyMd() {
  if (!doc.value) return
  try {
    const resp = await fetch(`/__knowledge-md?file=${encodeURIComponent(doc.value.file)}`, { cache: 'no-store' })
    if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || `HTTP ${resp.status}`)
    await copyToClipboard(await resp.text())
    markCopied('md')
  } catch (e) {
    toast(errLine(e, t('knowledge.toastCopyFail')), 'fail')
  }
}


const bio = computed(() => {
  const sec = doc.value?.sections.find((s) => s.name === t('knowledge.bioSection'))
  if (!sec) return ''
  return sec.blocks
    .filter((b) => b.t === 'quote')
    .map((b) => b.text || '')
    .join('\n')
    .trim()
})

async function copyBio() {
  try {
    await copyToClipboard(bio.value)
    markCopied('bio')
  } catch (e) {
    toast(errLine(e, t('knowledge.toastCopyFail')), 'fail')
  }
}



function spy() {
  const n = doc.value?.sections.length ?? 0
  let cur = 0
  for (let i = 0; i < n; i++) {
    const el = document.getElementById(`kb-sec-${i}`)
    if (el && el.getBoundingClientRect().top <= 148) cur = i
  }
  activeSec.value = cur
}

function scrollToSec(i: number) {
  const el = document.getElementById(`kb-sec-${i}`)
  if (!el) return
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  activeSec.value = i
}


function openSec(index: number, i: number) {
  if (active.value === index) scrollToSec(i)
  else {
    active.value = index
    nextTick(() => scrollToSec(i))
  }
}


let main: HTMLElement | null = null
onMounted(() => {
  main = document.querySelector('main')
  main?.addEventListener('scroll', spy, { passive: true })
  spy()
})
onBeforeUnmount(() => main?.removeEventListener('scroll', spy))


watch(active, () => {
  activeSec.value = 0
  main?.scrollTo({ top: 0 })
  nextTick(spy)
})
</script>

<template>
  <div class="flex flex-col gap-4">
    <PageHeader :title="t('knowledge.title')" />

    <div class="flex flex-col items-start gap-5 lg:flex-row lg:gap-6">
      
      <nav
        class="flex w-full shrink-0 flex-col gap-2 lg:sticky lg:top-[var(--page-header-h,0px)] lg:max-h-[calc(100vh-var(--page-header-h,0px)-1rem)] lg:w-[240px]"
      >
        <SearchField v-model="query" :placeholder="t('knowledge.searchPlaceholder')" :label="t('knowledge.searchLabel')" class="!max-w-none" />

        <div class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-2">
          <div class="flex flex-col gap-0.5">
            <template v-for="{ k, index, secs } in hits" :key="k.file">
              <button
                class="flex h-10 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-sm transition-colors duration-150"
                :class="active === index ? 'is-selected' : 'font-normal text-ink-2 hover:bg-surface-2/70 hover:text-ink'"
                @click="active = index"
              >
                <span class="truncate">{{ k.title }}</span>
                <span
                  class="ml-2 shrink-0 text-xs tabular-nums lg:ml-auto"
                  :class="active === index ? 'text-ink-2' : 'text-ink-3'"
                >{{ t('knowledge.sectionCount', { n: k.sections.length }) }}</span>
              </button>

              
              <button
                v-for="s in secs"
                :key="`${k.file}-${s.i}`"
                class="flex w-full items-center rounded-[8px] py-1 pl-6 pr-3 text-left text-[13px] text-ink-2 transition-colors hover:bg-surface-2/70 hover:text-ink"
                @click="openSec(index, s.i)"
              >
                <span class="truncate">{{ s.name }}</span>
              </button>
            </template>
          </div>

          <div
            v-if="query.trim() && !hits.length"
            class="flex items-center gap-2 rounded-inset border border-dashed border-line px-3 py-2.5"
          >
            <IconSearch :size="15" class="shrink-0 text-ink-3" />
            <span class="min-w-0 truncate text-sm text-ink-2">{{ t('knowledge.noHit', { q: query.trim() }) }}</span>
          </div>
        </div>
      </nav>

      
      <article v-if="doc" class="card !px-7 min-w-0 max-w-[860px] flex-1 sm:!px-11 !py-9">
        <header class="flex flex-wrap items-start gap-x-4 gap-y-2">
          <div class="min-w-0 flex-1">
            <h2 class="text-[21px] leading-8 font-semibold tracking-[-0.015em] text-ink">{{ doc.title }}</h2>
            <div class="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-aux text-ink-3">
              <span
                class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium"
                :class="doc.ai === false ? 'bg-surface-2 text-ink-2' : 'bg-accent-soft text-accent'"
                :title="doc.ai === false ? t('knowledge.onlySelfTip') : t('knowledge.aiReadableTip')"
              >
                <component :is="doc.ai === false ? IconUser : IconSparkles" :size="13" />
                {{ doc.ai === false ? t('knowledge.onlySelf') : t('knowledge.aiReadable') }}
              </span>
              <span v-if="doc.updated">
                {{ t('knowledge.updatedAt', { date: doc.updated }) }}<span v-if="daysAgo !== null && daysAgo >= 0 && daysAgo <= 30" class="text-ink-3">
                  （{{ daysAgo === 0 ? t('knowledge.today') : t('knowledge.daysAgo', { n: daysAgo }) }}）</span
                >
              </span>
              <span class="text-ink-3">·</span>
              <span>{{ t('knowledge.readMinutes', { n: readMinutes }) }}</span>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <button v-if="bio" class="btn-ghost !px-2 !py-1 text-ink-2" :title="copiedDoc === 'bio' ? t('knowledge.copied') : t('knowledge.copyBioTip')" @click="copyBio">
              <IconCheck v-if="copiedDoc === 'bio'" :size="15" class="text-success" />
              <IconCopy v-else :size="15" />
              {{ copiedDoc === 'bio' ? t('knowledge.copied') : t('knowledge.copyBio') }}
            </button>
            <button class="btn-ghost !px-2 !py-1 text-ink-2" :title="copiedDoc === 'md' ? t('knowledge.copied') : t('knowledge.copyMdTip')" @click="copyMd">
              <IconCheck v-if="copiedDoc === 'md'" :size="15" class="text-success" />
              <IconCopy v-else :size="15" />
              {{ copiedDoc === 'md' ? t('knowledge.copied') : t('knowledge.copyMd') }}
            </button>
          </div>
        </header>

        
        <div v-if="doc.intro.length" class="mt-7 flex flex-col gap-3.5">
          <MdBlockView v-for="(b, i) in doc.intro" :key="`intro-${i}`" :b="b" />
        </div>

        
        <section
          v-for="(s, i) in doc.sections"
          :id="`kb-sec-${i}`"
          :key="s.name"
          class="scroll-mt-[calc(var(--page-header-h,0px)+1rem)] pt-10"
        >
          <h3 class="text-[17px] leading-6 font-semibold tracking-[-0.005em] text-ink">{{ s.name }}</h3>
          <div class="mt-4 flex min-w-0 flex-col gap-3.5">
            <MdBlockView v-for="(b, j) in s.blocks" :key="`${i}-${j}`" :b="b" />
          </div>
        </section>
      </article>
      <div v-else class="card flex min-w-0 flex-1 items-center gap-2 !px-3.5 !py-2.5 text-sm text-ink-2">
        {{ t('knowledge.empty') }}
      </div>

      
      <aside
        v-if="doc && doc.sections.length"
        class="sticky top-[var(--page-header-h,0px)] hidden w-[176px] shrink-0 flex-col xl:flex"
      >
        <div class="px-2.5 pb-1.5 text-xs tracking-[0.12em] text-ink-3/80">{{ t('knowledge.tocTitle') }}</div>
        <nav class="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
          <button
            v-for="(s, i) in doc.sections"
            :key="`toc-${i}`"
            class="rounded-[8px] px-2.5 py-1.5 text-left text-[13px] leading-5 transition-colors"
            :class="activeSec === i ? 'is-selected' : 'text-ink-2 hover:bg-surface-2/70 hover:text-ink'"
            @click="scrollToSec(i)"
          >
            <span class="line-clamp-2">{{ s.name }}</span>
          </button>
        </nav>
      </aside>
    </div>
  </div>
</template>
