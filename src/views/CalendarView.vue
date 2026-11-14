<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { articles, lastPublishSyncAt, TODAY, platformOf, ANALYSIS_SECTIONS, cardOf, motherOf, lanesOf, laneState, laneDue, laneJudgeable, judgeableLanes, versionKeyOf, products, type Article, type Lane, type Mother, type TopicCard } from '../data/store'
import PlatformLogo from '../components/PlatformLogo.vue'
import LandingLinks from '../components/LandingLinks.vue'
import SyncButton from '../components/SyncButton.vue'
import BentoSegmented from '../components/BentoSegmented.vue'
import BentoHeatmap from '../components/BentoHeatmap.vue'
import DetailModal from '../components/DetailModal.vue'
import AssetPreview from '../components/AssetPreview.vue'
import RichText from '../components/RichText.vue'
import { CalendarDays as IconCalendarDays, Check as IconCheck, ChevronDown as IconChevronDown, ChevronLeft as IconChevronLeft, ChevronRight as IconChevronRight, Copy as IconCopy, ExternalLink as IconExternalLink, X as IconX } from 'lucide-vue-next'

/** 发布日历 = 周/月/年三档排期面（原发布中心已并入本页）。
 *  一篇内容一条（各平台版本按「剥掉日期前缀的文件名」归组，与创作台同规则），
 *  点日期格或点卡在那一格旁边浮出当天泳道——一个平台一条，logo 认平台、状态只读。
 *  年档整屏一张滚动 53 周的发布热力。 */

