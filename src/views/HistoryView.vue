<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import {
  topics, originCardOf, gotoStudio, workByTopic, STATUS_TEXT, topicGroups,
  topicFormat, topicCoverOf, topicImagesOf, topicVideoOf, dropTopicLocal, holdSelfWrite,
} from '../data/store'
import type { Reading, TopicCard, ViralItem } from '../data/store'
import SearchField from '../components/SearchField.vue'
import FilterSelect from '../components/FilterSelect.vue'
import NoteCard from '../components/NoteCard.vue'
import CoverWall from '../components/CoverWall.vue'
import DetailDrawer from '../components/DetailDrawer.vue'
import type { DrawerItem } from '../components/DetailDrawer.vue'
import WorkDetail from '../components/WorkDetail.vue'
import { ArrowRight as IconArrowRight, CircleX as IconCircleX, Flame as IconFlame, LoaderCircle as IconLoaderCircle, Trash2 as IconTrash2 } from 'lucide-vue-next'
import { useConfirm } from '../lib/useConfirm'
import { useToast } from '../lib/useToast'
import { errLine } from '../utils/failText'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()




type Origin = 'favorite' | 'inspiration' | 'viral' | 'archived' | 'self'
const originOf = (t: TopicCard): Reading | ViralItem | null => originCardOf(t.sourceFile)
const originOfCard = (t: TopicCard, src: Reading | ViralItem | null): Origin =>
  !src ? (t.sourceFile ? 'archived' : 'self') : 'videoFile' in src ? 'viral' : src.source === 'favorite' ? 'favorite' : 'inspiration'
const originLabel = (k: Origin) => t(`history.origin.${k}`)
const q = ref('')
const fStage = ref('')
const fOrigin = ref('')
const fFormat = ref('')

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))]

const STAGE_ORDER = ['待发布', '已发布']
const stageOptions = computed(() => {
  const got = uniq(entries.value.map((e) => e.stageText))
  return [...STAGE_ORDER.filter((s) => got.includes(s)), ...got.filter((s) => !STAGE_ORDER.includes(s))]
})
const originFilterOptions = computed(() => [
  { value: '', label: t('history.allOrigins') },
  ...(['favorite', 'inspiration', 'viral', 'archived', 'self'] as Origin[]).map((k) => ({
    value: k,
    label: t('history.originCount', { label: originLabel(k), n: entries.value.filter((e) => e.origin === k).length }),
  })),
])
const formatOptions = computed(() => [
  { value: '', label: t('history.allFormats') },
  { value: 'image', label: t('common.formatImage') },
  { value: 'video', label: t('common.formatVideo') },
])

const filtering = computed(() => !!(q.value || fOrigin.value || fStage.value || fFormat.value))
function clearFilters() {
  q.value = ''
  fOrigin.value = ''
  fStage.value = ''
  fFormat.value = ''
}


const entries = computed(() => {
  const work = workByTopic()
  return topics
    .map((t) => {
      const src = originOf(t)
      const w = work.get(t.id)
      const format = (w ? topicFormat(w.group) : t.form) || t.format
      const workCover = w ? topicCoverOf(w.group, format) : ''
      const workVideo = w && format === 'video' ? topicVideoOf(w.group) : ''
      const images = src?.images || []
      const pageCount = w && workCover && format === 'image' ? topicImagesOf(w.group).length : images.length
      return {
        t,
        group: w?.group || null,
        touchedAt: w?.touchedAt || '',
        stageText: w?.stage ? STATUS_TEXT[w.stage] : '草稿',
        origin: originOfCard(t, src),
        format,
        pageCount,
        coverImage: workCover,
        previewVideo: format === 'video' ? workVideo : '',
        images,
      }
    })
    .filter((e) => e.stageText !== '草稿')
    .sort((a, b) => b.touchedAt.localeCompare(a.touchedAt))
})

