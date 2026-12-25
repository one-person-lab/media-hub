<script setup lang="ts">

import { computed, ref, watch } from 'vue'
import { toneOf } from '../data/store'
import CardChip from './CardChip.vue'
import { Flame as IconFlame, Image as IconImage, Images as IconImages, Play as IconPlay } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const props = withDefaults(defineProps<{
  
  seed: string
  heading: string
  coverImage?: string
  
  format?: string
  
  pageCount?: number
  likes?: string | number | null
  
  videoUrl?: string
}>(), { coverImage: '', format: '', pageCount: 0, likes: null, videoUrl: '' })

defineEmits<{ click: [] }>()


const broken = ref(false)

const loaded = ref(false)
watch(() => props.coverImage, () => {
  broken.value = false
  loaded.value = false
})
const cover = computed(() => (props.coverImage && !broken.value ? props.coverImage : ''))

const multiPage = computed(() => props.pageCount > 1)
const formatLabel = computed(() =>
  props.format === 'video' ? t('noteCard.video') : props.format === 'image' ? (multiPage.value ? t('noteCard.imagePages', { n: props.pageCount }) : t('noteCard.image')) : '',
)


const film = ref<HTMLVideoElement | null>(null)
function hoverPlayIn() {
  film.value?.play().catch(() => {})
}
function hoverPlayOut() {
  const v = film.value
  if (!v) return
  v.pause()
  v.currentTime = 0
}
</script>

<template>
  <article
    class="group relative mb-3 block w-full cursor-pointer break-inside-avoid overflow-hidden rounded-xl border border-line bg-surface-2 transition-[border-color,box-shadow] duration-300 hover:border-line-strong"
    :style="!cover && { background: toneOf(seed) }"
    :title="t('noteCard.openDetail')"
    @click="$emit('click')"
    @mouseenter="hoverPlayIn"
    @mouseleave="hoverPlayOut"
  >
    <div v-if="cover && !loaded" class="cover-skeleton aspect-[3/4] w-full" />
    <img
      v-if="cover"
      :src="cover"
      :alt="heading"
      loading="lazy"
      class="block w-full object-cover"
      @load="loaded = true"
      @error="broken = true"
    />
    
    <div v-else class="flex aspect-[3/4] w-full items-center justify-center px-5 pb-14 pt-5 text-center text-base font-medium leading-snug text-ink">
      {{ heading }}
    </div>

    <video
      v-if="videoUrl"
      ref="film"
      :src="videoUrl"
      muted
      loop
      playsinline
      preload="none"
      class="pointer-events-none absolute inset-0 h-full w-full bg-black object-cover opacity-0 transition-opacity duration-150 group-hover:opacity-100"
    />
    <IconPlay
      v-if="format === 'video' && cover"
      :size="28"
      class="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[rgba(245,251,255,0.95)] drop-shadow-[0_1px_8px_rgba(0,0,0,0.6)] transition-opacity duration-150 group-hover:opacity-0"
    />

    
    <slot name="chip" />
    <CardChip v-if="formatLabel" at="right" :label="formatLabel">
      <IconPlay v-if="format === 'video'" :size="13" />
      <IconImages v-else-if="multiPage" :size="13" />
      <IconImage v-else :size="13" />
    </CardChip>

    
    <div class="pointer-events-none absolute inset-x-0 bottom-0 z-[1] mb-[-1px] h-[88px] bg-gradient-to-b from-[rgba(0,0,0,0)] to-[rgba(0,0,0,0.55)] opacity-100 transition-opacity delay-150 duration-150 group-hover:delay-0 group-hover:opacity-0" :class="$slots.foot && 'h-[112px]'" />
    <div class="pointer-events-none absolute inset-x-0 bottom-0 z-10 mb-[-1px] flex flex-col gap-1 px-3 pb-3 opacity-100 transition-opacity delay-150 duration-150 group-hover:delay-0 group-hover:opacity-0">
      <div v-if="$slots.foot" class="flex items-center gap-2 text-[12px] leading-4 text-[rgba(245,251,255,0.82)] [text-shadow:0_0.5px_0.5px_rgba(0,0,0,0.35)]">
        <slot name="foot" />
      </div>
      <div class="flex items-center justify-end gap-3">
        <h3 class="min-w-0 flex-1 truncate text-[14px] font-normal leading-5 text-[#F5FBFF] [text-shadow:0_1.2px_2px_rgba(0,0,0,0.1)]" :title="heading">{{ heading }}</h3>
        <span v-if="likes" class="flex shrink-0 items-center gap-1 text-[14px] leading-[14px] tabular-nums text-[#F5FBFF] [text-shadow:0_0.5px_0.5px_rgba(0,0,0,0.2)]" :title="t('noteCard.likes')">
          <IconFlame :size="18" class="shrink-0 text-orange-400" />
          {{ likes }}
        </span>
      </div>
    </div>

    
    <div v-if="$slots.actions" class="absolute inset-x-0 bottom-0 z-20 flex h-24 translate-y-full items-end gap-2 bg-gradient-to-t from-[rgba(17,14,23,0.82)] via-[rgba(17,14,23,0.55)] to-transparent px-3 pb-3 transition-transform duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] group-hover:translate-y-0">
      <slot name="actions" />
    </div>
  </article>
</template>
