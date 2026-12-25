<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { platformLabel, settingsPanel, target } from '../data/store'
import {
  applyCloneJob,
  cloneElapsed,
  cloneJob,
  deleteCloneVersion,
  dismissCloneJob,
  formatCloneElapsed,
  retryCloneJob,
  stopCloneJob,
} from '../lib/useCloneJob'
import PhoneShell from './PhoneShell.vue'
import PlatformLogo from './PlatformLogo.vue'
import {
  Check as IconCheck,
  CheckCircle2 as IconCheckCircle2,
  ChevronLeft as IconChevronLeft,
  ChevronRight as IconChevronRight,
  ChevronUp as IconChevronUp,
  CircleAlert as IconCircleAlert,
  Eye as IconEye,
  Heart as IconHeart,
  LoaderCircle as IconLoaderCircle,
  MessageCircle as IconMessageCircle,
  MoreHorizontal as IconMoreHorizontal,
  PenLine as IconPenLine,
  RotateCw as IconRotateCw,
  Settings2 as IconSettings2,
  Star as IconStar,
  Trash2 as IconTrash2,
  X as IconX,
} from 'lucide-vue-next'

const { t } = useI18n()

const job = computed(() => cloneJob.value)
const modeLabel = computed(() => (job.value?.mode === 'recreate' ? t('cloneViral.titleRecreate') : t('cloneViral.title')))
const image = computed(() => job.value?.plan?.versions.image || null)
const film = computed(() => job.value?.plan?.versions.video || null)
const draftTitle = computed(() => image.value?.title || film.value?.title || job.value?.sourceTitle || '')
const isQuotaIssue = computed(() => job.value?.failHint?.code === 'llm_balance')

const timelineSteps = computed(() => {
  const cur = job.value
  if (!cur) return []
  const list = cur.logs.length ? [...cur.logs] : []
  const latest = (cur.progress || '').trim()
  if (latest && list[list.length - 1] !== latest) list.push(latest)
  return list.length ? list : [t('cloneViral.genRunning')]
})

// 预览弹窗状态：形态（图文/视频）、右栏页签（内容详情/爆款拆解）、手机当前页
const previewKind = ref<'image' | 'video'>('image')
const detailTab = ref<'detail' | 'structure'>('detail')
const slideIdx = ref(0)

watch(
  () => [job.value?.id, job.value?.reviewOpen, !!image.value, !!film.value],
  () => {
    previewKind.value = image.value ? 'image' : 'video'
    detailTab.value = 'detail'
    slideIdx.value = 0
  },
)

watch(previewKind, () => {
  slideIdx.value = 0
})

const isVideoView = computed(() => previewKind.value === 'video' && !!film.value)

const previewPlatform = computed(() => {
  const raw = job.value?.plan?.source?.platform || ''
  return platformLabel(raw) || '小红书'
})

const displayName = computed(() => {
  const raw = String(target?.signature || target?.brandName || '').trim()
  if (raw && !/你的品牌|示例品牌|品牌名称/.test(raw)) return raw
  return previewPlatform.value
})

interface PreviewSlide {
  kind: 'cover' | 'body'
  index: number
  title: string
  lines: string[]
}

