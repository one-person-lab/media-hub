<script setup lang="ts">

import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { readings, isRemote, clientDownloadUrl, downloadOpen, downloads, ANALYSIS_SECTIONS } from '../data/store'
import PlatformLogo from '../components/PlatformLogo.vue'
import { useToast } from '../lib/useToast'
import { copyToClipboard } from '../utils/clipboard'
import { useReducedMotion } from '../lib/useReducedMotion'
import { ArrowRight as IconArrowRight, ArrowUpRight as IconArrowUpRight, Check as IconCheck, CircleCheck as IconCircleCheck, Copy as IconCopy, Download as IconDownload, ExternalLink as IconExternalLink, Folder as IconFolder } from 'lucide-vue-next'

const emit = defineEmits<{ (e: 'go', id: string): void }>()
const { t } = useI18n()
const { toast } = useToast()
const reduce = useReducedMotion()


const isChrome = /Chrome|CriOS/i.test(navigator.userAgent) && !/Edg|OPR/i.test(navigator.userAgent)
const clipper = ref(document.documentElement.dataset.mediahubClipper || '')

const copied = ref(false)
let flagObserver: MutationObserver | undefined
onMounted(() => {
  if (clipper.value) return
  flagObserver = new MutationObserver(() => {
    const v = document.documentElement.dataset.mediahubClipper
    if (v) { clipper.value = v; flagObserver?.disconnect() }
  })
  flagObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mediahub-clipper'] })
})
onBeforeUnmount(() => flagObserver?.disconnect())

const cta = computed(() => {
  if (!isChrome) return { kind: 'browser' as const, label: t('collectGuide.ctaBrowser') }
  if (clipper.value) return { kind: 'installed' as const, label: t('collectGuide.ctaInstalled') }
  if (copied.value) return { kind: 'copied' as const, label: t('collectGuide.ctaCopied') }
  if (isRemote.value) {
    return clientDownloadUrl.value || downloads.value.length
      ? { kind: 'client' as const, label: t('collectGuide.ctaClient') }
      : { kind: 'stalled' as const, label: '' }
  }
  return { kind: 'install' as const, label: t('collectGuide.ctaInstall') }
})

let copyTimer: ReturnType<typeof setTimeout> | undefined
async function onCta() {
  const kind = cta.value.kind
  if (kind === 'browser') return window.open('https://www.google.com/chrome/', '_blank', 'noopener')
  if (kind === 'client') return (downloadOpen.value = true)
  if (kind !== 'install') return
  try {
    const o = await (await fetch('/__extension-path')).json()
    await copyToClipboard(o.dir)
    copied.value = true
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => (copied.value = false), 4000)
  } catch {
    toast(t('collectGuide.toastCopyFail'), 'fail')
  }
}


const slides = computed(() => [
  { key: 'pin', title: t('collectGuide.slide1') },
  { key: 'popup', title: t('collectGuide.slide2') },
  { key: 'inbox', title: t('collectGuide.slide3') },
  { key: 'teardown', title: t('collectGuide.slide4') },
] as const)
const idx = ref(0)
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  if (reduce.value) return
  timer = setInterval(() => (idx.value = (idx.value + 1) % slides.value.length), 3500)
})
onBeforeUnmount(() => clearInterval(timer))

const hasCover = computed(() => readings.filter((r) => r.coverImage))

const measured = (r: (typeof readings)[number]) => !!(r.likes || r.collects || r.comments)
const sample = computed(() => hasCover.value.find(measured) || hasCover.value[0] || null)
const showcase = computed(() => hasCover.value.filter(measured).slice(0, 3))
const teardown = computed(() => readings.find((r) => r.analysis && r.script) || null)

const layerText = (raw: string, label: string) => {
  const word = label.replace(/^[①-⑤]\s*/, '')
  return raw.replace(new RegExp(`^[①-⑤]?\\s*${word}\\s*[：:]\\s*`), '')
}

const noteUrl = computed(() => (sample.value?.url || 'https://www.xiaohongshu.com/explore/…').split('?')[0])

const platforms = computed(() => [
  { label: t('collectGuide.platformXhsNote'), logo: t('collectGuide.logoXhs') },
  { label: t('collectGuide.platformDyWork'), logo: t('collectGuide.logoDy') },
  { label: t('collectGuide.platformDyNote'), logo: t('collectGuide.logoDy') },
  { label: t('collectGuide.platformXhsFav'), logo: t('collectGuide.logoXhs') },
  { label: t('collectGuide.platformDyFav'), logo: t('collectGuide.logoDy') },
])

