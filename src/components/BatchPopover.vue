<script setup lang="ts">

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChartLine as IconChartLine, ExternalLink as IconExternalLink, Send as IconSend, X as IconX } from 'lucide-vue-next'
import PlatformLogo from './PlatformLogo.vue'
import { sharedPlatforms, type LaneState } from '../data/store'
import { useI18n } from 'vue-i18n'

export interface BatchRow {
  key: string
  
  account: string
  platform: string
  label: string
  title: string
  line: string
  state: LaneState
  pushedAt: string
  date: string
  
  backend: string
  
  pushable: boolean
}

const { t } = useI18n()
const props = withDefaults(defineProps<{
  title: string
  rows: BatchRow[]
  
  anchor: HTMLElement
  
  busy?: boolean
}>(), { busy: false })

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open', row: BatchRow): void
  (e: 'act', row: BatchRow): void
}>()

const W = 420
const panel = ref<HTMLElement | null>(null)
const pos = ref({ left: 0, top: 0 })


async function place() {
  await nextTick()
  const a = props.anchor.getBoundingClientRect()
  const ph = panel.value?.getBoundingClientRect().height ?? 240
  const vw = window.innerWidth
  const vh = window.innerHeight
  const left = Math.max(12, Math.min(a.x, vw - W - 12))
  const below = a.y + a.height + 8 + ph <= vh - 12
  pos.value = { left, top: below ? a.y + a.height + 8 : Math.max(12, a.y - 8 - ph) }
}


const oneDay = computed(() => new Set(props.rows.map((r) => r.date)).size === 1)

const chipText = (r: BatchRow) =>
  r.state === 'published' ? t('batchPopover.published')
    : r.state === 'drafted' ? t('batchPopover.draftAt', { time: r.pushedAt.slice(11, 16) || r.pushedAt.slice(5, 10) })
      : t('batchPopover.unsaved')
const chipTone = (r: BatchRow) =>
  r.state === 'published' ? '!bg-tone-published' : r.state === 'drafted' ? '!bg-tone-ready' : '!bg-tone-idle'


function rowAct(r: BatchRow) {
  if (r.state === 'pending')
    return r.pushable ? { icon: IconSend, off: props.busy, tip: props.busy ? t('batchPopover.busyTip') : t('batchPopover.pushOnly') } : null
  if (r.state === 'drafted') return r.backend ? { icon: IconExternalLink, off: false, tip: t('batchPopover.openDraft', { account: r.account }) } : null
  return r.state === 'published' ? { icon: IconChartLine, off: false, tip: t('batchPopover.viewData') } : null
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

onMounted(() => {
  place()
  window.addEventListener('resize', place)
  window.addEventListener('scroll', place, true)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', place)
  window.removeEventListener('scroll', place, true)
  window.removeEventListener('keydown', onKey)
})
watch(() => props.rows.length, place)
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-[2040]" @click="emit('close')" />
    <div
      ref="panel"
      role="dialog"
      :aria-label="title"
      class="fixed z-[2050] flex flex-col overflow-hidden rounded-[var(--app-radius-lg)] border border-line bg-surface shadow-neo-lg"
      :style="{ left: `${pos.left}px`, top: `${pos.top}px`, width: `${W}px` }"
    >
      <div class="flex shrink-0 items-baseline gap-2 border-b border-line px-3.5 py-2.5">
        <span class="text-sm font-medium text-ink">{{ title }}</span>
        <span class="text-sm text-ink-2 tabular-nums">{{ t('batchPopover.count', { n: rows.length }) }}</span>
        <button
          class="btn-ghost ml-auto !px-2 self-center"
          :title="t('batchPopover.collapse')"
          :aria-label="t('batchPopover.collapse')"
          @click="emit('close')"
        >
          <IconX :size="15" class="shrink-0" />
        </button>
      </div>

      <div v-if="!rows.length" class="flex items-center gap-2 px-3.5 py-4">
        <span class="text-sm text-ink-3">{{ t('batchPopover.empty') }}</span>
      </div>
      <div v-else class="max-h-[19rem] overflow-y-auto p-1.5">
        <div
          v-for="r in rows"
          :key="`${r.key}-${r.account}`"
          class="group flex items-center gap-2.5 rounded-[10px] px-2 py-2 transition-colors hover:bg-surface-2"
        >
          <PlatformLogo :platform="r.platform" :size="18" />
          <button class="min-w-0 flex-1 text-left outline-none" @click="emit('open', r)">
            <span class="block truncate text-sm leading-snug font-medium text-ink">{{ r.title }}</span>
            <span v-if="sharedPlatforms.has(r.platform) || r.line || !oneDay" class="mt-0.5 flex items-center gap-1.5">
              <span v-if="!oneDay" class="shrink-0 text-xs tabular-nums text-ink-2">{{ r.date.slice(5) }}</span>
              <span v-if="sharedPlatforms.has(r.platform)" class="shrink-0 text-xs text-ink-2">{{ r.label }}</span>
              <span v-if="r.line" class="truncate text-xs text-ink-2">{{ r.line }}</span>
            </span>
          </button>
          <span class="chip shrink-0 !px-2.5 !py-0" :class="chipTone(r)">{{ chipText(r) }}</span>
          <button
            v-if="rowAct(r)"
            class="btn shrink-0 !px-2 !py-1 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
            :disabled="rowAct(r)!.off"
            :title="rowAct(r)!.tip"
            :aria-label="rowAct(r)!.tip"
            @click="emit('act', r)"
          >
            <component :is="rowAct(r)!.icon" :size="13" class="shrink-0" />
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
