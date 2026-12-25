<script setup lang="ts">

import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  accountLabel, laneState, motherOf,
  ANALYSIS_SECTIONS,
} from '../data/store'
import type { Article, LaneState, TopicCard, TopicGroup, TopicVersion } from '../data/store'
import AssetPreview from './AssetPreview.vue'
import PlatformStatus from './PlatformStatus.vue'
import RichText from './RichText.vue'
import { ChevronDown as IconChevronDown } from 'lucide-vue-next'

const { t } = useI18n()
const props = defineProps<{
  group: TopicGroup
  
  card: TopicCard | null
}>()

const wanted = ref('')
watch(() => props.group.key, () => (wanted.value = ''))

const active = computed<TopicVersion | null>(() =>
  props.group.versions.find((v) => v.account === wanted.value)
  || props.group.versions.find((v) => v.item)
  || props.group.versions[0]
  || null,
)
const activeArticle = computed<Article | null>(() => active.value?.item?.article ?? null)

const stateOf = (v: TopicVersion): LaneState =>
  laneState({ account: v.account, label: accountLabel(v.account), platform: v.platform, article: v.item?.article ?? null })

const linkOf = (a: Article, account: string) => a.publishLinks[account] || a.detected[account]?.url || ''


const articlesOf = () => props.group.versions.map((v) => v.item?.article).filter((a): a is Article => !!a)
const mother = computed(() => (activeArticle.value ? motherOf(articlesOf(), activeArticle.value) : null))
const motherOpen = ref(false)
watch(() => active.value?.account, () => (motherOpen.value = false))


const basisOpen = ref(false)
</script>

