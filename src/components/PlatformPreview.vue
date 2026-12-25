<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Article } from '../data/store'
import { accountLabel, target } from '../data/store'
import { formOf } from '../lib/platformForm'
import PhoneShell from './PhoneShell.vue'
import PlatformLogo from './PlatformLogo.vue'
import {
  ChevronLeft as IconChevronLeft,
  ChevronRight as IconChevronRight,
  Heart as IconHeart,
  MessageCircle as IconMessageCircle,
  MoreHorizontal as IconMoreHorizontal,
  Star as IconStar,
} from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const props = defineProps<{ article: Article; platform: string; account?: string; format?: string }>()

const form = computed(() => formOf(props.platform, props.account))
const isFilm = computed(() => props.format === 'video')
const card = computed(() => props.article.card)
const pages = computed(() => card.value?.urls ?? [])
const videoUrl = computed(() => card.value?.videoUrl || '')
const videoPoster = computed(() => card.value?.videoCover || undefined)
const tabs = computed(() => (isFilm.value ? [t('platformPreview.videoTab')] : form.value.preview.tabs))
const tab = ref('')
const cur = computed(() => tab.value || tabs.value[0] || '')
const isCoverTab = computed(() => tabs.value.length > 1 && cur.value.startsWith('封面'))

const slideIdx = ref(0)
watch(() => [props.article.file, props.platform, pages.value.length], () => {
  slideIdx.value = 0
})
const currentImage = computed(() => pages.value[slideIdx.value] || pages.value[0] || '')
function stepSlide(delta: number) {
  if (pages.value.length <= 1) return
  slideIdx.value = (slideIdx.value + delta + pages.value.length) % pages.value.length
}

const displayName = computed(() => {
  const raw = String(target?.signature || target?.brandName || '').trim()
  if (raw && !/你的品牌|示例品牌|品牌名称/.test(raw)) return raw
  const full = props.account ? accountLabel(props.account) : ''
  // 去掉与平台名重复的前缀（如「视频号·醒醒老己」只保留「醒醒老己」）
  const prefix = `${props.platform}·`
  if (full.startsWith(prefix)) return full.slice(prefix.length) || full
  return full || props.platform
})

const bodyLines = computed(() => (props.article.copy || '').split('\n').map((s) => s.trim()).filter(Boolean))
const tagList = computed(() => (props.article.tags || '').split(/\s+/).filter(Boolean))
const hasMedia = computed(() => (isFilm.value ? !!videoUrl.value : !!(pages.value.length || videoUrl.value)))
const dotCount = computed(() => Math.min(pages.value.length, 7))
const activeDot = computed(() => {
  if (pages.value.length <= 7) return slideIdx.value
  return Math.min(6, Math.round((slideIdx.value / Math.max(1, pages.value.length - 1)) * 6))
})
</script>

