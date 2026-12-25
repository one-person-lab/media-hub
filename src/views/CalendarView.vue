<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { articles, isRemote, laneOfArticle, lastPublishSyncAt, TODAY, platformOf, ANALYSIS_SECTIONS, cardOf, motherOf, lanesOf, laneState, laneDue, laneJudgeable, judgeableLanes, versionKeyOf, products, gotoStudio, type Article, type Lane, type Mother, type TopicCard } from '../data/store'
import PublishedLinkModal from '../components/PublishedLinkModal.vue'
import SearchField from '../components/SearchField.vue'
import PlatformLogo from '../components/PlatformLogo.vue'
import LandingLinks from '../components/LandingLinks.vue'
import SyncButton from '../components/SyncButton.vue'
import BentoSegmented from '../components/BentoSegmented.vue'
import BentoHeatmap from '../components/BentoHeatmap.vue'
import DetailModal from '../components/DetailModal.vue'
import CopyButton from '../components/CopyButton.vue'
import AssetPreview from '../components/AssetPreview.vue'
import RichText from '../components/RichText.vue'
import { ArrowRight as IconArrowRight, CalendarDays as IconCalendarDays, Check as IconCheck, ChevronDown as IconChevronDown, ChevronLeft as IconChevronLeft, ChevronRight as IconChevronRight, ExternalLink as IconExternalLink, Link as IconLink, X as IconX } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()




interface PubGroup {
  key: string
  title: string
  
  product: string
  lanes: Lane[]
  items: Article[]
  card: TopicCard | null
}

const allGroups = computed<PubGroup[]>(() => {
  const byKey = new Map<string, Article[]>()
  for (const a of articles) {
    const k = versionKeyOf(a)
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k)!.push(a)
  }
  return [...byKey.entries()].map<PubGroup>(([key, items]) => {
    const card = cardOf(key, items.map((i) => i.source))
    const ids = card?.platforms.length
      ? card.platforms
      : [...new Set(items.map((i) => i.account))]
    return {
      key,
      title: items[0]!.title,
      product: items[0]!.product || '',
      items,
      card: card || null,
      lanes: lanesOf(items, ids),
    }
  })
})



const PERSONAL = t('calendar.productNone')
const productFilter = ref('')

const productOptions = computed(() => {
  const names = [...products]
  for (const g of allGroups.value) if (g.product && !names.includes(g.product)) names.push(g.product)
  return names
})
const groups = computed<PubGroup[]>(() => {
  const f = productFilter.value
  if (!f) return allGroups.value
  if (f === PERSONAL) return allGroups.value.filter((g) => !g.product)
  return allGroups.value.filter((g) => g.product === f)
})


const brandOpen = ref(false)
const brandItems = computed(() => [t('calendar.all'), PERSONAL, ...productOptions.value])
function pickBrand(p: string) {
  productFilter.value = p === t('calendar.all') ? '' : p
  brandOpen.value = false
}


const pubDay = (a: Article) => {
  if (a.date) return a.date
  return Object.values(a.detected)
    .map((d) => (d.publishedAt || '').slice(0, 10))
    .filter(Boolean)
    .sort()[0] || ''
}

function dueDate(g: PubGroup) {
  const dates = g.items.map(pubDay).filter((d): d is string => !!d)
  return dates.length ? dates.sort()[0]! : ''
}


function unpublishedCount(g: PubGroup) {
  return judgeableLanes(g.lanes).filter((l) => laneState(l) !== 'published').length
}


function scoredLanes(g: PubGroup) {
  return judgeableLanes(g.lanes)
}
const allPublished = (g: PubGroup) => {
  const judged = scoredLanes(g)
  return judged.length > 0 && judged.every((l) => laneState(l) === 'published')
}


type GroupStatus = 'overdue' | 'published' | 'draft' | 'pending' | 'unknown'
function groupStatus(g: PubGroup): GroupStatus {
  if (g.lanes.some(laneDue)) return 'overdue'
  if (allPublished(g)) return 'published'
  const judged = scoredLanes(g)
  if (!judged.length) return 'unknown'
  if (judged.some((l) => laneState(l) === 'drafted')) return 'draft'
  return 'pending'
}
const STATUS_BAR: Record<GroupStatus, string> = {
  overdue: 'cal-overdue', published: 'cal-published', draft: 'cal-draft',
  pending: 'cal-pending', unknown: 'cal-pending',
}
const statusTip = (s: GroupStatus) => t(`calendar.statusTip.${s}`)


