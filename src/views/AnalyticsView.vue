<script setup lang="ts">
import { errLine } from '../utils/failText'
import { countText } from '../utils/count'
import { computed, onMounted, ref } from 'vue'
import {
  accounts, articles, platformLatest, publishStat, periodPair, periodStat, ratio, liveBuckets,
  accountLabel, lastSyncAt, PLATFORM_META, dailySeries, dailyAxis, dailyByPlatform, versionKeyOf,
  works, workGaps, reviewTopics,
  accountGroups, accountsInGroup, ALL_SCOPES, scopeBuckets, scopeAccountIds, bucketLabel,
  platformBuckets, groupIdOf,
  gotoStudio,
  type DailyMetric, type PeriodStat, type Work,
} from '../data/store'
import PageHeader from '../components/PageHeader.vue'
import DetailModal from '../components/DetailModal.vue'
import PlatformLogo from '../components/PlatformLogo.vue'
import ReviewModal from '../components/ReviewModal.vue'
import SyncButton from '../components/SyncButton.vue'
import BentoBars, { type BarSeries } from '../components/BentoBars.vue'
import BentoDelta from '../components/BentoDelta.vue'
import BentoSegmented from '../components/BentoSegmented.vue'
import FilterSelect from '../components/FilterSelect.vue'
import CountUp from '../components/CountUp.vue'
import { useToast } from '../lib/useToast'
import { useI18n } from 'vue-i18n'
import { ChartLine as IconChartLine, CircleAlert as IconCircleAlert, KeyRound as IconKeyRound, Pencil as IconPencil, Sparkles as IconSparkles } from 'lucide-vue-next'

const emit = defineEmits<{ (e: 'go', view: string): void }>()
const { t } = useI18n()
const isEmptyAnalytics = computed(() => accounts.length === 0 && works.length === 0)




type Section = 'overview' | 'works' | 'accounts'
const section = ref<Section>('overview')
const SECTIONS = computed<{ id: Section; label: string }[]>(() => [
  { id: 'overview', label: t('analytics.sections.overview') },
  { id: 'works', label: t('analytics.sections.works') },
  { id: 'accounts', label: t('analytics.sections.accounts') },
])


const RANGES = [7, 14, 30]
const range = ref(7)
const pair = computed(() => periodPair(range.value))
const fmt = (n: number | null | undefined) => (n == null ? '—' : Math.round(n).toLocaleString('en-US'))

function big(n: number | null | undefined) {
  if (n == null) return null
  return Math.abs(n) >= 10000 ? { v: n / 10000, digits: 1, unit: '万' } : { v: n, digits: 0, unit: '' }
}

const workNum = (n: number | null | undefined) => (n == null ? '—' : countText(n))
const stamp = (t: string | null) => {
  if (!t) return null
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}


const hasDaily = (key: string) => Object.keys(dailyByPlatform[key] ?? {}).length > 0


const scope = ref<string>(ALL_SCOPES)
const scopeBucketsNow = computed(() => scopeBuckets(scope.value))
const scopeIds = computed(() => new Set(scopeAccountIds(scope.value)))
const scopeItems = computed(() => [
  { id: ALL_SCOPES, label: t('common.all') },
  ...accountGroups
    .filter((g) => accountsInGroup(g.id).length > 0)
    .map((g) => ({ id: `g:${g.id}`, label: g.name })),
  ...platformBuckets.map((k) => ({ id: k, label: bucketLabel(k) })),
])

const scopeFilterOptions = computed(() => scopeItems.value.map((i) => ({ value: i.id, label: i.label })))
const detailMetricOptions = computed(() => DETAIL_METRICS.value.map((m) => ({ value: m.id, label: m.label })))
const workSortOptions = computed(() => WORK_SORTS.value.map((s) => ({ value: s.id, label: s.label })))
const workAccountOptions = computed(() =>
  workAccountItems.value.map((a) => ({ value: a.id, label: a.label })),
)
const dailyPlatforms = computed(() => scopeBucketsNow.value.filter(hasDaily))


