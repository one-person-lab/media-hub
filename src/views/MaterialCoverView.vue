<script setup lang="ts">

import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  selectableVideoCovers, videoCoverPlatformLabel, videoGenreLabel, videoGenres, type VideoCoverTemplate,
} from '../data/store'
import { copyToClipboard } from '../utils/clipboard'
import DetailModal from '../components/DetailModal.vue'
import SearchField from '../components/SearchField.vue'
import { useToast } from '../lib/useToast'
import { Copy as IconCopy, ImageOff as IconImageOff, Images as IconImages } from 'lucide-vue-next'

const { t } = useI18n()
const { toast } = useToast()

const all = computed(() => selectableVideoCovers())
const genre = ref('')
const q = ref('')


function matches(c: VideoCoverTemplate, kw: string) {
  const hay = `${c.label} ${videoGenreLabel(c.genre)} ${c.source?.name || ''}`.toLowerCase()
  return hay.includes(kw)
}
const rows = computed(() => {
  const kw = q.value.trim().toLowerCase()
  return all.value.filter((c) => (!genre.value || c.genre === genre.value) && (!kw || matches(c, kw)))
})

const groups = computed(() =>
  videoGenres
    .map((g) => ({ key: g.code, title: g.label, items: rows.value.filter((c) => c.genre === g.code) }))
    .filter((g) => g.items.length),
)
const filtered = computed(() => !!(genre.value || q.value.trim()))


const platformLabels = (c: VideoCoverTemplate) =>
  c.platforms.map((k) => videoCoverPlatformLabel(k)).filter(Boolean)


const openKey = ref('')
const open = computed(() => all.value.find((c) => c.key === openKey.value) || null)


function reworkPrompt(c: VideoCoverTemplate): string {
  return [
    `你是这个自媒体仓库的创作助手。当前工作目录 = one-person-hub 仓库根。`,
    ``,
    `任务：照一条参考封面，做一张我们自己的视频封面。`,
    `- 参考图：media-hub/public/${c.cover}（题材 ${videoGenreLabel(c.genre)} · ${c.ratio} 竖版）`,
    `- 这条参考怎么用：${c.pick || '照它的构图关系与字级层次，不要照抄上面的文案'}`,
    `- 原页（只作构图参考，不要下载、不要复用对方的图层与素材）：${c.source?.url || '—'}`,
    ``,
    `步骤：`,
    `1. 先读 media-hub/forge/knowledge-base/Knowledge/产品/创作体系/创作规范.md 与 media-hub/AGENTS.md（文案与界面口径）。`,
    `2. 封面标题自己写：只能来自这条视频的真实内容，写法从「场景 / 人群 / 门槛 / 具体好处」四种里挑，不许编钩子。`,
    `3. 版式用 media-hub/templates/cards/ 现有版式 + config/card-themes.json 的配色，画板 1242 × 1660（3:4）；`,
    `   改的是构图与字级关系——照参考图定「标题占多大、人像或物件放在哪、副文案有几行」。`,
    `4. 生成图片：node scripts/run-ego.mjs scripts/render-cards.mjs --args --card <你写的配图 json>，产物落 public/cards/。`,
    `5. 出完把封面图挂进这条视频的主稿；参考图只留在素材库里，不许当成品发出去。`,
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
    toast(t('materialCover.toastCopyFail'), 'fail')
  }
}
</script>

