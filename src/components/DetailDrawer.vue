<script lang="ts">

export interface DrawerItem {
  id: string
  title: string
  
  url?: string
  coverImage?: string
  images?: string[]
  
  videoUrl?: string
}
</script>

<script setup lang="ts">

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { toneOf } from '../data/store'
import { ChevronDown as IconChevronDown, ChevronLeft as IconChevronLeft, ChevronRight as IconChevronRight, ChevronUp as IconChevronUp, ExternalLink as IconExternalLink, X as IconX } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const props = defineProps<{
  items: DrawerItem[]
  
  current: string
  
  label: string
}>()
const emit = defineEmits<{
  (e: 'select', id: string): void
  (e: 'close'): void
}>()

const idx = computed(() => props.items.findIndex((i) => i.id === props.current))
const selected = computed(() => (idx.value < 0 ? null : props.items[idx.value]))


const rail = computed(() => (idx.value < 0 ? [] : props.items.slice(Math.max(0, idx.value - 1), idx.value + 2)))
function step(d: number) {
  const i = idx.value
  if (i < 0 || i + d < 0 || i + d >= props.items.length) return
  emit('select', props.items[i + d].id)
}


const page = ref(0)
const panelBody = ref<HTMLElement | null>(null)
const images = computed(() => selected.value?.images ?? [])
const paging = computed(() => !selected.value?.videoUrl && images.value.length > 1)
function goPage(i: number) {
  page.value = Math.min(Math.max(0, i), images.value.length - 1)
}
watch(() => props.current, () => {
  page.value = 0
  
  nextTick(() => panelBody.value?.scrollTo(0, 0))
})

function onKey(e: KeyboardEvent) {
  if (!selected.value) return
  if (e.key === 'Escape') {
    emit('close')
    return
  }
  
  const t = e.target as HTMLElement | null
  if (t?.closest('input, textarea, select, [contenteditable="true"]')) return
  if (e.key === 'ArrowLeft') goPage(page.value - 1)
  if (e.key === 'ArrowRight') goPage(page.value + 1)
  
  if (e.key === 'j') step(1)
  if (e.key === 'k') step(-1)
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <div v-if="selected" v-dialog="label" class="fixed inset-0 z-[2000] flex bg-[rgba(17,14,23,0.72)] backdrop-blur-md">
      
      <div class="flex h-full w-[52px] shrink-0 flex-col items-center justify-center gap-2 py-4">
        <button class="btn-ghost !px-1.5 disabled:!opacity-30" :disabled="idx <= 0" :aria-label="t('drawer.prev')" :title="t('drawer.prev')" @click="step(-1)">
          <IconChevronUp :size="15" />
        </button>
        <button
          v-for="n in rail"
          :key="n.id"
          class="h-9 w-9 shrink-0 overflow-hidden rounded-md border transition-colors"
          :class="n.id === selected.id ? 'border-[rgba(255,255,255,0.85)]' : 'border-[rgba(255,255,255,0.18)] hover:border-[rgba(255,255,255,0.5)]'"
          :title="n.title"
          :aria-label="t('drawer.viewItem', { title: n.title })"
          @click="emit('select', n.id)"
        >
          <img v-if="n.coverImage" :src="n.coverImage" :alt="n.title" class="h-full w-full object-cover" />
          <span v-else class="block h-full w-full" :style="{ background: toneOf(n.id) }" />
        </button>
        <button class="btn-ghost !px-1.5 disabled:!opacity-30" :disabled="idx < 0 || idx >= items.length - 1" :aria-label="t('drawer.next')" :title="t('drawer.next')" @click="step(1)">
          <IconChevronDown :size="15" />
        </button>
      </div>

      
      <div class="relative flex h-full min-w-0 flex-1 items-center justify-center border-r border-[rgba(255,255,255,0.12)] px-8 py-10">
        <video
          v-if="selected.videoUrl"
          :src="selected.videoUrl"
          :poster="selected.coverImage"
          controls
          playsinline
          preload="metadata"
          class="max-h-full max-w-full rounded-xl bg-black object-contain"
        />
        <img
          v-else-if="images[page]"
          :src="images[page]"
          :alt="t('drawer.imgAlt', { title: selected.title, n: page + 1 })"
          class="max-h-full max-w-full rounded-xl object-contain"
        />
        <img
          v-else-if="selected.coverImage"
          :src="selected.coverImage"
          :alt="selected.title"
          class="max-h-full max-w-full rounded-xl object-contain"
        />
        <slot v-else name="empty-media">
          <div class="grid h-[52vh] w-[min(320px,60%)] place-items-center rounded-xl px-6 text-center text-base font-medium leading-snug text-[#F5FBFF]" :style="{ background: toneOf(selected.id) }">
            {{ t('drawer.noMedia', { title: selected.title }) }}
          </div>
        </slot>

        <span v-if="paging" class="absolute right-8 top-8 rounded bg-[rgba(17,14,23,0.7)] px-1.5 py-0.5 text-sm font-semibold leading-4 tabular-nums text-[#F5FBFF]">
          {{ page + 1 }} / {{ images.length }}
        </span>
        <button
          v-if="paging && page > 0"
          class="absolute left-10 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-[rgba(17,14,23,0.6)] text-[#F5FBFF] transition-colors hover:bg-[rgba(17,14,23,0.8)]"
          :aria-label="t('drawer.prevPage')"
          :title="t('drawer.prevPage')"
          @click="goPage(page - 1)"
        >
          <IconChevronLeft :size="15" />
        </button>
        <button
          v-if="paging && page < images.length - 1"
          class="absolute right-10 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-[rgba(17,14,23,0.6)] text-[#F5FBFF] transition-colors hover:bg-[rgba(17,14,23,0.8)]"
          :aria-label="t('drawer.nextPage')"
          :title="t('drawer.nextPage')"
          @click="goPage(page + 1)"
        >
          <IconChevronRight :size="15" />
        </button>
      </div>

      
      <aside class="flex h-full w-[min(680px,55vw)] shrink-0 flex-col bg-surface">
        <div class="flex shrink-0 items-center gap-3 px-5 pb-3 pt-5">
          <slot name="icon" />
          <h2 class="min-w-0 flex-1 text-[15px] font-medium leading-6">{{ selected.title }}</h2>
          <slot name="actions" />
          <a
            v-if="selected.url"
            :href="selected.url"
            target="_blank"
            rel="noopener"
            class="btn-ghost shrink-0 !px-2"
            :title="t('drawer.openSource')"
            :aria-label="t('drawer.openSource')"
          >
            <IconExternalLink :size="15" />
          </a>
          <button class="btn-ghost shrink-0 !px-2" :aria-label="t('drawer.closeDetail')" :title="t('common.close')" @click="emit('close')">
            <IconX :size="15" />
          </button>
        </div>

        <div ref="panelBody" class="modal-body min-h-0 px-5 pb-4">
          <slot name="meta" :page="page" :go-page="goPage" />
          <slot :page="page" :go-page="goPage" />
        </div>

        <div v-if="$slots.footer" class="flex shrink-0 items-center gap-2 border-t border-line px-5 py-3">
          <slot name="footer" />
        </div>
      </aside>
    </div>
  </Teleport>
</template>