// ---------- 内容归组（一内容一组，组内平台泳道） ----------
interface PubGroup {
  key: string
  title: string
  /** 品牌（组内各版一致——建卡时从作品卡写进每一版版式）；空 = 人格内容 */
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

// ---------- 品牌筛选（多品牌推广防冲突：同一时间窗只主推一个品牌） ----------
/** 没关联品牌的稿在筛选菜单里叫什么 */
const PERSONAL = '不关联品牌'
const productFilter = ref('')
/** 筛选胶囊 = config/products.json 添加的 + 稿里实际写过的（后者让手填的新品牌立刻可筛，不必先改 config） */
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

/** 品牌下拉：一排胶囊和站内页签撞脸，收成一颗触发钮，菜单只列名字 */
const brandOpen = ref(false)
const brandItems = computed(() => ['全部', PERSONAL, ...productOptions.value])
function pickBrand(p: string) {
  productFilter.value = p === '全部' ? '' : p
  brandOpen.value = false
}

function dueDate(g: PubGroup) {
  const dates = g.items.map((a) => a.date).filter((d): d is string => !!d)
  return dates.length ? dates.sort()[0]! : ''
}

/** 这一条还差几个账号没发：只数判得了的泳道，「没采到」不算「没发」 */
function unpublishedCount(g: PubGroup) {
  return judgeableLanes(g.lanes).filter((l) => laneState(l) !== 'published').length
}

/** 分母只数判得了的泳道：某平台后台登录掉了，那一格是「没采到」不是「没发」 */
function scoredLanes(g: PubGroup) {
  return judgeableLanes(g.lanes)
}
const allPublished = (g: PubGroup) => {
  const judged = scoredLanes(g)
  return judged.length > 0 && judged.every((l) => laneState(l) === 'published')
}

/** 一条内容在版面上的颜色只看一件事：到期了还没发＝红，全发完＝绿，其余按推进程度 */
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
const STATUS_TIP: Record<GroupStatus, string> = {
  overdue: '到期未发', published: '全部已发', draft: '草稿已保存', pending: '待存草稿', unknown: '未检测',
}

/** 读数缺口一句话：机器还没采到 ≠ 平台没给这项 ≠ 人的活——三种说清，别把没采到说成未补齐 */
function dataGapLabel(g: PubGroup) {
  const gaps = g.items.filter((a) => !a.metricsFilled)
  if (gaps.every((a) => a.dataState === 'platform_gap')) return '平台没给这项'
  if (gaps.every((a) => a.dataState === 'not_collected')) return '还没采到'
  return '部分数据不全'
}
function dataGapTitle(g: PubGroup) {
  const gaps = g.items.filter((a) => !a.metricsFilled)
  const noCollect = gaps.filter((a) => a.dataState === 'not_collected').length
  const platformGap = gaps.filter((a) => a.dataState === 'platform_gap').length
  const parts: string[] = []
  if (noCollect) parts.push(`${noCollect} 篇还没采到（后台没有逐篇数据或没采到）`)
  if (platformGap) parts.push(`${platformGap} 篇平台没给这项`)
  return parts.join('；')
}
// ---------- 日期算式：一切都从「锚定那一天」推 ----------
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
/** 先归到 1 号再加月，月底锚定时不会跳进下个月（10-31 +1 月 ≠ 12-01） */
const addMonths = (s: string, n: number) => {
  const d = fromIso(s)
  d.setDate(1)
  d.setMonth(d.getMonth() + n)
  return toIso(d)
}
/** 周一为一周开始 */
const mondayOf = (s: string) => addDays(s, -((fromIso(s).getDay() + 6) % 7))
const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const weekdayOf = (s: string) => WEEKDAYS[(fromIso(s).getDay() + 6) % 7]!

type Mode = 'week' | 'month' | 'year'
const mode = ref<Mode>('month')
const MODE_ITEMS: { id: Mode; label: string }[] = [{ id: 'week', label: '周' }, { id: 'month', label: '月' }, { id: 'year', label: '年' }]
const anchor = ref<string>(TODAY)
const selected = ref<string>(TODAY)
/** 从日历点进弹层的那一条：弹层跟着高亮，人才找得着刚点的那张卡 */
const activeKey = ref('')

const monthLabel = computed(() => {
  const a = fromIso(anchor.value)
  return `${a.getFullYear()} 年 ${a.getMonth() + 1} 月`
})
const rangeLabel = computed(() => {
  if (mode.value === 'year') {
    const cn = (iso: string) => {
      const d = fromIso(iso)
      return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`
    }
    return `${cn(heatDays.value[0]?.date ?? TODAY)} – ${cn(heatDays.value.at(-1)?.date ?? TODAY)}`
  }
  if (mode.value === 'month') return monthLabel.value
  const s = fromIso(mondayOf(anchor.value))
  const e = fromIso(addDays(mondayOf(anchor.value), 6))
  const y = s.getFullYear() === e.getFullYear() ? `${s.getFullYear()} 年 ` : ''
  return s.getMonth() === e.getMonth()
    ? `${y}${s.getMonth() + 1} 月 ${s.getDate()} – ${e.getDate()} 日`
    : `${y}${s.getMonth() + 1} 月 ${s.getDate()} 日 – ${e.getMonth() + 1} 月 ${e.getDate()} 日`
})

/** 一组挂在它最早有日期的那一格 */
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

/** 月格窄，一格只摊两条；周日历宽，摊到四条 */
const cellCap = computed(() => (mode.value === 'month' ? 2 : 4))

function shift(n: number) {
  if (mode.value === 'year') return
  anchor.value = mode.value === 'month' ? addMonths(anchor.value, n) : addDays(anchor.value, n * 7)
}

// ---------- 当天弹层：贴着点的那一格浮出，不再常驻一栏 ----------
const POP_W = 408
const pop = ref<{ iso: string; el: HTMLElement } | null>(null)
const popEl = ref<HTMLElement | null>(null)
const popPos = ref({ left: 0, top: 0 })
const dayLabel = (iso: string) => {
  const d = fromIso(iso)
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`
}
/** 那一天摊出来的几条：挂在格子上的那条优先，另有些版本的发布日期比整组最早那天晚（年档点的就是这些日子） */
function groupsOn(iso: string) {
  const anchored = byDate.value[iso]
  if (anchored?.length) return anchored
  return groups.value.filter((g) => g.items.some((a) => a.date === iso))
}
const popGroups = computed(() => (pop.value ? groupsOn(pop.value.iso) : []))

/** 优先挂在触发格下方，放不下翻到上方；左右收进视口内 */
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

/** 点格子：先把锚定一起带走，切视图档时落在选中的那一天；那天有稿才浮出弹层 */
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

/** 换视图档、换品牌先关掉弹层：底下的列表已经换了，浮着的那一层不能留 */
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

// ---------- 年档：滚动 53 周的发布热力 ----------
const HEAT_WEEKS = 53
/** 只数真发出去的版：热力看的是哪天真的交了活，在箱与未推的归「今日」那两格催。 */
const publishedByDate = computed(() => {
  const map = new Map<string, number>()
  for (const g of groups.value) {
    for (const a of g.items) {
      if (a.status === 'published' && a.date) map.set(a.date, (map.get(a.date) ?? 0) + 1)
    }
  }
  return map
})
/** 周日为一列开始，最后一列落在今天所在那周；窗口固定 53 周，和 GitHub 那张图一样铺满 */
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

// 吸顶工具条的高度要让日历面自己算：整面撑满一屏，格子不会被工具条挤掉半行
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

// ---------- 泳道展示 ----------
function laneLink(l: Lane) {
  const a = l.article
  if (!a) return ''
  // 键是账号 id：同平台两个账号的发布链接各归各
  return a.publishLinks[l.account] || a.detected[l.account]?.url || ''
}

/** 这一格现在什么状态：界面上只出这四个词，「没采到」与「没建」另说 */
function laneLabel(l: Lane) {
  if (!l.article) return '还没建'
  if (laneState(l) === 'published') {
    const at = l.article.detected[l.account]?.publishedAt
    return at ? `已发布 · ${at.slice(5, 10)}` : '已发布'
  }
  if (laneState(l) === 'drafted') return `草稿已保存 · ${l.article.draftPushed[l.account].slice(5, 10)}`
  if (!laneJudgeable(l)) return '未检测'
  return '未存草稿'
}
function laneInk(l: Lane) {
  if (!l.article || !laneJudgeable(l)) return 'text-ink-3'
  if (laneState(l) === 'published') return 'text-success'
  return 'text-ink-2'
}

function publishPack(a: Article) {
  return [a.copy, '', '—— 发布配文 ——', a.caption, '', a.tags, a.firstComment && ['—— 首评引导 ——', a.firstComment].join('\n')].filter(Boolean).join('\n')
}

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text) } catch { /* 剪贴板不可用时不打扰 */ }
}

// 查看内容弹层：点整条泳道打开——成品（图卡/视频 + 正文 + 配文 + 创作信息）为主，
// 复刻依据默认收起在底部，要给「成品 ↔ 原料」留一条回看的路。
const viewing = ref<{ article: Article; account: string; card: TopicCard | null; mother: Mother | null } | null>(null)
const basisOpen = ref(false)
/** 短文案版的长正文母本默认收起：发出去的是文案段，母本只供回看 */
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
        <div class="flex shrink-0 items-center gap-1">
          <button v-if="mode !== 'year'" class="btn-ghost !px-2 !py-1" aria-label="上一页" title="上一页" @click="shift(-1)">
            <IconChevronLeft :size="15" />
          </button>
          <span class="min-w-[11rem] text-center text-[15px] font-medium tabular-nums text-ink">{{ rangeLabel }}</span>
          <button v-if="mode !== 'year'" class="btn-ghost !px-2 !py-1" aria-label="下一页" title="下一页" @click="shift(1)">
            <IconChevronRight :size="15" />
          </button>
        </div>
        <BentoSegmented label="视图" :items="MODE_ITEMS" :model-value="mode" @update:model-value="mode = $event as Mode" />