const shown = computed(() => {
  const kw = q.value.trim().toLowerCase()
  return entries.value.filter(
    (e) =>
      (!fOrigin.value || e.origin === fOrigin.value) &&
      (!fStage.value || e.stageText === fStage.value) &&
      (!fFormat.value || e.format === fFormat.value) &&
      (!kw || `${e.t.title} ${e.t.source} ${originLabel(e.origin)}`.toLowerCase().includes(kw)),
  )
})
const countOfStage = (s: string) => entries.value.filter((e) => e.stageText === s).length

const openId = ref<string | null>(null)
const selected = computed(() => entries.value.find((e) => e.t.id === openId.value) || null)

const cur = computed(() => selected.value!.t)
const curStageText = computed(() => selected.value?.stageText || '')
const curGroup = computed(() => selected.value?.group || null)


const drawerItems = computed<DrawerItem[]>(() =>
  shown.value.map((e) => ({
    id: e.t.id,
    title: e.t.title,
    coverImage: e.coverImage,
    images: e.format === 'image' && e.group ? topicImagesOf(e.group) : [],
    videoUrl: e.previewVideo,
  })),
)


const PAGE = 24
const limit = ref(PAGE)
const loadingMore = ref(false)
const visible = computed(() => shown.value.slice(0, limit.value))
const hasMore = computed(() => shown.value.length > limit.value)
const sentinelEl = ref<HTMLElement | null>(null)
let io: IntersectionObserver | null = null
function loadMore() {
  if (!hasMore.value || loadingMore.value) return
  loadingMore.value = true
  setTimeout(() => {
    limit.value += PAGE
    loadingMore.value = false
  }, 250)
}
watch(sentinelEl, (el) => el && io?.observe(el))
watch(shown, () => (limit.value = PAGE))
onMounted(() => {
  io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && loadMore(), { rootMargin: '320px' })
  if (sentinelEl.value) io.observe(sentinelEl.value)
})
onBeforeUnmount(() => io?.disconnect())


const jumpLabel = (stageText: string) => (stageText === '已发布' ? t('history.jumpPublished') : t('history.jumpDraft'))

const { confirm } = useConfirm()
const { toast } = useToast()


async function removeWork(card: TopicCard) {
  const g = topicGroups().find((x) => x.topicFile === card.file || x.key === card.id) || null
  const versions = g ? g.versions.filter((v) => v.item) : []
  const ok = await confirm({
    title: t('history.deleteTitle', { title: card.title }),
    message:
      (versions.length
        ? t('history.deleteMsgVersions', { n: versions.length, accounts: versions.map((v) => v.account).join('、') })
        : t('history.deleteMsgPlain')) +
      t('history.deleteMsgTail') +
      (selected.value?.stageText === '已发布' ? t('history.deleteMsgPublished') : ''),
    confirmText: t('history.confirmDelete'),
    cancelText: t('common.cancel'),
  })
  if (!ok) return
  holdSelfWrite()
  try {
    const resp = g
      ? await fetch(`/__draft?${new URLSearchParams({ scope: 'topic', key: g.key, rel: g.topicFile || card.file })}`, { method: 'DELETE' })
      : await fetch(`/__topic?file=${encodeURIComponent(`content/${card.file}`)}`, { method: 'DELETE' })
    const out = await resp.json()
    if (!out.ok) return toast(out.error || t('history.deleteFail'), 'fail')
    toast(t('history.deleted'), 'ok')
    dropTopicLocal(card.id)
    if (g) dropTopicLocal(g.key)
    openId.value = null
  } catch (e) {
    toast(errLine(e, t('history.deleteFail')), 'fail')
  }
}
</script>

