<script setup lang="ts">

import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ANALYSIS_SECTIONS } from '../data/store'
import type { TopicCard } from '../data/store'
import RichText from './RichText.vue'
import CopyButton from './CopyButton.vue'
import { useGenerate } from '../lib/useGenerate'
import { useToast } from '../lib/useToast'
import { buildTeardownPrompt } from '../lib/teardownPrompt'
import { ChevronDown as IconChevronDown, LoaderCircle as IconLoaderCircle, RefreshCw as IconRefreshCw, RotateCw as IconRotateCw, Sparkles as IconSparkles } from 'lucide-vue-next'

const props = withDefaults(defineProps<{
  topic: TopicCard
  
  images?: string[]
  page?: number
  goPage?: (i: number) => void
  editable?: boolean
}>(), { images: () => [], page: 0, editable: true })

const { t } = useI18n()
const gen = useGenerate()
const { toast } = useToast()


const FOLD = 240
const expanded = ref(false)
const foldable = computed(() => props.topic.script.length > FOLD)
watch(() => props.topic.id, () => (expanded.value = false))

const gateBusy = computed(() => gen.busy.value && gen.runningKind.value === 'gate')
function gateThis() {
  gen.gate(`content/${props.topic.file}`).then((e) => e && toast(e))
}


function teardownText() {
  if (!props.topic.script.trim()) return ''
  return buildTeardownPrompt({
    script: props.topic.script,
    title: props.topic.title,
    notePath: props.topic.sourceFile,
  })
}


const scriptBusy = ref(false)
function captureScript() {
  if (scriptBusy.value || !props.topic.sourceFile) return
  scriptBusy.value = true
  fetch('/__script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: props.topic.sourceFile }),
  })
    .then((r) => r.json())
    .then((o) => toast(o.ok ? t('topicDetail.toastGenerated', { n: o.chars }) : t('topicDetail.toastFail', { error: o.error || t('topicDetail.toastFailRetry') }), o.ok ? 'ok' : 'fail'))
    .catch(() => toast(t('topicDetail.toastFailRetry'), 'fail'))
    .finally(() => (scriptBusy.value = false))
}

</script>