interface Kpi {
  key: string
  label: string
  cur: number | null
  prev: number | null
  diff: number | null
  pct: number | null
  split: string
  
  caveat: string
}
const METRIC_KPIS = computed(() => [
  { key: 'new_followers' as DailyMetric, label: t('analytics.kpis.new_followers') },
  { key: 'views' as DailyMetric, label: t('analytics.kpis.views') },
  { key: 'likes' as DailyMetric, label: t('analytics.kpis.likes') },
  { key: 'collects' as DailyMetric, label: t('analytics.kpis.collects') },
  { key: 'comments' as DailyMetric, label: t('analytics.kpis.comments') },
])

const kpis = computed(() => {
  const { cur, prev } = pair.value
  const pubC = publishStat(cur, scopeAccountIds(scope.value))
  const pubP = publishStat(prev, scopeAccountIds(scope.value))
  const pubSplit = Object.entries(pubC.perPlatform)
    .sort((a, b) => b[1] - a[1])
    .map(([p, n]) => `${accountLabel(p)} ${n}`)
    .join(' / ')
  const list: Kpi[] = [{
    key: 'publish',
    label: t('analytics.kpis.publish'),
    cur: pubC.total,
    prev: pubP.total,
    diff: pubC.total - pubP.total,
    pct: pubP.total ? ((pubC.total - pubP.total) / pubP.total) * 100 : null,
    split: pubSplit || t('analytics.caveats.noPrev'),
    caveat: pubP.total === 0 ? t('analytics.caveats.zeroPrev') : '',
  }]
  for (const m of METRIC_KPIS.value) {
    
    const keys = liveBuckets(m.key, range.value, scopeBucketsNow.value)
    const c = periodStat(m.key, cur, keys)
    const p = periodStat(m.key, prev, keys)
    const { diff, pct } = ratio(c.total, p.total, p.days >= range.value)
    const split = Object.entries(c.perPlatform)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
      .map(([k, v]) => `${accountLabel(k)} ${fmt(v)}`)
      .join(' / ')
    const noField = Object.keys(PLATFORM_META)
      .filter((k) => scopeBucketsNow.value.includes(k) && !c.daysOf[k] && !p.daysOf[k])
      .map((k) => PLATFORM_META[k].label)
    list.push({
      key: m.key,
      label: m.label,
      cur: c.total,
      prev: p.total,
      diff,
      pct,
      split,
      caveat: p.total != null && p.total < 0
        ? t('analytics.caveats.negPrev')
        : p.days < range.value
          ? p.days ? t('analytics.caveats.partialPrev', { n: p.days }) : t('analytics.caveats.noPrevData')
          : noField.length ? t('analytics.caveats.noField', { names: noField.join('、') }) : '',
    })
  }
  return list.map((k) => ({ ...k, big: big(k.cur) }))
})


const DETAIL_METRICS = computed<{ id: DailyMetric; label: string }[]>(() => [
  { id: 'views', label: t('analytics.metrics.views') },
  { id: 'new_followers', label: t('analytics.metrics.new_followers') },
  { id: 'likes', label: t('analytics.metrics.likes') },
  { id: 'collects', label: t('analytics.metrics.collects') },
  { id: 'comments', label: t('analytics.metrics.comments') },
  { id: 'shares', label: t('analytics.metrics.shares') },
  { id: 'exposure', label: t('analytics.metrics.exposure') },
])
const detailMetric = ref<DailyMetric>('views')
const detailLabel = computed(() => DETAIL_METRICS.value.find((m) => m.id === detailMetric.value)?.label ?? '')
const detailDates = computed(() => {
  const { cur, prev } = pair.value
  return dailyAxis().filter((d) => d >= prev[0] && d <= cur[1])
})
const detailRows = computed(() => dailySeries(detailMetric.value, scopeBucketsNow.value))