        <div class="ml-auto flex shrink-0 items-center gap-2">
          <SyncButton task="publish-check" :at="lastPublishSyncAt" quiet />
          <button class="btn-ghost !px-2" aria-label="回到今天" title="回到今天" @click="gotoToday">
            <IconCalendarDays :size="15" />
          </button>
        </div>
      </div>

      <!-- 品牌筛选：多品牌推广，一个时间窗只主推一个品牌 -->
      <div v-if="productOptions.length" class="relative flex self-start">
        <button
          class="seg !py-1"
          aria-haspopup="menu"
          :aria-expanded="brandOpen"
          :aria-label="`品牌筛选：${productFilter || '全部'}`"
          :title="`品牌筛选：${productFilter || '全部'}`"
          @click="brandOpen = !brandOpen"
        >
          <span class="text-ink-3">品牌</span>
          {{ productFilter || '全部' }}
          <IconChevronDown :size="14" class="shrink-0" />
        </button>
        <template v-if="brandOpen">
          <div class="fixed inset-0 z-20" @click="brandOpen = false" />
          <div class="absolute left-0 top-full z-30 mt-1.5 flex w-[15rem] flex-col rounded-lg border border-line bg-surface p-1.5 shadow-neo">
            <button
              v-for="p in brandItems"
              :key="p"
              class="btn-ghost !justify-start"
              :class="p === '全部' ? !productFilter && 'is-selected' : productFilter === p && 'is-selected'"
              @click="pickBrand(p)"
            >
              <span class="w-[13px] shrink-0">
                <IconCheck v-if="p === '全部' ? !productFilter : productFilter === p" :size="13" />
              </span>
              {{ p }}
            </button>
          </div>
        </template>
      </div>
    </div>

