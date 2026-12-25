<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import DetailModal from './DetailModal.vue'
import PhoneShell from './PhoneShell.vue'
import PlatformLogo from './PlatformLogo.vue'
import type { TopicVersion } from '../data/store'
import { accountLabel } from '../data/store'
import {
  Check as IconCheck,
  ChevronLeft as IconChevronLeft,
  ChevronRight as IconChevronRight,
  Heart as IconHeart,
  Image as IconImage,
  Link2 as IconLink2,
  LoaderCircle as IconLoaderCircle,
  MessageCircle as IconMessageCircle,
  MoreHorizontal as IconMoreHorizontal,
  Music as IconMusic,
  Star as IconStar,
} from 'lucide-vue-next'
import { copyToClipboard } from '../utils/clipboard'

const { t } = useI18n()
const props = defineProps<{ versions: TopicVersion[]; initial: string }>()
const emit = defineEmits<{ close: [] }>()

interface Preview {
  platform: string
  account: string
  title: string
  titleChars: number
  titleLimit: number
  titlePushed: boolean
  body: string
  bodyChars: number
  tags: string[]
  tagsPushed: boolean
  images: { url: string; exists: boolean }[]
  music: { title: string; author: string } | null
  weapp: string
  warnings: string[]
}
interface Failure { error: string }

const current = ref(props.initial)
const shots = ref<Record<string, Preview | Failure>>({})
const busy = ref(false)
const slideIdx = ref(0)

const versionOf = (account: string) => props.versions.find((v) => v.account === account) || null
const data = computed(() => shots.value[current.value] || null)
const preview = computed(() => (data.value && !('error' in data.value) ? data.value : null))
const failure = computed(() => (data.value && 'error' in data.value ? data.value.error : ''))

watch(current, () => {
  slideIdx.value = 0
})

const currentImg = computed(() => {
  const imgs = preview.value?.images || []
  return imgs[slideIdx.value] || imgs[0] || null
})

function stepSlide(delta: number) {
  const len = preview.value?.images.length || 0
  if (len <= 1) return
  slideIdx.value = (slideIdx.value + delta + len) % len
}

const dotCount = computed(() => Math.min(preview.value?.images.length || 0, 7))
const activeDot = computed(() => {
  const len = preview.value?.images.length || 0
  if (len <= 7) return slideIdx.value
  return Math.min(6, Math.round((slideIdx.value / Math.max(1, len - 1)) * 6))
})

const displayName = computed(() => {
  if (!preview.value) return ''
  const full = accountLabel(preview.value.account)
  const prefix = `${preview.value.platform}·`
  if (full.startsWith(prefix)) return full.slice(prefix.length) || full
  return full || preview.value.account
})

async function load(account: string) {
  if (shots.value[account]) return
  const v = versionOf(account)
  if (!v?.item) {
    shots.value[account] = { error: t('publish.preview.noContent') }
    return
  }
  busy.value = true
  try {
    const r = await fetch('/__preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rel: `content/${v.item.article.file}`, account }),
    })
    const o = await r.json()
    shots.value[account] = o.ok ? o.preview : { error: o.error || t('publish.preview.errGenerate') }
  } catch {
    shots.value[account] = { error: t('publish.preview.errRetry') }
  } finally {
    busy.value = false
  }
}

function pick(account: string) {
  current.value = account
  load(account)
}

const landingRow = computed(() => {
  const p = preview.value
  const l = versionOf(current.value)?.item?.article.landing
  if (!p || !l) return null
  const v = l.byPlatform?.[p.platform]
  return { url: v?.url || l.primary || '', note: v?.placement || '', utm: !!v?.url }
})

const copied = ref(false)
async function copyLanding() {
  const url = landingRow.value?.url
  if (!url) return
  try {
    await copyToClipboard(url)
    copied.value = true
    setTimeout(() => (copied.value = false), 1500)
  } catch {
    // 静默忽略剪贴板权限错误
  }
}

onMounted(() => load(current.value))
</script>