const CHART_COLORS = ['var(--app-chart-1)', 'var(--app-chart-2)', 'var(--app-chart-3)', 'var(--app-chart-4)', 'var(--app-chart-5)']
const barSeries = computed<BarSeries[]>(() =>
  dailyPlatforms.value.map((key, i) => ({
    name: bucketLabel(key),
    color: CHART_COLORS[i % CHART_COLORS.length],
    values: detailDates.value.map(
      (d) => detailRows.value.find((r) => r.date === d)?.values[key] ?? null,
    ),
  })),
)
const splitAt = computed(() => {
  const start = pair.value.cur[0]
  const i = detailDates.value.indexOf(start)
  return i > 0 ? i : null
})

interface RankRow {
  platform: string
  
  label: string
  key: string
  cur: number | null
  prev: number | null
  diff: number | null
  pct: number | null
  note: string
}
const rankRows = computed<RankRow[]>(() => {
  const { cur, prev } = pair.value
  const c = periodStat(detailMetric.value, cur, scopeBucketsNow.value)
  const p = periodStat(detailMetric.value, prev, scopeBucketsNow.value)
  const rows = accounts.filter((a) => scopeIds.value.has(a.id)).map((a) => {
    const key = a.key
    const daily = hasDaily(key)
    const { diff, pct } = ratio(c.perPlatform[key] ?? null, p.perPlatform[key] ?? null, p.days >= range.value)
    let note: string
    if (!daily && !platformLatest[key]) note = t('analytics.rankNotes.notCollected')
    else if (!daily) note = t('analytics.rankNotes.noDaily')
    else if (!c.daysOf[key] && !p.daysOf[key]) note = t('analytics.rankNotes.noField')
    else note = t('analytics.rankNotes.collectedDays', { n: c.daysOf[key] ?? 0 })
    return { platform: a.platform, label: accountLabel(a.id), key, cur: c.perPlatform[key] ?? null, prev: p.perPlatform[key] ?? null, diff, pct, note }
  })
  return rows.sort((x, y) => (y.cur ?? -1) - (x.cur ?? -1))
}
)


const WORK_SORTS = computed<{ id: 'latest' | 'score' | 'views' | 'follows' | 'collects' | 'likes'; label: string }[]>(() => [
  { id: 'latest', label: t('analytics.workSorts.latest') },
  { id: 'score', label: t('analytics.workSorts.score') },
  { id: 'views', label: t('analytics.workSorts.views') },
  { id: 'follows', label: t('analytics.workSorts.follows') },
  { id: 'collects', label: t('analytics.workSorts.collects') },
  { id: 'likes', label: t('analytics.workSorts.likes') },
])
type WorkSortId = 'latest' | 'score' | 'views' | 'follows' | 'collects' | 'likes'
const workSort = ref<WorkSortId>('latest')

const workAccounts = computed(() =>
  accounts.filter((a) => works.some((w) => w.account === a.id)).map((a) => a.id),
)
const workAccount = ref('')
const workAccountItems = computed(() =>
  workAccounts.value.map((a) => ({ id: a, label: `${accountLabel(a)} ${works.filter((w) => w.account === a).length}` })),
)
const shownWorks = computed(() => {
  const acct = workAccount.value || workAccounts.value[0] || ''
  const sort = workSort.value
  const rows = works.filter((w) => w.account === acct)
  if (sort === 'latest')
    return rows.sort((a, b) => String(b.published ?? '').localeCompare(String(a.published ?? '')))
  if (sort === 'score')
    return rows.sort((a, b) => (b.performanceScore ?? -1) - (a.performanceScore ?? -1))
  return rows.sort((a, b) => ((b[sort] ?? -1) as number) - ((a[sort] ?? -1) as number))
})


const fetchGaps = computed(() =>
  rankRows.value.filter((r) => !r.note.startsWith('已采集')).map((r) => `${r.label} ${r.note}`),
)

const workGapTip = workGaps.map((g) => `${accountLabel(g.account)} ${g.count} 篇`).join(' · ')
const workCols = computed(() => [
  { key: 'views', label: t('analytics.workCols.views') },
  { key: 'likes', label: t('analytics.workCols.likes') },
  { key: 'collects', label: t('analytics.workCols.collects') },
  { key: 'comments', label: t('analytics.workCols.comments') },
  { key: 'follows', label: t('analytics.workCols.follows') },
  { key: 'ctr', label: t('analytics.workCols.ctr') },
] as const)