    <!-- ============ 排期面（周/月）：格与格只用发丝线分开，整面撑满一屏 ============ -->
    <div
      v-if="mode !== 'year'"
      class="flex min-h-[520px] min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-neo lg:h-[calc(100vh-var(--station-tabs-h,0px)-var(--cal-toolbar-h,0px)-32px)]"
    >
      <!-- 周历每一列自己报「几号·星期几」，上面那行星期头就是重复 -->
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
          <!-- 日期头：今天是一颗实心块，选中那一天只把数字提亮，跨月的只压暗数字 -->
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

          <!-- 一篇内容一条：左边一条状态色，右下角平台标记 -->
          <button
            v-for="g in c.items.slice(0, cellCap)"
            :key="g.key"
            data-cal-chip
            class="relative flex min-w-0 shrink-0 cursor-pointer flex-col gap-1 rounded-md py-1 pl-3 pr-1.5 text-left transition-colors"
            :class="g.key === activeKey && c.iso === selected ? 'bg-surface ring-1 ring-accent/70' : 'hover:bg-surface-2'"
            :title="`${g.title} · ${STATUS_TIP[groupStatus(g)]}${g.product ? ` · ${g.product}` : ''}`"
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
                :title="`${l.platform}${!l.article ? '（还没建）' : laneJudgeable(l) ? '' : '（未检测）'}`"
              >
                <PlatformLogo :platform="l.platform" :size="10" />
              </span>
            </span>
          </button>
          <span v-if="c.items.length > cellCap" class="shrink-0 pl-3 text-xs tabular-nums text-ink-3">
            还有 {{ c.items.length - cellCap }} 条
          </span>
        </div>
      </div>
    </div>

    <!-- ============ 年档：滚动 53 周的发布热力，一格一天，深浅 = 当天发出几版 ============ -->
    <div
      v-else
      class="flex min-w-0 flex-col overflow-auto rounded-xl border border-line bg-surface shadow-neo"
    >
      <h3 class="px-5 pt-5 pb-4 text-[15px] font-medium text-ink">
        近一年共发出
        <b class="tabular-nums" style="font-family: var(--font-metric)">{{ heatTotal }}</b>
        版
      </h3>