<template>
  <section class="mt-4">
    <div class="flex items-center gap-2">
      <h3 class="text-aux font-medium text-ink-3">{{ t('topicDetail.original') }}</h3>
      <span v-if="topic.script" class="ml-auto text-aux tabular-nums text-ink-3">{{ t('topicDetail.chars', { n: topic.script.length }) }}</span>
      <CopyButton v-if="topic.script" :text="topic.script" :title="t('topicDetail.copyFull')" :aria-label="t('topicDetail.copyFull')" />
      <button v-else-if="editable && topic.sourceFile" class="btn-ghost !px-1.5" :disabled="scriptBusy" :aria-label="t('topicDetail.regenOriginal')" :title="t('topicDetail.regenOriginal')" @click="captureScript">
        <IconLoaderCircle v-if="scriptBusy" :size="15" class="animate-spin" />
        <IconRefreshCw v-else :size="15" />
      </button>
    </div>
    <div v-if="topic.script" class="relative mt-1.5">
      <div class="overflow-hidden rounded-lg border border-line bg-surface-2 px-3.5 py-3" :class="!expanded && foldable && 'max-h-36'">
        <RichText :text="topic.script" class="text-ink-2" />
      </div>
      <div v-if="!expanded && foldable" class="pointer-events-none absolute inset-x-0 bottom-0 h-14 rounded-b-lg bg-gradient-to-t from-surface-2 to-transparent" />
    </div>
    <div v-else-if="topic.sourceFile" class="mt-1.5 h-14 rounded-lg border border-dashed border-line-strong" />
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

  <section v-if="images.length" class="mt-4">
    <div class="flex items-baseline gap-2">
      <h3 class="text-aux font-medium text-ink-3">{{ t('topicDetail.pageImages') }}</h3>
      <span class="ml-auto text-aux tabular-nums text-ink-3">{{ t('topicDetail.pageCount', { n: images.length }) }}</span>
    </div>
    <div class="mt-2 flex gap-2 overflow-x-auto pb-1">
      <button
        v-for="(img, i) in images"
        :key="img"
        class="h-16 w-12 shrink-0 overflow-hidden rounded-md border transition-colors"
        :class="i === page ? 'border-accent' : 'border-line hover:border-line-strong'"
        :title="t('topicDetail.pageTitle', { n: i + 1 })"
        :aria-label="t('topicDetail.pageAria', { n: i + 1 })"
        @click="goPage?.(i)"
      >
        <img :src="img" :alt="t('topicDetail.pageTitle', { n: i + 1 })" loading="lazy" class="h-full w-full object-cover" />
      </button>
    </div>
  </section>

  <section v-if="topic.analysis" class="mt-4 border-t border-line pt-4">
    <div class="flex items-center gap-1.5">
      <h3 class="text-aux font-medium text-ink-3">{{ t('topicDetail.teardownTitle') }}</h3>
      <span v-if="topic.analyzedAt" class="text-aux tabular-nums text-ink-3">{{ topic.analyzedAt }}</span>
      <template v-if="editable && topic.sourceFile">
        <button
          class="btn-ghost ml-auto !px-1.5"
          :disabled="gen.busy.value"
          :aria-label="t('topicDetail.regenTeardown')"
          :title="t('topicDetail.regenTeardown')"
          @click="gen.teardown(topic.sourceFile!).then((e) => e && toast(e))"
        >
          <IconLoaderCircle v-if="gen.runningKind.value === 'teardown'" :size="15" class="animate-spin" />
          <IconRotateCw v-else :size="15" />
        </button>
        <CopyButton :text="teardownText" :disabled="!topic.script.trim()" :title="t('topicDetail.copyTeardown')" :aria-label="t('topicDetail.copyTeardownAria')" />
      </template>
    </div>
    <dl class="mt-2 flex flex-col divide-y divide-line text-sm">
      <div v-for="sec in ANALYSIS_SECTIONS" :key="sec.key" class="flex gap-3 py-2.5">
        <dt class="w-14 shrink-0 text-ink-3">{{ sec.label }}</dt>
        <dd class="min-w-0 flex-1 leading-6 text-ink">{{ topic.analysis![sec.key] }}</dd>
      </div>
    </dl>
  </section>
  <section v-else-if="topic.sourceFile" class="mt-4 border-t border-line pt-4">
    <div class="flex items-center gap-1.5">
      <h3 class="text-aux font-medium text-ink-3">{{ t('topicDetail.teardownTitle') }}</h3>
      <template v-if="editable">
        <CopyButton :text="teardownText" :disabled="!topic.script.trim()" :title="t('topicDetail.copyTeardown')" :aria-label="t('topicDetail.copyTeardownAria')" />
        <button
          class="btn ml-auto"
          :disabled="gen.busy.value"
          :title="t('topicDetail.teardownBtn')"
          @click="gen.teardown(topic.sourceFile!).then((e) => e && toast(e))"
        >
          <IconLoaderCircle v-if="gen.runningKind.value === 'teardown'" :size="15" class="animate-spin" />
          <IconSparkles v-else :size="15" class="shrink-0" />
          {{ gen.runningKind.value === 'teardown' ? t('topicDetail.tearing') : t('topicDetail.teardown') }}
        </button>
      </template>
    </div>
  </section>

  <section class="mt-4 border-t border-line pt-4">
    <h3 class="text-aux font-medium text-ink-3">{{ t('topicDetail.works') }}</h3>
    <dl class="mt-2 grid grid-cols-[5rem_1fr] gap-x-3 gap-y-3 text-sm">
      <dt class="text-ink-2">{{ t('topicDetail.sourceLabel') }}</dt>
      <dd class="break-words text-ink-2">{{ topic.source || t('topicDetail.sourceFallback') }}</dd>
      <dt class="text-ink-2">{{ t('topicDetail.judgeLabel') }}</dt>
      <dd v-if="topic.judge" class="leading-6 text-ink">
        <RichText :text="topic.judge" />
        <button v-if="editable" class="btn-ghost mt-1 !px-2 !py-0.5 text-xs" :disabled="gateBusy" :title="t('topicDetail.regenJudge')" @click="gateThis">
          {{ gateBusy ? t('topicDetail.drafting') : t('topicDetail.redraft') }}
        </button>
      </dd>
      <dd v-else-if="editable" class="text-ink-2">
        {{ t('topicDetail.needProfile') }}
        <button class="btn mt-1 !px-2 !py-0.5 text-xs" :disabled="gateBusy" :title="t('topicDetail.draftJudge')" @click="gateThis">
          <IconLoaderCircle v-if="gateBusy" :size="13" class="animate-spin" />
          <IconSparkles v-else :size="13" class="shrink-0" />
          {{ t('topicDetail.draftOne') }}
        </button>
      </dd>
      <dd v-else class="text-ink-2">{{ t('topicDetail.empty') }}</dd>
      <dt class="text-ink-2">{{ t('topicDetail.basisLabel') }}</dt>
      <dd v-if="topic.basis" class="leading-6 text-ink">
        <RichText :text="topic.basis" />
        <button v-if="editable" class="btn-ghost mt-1 !px-2 !py-0.5 text-xs" :disabled="gateBusy" :title="t('topicDetail.regenBasis')" @click="gateThis">
          {{ gateBusy ? t('topicDetail.drafting') : t('topicDetail.redraft') }}
        </button>
      </dd>
      <dd v-else-if="editable" class="text-ink-2">
        <button class="btn mt-1 !px-2 !py-0.5 text-xs" :disabled="gateBusy" :title="t('topicDetail.draftBasis')" @click="gateThis">
          <IconLoaderCircle v-if="gateBusy" :size="13" class="animate-spin" />
          <IconSparkles v-else :size="13" class="shrink-0" />
          {{ t('topicDetail.draftOne') }}
        </button>
      </dd>
      <dd v-else class="text-ink-2">{{ t('topicDetail.empty') }}</dd>
    </dl>
  </section>
</template>