const publishedCount = (account: string) =>
  articles.filter((a) => a.account === account && a.status === 'published').length

function openStudio(article: string | null) {
  if (article) gotoStudio(article)
}


const showReview = ref(false)
const { toast } = useToast()
const lessonModal = ref<Work | null>(null)
const lessonDraft = ref('')
const lessonBusy = ref(false)
const autoInsightBusy = ref(false)
function editLesson(w: Work) {
  lessonModal.value = w
  lessonDraft.value = w.lesson
}
async function saveLesson(w: Work) {
  if (!w.article) return toast(t('analytics.review.noArticle'), 'fail')
  lessonBusy.value = true
  try {
    const r = await fetch('/__lesson', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rel: `content/${w.article.file}`, text: lessonDraft.value }),
    })
    const o = await r.json()
    if (!o.ok) throw new Error(o.error || t('analytics.review.saveFail'))
    toast(t('analytics.review.updated'), 'ok')
    lessonModal.value = null
  } catch (e) {
    toast(errLine(e, t('analytics.review.saveFailRetry')), 'fail')
  } finally {
    lessonBusy.value = false
  }
}


async function runAutoInsights() {
  if (autoInsightBusy.value || !reviewTopics.length) return
  autoInsightBusy.value = true
  let ok = 0
  try {
    const ready = reviewTopics.filter((t) => articles.some((a) => a.file === t.primary && a.metricsFilled))
    for (const t of ready.slice(0, 3)) {
      const primary = t.primary || t.files[0]
      if (!primary) continue
      const w = works.find((x) => x.article?.file === primary) || null
      const r = await fetch('/__review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rel: `content/${primary}`,
          performanceScore: w?.performanceScore ?? null,
          scoreNote: w?.scoreNote ?? '',
          pattern: w?.pattern || '',
          commit: true,
        }),
      })
      const o = await r.json()
      if (o.ok) ok++
    }
    if (ok) toast(t('analytics.review.generated', { n: ok }), 'ok')
  } catch (e) {
    toast(errLine(e, t('analytics.review.genFail')), 'fail')
  } finally {
    autoInsightBusy.value = false
  }
}
onMounted(() => { void runAutoInsights() })



const WINDOWS = ['1d', '7d', '30d'] as const
const WINDOW_DAYS: Record<(typeof WINDOWS)[number], number> = { '1d': 1, '7d': 7, '30d': 30 }
type WinStats = Record<(typeof WINDOWS)[number], PeriodStat>
const ACCOUNT_METRICS = computed<{ key: DailyMetric; label: string }[]>(() => [
  { key: 'new_followers', label: t('analytics.accountMetrics.new_followers') },
  { key: 'views', label: t('analytics.accountMetrics.views') },
  { key: 'likes', label: t('analytics.accountMetrics.likes') },
  { key: 'collects', label: t('analytics.accountMetrics.collects') },
  { key: 'comments', label: t('analytics.accountMetrics.comments') },
  { key: 'shares', label: t('analytics.accountMetrics.shares') },
])

const accountRows = computed(() => {
  const winStat = (m: DailyMetric) =>
    Object.fromEntries(WINDOWS.map((w) => [w, periodStat(m, periodPair(WINDOW_DAYS[w]).cur, scopeBucketsNow.value)])) as WinStats
  const stats: Record<string, WinStats> = {}
  for (const m of ACCOUNT_METRICS.value) stats[m.key] = winStat(m.key)
  return accounts.filter((a) => scopeIds.value.has(a.id)).map((a) => {
    const at = platformLatest[a.key]
    return {
      id: a.id,
      platform: a.platform,
      group: groupIdOf(a),
      nickname: a.nickname || a.platform,
      followers: at?.snap.followers ?? null,
      works: publishedCount(a.id),
      asOf: stamp(at?.collectedAt ?? null) || null,
      state: hasDaily(a.key)
        ? (at ? t('analytics.accountStates.normal') : t('analytics.accountStates.noBackend'))
        : at ? t('analytics.accountStates.totalOnly') : t('analytics.accountStates.notCollected'),
      cells: ACCOUNT_METRICS.value.map((m) => ({
        metric: m.label,
        vals: WINDOWS.map((w) => stats[m.key][w].perPlatform[a.key] ?? null),
      })),
    }
  })
})