      <div class="px-5 pb-5">
        <BentoHeatmap :days="heatDays" :today="TODAY" :selected="selected" unit="版" @select="pickDay" />
        <div class="flex items-center justify-end gap-1 pt-3 text-xs text-ink-3">
          <span class="mr-1.5">少</span>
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
          <span class="ml-1.5">多</span>
        </div>
      </div>
    </div>

    <!-- ============ 当天弹层：贴着点的那一格浮出那天的泳道 ============ -->
    <Teleport to="body">
      <div v-if="pop" class="fixed inset-0 z-[2040]" @click="closePop" />
      <div
        v-if="pop"
        ref="popEl"
        role="dialog"
        :aria-label="`${dayLabel(pop.iso)} 排期`"
        class="fixed z-[2050] flex flex-col overflow-hidden rounded-[var(--app-radius-lg)] border border-line bg-surface shadow-neo-lg"
        :style="{ left: `${popPos.left}px`, top: `${popPos.top}px`, width: `${POP_W}px` }"
      >
        <header class="flex shrink-0 items-baseline gap-2 border-b border-line px-3.5 py-2.5">
          <h3 class="text-sm font-medium tabular-nums text-ink">{{ dayLabel(pop.iso) }}</h3>
          <span class="text-xs text-ink-3">{{ weekdayOf(pop.iso) }}</span>
          <span class="text-xs tabular-nums text-ink-3">{{ popGroups.length }} 条</span>
          <button class="btn-ghost ml-auto self-center !px-2" title="收起" aria-label="收起" @click="closePop">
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
              <span v-if="g.product" class="chip shrink-0 !px-1.5 !py-0" :title="`品牌：${g.product}`">{{ g.product }}</span>
            </div>
            <p v-if="unpublishedCount(g)" class="text-xs tabular-nums text-ink-2">
              {{ unpublishedCount(g) }} 个账号没发
            </p>
            <p
              v-else-if="g.items.length && !g.items.every((a) => a.metricsFilled) && allPublished(g)"
              class="text-xs text-ink-3"
              :title="dataGapTitle(g)"
            >{{ dataGapLabel(g) }}</p>

            <!-- 平台泳道：logo 认平台，整行点开这一版的全貌 -->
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
                    class="btn-ghost !px-1 !py-1"
                    aria-label="平台原文"
                    title="平台原文"
                    @click.stop
                  >
                    <IconExternalLink :size="13" />
                  </a>
                  <button
                    class="btn-ghost !px-1 !py-1"
                    aria-label="复制发布包"
                    title="复制发布包"
                    @click.stop="copy(publishPack(l.article))"
                  >
                    <IconCopy :size="13" />
                  </button>
                </span>
              </div>
            </div>

            <LandingLinks :landing="g.items[0]!.landing" />
          </article>
        </div>
      </div>
    </Teleport>

    <!-- ============ 查看内容弹层：图卡/视频成果 + 正文 + 配文 ============ -->
    <DetailModal v-if="viewing" @close="viewing = null">
      <template #title>{{ viewing.article.title }}</template>
      <div class="flex flex-col gap-5">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span class="flex items-center gap-2 text-sm text-ink">
            <PlatformLogo :platform="platformOf(viewing.account)" :size="18" />
            {{ platformOf(viewing.account) }}
          </span>
          <span class="text-sm text-ink-2 tabular-nums">{{ viewing.article.date || '未排期' }}</span>
          <a
            v-if="viewing.article.publishLinks[viewing.account] || viewing.article.detected[viewing.account]?.url"
            :href="viewing.article.publishLinks[viewing.account] || viewing.article.detected[viewing.account]!.url"
            target="_blank"
            class="text-sm text-accent hover:underline"
          >平台原文 ↗</a>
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
                <button class="btn-ghost mt-2 !px-2" :title="'各平台共用的长正文，不会发布'"
                  @click="motherOpen = !motherOpen">
                  <IconChevronDown :size="15" class="shrink-0 transition-transform" :class="motherOpen && '-rotate-180'" />
                  完整文案
                </button>
                <RichText v-if="motherOpen" :text="viewing.mother.text" class="mt-2 max-h-[40vh] overflow-y-auto text-ink-2" />
              </template>
            </section>
            <section v-if="viewing.article.caption">
              <h3 class="mb-2 text-sm font-medium text-ink">发布配文</h3>
              <p class="text-sm leading-6">{{ viewing.article.caption }}</p>
              <p v-if="viewing.article.tags" class="mt-2 text-sm text-ink-2">{{ viewing.article.tags }}</p>
              <template v-if="viewing.article.firstComment">
                <h4 class="mb-1 mt-4 text-sm font-medium text-ink">首评引导</h4>
                <pre class="whitespace-pre-wrap font-sans text-sm leading-6 text-ink-2">{{ viewing.article.firstComment }}</pre>
              </template>
            </section>