<template>
  <div class="flex flex-col">
    
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('history.searchPlaceholder')" :label="t('history.searchLabel')" />
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="flex flex-wrap items-center gap-1">
          <button class="seg" :class="fStage === '' && 'is-selected'" @click="fStage = ''">
            {{ t('common.all') }} <span class="font-medium tabular-nums">{{ entries.length }}</span>
          </button>
          <button
            v-for="s in stageOptions"
            :key="s"
            class="seg"
            :class="fStage === s && 'is-selected'"
            @click="fStage = s"
          >
            {{ s }} <span class="font-medium tabular-nums">{{ countOfStage(s) }}</span>
          </button>
        </div>

        <div class="ml-auto flex flex-wrap items-center gap-2">
          <FilterSelect v-model="fOrigin" :placeholder="t('history.filterOriginPlaceholder')" :options="originFilterOptions" />
          <FilterSelect v-model="fFormat" :placeholder="t('history.filterFormatPlaceholder')" :options="formatOptions" />
          <button v-if="filtering" class="btn-ghost !px-2" :aria-label="t('common.clearFilters')" :title="t('common.clearFilters')" @click="clearFilters">
            <IconCircleX :size="15" />
          </button>
        </div>
      </div>
    </div>

    <p v-if="!shown.length && filtering" class="py-16 text-center text-sm text-ink-2">
      {{ t('history.emptyFiltered') }}
      <button class="font-medium text-ink underline decoration-1 underline-offset-2" @click="clearFilters">{{ t('common.resetFilters') }}</button>
      {{ t('history.viewAll') }}
    </p>
    <p v-else-if="!shown.length" class="py-16 text-center text-sm text-ink-2">
      {{ t('history.emptyNone') }}
    </p>

    <CoverWall v-if="shown.length" :items="visible" :item-key="(e) => e.t.id">
      <template #default="{ item: e }">
      <NoteCard
        :seed="e.t.id"
        :heading="e.t.title"
        :cover-image="e.coverImage"
        :format="e.format"
        :page-count="e.pageCount"
        :video-url="e.previewVideo"
        :title="t('history.cardTitle')"
        @click="openId = e.t.id"
      >
        <template #chip>
          <span
            class="absolute left-3 top-3 rounded bg-[rgba(17,14,23,0.7)] px-1 py-0.5 text-sm font-semibold leading-4 text-[#F5FBFF]"
            :title="t('history.chipFrom', { origin: originLabel(e.origin) })"
          >{{ e.stageText }}</span>
        </template>
        <template #actions>
          <button class="btn-ai h-11 min-w-0 flex-1" :title="jumpLabel(e.stageText)" @click.stop="gotoStudio(e.t.id)">
            <IconArrowRight :size="18" class="shrink-0" />
            {{ jumpLabel(e.stageText) }}
          </button>
        </template>
      </NoteCard>
      </template>
    </CoverWall>

    
    <div ref="sentinelEl" class="flex h-12 items-center justify-center">
      <span v-if="loadingMore" class="flex items-center gap-2 text-sm text-ink-3">
        <IconLoaderCircle :size="15" class="animate-spin" />
        {{ t('common.loading') }}
      </span>
    </div>
  </div>

  
  <DetailDrawer
    :items="drawerItems"
    :current="openId || ''"
    :label="t('history.drawerLabel')"
    @select="(id) => (openId = id)"
    @close="openId = null"
  >
    <template #meta>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
        <span class="flex items-center gap-1 tabular-nums text-ink" :title="t('history.heatTitle', { likes: cur.likes || t('history.heatNone'), collects: cur.collects || t('history.heatNone'), comments: cur.comments || t('history.heatNone') })">
          <IconFlame :size="15" class="shrink-0 text-orange-400" />
          {{ t('history.heatLabel', { n: cur.likes || '—' }) }}
        </span>
        <span>{{ curStageText }}</span>
        <span>{{ cur.product || t('history.productNone') }}</span>
        <span v-if="cur.platforms.length">{{ cur.platforms.join('、') }}</span>
      </div>
    </template>

    <template #default>
      <WorkDetail v-if="curGroup" :group="curGroup" :card="cur" />
    </template>

    <template #footer>
      <button class="btn-ai h-11 min-w-0 flex-1" :title="jumpLabel(curStageText)" @click="gotoStudio(cur.id)">
        <IconArrowRight :size="18" class="shrink-0" />
        {{ jumpLabel(curStageText) }}
      </button>
      <button class="btn-ghost shrink-0 !h-11 !w-11 !px-0 !text-red-600" :title="t('common.delete')" :aria-label="t('common.delete')" @click="removeWork(cur)">
        <IconTrash2 :size="18" />
      </button>
    </template>
  </DetailDrawer>
</template>