function dataGapLabel(g: PubGroup) {
  const gaps = g.items.filter((a) => !a.metricsFilled)
  if (gaps.every((a) => a.dataState === 'platform_gap')) return t('calendar.gap.platformGap')
  if (gaps.every((a) => a.dataState === 'not_collected')) return t('calendar.gap.noData')
  return t('calendar.gap.partial')
}
function dataGapTitle(g: PubGroup) {
  const gaps = g.items.filter((a) => !a.metricsFilled)
  const noCollect = gaps.filter((a) => a.dataState === 'not_collected').length
  const platformGap = gaps.filter((a) => a.dataState === 'platform_gap').length
  const parts: string[] = []
  if (noCollect) parts.push(t('calendar.gap.noDataCount', { n: noCollect }))
  if (platformGap) parts.push(t('calendar.gap.platformGapCount', { n: platformGap }))
  return parts.join('；')
}

const p2 = (n: number) => String(n).padStart(2, '0')
const toIso = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const fromIso = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}
const addDays = (s: string, n: number) => {
  const d = fromIso(s)
  d.setDate(d.getDate() + n)
  return toIso(d)
}

const addMonths = (s: string, n: number) => {
  const d = fromIso(s)
  d.setDate(1)
  d.setMonth(d.getMonth() + n)
  return toIso(d)
}

const mondayOf = (s: string) => addDays(s, -((fromIso(s).getDay() + 6) % 7))
const WEEKDAYS = computed(() => t('calendar.weekdays').split(','))
const weekdayOf = (s: string) => WEEKDAYS.value[(fromIso(s).getDay() + 6) % 7]!

type Mode = 'week' | 'month' | 'year' | 'records'
const mode = ref<Mode>('month')
const MODE_ITEMS = computed<{ id: Mode; label: string }[]>(() => [
  { id: 'week', label: t('calendar.modes.week') },
  { id: 'month', label: t('calendar.modes.month') },
  { id: 'year', label: t('calendar.modes.year') },
  { id: 'records', label: t('calendar.records.tab') },
])
const anchor = ref<string>(TODAY)
const selected = ref<string>(TODAY)

const recordQuery = ref('')
const recordLimit = ref(30)
const linkingArticle = ref<Article | null>(null)
const records = computed(() => {
  const query = recordQuery.value.trim().toLowerCase()
  return groups.value.flatMap((group) => group.items.map((article) => {
    const lane = laneOfArticle(article)
    const status = article.status === 'published' ? 'published' : laneState(lane)
    const scheduled = article.scheduledAt?.[lane.account]
    return {
      group, article, lane,
      status: article.status === 'void' ? 'void' : status !== 'published' && scheduled ? 'scheduled' : status,
      date: (status === 'published' ? article.detected[lane.account]?.publishedAt || '' : scheduled || article.date || '').slice(0, 16),
    }
  })).filter(({ article, lane }) => !query || `${article.title} ${lane.label} ${lane.platform}`.toLowerCase().includes(query))
    .sort((a, b) => (b.date || b.article.date || '').localeCompare(a.date || a.article.date || '') || a.article.title.localeCompare(b.article.title))
})
watch([recordQuery, productFilter], () => { recordLimit.value = 30 })

const activeKey = ref('')

const monthLabel = computed(() => t('calendar.yearMonth', { y: fromIso(anchor.value).getFullYear(), m: fromIso(anchor.value).getMonth() + 1 }))
const rangeLabel = computed(() => {
  const cn = (iso: string) => {
    const d = fromIso(iso)
    return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }
  }
  if (mode.value === 'year') {
    return t('calendar.yearRange', {
      a: t('calendar.yearMonth', cn(heatDays.value[0]?.date ?? TODAY)),
      b: t('calendar.yearMonth', cn(heatDays.value.at(-1)?.date ?? TODAY)),
    })
  }
  if (mode.value === 'month') return monthLabel.value
  const s = cn(mondayOf(anchor.value))
  const e = cn(addDays(mondayOf(anchor.value), 6))
  return s.m === e.m
    ? t('calendar.weekRangeSame', { y: s.y, m: s.m, d1: s.d, d2: e.d })
    : t('calendar.weekRangeCross', { y: s.y, m1: s.m, d1: s.d, m2: e.m, d2: e.d })
})


const byDate = computed(() => {
  const map: Record<string, PubGroup[]> = {}
  for (const g of groups.value) {
    const d = dueDate(g)
    if (!d) continue
    ;(map[d] ||= []).push(g)
  }
  return map
})

interface Cell {
  iso: string
  day: number
  inMonth: boolean
  items: PubGroup[]
}

