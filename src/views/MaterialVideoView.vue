<script setup lang="ts">

import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { computed, ref, watch } from 'vue'
import {
  absorbBroadcasts, candidateVideoTemplates, PLATFORM_META, selectableVideoTemplates, videoGenres, videoGenreLabel, type VideoTemplate,
} from '../data/store'
import { settleVideoCandidate } from '../lib/harvestVideoTemplates'
import { copyToClipboard } from '../utils/clipboard'
import { countText } from '../utils/count'
import DetailModal from '../components/DetailModal.vue'
import FilmPlayer from '../components/FilmPlayer.vue'
import SearchField from '../components/SearchField.vue'
import HarvestVideoModal from '../components/HarvestVideoModal.vue'
import { useToast } from '../lib/useToast'
import { ArrowUp as IconArrowUp, Clapperboard as IconClapperboard, Copy as IconCopy, Flame as IconFlame, Play as IconPlay, Trash2 as IconTrash2 } from 'lucide-vue-next'

const { t } = useI18n()
const { toast } = useToast()

const ready = computed(() => selectableVideoTemplates())
const cands = computed(() => candidateVideoTemplates())
const all = computed(() => [...ready.value, ...cands.value])
const genre = ref('')
const q = ref('')
const sort = ref<'rec' | 'hot'>('rec')
const heatOf = (tpl: VideoTemplate) => Number(tpl.source?.heat || 0)


function matches(tpl: VideoTemplate, kw: string) {
  const hay = `${tpl.label} ${videoGenreLabel(tpl.genre)} ${tpl.source?.title || ''} ${tpl.composition}`.toLowerCase()
  return hay.includes(kw)
}
function filterBy(arr: VideoTemplate[]) {
  const kw = q.value.trim().toLowerCase()
  const rows = arr.filter((t) => (!genre.value || t.genre === genre.value) && (!kw || matches(t, kw)))
  return sort.value === 'hot'
    ? [...rows].sort((a, b) => heatOf(b) - heatOf(a) || (a.order ?? 99) - (b.order ?? 99))
    : rows
}

const groups = computed(() => {
  if (sort.value === 'hot') return [{ key: 'hot', title: '', items: filterBy(all.value) }]
  const rows = filterBy([...ready.value, ...cands.value])
  const known = videoGenres.map((g) => ({ key: g.code, title: g.label, items: rows.filter((t) => t.genre === g.code) }))
  const rest = rows.filter((t) => !videoGenres.some((g) => g.code === t.genre))
  if (rest.length) known.push({ key: 'misc', title: t('materialVideo.uncategorized'), items: rest })
  return known.filter((g) => g.items.length)
})
const filtered = computed(() => !!(genre.value || q.value.trim()))
const list = computed(() => [...ready.value, ...cands.value])
const shown = computed(() => groups.value.some((g) => g.items.length))

const isCandidate = (tpl: VideoTemplate) => tpl.status === 'candidate'

const isRhythm = (tpl: VideoTemplate) => !tpl.composition