const steps = computed(() => [
  t('collectGuide.step1'),
  t('collectGuide.step2'),
  t('collectGuide.step3'),
])

onBeforeUnmount(() => clearTimeout(copyTimer))
</script>

<template>
  <div class="flex flex-col gap-8">
    
    <section class="grid min-h-[450px] overflow-hidden rounded-bento border border-line bg-surface shadow-neo lg:grid-cols-[53fr_47fr]">
      <div class="bento-canvas relative flex flex-col items-center justify-center gap-5 bg-accent-soft px-8 py-10">
        
        <div v-if="idx === 0 && sample" class="w-full max-w-[520px] overflow-hidden rounded-xl border border-line bg-surface shadow-neo-lg">
          <div class="flex items-center gap-2 border-b border-line bg-surface-2 px-3 py-2">
            <span class="flex shrink-0 gap-1.5">
              <i class="h-2.5 w-2.5 rounded-full bg-line-strong" />
              <i class="h-2.5 w-2.5 rounded-full bg-line-strong" />
              <i class="h-2.5 w-2.5 rounded-full bg-line-strong" />
            </span>
            <span class="min-w-0 flex-1 truncate rounded-md bg-surface px-2.5 py-1 font-metric text-aux text-ink-3">{{ noteUrl }}</span>
            <span class="grid h-7 w-7 shrink-0 place-items-center rounded-md ring-2 ring-accent" :title="t('collectGuide.collectBtn')">
              <img :src="'/favicon.svg'" alt="" width="18" height="18" class="h-[18px] w-[18px]" />
            </span>
          </div>
          <div class="flex gap-3 p-4">
            <img :src="sample.coverImage" :alt="sample.title" class="h-32 w-[96px] shrink-0 rounded-lg object-cover" />
            <div class="flex min-w-0 flex-col gap-2 pt-1">
              <p class="line-clamp-2 text-sm font-medium leading-5">{{ sample.title }}</p>
              <p class="line-clamp-3 text-aux leading-5 text-ink-3">{{ sample.excerpt }}</p>
              <p class="mt-auto flex items-center gap-1.5 text-aux text-ink-3">
                <PlatformLogo :platform="sample.platform" :size="12" />{{ t('collectGuide.likesCollects', { likes: sample.likes || '—', collects: sample.collects || '—' }) }}
              </p>
            </div>
          </div>
        </div>

        
        <div v-else-if="idx === 1 && sample" class="w-[320px] overflow-hidden rounded-xl border border-line bg-surface shadow-neo-lg">
          <div class="flex items-center gap-2.5 px-3.5 pb-3 pt-3.5">
            <img :src="'/favicon.svg'" alt="" width="30" height="30" class="h-[30px] w-[30px] shrink-0 rounded-[7px]" />
            <div class="min-w-0">
              <p class="truncate text-sm font-semibold">{{ t('collectGuide.popupTitle') }}</p>
              <p class="mt-0.5 flex items-center gap-[5px] text-aux text-success"><i class="h-[5px] w-[5px] rounded-full bg-current" />{{ t('collectGuide.popupPlatform', { platform: sample.platform }) }}</p>
            </div>
          </div>
          <div class="flex flex-col gap-2.5 px-3.5 pb-3.5">
            <div class="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-2 text-aux text-ink-2">
              <span class="flex items-center gap-1.5 font-medium">
                <IconFolder :size="13" class="shrink-0" />{{ t('collectGuide.writeTarget') }}
              </span>
              <span class="font-metric text-[11px] text-ink-3">localhost:5173</span>
            </div>
            <div class="flex h-10 items-center justify-center gap-1.5 rounded-lg bg-accent text-sm font-medium text-accent-ink">
              <IconArrowUpRight :size="15" />{{ t('collectGuide.popupAction') }}
            </div>
            <div class="rounded-lg border border-line bg-success-soft px-2.5 py-2 text-aux leading-[1.65] text-success">
              {{ t('collectGuide.savedInbox') }}
              <span v-if="sample.script">{{ t('collectGuide.savedChars', { n: sample.script.length }) }}</span>
            </div>
          </div>
        </div>

        
        <div v-else-if="idx === 2 && showcase.length" class="flex w-full max-w-[520px] items-end gap-3">
          <div v-for="r in showcase" :key="r.id" class="card !p-0 min-w-0 flex-1 overflow-hidden !shadow-neo-lg">
            <img :src="r.coverImage" :alt="r.title" class="aspect-[3/4] w-full object-cover" />
            <div class="flex flex-col gap-1 p-2.5">
              <p class="line-clamp-2 text-aux font-medium leading-5">{{ r.title }}</p>
              <p class="text-aux text-ink-3">{{ t('collectGuide.likesCollectsComments', { likes: r.likes || '—', collects: r.collects || '—', comments: r.comments || '—' }) }}</p>
            </div>
          </div>
        </div>

        
        <div v-else-if="idx === 3 && teardown" class="w-full max-w-[520px] rounded-xl border border-line bg-surface p-4 shadow-neo-lg">
          <div class="mb-3 flex items-center gap-2">
            <PlatformLogo :platform="teardown.platform" :size="13" />
            <p class="min-w-0 flex-1 truncate text-sm font-medium">{{ teardown.title }}</p>
            <span class="chip !py-0.5 !text-aux">{{ t('collectGuide.analyzed') }}</span>
          </div>
          <div class="flex flex-col gap-2.5">
            <div v-for="s in ANALYSIS_SECTIONS.slice(0, 3)" :key="s.key" class="flex gap-2.5">
              <span class="shrink-0 text-aux font-medium text-ink-3">{{ s.label }}</span>
              <p class="line-clamp-2 text-aux leading-5 text-ink-2">{{ layerText(teardown.analysis?.[s.key] || '', s.label) }}</p>
            </div>
          </div>
          <div class="mt-3 rounded-lg bg-surface-2 p-2.5">
            <p class="mb-1 text-aux font-medium text-ink-3">{{ t('collectGuide.original') }}</p>
            <p class="line-clamp-2 font-metric text-aux leading-5 text-ink-2">{{ teardown.script.split('\n').find(Boolean) }}</p>
          </div>
        </div>

        <div v-else class="max-w-[380px] text-center text-sm text-ink-3">
          {{ t('collectGuide.emptyInbox') }}
        </div>

        <div class="max-w-[420px] text-center">
          <p class="text-[15px] font-semibold">{{ slides[idx].title }}</p>
        </div>

        <div class="absolute bottom-4 left-1/2 flex -translate-x-1/2 gap-2">
          <button
            v-for="(s, i) in slides"
            :key="s.key"
            class="h-[7px] w-[7px] rounded-full transition-colors"
            :class="i === idx ? 'bg-ink' : 'bg-line-strong hover:bg-ink-3'"
            :aria-label="s.title"
            :title="s.title"
            @click="idx = i"
          />
        </div>
      </div>

      <div class="flex flex-col justify-center gap-10 px-6 py-10 lg:px-8">
        <div class="flex flex-col gap-3">
          <h1 class="text-[2rem] font-semibold leading-tight tracking-tight">{{ t('collectGuide.title') }}</h1>
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="p in platforms"
              :key="p.label"
              class="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-2 text-sm text-ink-2"
            >
              <PlatformLogo :platform="p.logo" :size="12" />{{ p.label }}
            </span>
          </div>
        </div>

        <ol class="flex flex-col gap-4">
          <li v-for="(s, i) in steps" :key="i" class="flex items-start gap-4">
            <IconCircleCheck :size="18" class="mt-1 shrink-0 text-accent" />
            <span class="text-base leading-[22px] text-ink-2">{{ s }}</span>
          </li>
        </ol>

        
        <div class="flex flex-wrap items-center gap-3">
          <button
            v-if="cta.kind !== 'stalled'"
            class="flex h-12 items-center gap-2 rounded-full bg-ink px-6 text-base font-medium text-white transition-opacity"
            :class="cta.kind === 'installed' ? 'cursor-default' : 'hover:opacity-85'"
            :disabled="cta.kind === 'installed'"
            @click="onCta"
          >
            <span v-if="cta.kind === 'installed' || cta.kind === 'copied'" class="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-success text-white">
              <IconCheck :size="13" />
            </span>
            <IconExternalLink v-else-if="cta.kind === 'browser'" :size="15" class="shrink-0" />
            <IconDownload v-else-if="cta.kind === 'client'" :size="15" class="shrink-0" />
            <IconCopy v-else :size="15" class="shrink-0" />
            {{ cta.label }}
          </button>
          <p v-else class="text-sm text-ink-3">{{ t('collectGuide.stalled') }}</p>
          <button class="btn-ghost !px-2.5" @click="emit('go', 'inspiration')">
            {{ t('collectGuide.goInspiration') }}
            <IconArrowRight :size="15" />
          </button>
        </div>
      </div>
    </section>

  </div>
</template>