const cells = computed<Cell[]>(() => {
  const a = fromIso(anchor.value)
  const start = mode.value === 'month'
    ? new Date(a.getFullYear(), a.getMonth(), 1 - ((new Date(a.getFullYear(), a.getMonth(), 1).getDay() + 6) % 7))
    : fromIso(mondayOf(anchor.value))
  const out: Cell[] = []
  for (let i = 0; i < (mode.value === 'month' ? 42 : 7); i++) {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    const iso = toIso(d)
    out.push({ iso, day: d.getDate(), inMonth: d.getMonth() === a.getMonth(), items: byDate.value[iso] || [] })
  }
  return out
})


const cellCap = computed(() => (mode.value === 'month' ? 2 : 4))

function shift(n: number) {
  if (mode.value === 'year') return
  anchor.value = mode.value === 'month' ? addMonths(anchor.value, n) : addDays(anchor.value, n * 7)
}


const POP_W = 408
const pop = ref<{ iso: string; el: HTMLElement } | null>(null)
const popEl = ref<HTMLElement | null>(null)
const popPos = ref({ left: 0, top: 0 })
const dayLabel = (iso: string) => {
  const d = fromIso(iso)
  return t('calendar.monthDay', { m: d.getMonth() + 1, d: d.getDate() })
}

function groupsOn(iso: string) {
  const anchored = byDate.value[iso]
  if (anchored?.length) return anchored
  return groups.value.filter((g) => g.items.some((a) => a.date === iso))
}
const popGroups = computed(() => (pop.value ? groupsOn(pop.value.iso) : []))


async function place() {
  await nextTick()
  const a = pop.value?.el.getBoundingClientRect()
  if (!a) return
  const ph = popEl.value?.getBoundingClientRect().height ?? 260
  const vw = window.innerWidth
  const vh = window.innerHeight
  const left = Math.max(12, Math.min(a.x, vw - POP_W - 12))
  const below = a.y + a.height + 8 + ph <= vh - 12
  popPos.value = { left, top: below ? a.y + a.height + 8 : Math.max(12, a.y - 8 - ph) }
}


function pickDay(iso: string, el: HTMLElement, key = '') {
  selected.value = iso
  anchor.value = iso
  activeKey.value = key
  if (!groupsOn(iso).length) {
    pop.value = null
    return
  }
  pop.value = { iso, el }
  void place()
  if (key) {
    void nextTick(() => {
      const esc = key.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      popEl.value?.querySelector(`[data-day-card="${esc}"]`)?.scrollIntoView({ block: 'nearest' })
    })
  }
}

function closePop() {
  pop.value = null
}


watch([mode, productFilter], closePop)

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') closePop()
}

function gotoToday() {
  anchor.value = TODAY
  selected.value = TODAY
  activeKey.value = ''
  closePop()
}


const HEAT_WEEKS = 53

const publishedByDate = computed(() => {
  const map = new Map<string, number>()
  for (const g of groups.value) {
    for (const a of g.items) {
      if (a.status === 'published') {
        const d = pubDay(a)
        if (d) map.set(d, (map.get(d) ?? 0) + 1)
      }
    }
  }
  return map
})

const heatDays = computed(() => {
  const end = fromIso(TODAY)
  const start = new Date(end)
  start.setDate(start.getDate() - end.getDay() - (HEAT_WEEKS - 1) * 7)
  return Array.from({ length: HEAT_WEEKS * 7 }, (_, i) => {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    return { date: toIso(d), value: publishedByDate.value.get(toIso(d)) ?? 0 }
  }).filter((d) => d.date <= TODAY)
})
const heatTotal = computed(() => heatDays.value.reduce((n, d) => n + d.value, 0))


const toolbar = ref<HTMLElement | null>(null)
let ro: ResizeObserver | null = null
onMounted(() => {
  window.addEventListener('resize', place)
  window.addEventListener('scroll', place, true)
  window.addEventListener('keydown', onKey)
  const el = toolbar.value
  if (!el) return
  const write = () => document.documentElement.style.setProperty('--cal-toolbar-h', `${el.offsetHeight}px`)
  write()
  ro = new ResizeObserver(write)
  ro.observe(el)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', place)
  window.removeEventListener('scroll', place, true)
  window.removeEventListener('keydown', onKey)
  ro?.disconnect()
  document.documentElement.style.removeProperty('--cal-toolbar-h')
})


function laneLink(l: Lane) {
  const a = l.article
  if (!a) return ''
  
  return a.publishLinks[l.account] || a.detected[l.account]?.url || ''
}


