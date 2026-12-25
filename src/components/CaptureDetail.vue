<script lang="ts">
import type { ReadingAnalysis } from '../data/store'


export interface CaptureSource {
  
  desc: string
  
  tags: string
  
  script: string
  images: string[]
  analysis: ReadingAnalysis | null
  analyzedAt: string | null
  title?: string
  likes?: string | null
  collects?: string | null
  comments?: string | null
}
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ANALYSIS_SECTIONS } from '../data/store'
import RichText from './RichText.vue'
import CopyButton from './CopyButton.vue'
import { buildTeardownPrompt } from '../lib/teardownPrompt'
import {
  ChevronDown as IconChevronDown,
  LoaderCircle as IconLoaderCircle,
  RefreshCw as IconRefreshCw,
  RotateCw as IconRotateCw,
} from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    source: CaptureSource
    page?: number
    scriptBusy?: boolean
    teardownBusy?: boolean
    
    file?: string
  }>(),
  { page: 0, scriptBusy: false, teardownBusy: false },
)
const { t } = useI18n()
const emit = defineEmits<{
  (e: 'refresh-script'): void
  (e: 'teardown'): void
  (e: 'go-page', i: number): void
}>()

const tags = computed(() =>
  (props.source.tags || '').split(/[\s,，]+/).map((t) => t.replace(/^#/, '').trim()).filter(Boolean),
)

const descText = computed(() => {
  let out = (props.source.desc || '').replace(/#[^#\s]*?\[话题\]#?/g, '')
  for (const t of tags.value) out = out.split(`#${t}`).join('')
  return out.replace(/[ \t]+\n/g, '\n').trim()
})


const FOLD = 240
const expanded = ref(false)
const foldable = computed(() => props.source.script.length > FOLD)
watch(() => props.source.script, () => (expanded.value = false))


const descOpen = ref(false)
const descFoldable = computed(() => descText.value.length > 120)
watch(descText, () => (descOpen.value = false))

const hasLead = computed(() => !!(descText.value || tags.value.length))
const canCopyTeardown = computed(() => !!props.source.script.trim())

function teardownText() {
  return buildTeardownPrompt({
    script: props.source.script,
    title: props.source.title,
    likes: props.source.likes,
    collects: props.source.collects,
    comments: props.source.comments,
    notePath: props.file,
  })
}
</script>

<template>
  <div class="mt-4">
    
    <section v-if="hasLead">
      <h3 class="text-aux font-medium text-ink-3">{{ descText ? t('captureDetail.descTitle') : t('captureDetail.tagsTitle') }}</h3>
      <p
        v-if="descText"
        class="mt-1.5 whitespace-pre-line break-words text-sm leading-6 text-ink-2"
        :class="!descOpen && descFoldable && 'line-clamp-4'"
      >
        {{ descText }}
      </p>
      <button
        v-if="descFoldable"
        class="btn-ghost mt-1 !px-0 text-sm"
        :aria-label="descOpen ? t('captureDetail.collapseBody') : t('captureDetail.expandBody')"
        @click="descOpen = !descOpen"
      >
        {{ descOpen ? t('captureDetail.collapseShort') : t('captureDetail.expandShort') }}
        <IconChevronDown :size="15" class="transition-transform" :class="descOpen && 'rotate-180'" />
      </button>
      <div v-if="tags.length" class="mt-2 flex flex-wrap gap-1.5">
        <span v-for="t in tags" :key="t" class="chip">#{{ t }}</span>
      </div>
    </section>

    
    <section :class="hasLead ? 'mt-4 border-t border-line pt-4' : ''">
      <div class="flex items-center gap-2">
        <h3 class="text-aux font-medium text-ink-3">{{ t('topicDetail.original') }}</h3>
        <span v-if="source.script" class="ml-auto text-aux tabular-nums text-ink-3">{{ t('topicDetail.chars', { n: source.script.length }) }}</span>
        <button
          class="btn-ghost !px-1.5"
          :class="!source.script && 'ml-auto'"
          :disabled="scriptBusy"
          :aria-label="t('topicDetail.regenOriginal')"
          :title="t('topicDetail.regenOriginal')"
          @click="emit('refresh-script')"
        >
          <IconLoaderCircle v-if="scriptBusy" :size="15" class="animate-spin" />
          <IconRefreshCw v-else :size="15" />
        </button>
      </div>
      <div v-if="source.script" class="relative mt-1.5">
        <div class="overflow-hidden rounded-lg border border-line bg-surface-2 px-3.5 py-3" :class="!expanded && foldable && 'max-h-36'">
          <RichText :text="source.script" class="text-ink-2" />
        </div>
        <div v-if="!expanded && foldable" class="pointer-events-none absolute inset-x-0 bottom-0 h-14 rounded-b-lg bg-gradient-to-t from-surface-2 to-transparent" />
      </div>
      <div v-else class="mt-1.5 h-14 rounded-lg border border-dashed border-line-strong" />
      <button
        v-if="foldable"
        class="btn-ghost mt-1 !px-0 text-sm"
        :aria-label="expanded ? t('topicDetail.collapseAria') : t('topicDetail.expandAria')"
        @click="expanded = !expanded"
      >
        {{ expanded ? t('topicDetail.collapse') : t('topicDetail.expand') }}
        <IconChevronDown :size="15" class="transition-transform" :class="expanded && 'rotate-180'" />
      </button>
    </section>

    
    <section v-if="source.images.length > 1" class="mt-4 border-t border-line pt-4">
      <div class="flex items-baseline gap-2">
        <h3 class="text-aux font-medium text-ink-3">{{ t('topicDetail.pageImages') }}</h3>
        <span class="ml-auto text-aux tabular-nums text-ink-3">{{ t('topicDetail.pageCount', { n: source.images.length }) }}</span>
      </div>
      <div class="mt-2 flex gap-2 overflow-x-auto pb-1">
        <button
          v-for="(img, i) in source.images"
          :key="img"
          class="h-16 w-12 shrink-0 overflow-hidden rounded-md border transition-colors"
          :class="i === page ? 'border-accent' : 'border-line hover:border-line-strong'"
          :title="t('topicDetail.pageTitle', { n: i + 1 })"
          :aria-label="t('topicDetail.pageAria', { n: i + 1 })"
          @click="emit('go-page', i)"
        >
          <img :src="img" :alt="t('topicDetail.pageTitle', { n: i + 1 })" loading="lazy" class="h-full w-full object-cover" />
        </button>
      </div>
    </section>

    
    <section v-if="source.analysis" class="mt-4 border-t border-line pt-4">
      <div class="flex items-center gap-1.5">
        <h3 class="text-aux font-medium text-ink-3">{{ t('topicDetail.teardownTitle') }}</h3>
        <span v-if="source.analyzedAt" class="text-aux tabular-nums text-ink-3">{{ source.analyzedAt }}</span>
        <button
          class="btn-ghost ml-auto !px-1.5"
          :disabled="teardownBusy"
          :aria-label="t('topicDetail.regenTeardown')"
          :title="t('topicDetail.regenTeardown')"
          @click="emit('teardown')"
        >
          <IconLoaderCircle v-if="teardownBusy" :size="15" class="animate-spin" />
          <IconRotateCw v-else :size="15" />
        </button>
        <CopyButton :text="teardownText" :disabled="!canCopyTeardown" :title="t('topicDetail.copyTeardown')" :aria-label="t('topicDetail.copyTeardownAria')" />
      </div>
      <dl class="mt-2 flex flex-col divide-y divide-line text-sm">
        <div v-for="sec in ANALYSIS_SECTIONS" :key="sec.key" class="flex gap-3 py-2.5">
          <dt class="w-14 shrink-0 text-ink-3">{{ sec.label }}</dt>
          <dd class="min-w-0 flex-1 leading-6 text-ink">{{ source.analysis![sec.key] }}</dd>
        </div>
      </dl>
    </section>
    <section v-else-if="source.script" class="mt-4 border-t border-line pt-4">
      <div class="flex items-center gap-1.5">
        <h3 class="text-aux font-medium text-ink-3">{{ t('topicDetail.teardownTitle') }}</h3>
        <CopyButton :text="teardownText" :disabled="!canCopyTeardown" :title="t('topicDetail.copyTeardown')" :aria-label="t('topicDetail.copyTeardownAria')" />
        <button class="btn ml-auto" :disabled="teardownBusy" :title="t('captureDetail.teardownThis')" @click="emit('teardown')">
          <IconLoaderCircle v-if="teardownBusy" :size="15" class="animate-spin" />
          {{ teardownBusy ? t('topicDetail.tearing') : t('topicDetail.teardown') }}
        </button>
      </div>
    </section>
  </div>
</template>