<template>
  <DetailModal @close="emit('close')">
    <template #title>{{ t('publish.preview.title') }}</template>

    <div class="grid min-h-[600px] grid-cols-1 gap-5 md:grid-cols-[152px_minmax(0,1fr)]">
      <!-- 左侧平台切换栏 -->
      <ul class="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
        <li v-for="v in versions" :key="v.account" class="shrink-0 md:shrink">
          <button
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors"
            :class="v.account === current ? 'bg-surface-2 text-ink ring-1 ring-line-strong' : 'text-ink-2 hover:bg-surface-2/60 hover:text-ink'"
            :disabled="!v.item"
            :title="v.item ? t('publish.preview.accountTip', { account: v.account }) : t('publish.preview.noContent')"
            @click="pick(v.account)"
          >
            <PlatformLogo :platform="v.platform" :size="18" />
            <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ v.platform }}</span>
            <span v-if="!v.item" class="shrink-0 text-xs text-ink-3">{{ t('publish.preview.notCreated') }}</span>
          </button>
        </li>
      </ul>

      <!-- 右侧：真机预览 + 发布参数核对 -->
      <div class="min-w-0">
        <div v-if="busy && !data" class="flex items-center gap-2 py-12 text-sm font-medium text-ink-2">
          <IconLoaderCircle :size="15" class="animate-spin shrink-0" /> {{ t('publish.preview.loading') }}
        </div>
        <div v-else-if="failure" class="rounded-lg border border-line bg-surface-2 px-4 py-3 text-sm leading-6 text-red-500">
          {{ failure }}
        </div>

        <div v-else-if="preview" class="grid grid-cols-1 items-start gap-5 lg:grid-cols-[288px_minmax(0,1fr)]">
          <!-- 中间：真机预览 -->
          <div class="flex justify-center">
            <PhoneShell :width="284">
              <!-- App 顶栏 -->
              <div class="flex shrink-0 items-center gap-1.5 border-b border-line/60 bg-surface px-2.5 py-1.5">
                <IconChevronLeft :size="15" class="shrink-0 text-ink-2" />
                <PlatformLogo :platform="preview.platform" :size="16" class="shrink-0 rounded-full" />
                <span class="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">{{ displayName }}</span>
                <span class="shrink-0 rounded-full border border-line-strong px-2 py-0.5 text-[10px] font-medium text-ink-2">{{ t('platformPreview.follow') }}</span>
                <IconMoreHorizontal :size="13" class="shrink-0 text-ink-3" />
              </div>

              <!-- 可滚动正文与图集 -->
              <div class="flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface">
                <div v-if="preview.images.length" class="group relative shrink-0 bg-surface-2">
                  <img
                    v-if="currentImg?.exists && currentImg?.url"
                    :src="currentImg.url"
                    :alt="t('publish.preview.imageAlt', { n: slideIdx + 1 })"
                    class="block w-full shrink-0"
                  />
                  <div v-else class="flex aspect-[3/4] flex-col items-center justify-center gap-1.5 text-red-500">
                    <IconImage :size="22" />
                    <span class="text-xs">{{ t('publish.preview.missingImage') }}</span>
                  </div>

                  <span
                    v-if="preview.images.length > 1"
                    class="pointer-events-none absolute right-2 top-2 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white tabular-nums backdrop-blur-xs"
                  >
                    {{ slideIdx + 1 }}/{{ preview.images.length }}
                  </span>

                  <template v-if="preview.images.length > 1">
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
                <div v-if="preview.images.length > 1" class="flex shrink-0 items-center justify-center gap-1 py-1.5">
                  <span
                    v-for="i in dotCount"
                    :key="i"
                    class="h-1 rounded-full transition-all"
                    :class="(i - 1) === activeDot ? 'w-2.5 bg-accent' : 'w-1 bg-ink/20'"
                  />
                </div>

                <div class="flex flex-col gap-1.5 px-3 pb-3 pt-1">
                  <h3 v-if="preview.titlePushed" class="text-[13.5px] font-semibold leading-[19px] text-ink">
                    {{ preview.title || t('publish.preview.noTitle') }}
                  </h3>
                  <p v-if="preview.body" class="whitespace-pre-wrap break-words text-[11.5px] leading-[17.5px] text-ink-2">
                    {{ preview.body }}
                  </p>
                  <p v-else class="text-[11.5px] leading-5 text-ink-3">{{ t('publish.preview.emptyBody') }}</p>

                  <p v-if="preview.tags.length && preview.tagsPushed" class="text-[11.5px] font-medium leading-4 text-accent">
                    {{ preview.tags.join(' ') }}
                  </p>

                  <div v-if="preview.weapp" class="mt-1 flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2 py-1.5 text-[11px] text-ink-2">
                    <IconLink2 :size="13" class="shrink-0 text-accent" />
                    <span class="min-w-0 flex-1 truncate font-medium text-ink">{{ preview.weapp }}</span>
                  </div>

                  <div v-if="preview.music" class="mt-0.5 flex items-center gap-1.5 rounded-lg bg-surface-2 px-2 py-1 text-[10.5px] text-ink-2">
                    <IconMusic :size="13" class="shrink-0 text-ink-3" />
                    <span class="min-w-0 flex-1 truncate">
                      {{ preview.music.title }}<template v-if="preview.music.author"> · {{ preview.music.author }}</template>
                    </span>
                  </div>
                </div>
              </div>

              <!-- 底部互动条 -->
              <div class="flex shrink-0 items-center gap-2.5 border-t border-line bg-surface px-2.5 py-1.5 text-ink-3">
                <span class="min-w-0 flex-1 truncate rounded-full bg-surface-2 px-2.5 py-1 text-[10.5px]">{{ t('platformPreview.commentPlaceholder') }}</span>
                <IconHeart :size="13" class="shrink-0" />
                <IconStar :size="13" class="shrink-0" />
                <IconMessageCircle :size="13" class="shrink-0" />
              </div>
            </PhoneShell>
          </div>

          <!-- 右侧：发布参数核对与图集快速跳转 -->
          <div class="flex min-w-0 flex-col gap-3">
            <div class="rounded-xl border border-line bg-surface-2/60 p-3.5">
              <div class="flex items-center gap-2 border-b border-line/70 pb-2.5">
                <PlatformLogo :platform="preview.platform" :size="18" />
                <span class="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{{ accountLabel(preview.account) }}</span>
                <span class="text-xs text-ink-3">{{ preview.platform }}</span>
              </div>

              <dl class="mt-2.5 grid grid-cols-2 gap-2 text-xs">
                <div class="rounded-lg bg-surface px-2.5 py-2">
                  <dt class="text-ink-3">{{ t('publish.preview.titleMetric') }}</dt>
                  <dd class="mt-0.5 font-medium tabular-nums" :class="preview.titlePushed && preview.titleChars > preview.titleLimit ? 'text-red-500' : 'text-ink'">
                    <template v-if="preview.titlePushed">{{ preview.titleChars }}/{{ preview.titleLimit }}</template>
                    <template v-else>{{ t('publish.preview.notPushed') }}</template>
                  </dd>
                </div>
                <div class="rounded-lg bg-surface px-2.5 py-2">
                  <dt class="text-ink-3">{{ t('publish.preview.bodyMetric') }}</dt>
                  <dd class="mt-0.5 font-medium tabular-nums" :class="preview.platform === '小红书' && preview.bodyChars > 1000 ? 'text-red-500' : 'text-ink'">
                    {{ preview.bodyChars }} {{ t('publish.preview.charsUnit') }}
                  </dd>
                </div>
                <div class="rounded-lg bg-surface px-2.5 py-2">
                  <dt class="text-ink-3">{{ t('publish.preview.imageMetric') }}</dt>
                  <dd class="mt-0.5 font-medium tabular-nums text-ink">{{ preview.images.length }} {{ t('publish.preview.imagesUnit') }}</dd>
                </div>
                <div class="rounded-lg bg-surface px-2.5 py-2">
                  <dt class="text-ink-3">{{ t('publish.preview.tagMetric') }}</dt>
                  <dd class="mt-0.5 font-medium tabular-nums text-ink">
                    <template v-if="preview.tags.length && preview.tagsPushed">{{ preview.tags.length }} {{ t('publish.preview.tagsUnit') }}</template>
                    <template v-else-if="preview.tags.length">{{ t('publish.preview.notPushed') }}</template>
                    <template v-else>0</template>
                  </dd>
                </div>
              </dl>

              <div v-if="preview.weapp || preview.music" class="mt-2.5 flex flex-col gap-1.5 border-t border-line/70 pt-2.5 text-xs">
                <p v-if="preview.weapp" class="flex items-start gap-1.5">
                  <span class="shrink-0 text-ink-3">{{ t('publish.preview.linkLabel') }}</span>
                  <span class="min-w-0 flex-1 break-all font-medium text-ink">{{ preview.weapp }}</span>
                </p>
                <p v-if="preview.music" class="flex items-start gap-1.5">
                  <span class="shrink-0 text-ink-3">{{ t('publish.preview.musicLabel') }}</span>
                  <span class="min-w-0 flex-1 font-medium text-ink">
                    {{ preview.music.title }}<span v-if="preview.music.author" class="text-ink-2"> · {{ preview.music.author }}</span>
                  </span>
                </p>
              </div>

              <div v-if="preview.warnings.length" class="mt-2.5 flex flex-wrap gap-1 border-t border-line/70 pt-2.5">
                <span v-for="(w, i) in preview.warnings" :key="i" class="chip !bg-tone-creating/20 !px-2 !py-0.5 text-xs">{{ w }}</span>
              </div>
            </div>

            <!-- 图集缩略条（点选同步真机） -->
            <div v-if="preview.images.length" class="rounded-xl border border-line bg-surface-2/60 p-3">
              <div class="mb-2 flex items-center justify-between text-xs text-ink-3">
                <span>{{ t('publish.preview.imageListTitle') }}</span>
                <span class="tabular-nums">{{ slideIdx + 1 }} / {{ preview.images.length }}</span>
              </div>
              <div class="grid max-h-[260px] grid-cols-4 gap-1.5 overflow-y-auto pr-0.5">
                <button
                  v-for="(img, i) in preview.images"
                  :key="i"
                  type="button"
                  class="relative overflow-hidden rounded-md border bg-surface transition-all"
                  :class="i === slideIdx ? 'border-accent ring-1 ring-accent' : 'border-line opacity-80 hover:opacity-100'"
                  @click="slideIdx = i"
                >
                  <img
                    v-if="img.exists && img.url"
                    :src="img.url"
                    :alt="t('publish.preview.imageAlt', { n: i + 1 })"
                    class="aspect-[3/4] w-full object-cover"
                  />
                  <div v-else class="flex aspect-[3/4] flex-col items-center justify-center gap-0.5 text-red-500">
                    <IconImage :size="15" />
                    <span class="text-[10px]">{{ t('publish.preview.missingImage') }}</span>
                  </div>
                  <span class="absolute left-1 top-1 rounded bg-black/60 px-1 text-[9px] leading-3.5 text-white tabular-nums">{{ i + 1 }}</span>
                </button>
              </div>
            </div>

            <!-- 推广链接 -->
            <div v-if="landingRow" class="rounded-xl border border-line bg-surface-2/60 px-3 py-2.5 text-xs">
              <div class="flex items-center gap-2">
                <span class="shrink-0 text-ink-3">{{ t('publish.preview.landingLabel') }}</span>
                <span class="min-w-0 flex-1 truncate font-medium text-ink">{{ landingRow.url || t('publish.preview.noLink') }}</span>
                <button class="btn-ghost shrink-0 !px-2 !py-0.5 text-xs" :disabled="!landingRow.url" :title="t('publish.preview.copyLinkTitle')" @click="copyLanding">
                  <IconCheck v-if="copied" :size="13" class="shrink-0" />
                  {{ copied ? t('publish.preview.copied') : t('common.copy') }}
                </button>
              </div>
              <p class="mt-1 text-ink-3">
                {{ landingRow.note ? t('publish.preview.placementPrefix', { note: landingRow.note }) : t('publish.preview.noPlacement') }}<template v-if="landingRow.utm"> · {{ t('publish.preview.utmNote') }}</template><template v-else> · {{ t('publish.preview.genericNote') }}</template>
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  </DetailModal>
</template>