const accountRowGroups = computed(() => {
  const groups = accountGroups
    .map((g) => ({ id: g.id, name: g.name, rows: accountRows.value.filter((r) => r.group === g.id) }))
    .filter((g) => g.rows.length)
  
  const covered = new Set(groups.map((g) => g.id))
  const rest = accountRows.value.filter((r) => !covered.has(r.group))
  if (rest.length) groups.push({ id: '__rest', name: t('analytics.restGroup'), rows: rest })
  return groups
})
const showGroupHeads = computed(() => accountRowGroups.value.length > 1)
</script>

<template>
  <div class="flex flex-col gap-5">
    <PageHeader :title="t('analytics.title')" />

    <ReviewModal v-if="showReview" @close="showReview = false" />

    
    <DetailModal v-if="lessonModal" @close="lessonModal = null">
      <template #title>{{ t('analytics.review.modalTitle', { title: lessonModal.title }) }}</template>
      <div class="flex flex-col gap-3">
        <textarea v-model="lessonDraft" rows="8" class="input w-full leading-6"
          :placeholder="t('analytics.review.placeholder')" />
        <div class="flex items-center justify-end gap-2">
          <button class="btn-ghost" @click="lessonModal = null">{{ t('analytics.review.cancel') }}</button>
          <button class="btn btn-primary" :disabled="lessonBusy" @click="saveLesson(lessonModal)">
            {{ lessonBusy ? t('analytics.review.saving') : t('analytics.review.save') }}
          </button>
        </div>
      </div>
    </DetailModal>

    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <BentoSegmented :label="t('analytics.sectionAria')" :items="SECTIONS" :model-value="section"
        @update:model-value="section = $event as Section" />
      <FilterSelect v-if="section !== 'works'" class="w-36" :placeholder="t('analytics.scopePlaceholder')" :label="t('analytics.scopeLabel')"
        :options="scopeFilterOptions" :model-value="scope" @update:model-value="scope = $event" />
      
      <BentoSegmented v-if="section === 'overview'" class="ml-auto" :label="t('analytics.rangeLabel')"
        :items="RANGES.map((r) => ({ id: String(r), label: t('analytics.rangeDays', { n: r }) }))" :model-value="String(range)"
        @update:model-value="range = Number($event)" />
      <button v-else-if="section === 'works'" class="chip ml-auto shrink-0 !py-1"
        :title="reviewTopics.length ? (autoInsightBusy ? t('analytics.review.chipBusy') : t('analytics.review.chipReady')) : t('analytics.review.chipDone')"
        @click="showReview = true">
        <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="reviewTopics.length ? 'status-failed' : 'status-published'" />
        {{ autoInsightBusy ? t('analytics.review.busy') : (reviewTopics.length ? t('analytics.review.pending', { n: reviewTopics.length }) : t('analytics.review.done')) }}
      </button>
      <SyncButton v-else task="collect" :at="lastSyncAt" class="ml-auto" />
    </div>

    
    <div v-if="isEmptyAnalytics" class="bento flex flex-col items-center justify-center gap-4 py-16 text-center">
      <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-2 text-ink-3">
        <IconChartLine :size="22" />
      </div>
      <div class="text-sm font-medium text-ink">{{ t('analytics.empty.title') }}</div>
      <div class="flex flex-wrap items-center justify-center gap-2">
        <button type="button" class="btn btn-primary !px-3.5 !py-1.5 text-xs" @click="emit('go', 'accounts')">
          <IconKeyRound :size="13" />
          {{ t('analytics.empty.addAccount') }}
        </button>
        <button type="button" class="btn !px-3.5 !py-1.5 text-xs" @click="emit('go', 'chat')">
          <IconSparkles :size="13" />
          {{ t('analytics.empty.goCreate') }}
        </button>
      </div>
    </div>

    <div v-else-if="section === 'overview'" class="grid grid-cols-12 gap-4">
      
      <section class="bento col-span-12 bento-enter" style="--i: 0" :aria-label="t('analytics.overviewAria')">
        <div class="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-3 xl:grid-cols-6">
          <div v-for="k in kpis" :key="k.key" class="min-w-0" :title="[k.caveat, k.split].filter(Boolean).join(' · ') || undefined">
            <div class="truncate text-aux text-ink-3">{{ k.label }}</div>
            <div class="mt-1.5 text-hero-sm text-ink">
              <template v-if="k.big">
                <CountUp :value="k.big.v" :digits="k.big.digits" /><span
                  v-if="k.big.unit" class="text-metric-sm text-ink-2">{{ k.big.unit }}</span>
              </template>
              <template v-else>—</template>
              <BentoDelta :pct="k.pct" :diff="k.diff" class="ml-1.5 align-[3px] text-sm" />
            </div>
            <div class="mt-1.5 truncate text-aux text-ink-3 tabular-nums">{{ t('analytics.prevPeriod', { n: fmt(k.prev) }) }}</div>
          </div>
        </div>
      </section>

      
      <section class="bento col-span-12 flex flex-col gap-3 xl:col-span-7 bento-enter" style="--i: 1"
        :aria-label="t('analytics.dailyAria', { label: detailLabel })">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span class="text-section text-ink">{{ detailLabel }}{{ t('analytics.dailySuffix') }}</span>
          <FilterSelect class="ml-auto w-28" :placeholder="t('analytics.metricPlaceholder')" :label="t('analytics.metricLabel')"
            :options="detailMetricOptions" :model-value="detailMetric"
            @update:model-value="detailMetric = $event as DailyMetric" />
        </div>
        <BentoBars v-if="barSeries.length" :dates="detailDates" :series="barSeries" :split-at="splitAt" />
        <div v-else class="bento-inset flex min-h-[220px] items-center px-4 text-aux text-ink-3">
          {{ t('analytics.noDailyData', { label: detailLabel }) }}
        </div>
        <div v-if="barSeries.length" class="flex flex-wrap gap-x-3.5 gap-y-1.5 text-aux text-ink-3">
          <span v-for="s in barSeries" :key="s.name" class="inline-flex items-center gap-1.5">
            <i class="size-2 rounded-[2px]" :style="{ background: s.color }" />{{ s.name }}
          </span>
        </div>
      </section>

      
      <section class="bento col-span-12 flex flex-col xl:col-span-5 bento-enter" style="--i: 2" :aria-label="t('analytics.accountCompareAria')"
        :title="fetchGaps.length ? t('analytics.gapTitle', { gaps: fetchGaps.join(' · ') }) : undefined">
        <div class="mb-1">
          <span class="text-section text-ink">{{ t('analytics.accountLabel') }} · {{ detailLabel }}</span>
        </div>
        <div v-for="r in rankRows" :key="r.key" class="flex items-center gap-3 border-t border-line py-2.5">
          <PlatformLogo :platform="r.platform" :size="20" class="shrink-0" />
          <div class="min-w-0 flex-1 truncate text-sm font-medium text-ink">{{ r.label }}</div>
          <div class="shrink-0 text-right">
            <div class="text-metric-sm tabular-nums text-ink">{{ fmt(r.cur) }}</div>
            <div v-if="r.prev != null" class="mt-0.5 flex items-center justify-end gap-1.5 text-aux text-ink-3 tabular-nums">
              <BentoDelta :pct="r.pct" :diff="r.diff" />
              <span>{{ t('analytics.prevPeriod', { n: fmt(r.prev) }) }}</span>
            </div>
          </div>
        </div>
      </section>
    </div>

    
    <div v-else-if="section === 'works'" class="grid grid-cols-12 gap-4">
      <section class="bento col-span-12 flex flex-col gap-3 bento-enter" style="--i: 0" :aria-label="t('analytics.worksAria')">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span class="text-section text-ink">{{ t('analytics.sections.works') }}</span>
          <FilterSelect class="ml-auto w-32" :placeholder="t('analytics.sortPlaceholder')" :label="t('analytics.sortLabel')"
            :options="workSortOptions" :model-value="workSort"
            @update:model-value="workSort = $event as WorkSortId" />
        </div>
        <FilterSelect v-if="workAccounts.length > 1" class="self-start w-44" :placeholder="t('analytics.accountPlaceholder')" :label="t('analytics.accountLabel')"
          :options="workAccountOptions" :model-value="workAccount || workAccounts[0]"
          @update:model-value="workAccount = $event" />

        <div v-for="w in shownWorks" :key="`${w.account}-${w.title}`" class="flex flex-col rounded-[14px]">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px] border border-line px-3 py-2.5 transition-colors"
            :class="w.article ? 'cursor-pointer hover:bg-surface-2' : ''"
            @click="openStudio(w.article && versionKeyOf(w.article))">
            <img v-if="w.cover" :src="w.cover" class="h-14 w-14 shrink-0 rounded-[10px] object-cover">
            <div v-else
              class="flex h-14 w-14 shrink-0 items-center justify-center rounded-[10px] border border-dashed border-line text-aux text-ink-3">
              {{ t('analytics.works.noCover') }}
            </div>
            <div class="min-w-[12rem] flex-1 basis-64">
              <div class="flex items-center gap-2">
                <span v-if="w.rejected" class="chip status-failed !px-1.5 !py-0">{{ t('analytics.works.rejected') }}</span>
                <span class="truncate text-sm font-medium text-ink">{{ w.title }}</span>
                <span v-if="w.pattern" class="chip !px-1.5 !py-0 shrink-0">{{ w.pattern }}</span>
              </div>
              <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-aux text-ink-2">
                <PlatformLogo :platform="w.platform" :size="14" />
                <span class="tabular-nums">{{ t('analytics.works.publishedAt', { date: w.published?.slice(5, 16) ?? '—' }) }}</span>
              </div>
              <div v-if="w.nextAction || w.lesson" class="mt-1 flex items-center gap-2 text-aux">
                <span class="min-w-0 truncate text-ink-3" :title="w.nextAction || w.lesson">
                  {{ w.nextAction || w.lesson.replace(/\s+/g, ' ').slice(0, 60) }}
                </span>
                <button v-if="w.article" class="btn-ghost !px-1.5 !py-0 shrink-0" :title="t('analytics.works.editReview')"
                  @click.stop="editLesson(w)">
                  <IconPencil :size="13" />
                </button>
              </div>
            </div>
            <div class="flex shrink-0 flex-wrap items-end gap-x-5">
              <div class="w-12 text-right" :title="w.scoreNote">
                <div class="text-aux text-ink-3">{{ t('analytics.works.scoreLabel') }}</div>
                <div class="mt-1 text-metric-sm tabular-nums text-ink">
                  <span v-if="w.performanceScore != null">{{ w.performanceScore }}</span>
                  <span v-else class="text-ink-3">—</span>
                </div>
              </div>
              <div class="w-12 text-right" :title="w.article?.potentialDetails">
                <div class="text-aux text-ink-3">{{ t('analytics.works.potentialLabel') }}</div>
                <div class="mt-1 text-metric-sm tabular-nums text-ink">
                  <span v-if="w.potentialScore != null">{{ w.potentialScore }}</span>
                  <span v-else class="text-ink-3">—</span>
                </div>
              </div>
              <div v-for="c in workCols" :key="c.key" class="w-14 text-right">
                <div class="text-aux text-ink-3">{{ c.label }}</div>
                <div class="mt-1 whitespace-nowrap text-metric-sm tabular-nums text-ink">
                  <span v-if="c.key === 'ctr'">{{ w.ctr == null ? '—' : `${w.ctr}%` }}</span>
                  <span v-else :title="fmt(w[c.key as 'views'] as number | null)">{{ workNum(w[c.key as 'views'] as number | null) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <p v-if="workGaps.length" class="col-span-12 flex items-center gap-2 px-1 text-aux text-ink-3"
        :title="t('analytics.workGapTitle', { tip: workGapTip })">
        <IconCircleAlert :size="15" class="shrink-0" />
        <span>{{ t('analytics.workGapText') }}</span>
      </p>
    </div>

    
    <div v-else-if="section === 'accounts'" class="grid grid-cols-12 gap-4">
      <section class="bento col-span-12 bento-enter" style="--i: 0" :aria-label="t('analytics.accountsAria')">
        <div class="mb-2 flex items-baseline gap-2">
          <span class="text-section text-ink">{{ t('analytics.accountData') }}</span>
        </div>
        <div class="overflow-x-auto">
          <div v-for="(g, gi) in accountRowGroups" :key="g.id" :class="showGroupHeads && gi > 0 ? 'mt-5' : ''">
            <div v-if="showGroupHeads" class="mb-1 flex items-baseline gap-2 px-3">
              <span class="text-aux font-medium text-ink-3">{{ g.name }}</span>
              <span class="text-aux tabular-nums text-ink-3">{{ t('analytics.accountCount', { n: g.rows.length }) }}</span>
            </div>
            <table class="w-full min-w-[1120px] text-left text-sm">
              <thead>
                <tr>
                  <th class="min-w-[160px] whitespace-nowrap px-3 pb-2 text-aux font-medium text-ink-3">{{ t('analytics.account') }}</th>
                  <th class="px-3 pb-2 text-right text-aux font-medium text-ink-3">{{ t('analytics.followers') }}</th>
                  <th class="w-12 px-2 pb-2"></th>
                  <th v-for="m in ACCOUNT_METRICS" :key="m.key" class="px-3 pb-2 text-right text-aux font-medium text-ink-3">{{ m.label }}</th>
                  <th class="whitespace-nowrap px-3 pb-2 text-aux font-medium text-ink-3">{{ t('analytics.dataFetch') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="a in g.rows" :key="a.id" class="border-t border-line">
                <td class="whitespace-nowrap px-3 py-3 align-top">
                  <span class="flex items-center gap-2 font-medium text-ink">
                    <PlatformLogo :platform="a.platform" :size="18" class="shrink-0" />
                    {{ a.nickname }}
                  </span>
                  <span class="mt-1 block text-aux text-ink-3 tabular-nums">{{ t('analytics.worksPublished', { n: a.works }) }}</span>
                </td>
                <td class="px-3 py-3 text-right align-top text-metric-sm tabular-nums text-ink">{{ fmt(a.followers) }}</td>
                <td class="px-2 py-3 align-top">
                  <span v-for="w in WINDOWS" :key="w"
                    class="block text-right text-aux leading-7 text-ink-3 tabular-nums">{{ w }}</span>
                </td>
                <td v-for="c in a.cells" :key="c.metric" class="px-3 py-3 align-top">
                  <span v-for="(v, i) in c.vals" :key="i"
                    class="block text-right leading-7 text-metric-sm tabular-nums text-ink">{{ fmt(v) }}</span>
                </td>
                <td class="whitespace-nowrap px-3 py-3 align-top">
                  <span class="flex items-center gap-1.5 text-aux text-ink-2">
                    <span class="h-2 w-2 shrink-0 rounded-full"
                      :class="a.state === t('analytics.accountStates.normal') ? 'status-published' : a.state === t('analytics.accountStates.noBackend') ? 'status-not-start' : 'status-creating'"></span>
                    {{ a.state }}
                  </span>
                  <span class="mt-1 block text-aux text-ink-3 tabular-nums">{{ a.asOf ?? '—' }}</span>
                </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