<template>
  <div class="flex flex-col gap-4 pb-10">
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('materialCover.searchPlaceholder')" :label="t('materialCover.searchLabel')" />
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <button class="seg" :class="!genre && 'is-selected'" @click="genre = ''">{{ t('materialCover.all') }}</button>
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
    </div>

    <div v-if="!all.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
      <IconImages :size="28" class="mx-auto text-ink-3" />
      <p class="mt-3 text-sm text-ink-2">{{ t('materialCover.emptyNone') }}</p>
    </div>

    <div
      v-else-if="!groups.length"
      class="rounded-bento border border-line bg-surface px-6 py-10 text-center"
    >
      <IconImageOff :size="28" class="mx-auto text-ink-3" />
      <p class="mt-3 text-sm text-ink-2">{{ filtered ? t('materialCover.emptyGenre') : t('materialCover.emptyNoMatch') }}</p>
    </div>

    <section v-else class="flex flex-col gap-6">
      <div v-for="g in groups" :key="g.key" class="flex flex-col gap-2">
        <p class="text-aux text-ink-3">{{ g.title }} · {{ g.items.length }}</p>
        <div class="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          <div
            v-for="c in g.items"
            :key="c.key"
            class="ccard overflow-hidden rounded-bento border border-line bg-surface shadow-neo"
          >
            <button class="block w-full text-left" @click="openKey = c.key">
              <span class="cover">
                <img :src="`/${c.cover}`" :alt="c.label" loading="lazy" />
              </span>
              <span class="flex flex-col gap-0.5 px-3 py-2.5">
                <span class="truncate text-sm font-medium text-ink">{{ c.label }}</span>
                <span class="truncate text-aux text-ink-3">{{ c.ratio }} · Canva</span>
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>

    <DetailModal v-if="open" @close="openKey = ''">
      <template #title>{{ open.label }}</template>
      <div class="flex flex-col gap-4">
        <div class="mx-auto w-full max-w-[320px]">
          <div class="cover overflow-hidden rounded-inset border border-line">
            <img :src="`/${open.cover}`" :alt="open.label" />
          </div>
        </div>

        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt class="shrink-0 text-ink-3">{{ t('materialCover.genreLabel') }}</dt>
          <dd class="min-w-0">{{ videoGenreLabel(open.genre) }}</dd>
          <dt class="shrink-0 text-ink-3">{{ t('materialCover.ratioLabel') }}</dt>
          <dd class="min-w-0 tabular-nums">{{ t('materialCover.ratioValue', { ratio: open.ratio }) }}</dd>
          <dt class="shrink-0 text-ink-3">{{ t('materialCover.platformsLabel') }}</dt>
          <dd class="flex min-w-0 flex-wrap items-center gap-1.5">
            <span v-for="p in platformLabels(open)" :key="p" class="chip !h-auto !px-2 !py-0.5">{{ p }}</span>
          </dd>
          <dt class="shrink-0 text-ink-3">{{ t('materialCover.sourceLabel') }}</dt>
          <dd class="min-w-0">
            <a
              v-if="open.source?.url"
              :href="open.source.url"
              target="_blank"
              rel="noreferrer"
              class="block truncate underline decoration-dotted underline-offset-2"
              :title="open.source?.name || ''"
            >{{ open.source?.name || t('materialCover.sourceFallback') }}</a>
            <span v-else class="block truncate">{{ open.source?.name || t('materialCover.sourceFallback') }}</span>
          </dd>
        </dl>

        <p v-if="open.pick" class="rounded-inset bg-surface-2 px-3 py-2.5 text-sm leading-5 text-ink-2">
          {{ open.pick }}
        </p>

        <div class="flex flex-wrap items-center gap-2">
          <button
            class="btn btn-primary !px-3 !py-1.5 flex items-center gap-1.5"
            @click="open && copy(reworkPrompt(open), `rework:${open.key}`)"
          >
            <IconCopy :size="13" />
            {{ copied === `rework:${open?.key}` ? t('materialCover.copied') : t('materialCover.copyRework') }}
          </button>
        </div>
      </div>
    </DetailModal>
  </div>
</template>

<style scoped>
.ccard:hover {
  transform: translateY(-2px);
  transition: transform 0.14s ease;
}
/* 封面是 3:4 竖版：条目给固定比例，图铺满裁切，避免不同来源的图把行高撑乱 */
.cover {
  position: relative;
  aspect-ratio: 3 / 4;
  background: var(--app-surface-2, #f2f2f2);
}
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
  display: block;
}
</style>