const imageSlides = computed<PreviewSlide[]>(() => {
  const img = image.value
  if (!img) return []
  const slides: PreviewSlide[] = []
  const coverLines = (img.coverText || img.title || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  slides.push({
    kind: 'cover',
    index: 0,
    title: img.title || '',
    lines: coverLines.length ? coverLines : [img.title || draftTitle.value],
  })
  for (const para of img.body || []) {
    const clean = String(para || '').trim()
    if (!clean) continue
    slides.push({
      kind: 'body',
      index: slides.length,
      title: '',
      lines: clean.split('\n').map((s) => s.trim()).filter(Boolean),
    })
  }
  return slides
})

const totalSlides = computed(() => (
  isVideoView.value ? (film.value?.shots?.length || 0) : imageSlides.value.length
))

const currentImageSlide = computed(() => imageSlides.value[slideIdx.value] || imageSlides.value[0] || null)
const currentShot = computed(() => film.value?.shots?.[slideIdx.value] || film.value?.shots?.[0] || null)

const dotCount = computed(() => Math.min(totalSlides.value, 7))
const activeDot = computed(() => {
  if (totalSlides.value <= 7) return slideIdx.value
  return Math.min(6, Math.round((slideIdx.value / Math.max(1, totalSlides.value - 1)) * 6))
})

const shortBodyLines = computed(() => {
  const img = image.value
  if (!img) return []
  const src = (img.shortCopy || '').trim()
  if (src) return src.split('\n').map((s) => s.trim()).filter(Boolean)
  return (img.body || []).slice(0, 3).map((s) => String(s || '').trim()).filter(Boolean)
})

function stepSlide(delta: number) {
  const len = totalSlides.value
  if (len <= 1) return
  slideIdx.value = (slideIdx.value + delta + len) % len
}

function jumpSlide(idx: number) {
  if (idx >= 0 && idx < totalSlides.value) slideIdx.value = idx
}

function toggleExpand() {
  if (cloneJob.value && cloneJob.value.status === 'running') {
    cloneJob.value.expanded = !cloneJob.value.expanded
  }
}

function openModelSettings() {
  settingsPanel.value = 'engine'
  dismissCloneJob()
}

function closeReview() {
  if (!cloneJob.value) return
  if (cloneJob.value.isHistoryPreview) {
    cloneJob.value = null
  } else {
    cloneJob.value.reviewOpen = false
  }
}

function formatVersionTime(ts?: number) {
  if (!ts) return ''
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function onKey(e: KeyboardEvent) {
  if (!cloneJob.value?.reviewOpen) return
  if (e.key === 'Escape' && !cloneJob.value.saving) {
    closeReview()
  } else if (e.key === 'ArrowLeft') {
    stepSlide(-1)
  } else if (e.key === 'ArrowRight') {
    stepSlide(1)
  }
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <!-- 全局右下角后台生成悬浮胶囊（抬高在底栏上方，避免遮挡创作台主按钮） -->
  <Teleport to="body">
    <Transition name="tray-fade">
      <aside
        v-if="job && !job.reviewOpen && !job.isHistoryPreview"
        class="fixed bottom-[72px] right-6 z-40 w-[340px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line-strong bg-surface/95 shadow-neo-lg backdrop-blur-md"
        role="status"
        aria-live="polite"
      >
        <!-- 运行中：点击胶囊可展开/收起实时创作过程 -->
        <div v-if="job.status === 'running'" class="flex flex-col">
          <div v-if="job.expanded" class="border-b border-line bg-surface-2/40 px-3.5 py-3">
            <div class="mb-2.5 flex items-center justify-between text-xs text-ink-3">
              <span class="font-medium text-ink-2">{{ t('cloneViral.processTitle') }}</span>
              <span class="tabular-nums">{{ formatCloneElapsed(cloneElapsed) }}</span>
            </div>
            <ol class="max-h-[210px] space-y-2 overflow-y-auto pr-1 text-xs">
              <li
                v-for="(stepText, idx) in timelineSteps"
                :key="idx"
                class="flex items-start gap-2 leading-5"
              >
                <IconLoaderCircle
                  v-if="idx === timelineSteps.length - 1"
                  :size="13"
                  class="mt-1 shrink-0 animate-spin text-accent"
                />
                <IconCheck
                  v-else
                  :size="13"
                  class="mt-1 shrink-0 text-emerald-500"
                />
                <span
                  class="min-w-0 flex-1 break-words"
                  :class="idx === timelineSteps.length - 1 ? 'font-medium text-ink' : 'text-ink-3'"
                >
                  {{ stepText }}
                </span>
              </li>
            </ol>
            <div class="mt-3 flex items-center justify-end border-t border-line/60 pt-2">
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-ink-3 transition-colors hover:bg-red-500/10 hover:text-red-500"
                @click.stop="stopCloneJob"
              >
                {{ t('cloneViral.stopGen') }}
              </button>
            </div>
          </div>

          <button
            type="button"
            class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-surface-2/60"
            :aria-expanded="job.expanded"
            :title="job.expanded ? t('cloneViral.collapseProcess') : t('cloneViral.expandProcess')"
            @click="toggleExpand"
          >
            <IconLoaderCircle :size="15" class="shrink-0 animate-spin text-accent" />
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm font-medium text-ink">
                {{ modeLabel }}<template v-if="job.sourceTitle"> · {{ job.sourceTitle }}</template>
              </div>
              <div class="mt-0.5 truncate text-xs text-ink-3">
                {{ job.progress || t('cloneViral.genRunning') }}
              </div>
            </div>
            <span class="shrink-0 text-xs tabular-nums text-ink-3">{{ formatCloneElapsed(cloneElapsed) }}</span>
            <IconChevronUp
              :size="15"
              class="shrink-0 text-ink-3 transition-transform duration-150"
              :class="job.expanded && 'rotate-180'"
            />
          </button>
        </div>

        <!-- 已完成 -->
        <div v-else-if="job.status === 'ready'" class="flex flex-col gap-2.5 p-3.5">
          <div class="flex items-start gap-2.5">
            <IconCheckCircle2 :size="18" class="mt-0.5 shrink-0 text-emerald-500" />
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              @click="job.reviewOpen = true"
            >
              <div class="truncate text-sm font-medium text-ink hover:text-accent">{{ draftTitle || t('cloneViral.doneTitle') }}</div>
              <div class="mt-0.5 text-xs text-ink-3 tabular-nums">
                {{ t('cloneViral.doneMeta', { mode: modeLabel, time: formatCloneElapsed(cloneElapsed) }) }}
              </div>
            </button>
            <button
              type="button"
              class="btn-ghost shrink-0 !p-1"
              :aria-label="t('common.close')"
              :title="t('common.close')"
              @click="dismissCloneJob"
            >
              <IconX :size="13" />
            </button>
          </div>
          <div class="flex items-center justify-end gap-2">
            <button
              type="button"
              class="btn !px-2.5 !py-1 text-xs"
              :disabled="job.saving"
              @click="job.reviewOpen = true"
            >
              <IconEye :size="13" class="shrink-0" />
              <span>{{ t('cloneViral.previewResult') }}</span>
            </button>
            <button
              type="button"
              class="btn btn-primary !px-3 !py-1 text-xs"
              :disabled="job.saving"
              @click="applyCloneJob"
            >
              <IconLoaderCircle v-if="job.saving" :size="13" class="animate-spin shrink-0" />
              <IconPenLine v-else :size="13" class="shrink-0" />
              <span>
                {{
                  job.mode === 'recreate'
                    ? (job.saving ? t('cloneViral.applying') : t('cloneViral.applyToWork'))
                    : (job.saving ? t('cloneViral.toStudio') : t('cloneViral.toStudioShort'))
                }}
              </span>
            </button>
          </div>
        </div>

        <!-- 失败 -->
        <div v-else-if="job.status === 'failed'" class="flex flex-col gap-2.5 p-3.5">
          <div class="flex items-start gap-2.5">
            <IconCircleAlert :size="18" class="mt-0.5 shrink-0 text-red-500" />
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium text-ink">{{ job.failHint?.note || t('cloneViral.toastGenFail') }}</div>
              <p v-if="job.failHint?.action" class="mt-0.5 text-xs leading-5 text-ink-3">{{ job.failHint.action }}</p>
            </div>
            <button
              type="button"
              class="btn-ghost shrink-0 !p-1"
              :aria-label="t('common.close')"
              :title="t('common.close')"
              @click="dismissCloneJob"
            >
              <IconX :size="13" />
            </button>
          </div>
          <div class="flex items-center justify-end gap-2">
            <button
              v-if="isQuotaIssue"
              type="button"
              class="btn btn-primary !px-3 !py-1 text-xs"
              @click="openModelSettings"
            >
              <IconSettings2 :size="13" class="shrink-0" />
              <span>{{ t('cloneViral.openModelSettings') }}</span>
            </button>
            <button
              v-else-if="job.payload"
              type="button"
              class="btn btn-primary !px-3 !py-1 text-xs"
              @click="retryCloneJob"
            >
              <IconRotateCw :size="13" class="shrink-0" />
              <span>{{ t('cloneViral.regen') }}</span>
            </button>
          </div>
        </div>
      </aside>
    </Transition>

    <!-- 生成结果真机预览弹窗（与发布预览统一风格：左真机 + 右内容/拆解） -->
    <div v-if="job && job.reviewOpen && job.plan" v-dialog="t('cloneViral.resultTitle')" class="modal">
      <div class="absolute inset-0 bg-black/45" @click="!job.saving && closeReview()" />
      <div class="card modal-card relative z-10 max-w-5xl">
        <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-6 py-3.5">
          <div class="flex min-w-0 items-center gap-2 text-sm font-medium text-ink">
            <IconCheckCircle2 :size="18" class="shrink-0 text-emerald-500" />
            <span class="truncate">{{ modeLabel }} · {{ t('cloneViral.resultTitle') }}</span>
          </div>
          <div class="flex items-center gap-2">
            <div v-if="image && film" class="flex items-center gap-1">
              <button
                type="button"
                class="seg !px-2.5 !py-1 text-xs"
                :class="previewKind === 'image' && 'is-selected'"
                @click="previewKind = 'image'"
              >
                {{ t('cloneViral.formImage') }}
              </button>
              <button
                type="button"
                class="seg !px-2.5 !py-1 text-xs"
                :class="previewKind === 'video' && 'is-selected'"
                @click="previewKind = 'video'"
              >
                {{ t('cloneViral.formVideo') }}
              </button>
            </div>
            <button
              type="button"
              class="btn-ghost shrink-0 !p-1.5"
              :disabled="job.saving"
              :title="t('cloneViral.closeEsc')"
              :aria-label="t('cloneViral.closeEsc')"
              @click="closeReview"
            >
              <IconX :size="15" />
            </button>
          </div>
        </div>

        <div class="modal-body px-6 py-5">
          <div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-[296px_minmax(0,1fr)]">
            <!-- 左侧：最新版 iPhone 真机预览 -->
            <div class="flex justify-center lg:sticky lg:top-0">
              <PhoneShell :width="284" :status-tone="isVideoView ? 'light' : 'auto'">
                <!-- 视频真机预览 -->
                <template v-if="isVideoView && film">
                  <div class="flex shrink-0 items-center gap-1.5 bg-[#000] px-2.5 py-1.5 text-[#f2f2f5]">
                    <IconChevronLeft :size="15" class="shrink-0 opacity-80" />
                    <PlatformLogo :platform="previewPlatform" :size="16" class="shrink-0 rounded-full" />
                    <span class="min-w-0 flex-1 truncate text-[12px] font-medium">{{ displayName }}</span>
                    <span class="shrink-0 rounded-full border border-white/20 px-2 py-0.5 text-[10px] font-medium text-white/90">
                      {{ t('platformPreview.follow') }}
                    </span>
                    <IconMoreHorizontal :size="13" class="shrink-0 opacity-75" />
                  </div>

                  <div class="group relative flex min-h-0 flex-1 flex-col justify-between bg-gradient-to-b from-[#171822] via-[#101118] to-[#08080c] p-3.5 text-[#f2f2f5]">
                    <div class="flex items-center justify-between text-[10px] tabular-nums text-white/60">
                      <span v-if="currentShot">{{ currentShot.sec }}s</span>
                      <span v-if="totalSlides > 1" class="rounded-full bg-white/10 px-1.5 py-0.5 text-white/85">
                        {{ slideIdx + 1 }}/{{ totalSlides }}
                      </span>
                    </div>

                    <div class="my-auto space-y-3 px-2 text-center">
                      <p v-if="currentShot?.visual" class="text-[11px] leading-[17px] text-white/65">
                        {{ currentShot.visual }}
                      </p>
                      <p
                        v-if="currentShot?.subtitle || currentShot?.voice"
                        class="rounded-lg bg-black/55 px-2.5 py-2 text-[12.5px] font-medium leading-[19px] text-white"
                      >
                        {{ currentShot.subtitle || currentShot.voice }}
                      </p>
                    </div>

                    <template v-if="totalSlides > 1">
                      <button
                        type="button"
                        class="absolute left-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white opacity-0 transition-opacity hover:bg-white/25 group-hover:opacity-100"
                        :aria-label="t('platformPreview.prevImage')"
                        @click="stepSlide(-1)"
                      >
                        <IconChevronLeft :size="13" />
                      </button>
                      <button
                        type="button"
                        class="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white opacity-0 transition-opacity hover:bg-white/25 group-hover:opacity-100"
                        :aria-label="t('platformPreview.nextImage')"
                        @click="stepSlide(1)"
                      >
                        <IconChevronRight :size="13" />
                      </button>
                    </template>

                    <div class="pt-2">
                      <p class="text-[12.5px] font-semibold leading-[18px] text-[#f2f2f5]">{{ film.title }}</p>
                    </div>
                  </div>

                  <div class="flex shrink-0 items-center gap-2.5 border-t border-white/10 bg-[#000] px-2.5 py-1.5 text-[#9a9aa6]">
                    <span class="min-w-0 flex-1 truncate rounded-full bg-white/10 px-2.5 py-1 text-[10.5px]">
                      {{ t('platformPreview.commentPlaceholder') }}
                    </span>
                    <IconHeart :size="13" class="shrink-0" />
                    <IconStar :size="13" class="shrink-0" />
                    <IconMessageCircle :size="13" class="shrink-0" />
                  </div>
                </template>

                <!-- 图文真机预览 -->
                <template v-else-if="image">
                  <div class="flex shrink-0 items-center gap-1.5 border-b border-line/60 bg-surface px-2.5 py-1.5">
                    <IconChevronLeft :size="15" class="shrink-0 text-ink-2" />
                    <PlatformLogo :platform="previewPlatform" :size="16" class="shrink-0 rounded-full" />
                    <span class="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">{{ displayName }}</span>
                    <span class="shrink-0 rounded-full border border-line-strong px-2 py-0.5 text-[10px] font-medium text-ink-2">
                      {{ t('platformPreview.follow') }}
                    </span>
                    <IconMoreHorizontal :size="13" class="shrink-0 text-ink-3" />
                  </div>

                  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface">
                    <!-- 3:4 仿真图文卡片区（支持左右翻页） -->
                    <div class="group relative aspect-[3/4] shrink-0 overflow-hidden bg-surface-2">
                      <!-- 封面页排版 -->
                      <div
                        v-if="currentImageSlide?.kind === 'cover'"
                        class="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[#f8f6f1] via-[#f3efe6] to-[#e9e3d5] p-4 text-[#1c1b18]"
                      >
                        <div class="flex items-center justify-between text-[9.5px] font-medium tracking-wide text-[#7c7465]">
                          <span>{{ displayName }}</span>
                          <span class="tabular-nums">01</span>
                        </div>
                        <div class="my-auto space-y-2">
                          <p
                            v-for="(line, li) in currentImageSlide.lines"
                            :key="li"
                            :class="li === 0 ? 'text-[17px] font-bold leading-[24px] tracking-[-0.01em] text-[#171614]' : 'text-[13px] font-medium leading-[19px] text-[#4e4940]'"
                          >
                            {{ line }}
                          </p>
                        </div>
                        <div class="h-[2px] w-8 rounded-full bg-[#1c1b18]/25" />
                      </div>

                      <!-- 正文卡片页排版 -->
                      <div
                        v-else-if="currentImageSlide"
                        class="flex h-full w-full flex-col justify-between bg-[#faf8f4] p-4 text-[#23211d]"
                      >
                        <div class="flex items-center justify-between text-[9.5px] font-medium text-[#8a8274]">
                          <span class="truncate pr-2">{{ image.title }}</span>
                          <span class="shrink-0 tabular-nums">{{ String(slideIdx + 1).padStart(2, '0') }}</span>
                        </div>
                        <div class="my-auto space-y-2 overflow-y-auto py-1">
                          <p
                            v-for="(line, li) in currentImageSlide.lines"
                            :key="li"
                            class="text-[12px] leading-[19px] text-[#2c2924]"
                          >
                            {{ line }}
                          </p>
                        </div>
                        <div class="text-[9px] text-[#9b9384]">{{ displayName }}</div>
                      </div>

                      <span
                        v-if="totalSlides > 1"
                        class="pointer-events-none absolute right-2 top-2 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white tabular-nums backdrop-blur-xs"
                      >
                        {{ slideIdx + 1 }}/{{ totalSlides }}
                      </span>

                      <template v-if="totalSlides > 1">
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
                    <div v-if="totalSlides > 1" class="flex shrink-0 items-center justify-center gap-1 py-1.5">
                      <span
                        v-for="i in dotCount"
                        :key="i"
                        class="h-1 rounded-full transition-all"
                        :class="(i - 1) === activeDot ? 'w-2.5 bg-accent' : 'w-1 bg-ink/20'"
                      />
                    </div>

                    <!-- 标题、正文与话题 -->
                    <div class="flex flex-col gap-1.5 px-3 pb-3 pt-1">
                      <p class="text-[13.5px] font-semibold leading-[19px] text-ink">{{ image.title }}</p>
                      <p v-for="(line, i) in shortBodyLines" :key="i" class="text-[11.5px] leading-[17.5px] text-ink-2">
                        {{ line }}
                      </p>
                      <p v-if="image.tags?.length" class="flex flex-wrap gap-x-1.5 text-[11.5px] font-medium leading-4 text-accent">
                        <span v-for="tag in image.tags.slice(0, 6)" :key="tag">{{ tag }}</span>
                      </p>
                      <div v-if="image.firstComment" class="mt-1 rounded-lg bg-surface-2 px-2 py-1.5 text-[10.5px] leading-4 text-ink-2">
                        <span class="font-medium text-ink">{{ t('cloneViral.firstCommentLabel') }}：</span>{{ image.firstComment }}
                      </div>
                    </div>
                  </div>

                  <div class="flex shrink-0 items-center gap-2.5 border-t border-line bg-surface px-2.5 py-1.5 text-ink-3">
                    <span class="min-w-0 flex-1 truncate rounded-full bg-surface-2 px-2.5 py-1 text-[10.5px]">
                      {{ t('platformPreview.commentPlaceholder') }}
                    </span>
                    <IconHeart :size="13" class="shrink-0" />
                    <IconStar :size="13" class="shrink-0" />
                    <IconMessageCircle :size="13" class="shrink-0" />
                  </div>
                </template>
              </PhoneShell>
            </div>

            <!-- 右侧：内容详情 / 爆款拆解 分段切换 -->
            <div class="min-w-0 space-y-4">
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="seg !px-3 !py-1 text-xs"
                  :class="detailTab === 'detail' && 'is-selected'"
                  @click="detailTab = 'detail'"
                >
                  {{ t('cloneViral.tabDetail') }}
                </button>
                <button
                  type="button"
                  class="seg !px-3 !py-1 text-xs"
                  :class="detailTab === 'structure' && 'is-selected'"
                  @click="detailTab = 'structure'"
                >
                  {{ t('cloneViral.tabStructure') }}
                </button>
              </div>

              <!-- 页签一：内容详情（点击段落可联动左侧真机翻页） -->
              <div v-if="detailTab === 'detail'" class="space-y-3">
                <p v-if="job.plan.mapping.angle" class="rounded-lg bg-surface-2 px-3.5 py-2.5 text-xs leading-5 text-ink-2">
                  {{ t('cloneViral.anglePrefix', { text: job.plan.mapping.angle }) }}
                </p>

                <template v-if="!isVideoView && image">
                  <button
                    type="button"
                    class="w-full rounded-lg border p-3.5 text-left transition-colors"
                    :class="slideIdx === 0 ? 'border-accent/60 bg-accent/5' : 'border-line hover:bg-surface-2/60'"
                    @click="jumpSlide(0)"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-sm font-medium text-ink">{{ image.title }}</span>
                      <span class="shrink-0 text-[11px] tabular-nums text-ink-3">{{ t('cloneViral.coverLabel') }} · 01</span>
                    </div>
                    <div v-if="image.coverText" class="mt-1 whitespace-pre-line text-xs leading-5 text-ink-2">
                      {{ image.coverText }}
                    </div>
                  </button>

                  <div class="space-y-2">
                    <button
                      v-for="(para, i) in image.body"
                      :key="i"
                      type="button"
                      class="flex w-full items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors"
                      :class="slideIdx === i + 1 ? 'border-accent/60 bg-accent/5' : 'border-line/70 hover:bg-surface-2/60'"
                      @click="jumpSlide(i + 1)"
                    >
                      <span class="mt-0.5 shrink-0 text-[11px] font-medium tabular-nums text-ink-3">
                        {{ String(i + 2).padStart(2, '0') }}
                      </span>
                      <span class="min-w-0 flex-1 whitespace-pre-wrap text-sm leading-6 text-ink-2">{{ para }}</span>
                    </button>
                  </div>

                  <div v-if="image.cta" class="rounded-lg bg-surface-2 px-3.5 py-2.5 text-sm leading-6 text-ink-2">
                    <span class="mr-1.5 text-xs font-medium text-ink-3">{{ t('cloneViral.ctaLabel') }}</span>
                    {{ image.cta }}
                  </div>

                  <p v-if="image.tags?.length" class="flex flex-wrap gap-1.5 text-xs font-medium text-accent">
                    <span v-for="tag in image.tags" :key="tag">{{ tag }}</span>
                  </p>
                </template>

                <template v-else-if="film">
                  <ol class="space-y-1.5">
                    <li v-for="(s, i) in film.shots" :key="i">
                      <button
                        type="button"
                        class="flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-sm leading-6 transition-colors"
                        :class="slideIdx === i ? 'border-accent/60 bg-accent/5' : 'border-line/70 hover:bg-surface-2/60'"
                        @click="jumpSlide(i)"
                      >
                        <span class="w-10 shrink-0 tabular-nums text-ink-3">{{ s.sec }}s</span>
                        <span class="min-w-0 flex-1 text-ink-2">{{ s.voice || s.visual }}</span>
                      </button>
                    </li>
                  </ol>
                  <p v-if="film.outro" class="rounded-lg bg-surface-2 px-3.5 py-2.5 text-sm leading-6 text-ink-2">
                    {{ film.outro }}
                  </p>
                </template>

                <p
                  v-if="job.plan.gates.needFacts.length"
                  class="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-5 text-amber-300"
                >
                  <IconCircleAlert :size="15" class="mt-0.5 shrink-0" />
                  <span class="min-w-0">{{ t('cloneViral.needFacts', { facts: job.plan.gates.needFacts.join('；') }) }}</span>
                </p>
              </div>

              <!-- 页签二：爆款拆解 -->
              <div v-else class="space-y-3">
                <dl class="grid grid-cols-[4rem_1fr] gap-x-3 gap-y-2 rounded-lg bg-surface-2/60 p-3.5 text-sm">
                  <dt class="text-ink-3">{{ t('cloneViral.structureHook') }}</dt>
                  <dd class="leading-6 text-ink">{{ job.plan.structure.hook || '—' }}</dd>
                  <dt class="text-ink-3">{{ t('cloneViral.structureAudience') }}</dt>
                  <dd class="leading-6 text-ink-2">{{ job.plan.structure.audience || '—' }}</dd>
                  <dt class="text-ink-3">{{ t('cloneViral.structurePain') }}</dt>
                  <dd class="leading-6 text-ink-2">{{ job.plan.structure.pain || '—' }}</dd>
                  <dt class="text-ink-3">{{ t('cloneViral.structureCta') }}</dt>
                  <dd class="leading-6 text-ink-2">{{ job.plan.structure.cta || '—' }}</dd>
                </dl>

                <ol class="space-y-2 text-sm">
                  <li v-for="(b, i) in job.plan.structure.beats" :key="i" class="rounded-lg border border-line/70 p-3 leading-6">
                    <span class="font-medium text-ink">{{ i + 1 }}. {{ b.role }}</span>
                    <div class="text-ink-2">{{ b.move }}</div>
                    <div class="text-xs text-ink-3">{{ b.why }}</div>
                  </li>
                </ol>

                <p v-if="job.plan.mapping.avoid" class="rounded-lg border border-line px-3.5 py-2.5 text-xs leading-5 text-ink-3">
                  {{ t('cloneViral.avoidPrefix', { text: job.plan.mapping.avoid }) }}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-2 border-t border-line px-6 py-3">
          <button
            v-if="job.isHistoryPreview && job.historyVersionId && job.recreateTopicKey"
            type="button"
            class="btn !px-3 !py-1.5 !text-red-500"
            :disabled="job.saving"
            @click="deleteCloneVersion(job.recreateTopicKey, job.historyVersionId)"
          >
            <IconTrash2 :size="15" />
            <span>{{ t('cloneViral.historyDelete') }}</span>
          </button>
          <button
            v-else-if="job.payload"
            type="button"
            class="btn !px-3 !py-1.5"
            :disabled="job.saving"
            @click="retryCloneJob"
          >
            <IconRotateCw :size="15" />
            <span>{{ t('cloneViral.another') }}</span>
          </button>
          <span v-if="job.isHistoryPreview && job.historyCreatedAt" class="text-xs tabular-nums text-ink-3">
            {{ formatVersionTime(job.historyCreatedAt) }}
          </span>
          <span class="flex-1" />
          <button
            type="button"
            class="btn !px-3.5 !py-1.5"
            :disabled="job.saving"
            @click="job.isHistoryPreview ? closeReview() : dismissCloneJob()"
          >
            {{ job.isHistoryPreview ? t('common.close') : t('cloneViral.discard') }}
          </button>
          <button
            type="button"
            class="btn btn-primary !px-4 !py-1.5"
            :disabled="job.saving"
            @click="applyCloneJob"
          >
            <IconLoaderCircle v-if="job.saving" :size="15" class="animate-spin" />
            <IconPenLine v-else :size="15" />
            <span>
              {{
                job.mode === 'recreate'
                  ? (job.saving ? t('cloneViral.applying') : t('cloneViral.applyToWork'))
                  : (job.saving ? t('cloneViral.toStudio') : t('cloneViral.toStudioShort'))
              }}
            </span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.tray-fade-enter-active,
.tray-fade-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.tray-fade-enter-from,
.tray-fade-leave-to {
  opacity: 0;
  transform: translateY(10px);
}
</style>