            <section>
              <h3 class="mb-2 text-sm font-medium text-ink">创作信息</h3>
              <dl class="grid grid-cols-[76px_1fr] gap-y-2 text-sm">
                <dt class="text-ink-2">日期</dt>
                <dd>{{ viewing.article.date || '未排期' }}</dd>
                <dt class="text-ink-2">写给谁</dt>
                <dd>{{ viewing.article.identity || '—' }}</dd>
                <dt class="text-ink-2">想达到什么</dt>
                <dd class="leading-6">{{ viewing.article.intent || '—' }}</dd>
                <dt class="text-ink-2">灵感来源</dt>
                <dd class="leading-6">{{ viewing.article.source || '—' }}</dd>
                <dt class="text-ink-2">怎么开头</dt>
                <dd>{{ viewing.article.openingType || '—' }}</dd>
                <dt class="text-ink-2">品牌</dt>
                <dd>{{ viewing.article.product || '不关联品牌' }}</dd>
              </dl>
            </section>

            <!-- 复刻依据：脚本与拆解的本体在来源采集卡上，作品卡只带回链——发完后从这里回看原料 -->
            <section v-if="viewing.card && (viewing.card.script || viewing.card.analysis)" class="flex flex-col gap-2">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 class="text-sm font-medium text-ink">复刻依据</h3>
                <template v-if="!basisOpen">
                  <span class="text-sm text-ink-3">{{ viewing.card.script ? `原文 ${viewing.card.script.length} 字` : '缺原文' }}</span>
                  <span class="text-sm text-ink-3">· {{ viewing.card.analysis ? '已拆解' : '未拆解' }}</span>
                </template>
                <a
                  v-if="viewing.card.sourceUrl"
                  :href="viewing.card.sourceUrl"
                  target="_blank"
                  class="btn-ghost !px-2"
                  title="打开来源原文"
                  @click.stop
                >来源原文 ↗</a>
                <button class="btn-ghost ml-auto !px-2" :aria-label="basisOpen ? '收起依据' : '展开原文与拆解'" :title="basisOpen ? '收起依据' : '展开原文与拆解'" @click="basisOpen = !basisOpen">
                  <IconChevronDown :size="15" class="shrink-0 transition-transform" :class="basisOpen && '-rotate-180'" />
                </button>
              </div>
              <template v-if="basisOpen">
                <template v-if="viewing.card.script">
                  <div class="flex items-center gap-2 text-sm text-ink">
                    原文
                    <span class="ml-auto text-sm text-ink-2">
                      {{ viewing.card.format === 'video' ? '视频 · 全程口播逐字稿' : viewing.card.format === 'image' ? '图文 · 图上文字' : '来源原文' }}
                    </span>
                  </div>
                  <pre class="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-2 p-3 text-sm leading-6">{{ viewing.card.script }}</pre>
                </template>
                <template v-if="viewing.card.analysis">
                  <div class="mt-2 flex items-center gap-2 text-sm text-ink">
                    爆款拆解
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
                  来自《{{ viewing.card.sourceTitle || viewing.card.source }}》
                </p>
              </template>
            </section>
          </div>
        </div>
      </div>
    </DetailModal>
  </div>
</template>