<template>
  <div class="mt-4 flex flex-col">
    
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line" role="tablist" :aria-label="t('workDetail.tabsLabel')">
      <button
        v-for="v in group.versions"
        :key="v.account"
        type="button"
        role="tab"
        class="relative flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap pb-2 pt-1 text-sm transition-colors"
        :class="v.account === active?.account ? 'font-semibold text-ink' : 'text-ink-2 hover:text-ink'"
        :aria-selected="v.account === active?.account"
        @click="wanted = v.account"
        @keydown.enter.prevent="wanted = v.account"
        @keydown.space.prevent="wanted = v.account"
      >
        <PlatformStatus :platform="v.platform" :account="v.account" :state="stateOf(v)" :size="15" />
        <span>{{ accountLabel(v.account) }}</span>
        <span
          class="absolute inset-x-0 -bottom-px h-[3px] rounded-full transition-opacity"
          :class="v.account === active?.account ? 'bg-accent' : 'opacity-0'"
          aria-hidden="true"
        />
      </button>
    </div>

    <section v-if="active?.item" class="flex flex-col gap-3 pt-4">
      <div class="flex items-center gap-2">
        <span class="text-sm text-ink-2">{{ accountLabel(active.account) }}</span>
        <span class="text-sm tabular-nums text-ink-3">{{ active.item.article.date || t('workDetail.unscheduled') }}</span>
        <a
          v-if="linkOf(active.item.article, active.account)"
          :href="linkOf(active.item.article, active.account)"
          target="_blank"
          rel="noopener"
          class="ml-auto text-sm text-accent hover:underline"
        >{{ t('workDetail.platformOriginal') }}</a>
      </div>

      <AssetPreview :article="active.item.article" bare readonly />

      <section>
        <h3 class="text-aux font-medium text-ink-3">{{ active.item.article.copyLabel }}</h3>
        <RichText :text="active.item.article.copy" class="mt-1" />
        <template v-if="mother">
          <button class="btn-ghost mt-1 !px-2" :title="t('workDetail.motherTitle')" @click="motherOpen = !motherOpen">
            <IconChevronDown :size="15" class="shrink-0 transition-transform" :class="motherOpen && '-rotate-180'" />
            {{ t('workDetail.motherToggle') }}
          </button>
          <RichText v-if="motherOpen" :text="mother.text" class="mt-1 text-ink-2" />
        </template>
      </section>

      <section v-if="active.item.article.caption || active.item.article.tags">
        <h3 class="text-aux font-medium text-ink-3">{{ t('workDetail.captionTitle') }}</h3>
        <p v-if="active.item.article.caption" class="mt-1 text-sm leading-6 text-ink">{{ active.item.article.caption }}</p>
        <p v-if="active.item.article.tags" class="mt-1 text-sm text-ink-2">{{ active.item.article.tags }}</p>
        <template v-if="active.item.article.firstComment">
          <h4 class="mb-1 mt-3 text-sm font-medium text-ink">{{ t('workDetail.firstComment') }}</h4>
          <pre class="whitespace-pre-wrap font-sans text-sm leading-6 text-ink-2">{{ active.item.article.firstComment }}</pre>
        </template>
      </section>

      <section>
        <h3 class="text-aux font-medium text-ink-3">{{ t('workDetail.infoTitle') }}</h3>
        <dl class="mt-1 grid grid-cols-[76px_1fr] gap-y-2 text-sm">
          <dt class="text-ink-2">{{ t('workDetail.infoDate') }}</dt>
          <dd>{{ active.item.article.date || t('workDetail.unscheduled') }}</dd>
          <dt class="text-ink-2">{{ t('workDetail.infoIdentity') }}</dt>
          <dd>{{ active.item.article.identity || '—' }}</dd>
          <dt class="text-ink-2">{{ t('workDetail.infoIntent') }}</dt>
          <dd class="leading-6">{{ active.item.article.intent || '—' }}</dd>
          <dt class="text-ink-2">{{ t('workDetail.infoSource') }}</dt>
          <dd class="leading-6">{{ active.item.article.source || '—' }}</dd>
          <dt class="text-ink-2">{{ t('workDetail.infoOpening') }}</dt>
          <dd>{{ active.item.article.openingType || '—' }}</dd>
          <dt class="text-ink-2">{{ t('workDetail.infoBrand') }}</dt>
          <dd>{{ active.item.article.product || t('workDetail.brandNone') }}</dd>
        </dl>
      </section>
    </section>
    <p v-else class="pt-4 text-sm text-ink-3">{{ t('workDetail.empty') }}</p>

    <section v-if="card?.judge || card?.basis" class="mt-4 border-t border-line pt-4">
      <h3 class="text-aux font-medium text-ink-3">{{ t('workDetail.judgeTitle') }}</h3>
      <dl class="mt-2 grid grid-cols-[5rem_1fr] gap-x-3 gap-y-3 text-sm">
        <template v-if="card.judge">
          <dt class="text-ink-2">{{ t('topicDetail.judgeLabel') }}</dt>
          <dd class="leading-6 text-ink"><RichText :text="card.judge" /></dd>
        </template>
        <template v-if="card.basis">
          <dt class="text-ink-2">{{ t('topicDetail.basisLabel') }}</dt>
          <dd class="leading-6 text-ink"><RichText :text="card.basis" /></dd>
        </template>
      </dl>
    </section>

    <section v-if="card && (card.script || card.analysis)" class="mt-4 border-t border-line pt-4">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 class="text-sm font-medium text-ink">{{ t('workDetail.basisTitle') }}</h3>
        <template v-if="!basisOpen">
          <span class="text-sm text-ink-3">{{ card.script ? t('workDetail.scriptChars', { n: card.script.length }) : t('workDetail.missingScript') }}</span>
          <span class="text-sm text-ink-3">· {{ card.analysis ? t('workDetail.analyzed') : t('workDetail.notAnalyzed') }}</span>
        </template>
        <a
          v-if="card.sourceUrl"
          :href="card.sourceUrl"
          target="_blank"
          rel="noopener"
          class="btn-ghost !px-2"
          :title="t('workDetail.openSource')"
        >{{ t('workDetail.openSourceLink') }}</a>
        <button class="btn-ghost ml-auto !px-2" :aria-label="basisOpen ? t('workDetail.collapseBasis') : t('workDetail.expandBasis')" :title="basisOpen ? t('workDetail.collapseBasis') : t('workDetail.expandBasis')" @click="basisOpen = !basisOpen">
          <IconChevronDown :size="15" class="shrink-0 transition-transform" :class="basisOpen && '-rotate-180'" />
        </button>
      </div>
      <template v-if="basisOpen">
        <template v-if="card.script">
          <div class="mt-3 flex items-center gap-2 text-sm text-ink">
            {{ t('workDetail.originalLabel') }}
            <span class="ml-auto text-sm text-ink-2">
              {{ card.format === 'video' ? t('workDetail.scriptKindVideo') : card.format === 'image' ? t('workDetail.scriptKindImage') : t('workDetail.scriptKindSource') }}
            </span>
          </div>
          <pre class="mt-1 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-2 p-3 text-sm leading-6">{{ card.script }}</pre>
        </template>
        <template v-if="card.analysis">
          <div class="mt-3 flex items-center gap-2 text-sm text-ink">
            {{ t('topicDetail.teardownTitle') }}
            <span v-if="card.analyzedAt" class="ml-auto text-sm text-ink-2">{{ card.analyzedAt }}</span>
          </div>
          <dl class="mt-1 grid grid-cols-[92px_1fr] gap-y-2 text-sm">
            <template v-for="sec in ANALYSIS_SECTIONS" :key="sec.key">
              <dt class="text-ink-2">{{ sec.label }}</dt>
              <dd class="leading-6">{{ card.analysis![sec.key] }}</dd>
            </template>
          </dl>
        </template>
        <p class="mt-2 text-sm leading-6 text-ink-3">
          {{ t('workDetail.fromSource', { name: card.sourceTitle || card.source }) }}
        </p>
      </template>
    </section>
  </div>
</template>