<template>
  <div class="flex min-w-0 flex-col gap-2">
    <div v-if="tabs.length > 1" class="flex items-center gap-1">
      <button v-for="item in tabs" :key="item" class="seg !px-2.5 !py-1" :class="cur === item ? 'is-selected' : ''" @click="tab = item">
        {{ item }}
      </button>
    </div>
    <p v-else class="text-sm font-medium text-ink-2">{{ tabs[0] }}</p>

    <PhoneShell v-if="form.preview.shell === 'phone'" :status-tone="isFilm ? 'light' : 'auto'" class="mx-auto">
      <div v-if="!hasMedia" class="flex flex-1 items-center justify-center px-4 text-center">
        <p class="text-[12px] leading-5" :class="isFilm ? 'text-[#7c7c88]' : 'text-ink-3'">
          {{ isFilm ? t('platformPreview.noFilm') : t('platformPreview.noImage') }}
        </p>
      </div>

      <template v-else-if="isFilm">
        <div class="flex shrink-0 items-center gap-1.5 bg-[#000] px-2.5 py-1.5 text-[#f2f2f5]">
          <IconChevronLeft :size="15" class="shrink-0 opacity-80" />
          <PlatformLogo :platform="platform" :size="16" class="shrink-0 rounded-full" />
          <span class="min-w-0 flex-1 truncate text-[12px] font-medium">{{ displayName }}</span>
          <span class="shrink-0 rounded-full border border-white/20 px-2 py-0.5 text-[10px] font-medium text-white/90">{{ t('platformPreview.follow') }}</span>
          <IconMoreHorizontal :size="13" class="shrink-0 opacity-75" />
        </div>
        <div class="relative flex min-h-0 flex-1 flex-col justify-center bg-[#000]">
          <video :src="videoUrl" :poster="videoPoster" controls playsinline class="block w-full shrink-0" />
          <div class="absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-3 pb-2 pt-6">
            <p class="text-[12.5px] font-semibold leading-[18px] text-[#f2f2f5]">{{ article.title }}</p>
            <p v-if="tagList.length" class="flex flex-wrap gap-x-1.5 text-[11px] leading-4 text-[#a79ff2]">
              <span v-for="tag in tagList.slice(0, 6)" :key="tag">{{ tag }}</span>
            </p>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2.5 border-t border-white/10 bg-[#000] px-2.5 py-1.5 text-[#9a9aa6]">
          <span class="min-w-0 flex-1 truncate rounded-full bg-white/10 px-2.5 py-1 text-[10.5px]">{{ t('platformPreview.commentPlaceholder') }}</span>
          <IconHeart :size="13" class="shrink-0" />
          <IconStar :size="13" class="shrink-0" />
          <IconMessageCircle :size="13" class="shrink-0" />
        </div>
      </template>

      <template v-else>
        <!-- 真实移动端 App 顶部导航栏 -->
        <div class="flex shrink-0 items-center gap-1.5 border-b border-line/60 bg-surface px-2.5 py-1.5">
          <IconChevronLeft :size="15" class="shrink-0 text-ink-2" />
          <PlatformLogo :platform="platform" :size="16" class="shrink-0 rounded-full" />
          <span class="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">{{ displayName }}</span>
          <span class="shrink-0 rounded-full border border-line-strong px-2 py-0.5 text-[10px] font-medium text-ink-2">{{ t('platformPreview.follow') }}</span>
          <IconMoreHorizontal :size="13" class="shrink-0 text-ink-3" />
        </div>

        <div class="flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface">
          <video v-if="videoUrl" :src="videoUrl" :poster="videoPoster" controls class="block w-full shrink-0 bg-[#000]" />
          <template v-else>
            <!-- 支持翻页的真机图集区 -->
            <div class="group relative shrink-0 bg-surface-2">
              <img :src="currentImage" class="block w-full shrink-0" alt="" />
              <span
                v-if="pages.length > 1"
                class="pointer-events-none absolute right-2 top-2 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white tabular-nums backdrop-blur-xs"
              >
                {{ slideIdx + 1 }}/{{ pages.length }}
              </span>
              <template v-if="pages.length > 1">
                <button
                  type="button"
                  class="absolute left-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity hover:bg-black/65 group-hover:opacity-100"
                  :aria-label="t('platformPreview.prevImage')"
                  @click="stepSlide(-1)"
                >
                  <IconChevronLeft :size="13" />
                </button>
                <button
                  type="button"
                  class="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity hover:bg-black/65 group-hover:opacity-100"
                  :aria-label="t('platformPreview.nextImage')"
                  @click="stepSlide(1)"
                >
                  <IconChevronRight :size="13" />
                </button>
              </template>
            </div>

            <!-- 轮播指示点 -->
            <div v-if="pages.length > 1" class="flex shrink-0 items-center justify-center gap-1 py-1.5">
              <span
                v-for="i in dotCount"
                :key="i"
                class="h-1 rounded-full transition-all"
                :class="(i - 1) === activeDot ? 'w-2.5 bg-accent' : 'w-1 bg-ink/20'"
              />
            </div>

            <div v-if="!isCoverTab && bodyLines.length" class="flex flex-col gap-1.5 px-3 pb-3 pt-1">
              <p class="text-[13.5px] font-semibold leading-[19px] text-ink">{{ article.title }}</p>
              <p v-for="(line, i) in bodyLines.slice(0, 6)" :key="i" class="text-[11.5px] leading-[17.5px] text-ink-2">{{ line }}</p>
              <p v-if="bodyLines.length > 6" class="text-[11px] leading-4 text-ink-3">{{ t('platformPreview.fullText', { n: bodyLines.length }) }}</p>
              <p v-if="tagList.length" class="flex flex-wrap gap-x-1.5 text-[11.5px] font-medium leading-4 text-accent">
                <span v-for="tag in tagList.slice(0, 6)" :key="tag">{{ tag }}</span>
              </p>
            </div>
          </template>
        </div>

        <div class="flex shrink-0 items-center gap-2.5 border-t border-line bg-surface px-2.5 py-1.5 text-ink-3">
          <span class="min-w-0 flex-1 truncate rounded-full bg-surface-2 px-2.5 py-1 text-[10.5px]">{{ t('platformPreview.commentPlaceholder') }}</span>
          <IconHeart :size="13" class="shrink-0" />
          <IconStar :size="13" class="shrink-0" />
          <IconMessageCircle :size="13" class="shrink-0" />
        </div>
      </template>
    </PhoneShell>

    <div v-else class="overflow-hidden rounded-xl border border-line bg-surface shadow-neo">
      <div class="flex flex-col gap-2 p-3">
        <p class="text-[15px] font-semibold leading-6">{{ article.title }}</p>
        <p v-if="displayName" class="text-[12px] text-ink-3">{{ displayName }}</p>
        <video v-if="videoUrl && isFilm" :src="videoUrl" :poster="videoPoster" controls class="block max-h-[420px] w-full rounded-lg bg-[#101014] object-contain" />
        <img v-else-if="currentImage && hasMedia" :src="currentImage" class="w-full rounded-lg" alt="" />
        <p v-for="(line, i) in bodyLines.slice(0, 4)" :key="i" class="text-[13px] leading-6 text-ink-2">{{ line }}</p>
        <p v-if="bodyLines.length > 4" class="text-[12px] text-ink-3">{{ t('platformPreview.total', { n: bodyLines.length }) }}</p>
      </div>
    </div>
  </div>
</template>