function laneLabel(l: Lane) {
  if (!l.article) return t('calendar.lane.notCreated')
  if (laneState(l) === 'published') {
    const at = l.article.detected[l.account]?.publishedAt
    return at ? t('calendar.lane.publishedAt', { date: at.slice(5, 10) }) : t('calendar.lane.published')
  }
  if (laneState(l) === 'drafted') return t('calendar.lane.draftedAt', { date: l.article.draftPushed[l.account].slice(5, 10) })
  if (!laneJudgeable(l)) return t('calendar.lane.notChecked')
  return t('calendar.lane.draftMissing')
}
function laneInk(l: Lane) {
  if (!l.article || !laneJudgeable(l)) return 'text-ink-3'
  if (laneState(l) === 'published') return 'text-success'
  return 'text-ink-2'
}

function publishPack(a: Article) {
  return [a.copy, '', t('calendar.pack.captionDivider'), a.caption, '', a.tags, a.firstComment && [t('calendar.pack.firstCommentDivider'), a.firstComment].join('\n')].filter(Boolean).join('\n')
}



const viewing = ref<{ article: Article; account: string; card: TopicCard | null; mother: Mother | null } | null>(null)
const basisOpen = ref(false)

const motherOpen = ref(false)

function openView(g: PubGroup, a: Article, account: string) {
  viewing.value = { article: a, account, card: g.card, mother: motherOf(g.items, a) }
  basisOpen.value = false
  motherOpen.value = false
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <div ref="toolbar" class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <div v-if="mode !== 'records'" class="flex shrink-0 items-center gap-1">
          <button v-if="mode !== 'year'" class="btn-ghost !px-2 !py-1" :aria-label="t('calendar.prevPage')" :title="t('calendar.prevPage')" @click="shift(-1)">
            <IconChevronLeft :size="15" />
          </button>
          <span class="min-w-[11rem] text-center text-[15px] font-medium tabular-nums text-ink">{{ rangeLabel }}</span>
          <button v-if="mode !== 'year'" class="btn-ghost !px-2 !py-1" :aria-label="t('calendar.nextPage')" :title="t('calendar.nextPage')" @click="shift(1)">
            <IconChevronRight :size="15" />
          </button>
        </div>
        <BentoSegmented :label="t('calendar.modeAria')" :items="MODE_ITEMS" :model-value="mode" @update:model-value="mode = $event as Mode" />

        <SearchField v-if="mode === 'records'" v-model="recordQuery" class="max-w-sm"
          :label="t('calendar.records.search')" :placeholder="t('calendar.records.search')" />

        <div class="ml-auto flex shrink-0 items-center gap-2">
          <SyncButton task="publish-check" :at="lastPublishSyncAt" quiet />
          <button v-if="mode !== 'records'" class="btn-ghost !px-2" :aria-label="t('calendar.backTodayAria')" :title="t('calendar.backToday')" @click="gotoToday">
            <IconCalendarDays :size="15" />
          </button>
        </div>
      </div>

      
      <div v-if="productOptions.length" class="relative flex self-start">
        <button
          class="seg !py-1"
          aria-haspopup="menu"
          :aria-expanded="brandOpen"
          :aria-label="t('calendar.brandFilter', { value: productFilter || t('calendar.all') })"
          :title="t('calendar.brandFilter', { value: productFilter || t('calendar.all') })"
          @click="brandOpen = !brandOpen"
        >
          <span class="text-ink-3">{{ t('calendar.brand') }}</span>
          {{ productFilter || t('calendar.all') }}
          <IconChevronDown :size="14" class="shrink-0" />
        </button>
        <template v-if="brandOpen">
          <div class="fixed inset-0 z-20" @click="brandOpen = false" />
          <div class="absolute left-0 top-full z-30 mt-1.5 flex w-[15rem] flex-col rounded-lg border border-line bg-surface p-1.5 shadow-neo">
            <button
              v-for="p in brandItems"
              :key="p"
              class="btn-ghost !justify-start"
              :class="p === t('calendar.all') ? !productFilter && 'is-selected' : productFilter === p && 'is-selected'"
              @click="pickBrand(p)"
            >
              <span class="w-[13px] shrink-0">
                <IconCheck v-if="p === t('calendar.all') ? !productFilter : productFilter === p" :size="13" />
              </span>
              {{ p }}
            </button>
          </div>
        </template>
      </div>
    </div>

    
    <section v-if="mode === 'records'" class="overflow-x-auto rounded-xl border border-line bg-surface">
      <p v-if="!records.length" class="p-6 text-sm text-ink-3">{{ t('calendar.records.empty') }}</p>
      <table v-else class="w-full text-left text-sm">
        <thead class="border-b border-line text-ink-2">
          <tr>
            <th scope="col" class="px-4 py-2.5">{{ t('calendar.records.title') }}</th>
            <th scope="col" class="px-4 py-2.5">{{ t('calendar.records.account') }}</th>
            <th scope="col" class="px-4 py-2.5">{{ t('calendar.records.state') }}</th>
            <th scope="col" class="px-4 py-2.5">{{ t('calendar.records.date') }}</th>
            <th scope="col" class="w-12"><span class="sr-only">{{ t('calendar.records.actions') }}</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-line">
          <tr v-for="row in records.slice(0, recordLimit)" :key="row.article.file" class="group">
            <td class="px-4 py-2">
              <button class="btn-ghost !justify-start !px-0 text-left" @click="openView(row.group, row.article, row.lane.account)">
                {{ row.article.title }}
              </button>
            </td>
            <td class="whitespace-nowrap px-4 py-2">
              <span class="inline-flex items-center gap-1.5">
                <PlatformLogo :platform="row.lane.platform" :size="15" />
                {{ row.lane.label }}
              </span>
            </td>
            <td class="whitespace-nowrap px-4 py-2" :class="laneInk(row.lane)">
              {{ t(`calendar.records.${row.status}`) }}
            </td>
            <td class="whitespace-nowrap px-4 py-2 tabular-nums">{{ row.date || '—' }}</td>
            <td class="px-2 py-2">
              <a v-if="laneLink(row.lane)" :href="laneLink(row.lane)" target="_blank" rel="noopener"
                class="btn-ghost opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                :title="t('calendar.records.openLink')" :aria-label="t('calendar.records.openLink')">
                <IconExternalLink :size="15" />
              </a>
              <button v-else-if="!isRemote && row.status !== 'void' && row.article.stage !== 'published'"
                class="btn-ghost opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                :aria-label="t('calendar.records.linkAction')" :title="t('calendar.records.linkAction')"
                @click="linkingArticle = row.article">
                <IconLink :size="15" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="records.length > recordLimit" class="border-t border-line p-2 text-center">
        <button class="btn-ghost" @click="recordLimit += 30">{{ t('calendar.records.more') }}</button>
      </div>
    </section>

    <div
      v-else-if="mode !== 'year'"
      class="flex min-h-[520px] min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-neo lg:h-[calc(100vh-var(--station-tabs-h,0px)-var(--cal-toolbar-h,0px)-32px)]"
    >
      
      <div v-if="mode === 'month'" class="grid shrink-0 grid-cols-7 border-b border-line bg-surface-2">
        <div
          v-for="(w, i) in WEEKDAYS"
          :key="w"
          class="px-2 py-2 text-xs font-medium text-ink-3"
          :class="i === 6 ? '' : 'border-r border-line'"
        >{{ w }}</div>
      </div>

      <div class="grid flex-1 auto-rows-fr grid-cols-7">
        <div
          v-for="(c, i) in cells"
          :key="c.iso"
          class="flex min-h-0 cursor-pointer flex-col gap-1 overflow-hidden p-1.5 transition-colors"
          :class="[
            i % 7 !== 6 && 'border-r border-line',
            i < cells.length - 7 && 'border-b border-line',
            c.iso === selected ? 'bg-surface-2' : 'hover:bg-surface-2/70',
            !c.inMonth && 'bg-canvas/40',
          ]"
          @click="pickDay(c.iso, $event.currentTarget as HTMLElement)"
        >
          
          <div class="flex shrink-0 items-center gap-1.5 px-0.5 pt-0.5">
            <span
              class="grid size-[22px] shrink-0 place-items-center rounded-md text-xs tabular-nums"
              :class="c.iso === TODAY
                ? 'bg-accent font-medium text-accent-ink'
                : c.iso === selected
                  ? 'font-medium text-ink'
                  : c.inMonth ? 'text-ink-2' : 'text-ink-3 opacity-60'"
            >{{ c.day }}</span>
            <span v-if="mode === 'week'" class="text-xs text-ink-3">{{ weekdayOf(c.iso) }}</span>
          </div>

          
          <button
            v-for="g in c.items.slice(0, cellCap)"
            :key="g.key"
            data-cal-chip
            class="relative flex min-w-0 shrink-0 cursor-pointer flex-col gap-1 rounded-md py-1 pl-3 pr-1.5 text-left transition-colors"
            :class="g.key === activeKey && c.iso === selected ? 'bg-surface ring-1 ring-accent/70' : 'hover:bg-surface-2'"
            :title="`${g.title} · ${statusTip(groupStatus(g))}${g.product ? ` · ${g.product}` : ''}`"
            @click.stop="pickDay(c.iso, $event.currentTarget as HTMLElement, g.key)"
          >
            <span class="absolute bottom-1 left-1 top-1 w-[3px] rounded-full" :class="STATUS_BAR[groupStatus(g)]" />
            <span class="min-w-0 text-xs leading-4 text-ink" :class="mode === 'month' ? 'truncate' : 'line-clamp-2'">{{ g.title }}</span>
            <span class="flex items-center gap-0.5">
              <span
                v-for="l in g.lanes"
                :key="l.account"
                class="inline-flex"
                :class="[
                  laneState(l) === 'published' ? '' : laneJudgeable(l) ? 'opacity-25' : 'rounded-sm opacity-40 outline-1 outline-dashed outline-line-strong',
                ]"
                :title="`${l.platform}${!l.article ? t('calendar.lane.suffixNotCreated') : laneJudgeable(l) ? '' : t('calendar.lane.suffixNotChecked')}`"
              >
                <PlatformLogo :platform="l.platform" :size="10" />
              </span>
            </span>
          </button>
          <span v-if="c.items.length > cellCap" class="shrink-0 pl-3 text-xs tabular-nums text-ink-3">
            {{ t('calendar.moreItems', { n: c.items.length - cellCap }) }}
          </span>
        </div>
      </div>
    </div>

    
    <div
      v-else
      class="flex min-w-0 flex-col overflow-auto rounded-xl border border-line bg-surface shadow-neo"
    >
      <h3 class="px-5 pt-5 pb-4 text-[15px] font-medium text-ink">
        {{ t('calendar.heatTitle') }}
        <b class="tabular-nums" style="font-family: var(--font-metric)">{{ heatTotal }}</b>
        {{ t('calendar.heatUnit') }}
      </h3>

      <div class="px-5 pb-5">
        <BentoHeatmap :days="heatDays" :today="TODAY" :selected="selected" @select="pickDay" />
        <div class="flex items-center justify-end gap-1 pt-3 text-xs text-ink-3">
          <span class="mr-1.5">{{ t('calendar.heatLess') }}</span>
          <span
            v-for="lv in ['ink', 26, 46, 70, 100]"
            :key="lv"
            class="size-[13px] shrink-0 rounded-[3px]"
            :style="{
              background:
                lv === 'ink'
                  ? 'color-mix(in srgb, var(--app-ink-3) 26%, var(--app-surface))'
                  : `color-mix(in srgb, var(--app-chart-2) ${lv}%, var(--app-surface))`,
            }"
          />
          <span class="ml-1.5">{{ t('calendar.heatMore') }}</span>
        </div>
      </div>
    </div>

    
    <PublishedLinkModal v-if="linkingArticle" :article="linkingArticle" @close="linkingArticle = null" />

    <Teleport to="body">
      <div v-if="pop" class="fixed inset-0 z-[2040]" @click="closePop" />
      <div
        v-if="pop"
        ref="popEl"
        role="dialog"
        :aria-label="t('calendar.popAria', { day: dayLabel(pop.iso) })"
        class="fixed z-[2050] flex flex-col overflow-hidden rounded-[var(--app-radius-lg)] border border-line bg-surface shadow-neo-lg"
        :style="{ left: `${popPos.left}px`, top: `${popPos.top}px`, width: `${POP_W}px` }"
      >
        <header class="flex shrink-0 items-baseline gap-2 border-b border-line px-3.5 py-2.5">
          <h3 class="text-sm font-medium tabular-nums text-ink">{{ dayLabel(pop.iso) }}</h3>
          <span class="text-xs text-ink-3">{{ weekdayOf(pop.iso) }}</span>
          <span class="text-xs tabular-nums text-ink-3">{{ t('calendar.popCount', { n: popGroups.length }) }}</span>
          <button class="btn-ghost ml-auto self-center !px-2" :title="t('calendar.collapseAria')" :aria-label="t('calendar.collapseAria')" @click="closePop">
            <IconX :size="15" class="shrink-0" />
          </button>
        </header>

        <div class="max-h-[26rem] divide-y divide-line overflow-y-auto">
          <article
            v-for="g in popGroups"
            :key="g.key"
            data-day-card
            class="flex flex-col gap-2 px-3.5 py-3"
            :class="g.key === activeKey ? 'bg-surface-2' : ''"
          >
            <div class="flex items-start gap-2">
              <h4 class="min-w-0 flex-1 text-sm font-medium leading-5 text-ink">{{ g.title }}</h4>
              <span v-if="g.product" class="chip shrink-0 !px-1.5 !py-0" :title="t('calendar.brandTitle', { product: g.product })">{{ g.product }}</span>
              
              <button
                v-if="allPublished(g)"
                class="btn-ghost -my-1 shrink-0 !px-1.5 !py-0.5"
                :title="t('calendar.backToStudio')"
                @click="gotoStudio(g.key)"
              >
                <IconArrowRight :size="13" class="shrink-0" /> {{ t('calendar.backToStudioShort') }}
              </button>
            </div>
            <p v-if="unpublishedCount(g)" class="text-xs tabular-nums text-ink-2">
              {{ t('calendar.unpublishedCount', { n: unpublishedCount(g) }) }}
            </p>
            <p
              v-else-if="g.items.length && !g.items.every((a) => a.metricsFilled) && allPublished(g)"
              class="text-xs text-ink-3"
              :title="dataGapTitle(g)"
            >{{ dataGapLabel(g) }}</p>

            
            <div class="flex flex-col">
              <div
                v-for="l in g.lanes"
                :key="l.account"
                class="group/lane flex items-center gap-2 rounded-md px-1.5 py-1.5"
                :class="l.article ? 'cursor-pointer hover:bg-surface-2' : ''"
                @click="l.article && openView(g, l.article, l.account)"
              >
                <PlatformLogo :platform="l.platform" :size="16" />
                <span class="min-w-0 flex-1 truncate text-sm text-ink">{{ l.label }}</span>
                <span class="shrink-0 text-xs tabular-nums" :class="laneInk(l)">{{ laneLabel(l) }}</span>
                <span v-if="l.article" class="hidden shrink-0 items-center gap-0.5 group-hover/lane:flex">
                  <a
                    v-if="laneLink(l)"
                    :href="laneLink(l)"
                    target="_blank"
                    rel="noopener"
                    class="btn-ghost !px-1 !py-1"
                    :aria-label="t('calendar.platformOriginal')"
                    :title="t('calendar.platformOriginal')"
                    @click.stop
                  >
                    <IconExternalLink :size="13" />
                  </a>
                  <CopyButton
                    :text="publishPack(l.article)"
                    :title="t('calendar.copyPack')"
                    :size="13"
                    @click.stop
                  />
                </span>
              </div>
            </div>

            <LandingLinks :landing="g.items[0]!.landing" />
          </article>
        </div>
      </div>
    </Teleport>

    
    <DetailModal v-if="viewing" @close="viewing = null">
      <template #title>{{ viewing.article.title }}</template>
      <div class="flex flex-col gap-5">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span class="flex items-center gap-2 text-sm text-ink">
            <PlatformLogo :platform="platformOf(viewing.account)" :size="18" />
            {{ platformOf(viewing.account) }}
          </span>
          <span class="text-sm text-ink-2 tabular-nums">{{ viewing.article.date || t('calendar.unscheduled') }}</span>
          <a
            v-if="viewing.article.publishLinks[viewing.account] || viewing.article.detected[viewing.account]?.url"
            :href="viewing.article.publishLinks[viewing.account] || viewing.article.detected[viewing.account]!.url"
            target="_blank"
            class="text-sm text-accent hover:underline"
          >{{ t('calendar.platformOriginalLink') }}</a>
        </div>

        <div class="grid grid-cols-1 items-start gap-5 lg:grid-cols-[380px_1fr]">
          <div class="lg:sticky lg:top-[var(--station-tabs-h,0px)]">
            <AssetPreview :article="viewing.article" />
          </div>
          <div class="flex flex-col gap-6">
            <section>
              <h3 class="mb-2 text-sm font-medium text-ink">{{ viewing.article.copyLabel }}</h3>
              <RichText :text="viewing.article.copy" class="max-h-[60vh] overflow-y-auto" />
              <template v-if="viewing.mother">
                <button class="btn-ghost mt-2 !px-2" :title="t('calendar.fullTextTitle')"
                  @click="motherOpen = !motherOpen">
                  <IconChevronDown :size="15" class="shrink-0 transition-transform" :class="motherOpen && '-rotate-180'" />
                  {{ t('calendar.fullText') }}
                </button>
                <RichText v-if="motherOpen" :text="viewing.mother.text" class="mt-2 max-h-[40vh] overflow-y-auto text-ink-2" />
              </template>
            </section>
            <section v-if="viewing.article.caption">
              <h3 class="mb-2 text-sm font-medium text-ink">{{ t('calendar.publishCaption') }}</h3>
              <p class="text-sm leading-6">{{ viewing.article.caption }}</p>
              <p v-if="viewing.article.tags" class="mt-2 text-sm text-ink-2">{{ viewing.article.tags }}</p>
              <template v-if="viewing.article.firstComment">
                <h4 class="mb-1 mt-4 text-sm font-medium text-ink">{{ t('calendar.firstComment') }}</h4>
                <pre class="whitespace-pre-wrap font-sans text-sm leading-6 text-ink-2">{{ viewing.article.firstComment }}</pre>
              </template>
            </section>

            <section>
              <h3 class="mb-2 text-sm font-medium text-ink">{{ t('calendar.createInfo') }}</h3>
              <dl class="grid grid-cols-[76px_1fr] gap-y-2 text-sm">
                <dt class="text-ink-2">{{ t('calendar.fieldDate') }}</dt>
                <dd>{{ viewing.article.date || t('calendar.unscheduled') }}</dd>
                <dt class="text-ink-2">{{ t('calendar.fieldAudience') }}</dt>
                <dd>{{ viewing.article.identity || '—' }}</dd>
                <dt class="text-ink-2">{{ t('calendar.fieldGoal') }}</dt>
                <dd class="leading-6">{{ viewing.article.intent || '—' }}</dd>
                <dt class="text-ink-2">{{ t('calendar.fieldSource') }}</dt>
                <dd class="leading-6">{{ viewing.article.source || '—' }}</dd>
                <dt class="text-ink-2">{{ t('calendar.fieldOpening') }}</dt>
                <dd>{{ viewing.article.openingType || '—' }}</dd>
                <dt class="text-ink-2">{{ t('calendar.fieldBrand') }}</dt>
                <dd>{{ viewing.article.product || t('calendar.productNone') }}</dd>
              </dl>
            </section>

            
            <section v-if="viewing.card && (viewing.card.script || viewing.card.analysis)" class="flex flex-col gap-2">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 class="text-sm font-medium text-ink">{{ t('calendar.basisTitle') }}</h3>
                <template v-if="!basisOpen">
                  <span class="text-sm text-ink-3">{{ viewing.card.script ? t('calendar.scriptChars', { n: viewing.card.script.length }) : t('calendar.scriptMissing') }}</span>
                  <span class="text-sm text-ink-3">· {{ viewing.card.analysis ? t('calendar.analyzed') : t('calendar.notAnalyzed') }}</span>
                </template>
                <a
                  v-if="viewing.card.sourceUrl"
                  :href="viewing.card.sourceUrl"
                  target="_blank"
                  class="btn-ghost !px-2"
                  :title="t('calendar.openSource')"
                  @click.stop
                >{{ t('calendar.sourceLink') }}</a>
                <button class="btn-ghost ml-auto !px-2" :aria-label="basisOpen ? t('calendar.collapseBasis') : t('calendar.expandBasis')" :title="basisOpen ? t('calendar.collapseBasis') : t('calendar.expandBasis')" @click="basisOpen = !basisOpen">
                  <IconChevronDown :size="15" class="shrink-0 transition-transform" :class="basisOpen && '-rotate-180'" />
                </button>
              </div>
              <template v-if="basisOpen">
                <template v-if="viewing.card.script">
                  <div class="flex items-center gap-2 text-sm text-ink">
                    {{ t('calendar.scriptTitle') }}
                    <span class="ml-auto text-sm text-ink-2">
                      {{ viewing.card.format === 'video' ? t('calendar.scriptVideo') : viewing.card.format === 'image' ? t('calendar.scriptImage') : t('calendar.scriptPlain') }}
                    </span>
                  </div>
                  <pre class="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-2 p-3 text-sm leading-6">{{ viewing.card.script }}</pre>
                </template>
                <template v-if="viewing.card.analysis">
                  <div class="mt-2 flex items-center gap-2 text-sm text-ink">
                    {{ t('calendar.analysisTitle') }}
                    <span v-if="viewing.card.analyzedAt" class="ml-auto text-sm text-ink-2">{{ viewing.card.analyzedAt }}</span>
                  </div>
                  <dl class="grid grid-cols-[92px_1fr] gap-y-2 text-sm">
                    <template v-for="sec in ANALYSIS_SECTIONS" :key="sec.key">
                      <dt class="text-ink-2">{{ sec.label }}</dt>
                      <dd class="leading-6">{{ viewing.card.analysis![sec.key] }}</dd>
                    </template>
                  </dl>
                </template>
                <p class="mt-1 text-sm leading-6 text-ink-3">
                  {{ t('calendar.fromSource', { title: viewing.card.sourceTitle || viewing.card.source }) }}
                </p>
              </template>
            </section>
          </div>
        </div>
      </div>
    </DetailModal>
  </div>
</template>