const platformOf = (tpl: VideoTemplate) => PLATFORM_META[tpl.source?.platform || '']?.label || t('materialVideo.sourceFallback')
const fmtDur = (sec: number) => {
  if (!sec) return t('materialVideo.notRendered')
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

const subOf = (tpl: VideoTemplate) =>
  isRhythm(tpl)
    ? t('materialVideo.beatsInfo', { sec: tpl.structure?.durationSec || 0, beats: tpl.structure?.beats || 0, source: platformOf(tpl) })
    : t('materialVideo.specInfo', { size: (tpl.size || '').replace('x', ' × '), fps: tpl.fps })


const openKey = ref('')
const open = computed(() => all.value.find((t) => t.key === openKey.value) || null)
const detail = computed(() => {
  const tpl = open.value
  if (!tpl) return null
  const st = tpl.structure
  return {
    key: tpl.key,
    label: tpl.label,
    note: tpl.note || '',
    meta: isRhythm(tpl)
      ? t('materialVideo.detailMetaRhythm', { sec: st?.durationSec || 0, beats: st?.beats || 0, beat: st?.beatSec || 0, gap: st?.maxGap || 0 })
      : t('materialVideo.detailMetaSpec', { size: (tpl.size || '').replace('x', ' × '), fps: tpl.fps, dur: fmtDur(tpl.durationSec) }),
    rhythm: isRhythm(tpl),
    poster: tpl.posterReady ? tpl.poster : '',
    preview: tpl.previewReady ? tpl.preview : '',
    candidate: isCandidate(tpl),
    source: tpl.source ? t('materialVideo.sourcePrefix', { platform: platformOf(tpl), title: tpl.source.title || tpl.source.noteId || '' }) : '',
    heat: [tpl.source?.likes && t('materialVideo.likes', { n: countText(tpl.source.likes) }), tpl.source?.collects && t('materialVideo.collects', { n: countText(tpl.source.collects) }), tpl.source?.comments && t('materialVideo.comments', { n: countText(tpl.source.comments) })]
      .filter(Boolean)
      .join(' · '),
    hook: st ? t('materialVideo.hookInfo', { sec: st.hookSec, lines: st.hookLines, chars: st.hookChars }) : '',
    hookText: st?.hookText || '',
  }
})


function kickoffPrompt(tpl: VideoTemplate): string {
  if (isRhythm(tpl)) {
    const st = tpl.structure
    return [
      `你是这个自媒体仓库的创作助手。当前工作目录 = one-person-hub 仓库根。`,
      ``,
      `任务：看完参考爆款原片，再按画面和剪辑做一条视频。`,
      `- 节奏（按这条爆款逐字稿的时间点统计）：${st?.durationSec} 秒 ${st?.chars} 字、${st?.beats} 个口播段落，` +
        `语速 ${st?.charsPerSec} 字/秒，平均每段 ${st?.beatSec} 秒，最长一次停顿 ${st?.maxGap} 秒`,
      `- 开场钩子：前 ${st?.hookSec} 秒说完（${st?.hookLines} 句 ${st?.hookChars} 字）`,
      `- 参考的那条爆款：${platformOf(tpl)} ${tpl.source?.title}（${countText(tpl.source?.likes) || '?'} 赞）${tpl.source?.url ? ` ${tpl.source.url}` : ''}`,
      ``,
      `步骤：`,
      `1. 先读 media-hub/forge/knowledge-base/Knowledge/产品/创作体系/视频创作规范.md（创作规范）和 media-hub/videos/brand-kit.json（品牌与署名）。`,
      `2. 按文档「按爆款原片制作」先播放参考片、按时间拆分镜，找不到可播放的参考片就先补采。使用自己的品牌和可用素材。`,
      `3. 逐镜明确沿用哪些构图、切点、转场和声音，用本片自己的文案和素材。字幕稿的段落数只用来核对时间。`,
      `4. 数字、出处、结论只认你要推的那条作品的来源笔记和 media-hub 的品牌详情，不许凭空编。`,
      `5. 渲完把成片复制到 media-hub/public/videos/<slug>.mp4，并在主稿末尾写「视频素材：public/videos/<slug>.mp4」，在「创作信息」记下参考原片链接和沿用的做法。`,
      `6. 有对白或旁白时按实际音频校准字幕。按参考原片核对开头、主要切点和结尾。片尾带品牌署名与 AI 标识。`,
    ].join('\n')
  }
  const slots = (tpl.slots || []).map((s) => `   - ${s.at} → ${s.what}`).join('\n')
  return [
    `你是这个自媒体仓库的创作助手。当前工作目录 = one-person-hub 仓库根。`,
    ``,
    `任务：以同题材爆款原片为参考制作视频。「${tpl.label}」提供可复用的制作素材。`,
    `- 模板：${tpl.composition}（工程 media-hub/${tpl.project}）· ${(tpl.size || '').replace('x', ' × ')} · 每秒 ${tpl.fps} 帧`,
    `- 这条模板能改的地方：`,
    slots || `   这条没有可改位置清单，去 media-hub/${tpl.project}/src 里读镜头与文案`,
    `- 渲它：${tpl.render}`,
    ``,
    `步骤：`,
    `1. 先读 media-hub/forge/knowledge-base/Knowledge/产品/创作体系/视频创作规范.md（创作规范）和 media-hub/videos/brand-kit.json（品牌与署名）。`,
    `2. 按文档「按爆款原片制作」先播放参考片、按时间拆分镜，找不到可播放的参考片就先补采。使用自己的品牌和可用素材。`,
    `3. 按原片的时间点检查构图、转场和声音，用本片自己的文案和素材。数字、出处和结论以作品来源与品牌资料为准。`,
    `4. 渲完把成片复制到 media-hub/public/videos/<slug>.mp4，并在主稿末尾写「视频素材：public/videos/<slug>.mp4」，在「创作信息」记下参考原片链接和沿用的做法。`,
    `5. 有对白或旁白时按实际音频校准字幕。按参考原片核对开头、主要切点和结尾。片尾带品牌署名与 AI 标识。`,
  ].join('\n')
}

const copied = ref('')
async function copy(text: string, tag: string) {
  try {
    await copyToClipboard(text)
    copied.value = tag
    setTimeout(() => {
      if (copied.value === tag) copied.value = ''
    }, 1800)
  } catch {
    copied.value = ''
  }
}


const harvestOpen = ref(false)
function onHarvested(saved: number, skipped: { id: string; why: string }[]) {
  harvestOpen.value = false
  if (saved) toast(t('materialVideo.toastHarvested', { saved, skipped: skipped.length ? t('materialVideo.toastHarvestedSkipped', { n: skipped.length }) : '' }), 'ok')
  else if (skipped.length) toast(skipped[0].why, 'fail')
  else harvestOpen.value = false
}

const acting = ref('')
async function settle(tpl: VideoTemplate, mode: 'promote' | 'drop') {
  if (acting.value) return
  acting.value = `${mode}:${tpl.key}`
  try {
    const r = await settleVideoCandidate(mode, tpl.key)
    toast(mode === 'promote' ? t('materialVideo.toastPromoted', { label: r.label }) : t('materialVideo.toastDropped', { label: r.label }), 'ok')
    if (mode === 'drop') openKey.value = ''
  } catch (e) {
    toast(errLine(e, t('materialVideo.toastFail')), 'fail')
  } finally {
    acting.value = ''
  }
}


let releaseAbsorb: (() => void) | null = null
watch(
  () => !!(openKey.value || acting.value),
  (on) => {
    if (on && !releaseAbsorb) releaseAbsorb = absorbBroadcasts()
    else if (!on && releaseAbsorb) {
      releaseAbsorb()
      releaseAbsorb = null
    }
  },
)
</script>

<template>
  <div class="flex flex-col gap-4 pb-10">
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('materialVideo.searchPlaceholder')" :label="t('materialVideo.searchLabel')" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <button class="btn-ghost !px-2" :aria-label="t('materialVideo.harvest')" :title="t('materialVideo.harvest')" @click="harvestOpen = true">
            <IconFlame :size="15" />
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <button class="seg" :class="!genre && 'is-selected'" @click="genre = ''">{{ t('materialVideo.all') }}</button>
          <button
            v-for="g in videoGenres"
            :key="g.code"
            class="seg"
            :class="genre === g.code && 'is-selected'"
            :title="g.hint"
            @click="genre = g.code"
          >
            {{ g.label }}
          </button>
        </div>
        <div class="ml-auto flex items-center gap-1.5">
          <button class="seg" :class="sort === 'rec' && 'is-selected'" @click="sort = 'rec'">{{ t('materialVideo.sortRec') }}</button>
          <button class="seg" :class="sort === 'hot' && 'is-selected'" @click="sort = 'hot'">{{ t('materialVideo.sortHot') }}</button>
        </div>
      </div>
    </div>

    <div v-if="!list.length || !shown" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
      <IconClapperboard :size="28" class="mx-auto text-ink-3" />
      <p class="mt-3 text-sm text-ink-2">{{ filtered ? t('materialVideo.emptyNoMatch') : t('materialVideo.emptyNone') }}</p>
    </div>

    <section v-else class="flex flex-col gap-6">
      <div v-for="g in groups" :key="g.key" class="flex flex-col gap-2">
        <p v-if="g.title" class="text-aux text-ink-3">{{ g.title }}</p>
        <div v-if="g.items.length" class="grid gap-4 md:grid-cols-2">
          <div
            v-for="tpl in g.items"
            :key="tpl.key"
            class="vcard overflow-hidden rounded-bento border bg-surface shadow-neo"
            :class="isCandidate(tpl) ? 'border-dashed border-line' : 'border-line'"
          >
            <button class="block w-full text-left" @click="openKey = tpl.key">
              <span class="poster relative block bg-surface-2">
                <img v-if="tpl.posterReady" :src="tpl.poster" :alt="tpl.label" class="h-full w-full object-cover" loading="lazy" />
                <span v-else class="flex h-full w-full items-center justify-center text-aux text-ink-3">
                  <IconClapperboard :size="22" class="mr-1.5" />
                  {{ t('materialVideo.noPreview') }}
                </span>
                <span
                  v-if="tpl.source?.likes"
                  class="absolute bottom-2 left-2 flex items-center gap-1 rounded-full bg-[rgba(17,14,23,0.72)] px-2 py-0.5 font-metric text-[12px] tabular-nums text-[#F5FBFF]"
                >
                  <IconFlame :size="11" />{{ countText(tpl.source.likes) }}
                </span>
                <span
                  v-else-if="tpl.posterReady"
                  class="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-[rgba(17,14,23,0.72)] px-2 py-0.5 font-metric text-[12px] tabular-nums text-[#F5FBFF]"
                >
                  <IconPlay :size="11" />{{ fmtDur(tpl.durationSec) }}
                </span>
              </span>
              <span class="flex flex-col gap-1 px-4 py-3">
                <span class="flex items-center gap-2">
                  <span class="truncate text-sm font-medium text-ink">{{ tpl.label }}</span>
                  <span v-if="sort === 'hot' && tpl.genre" class="chip shrink-0">{{ videoGenreLabel(tpl.genre) }}</span>
                  <span v-if="isCandidate(tpl)" class="chip shrink-0">{{ t('materialVideo.candidateChip') }}</span>
                </span>
                <span class="truncate text-aux text-ink-3">{{ subOf(tpl) }}</span>
              </span>
            </button>
            <span v-if="isCandidate(tpl)" class="flex items-center gap-1 border-t border-line px-3 py-1">
              <button
                class="btn-ghost flex !px-2 !py-0.5 items-center"
                :disabled="!!acting"
                :aria-label="t('materialVideo.promote')"
                :title="t('materialVideo.promote')"
                @click="settle(tpl, 'promote')"
              >
                <IconArrowUp :size="13" class="shrink-0" />
              </button>
              <button
                class="btn-ghost flex !px-2 !py-0.5 items-center"
                :disabled="!!acting"
                :aria-label="t('materialVideo.drop')"
                :title="t('materialVideo.drop')"
                @click="settle(tpl, 'drop')"
              >
                <IconTrash2 :size="13" class="shrink-0" />
              </button>
            </span>
          </div>
        </div>
      </div>
    </section>

    <DetailModal v-if="detail" @close="openKey = ''">
      <template #title>{{ detail.label }}</template>
      <div class="flex flex-col gap-4">
        <FilmPlayer v-if="detail.preview" :src="detail.preview" />
        <img v-else-if="detail.poster" :src="detail.poster" :alt="detail.label" class="w-full rounded-inset border border-line" />

        
        <dl v-if="!detail.preview || detail.candidate" class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt class="shrink-0 text-ink-3">{{ detail.rhythm ? t('materialVideo.rhythmLabel') : t('materialVideo.specLabel') }}</dt>
          <dd class="min-w-0 tabular-nums">{{ detail.meta }}</dd>
          <template v-if="detail.candidate">
            <dt class="shrink-0 text-ink-3">{{ t('materialVideo.sourceLabel') }}</dt>
            <dd class="min-w-0">{{ detail.source }}</dd>
            <dt class="shrink-0 text-ink-3">{{ t('materialVideo.heatLabel') }}</dt>
            <dd class="min-w-0 tabular-nums">{{ detail.heat || '—' }}</dd>
            <dt class="shrink-0 text-ink-3">{{ t('materialVideo.hookLabel') }}</dt>
            <dd class="min-w-0">
              <span class="tabular-nums">{{ detail.hook }}</span>
              <span v-if="detail.hookText" class="mt-1 block text-sm leading-5 text-ink-2">{{ detail.hookText }}</span>
            </dd>
          </template>
        </dl>

        <div class="flex flex-wrap items-center gap-2">
          <button
            class="btn btn-primary !px-3 !py-1.5 flex items-center gap-1.5"
            @click="open && copy(kickoffPrompt(open), `kick:${open.key}`)"
          >
            <IconCopy :size="13" />
            {{ copied === `kick:${open?.key}` ? t('materialVideo.copied') : t('materialVideo.copyPrompt') }}
          </button>
          <button
            v-if="detail.candidate"
            class="btn !px-3 !py-1.5 flex items-center gap-1.5"
            :disabled="!!acting"
            @click="open && settle(open, 'promote')"
          >
            <IconArrowUp :size="13" />{{ t('materialVideo.promote') }}
          </button>
          <button
            class="btn-ghost ml-auto !px-2.5 !py-1 !text-red-600 flex items-center gap-1.5"
            :disabled="!!acting"
            @click="open && settle(open, 'drop')"
          >
            <IconTrash2 :size="13" />{{ t('materialVideo.drop') }}
          </button>
        </div>

        <p v-if="detail.note" class="text-sm leading-5 text-red-600">{{ detail.note }}</p>
      </div>
    </DetailModal>

    <HarvestVideoModal v-if="harvestOpen" @close="harvestOpen = false" @done="onHarvested" />
  </div>
</template>

<style scoped>
.vcard:hover {
  transform: translateY(-2px);
  transition: transform 0.14s ease;
}
.poster {
  aspect-ratio: 16 / 9;
}
</style>
