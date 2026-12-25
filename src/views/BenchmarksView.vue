<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { benchmarks, isRemote, PLATFORM_META } from '../data/store'
import type { Benchmark } from '../data/store'
import ClientOnly from '../components/ClientOnly.vue'
import PlatformLogo from '../components/PlatformLogo.vue'
import SearchField from '../components/SearchField.vue'
import DetailDrawer from '../components/DetailDrawer.vue'
import type { DrawerItem } from '../components/DetailDrawer.vue'
import RichText from '../components/RichText.vue'
import { useToast } from '../lib/useToast'
import { useConfirm } from '../lib/useConfirm'
import { ChartLine as IconChartLine, ChevronDown as IconChevronDown, ChevronLeft as IconChevronLeft, ChevronRight as IconChevronRight, ChevronsUpDown as IconChevronsUpDown, ChevronUp as IconChevronUp, ExternalLink as IconExternalLink, Lightbulb as IconLightbulb, SlidersHorizontal as IconSlidersHorizontal, Target as IconTarget, Trash2 as IconTrash2 } from 'lucide-vue-next'
import ViralScopeModal from '../components/ViralScopeModal.vue'
import BenchmarkSearchModal from '../components/BenchmarkSearchModal.vue'

const { t } = useI18n()
const { toast } = useToast()
const { confirm } = useConfirm()
const labelOf = (p: string) => PLATFORM_META[p]?.label ?? p


const wan = (n: number | null) =>
  n == null ? '—' : n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万` : String(n)
const ago = (d: number | null) => (d == null ? '—' : d <= 0 ? t('benchmarks.today') : t('benchmarks.daysAgo', { n: d }))


const platforms = computed(() => [...new Set(benchmarks.map((b) => b.platform))])
const platform = ref('all')
const keyword = ref('')
const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  return benchmarks.filter((b) => {
    if (platform.value !== 'all' && b.platform !== platform.value) return false
    if (!q) return true
    return [b.nickname, b.desc, b.position, ...b.keywords].join(' ').toLowerCase().includes(q)
  })
})


type Col = 'score' | 'followers' | 'likesCollects' | 'works' | 'recentTopLikes' | 'lastPublishDays'
const cols = computed<{ key: Col; label: string; title: string }[]>(() => [
  { key: 'followers', label: t('benchmarks.colFollowers'), title: t('benchmarks.colFollowersTitle') },
  { key: 'likesCollects', label: t('benchmarks.colLikes'), title: t('benchmarks.colLikesTitle') },
  { key: 'works', label: t('benchmarks.colWorks'), title: t('benchmarks.colWorksTitle') },
  { key: 'recentTopLikes', label: t('benchmarks.colRecentTop'), title: t('benchmarks.colRecentTopTitle') },
  { key: 'lastPublishDays', label: t('benchmarks.colLastPublish'), title: t('benchmarks.colLastPublishTitle') },
])
const sort = ref<{ key: Col; dir: 1 | -1 }>({ key: 'score', dir: -1 })

function sortBy(key: Col) {
  const dir: 1 | -1 = key === sort.value.key ? (sort.value.dir * -1) as 1 | -1 : key === 'lastPublishDays' ? 1 : -1
  sort.value = { key, dir }
}

const sorted = computed(() => {
  const { key, dir } = sort.value
  return [...filtered.value].sort((a, b) => {
    const av = a[key], bv = b[key]
    if (av == null && bv == null) return 0
    if (av == null) return 1
    if (bv == null) return -1
    return (av - bv) * dir
  })
})


const PAGE_SIZE = 20
const page = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(sorted.value.length / PAGE_SIZE)))
const shown = computed(() => sorted.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE))
watch([platform, keyword, sort], () => (page.value = 1))


const openId = ref<string | null>(null)
const selected = computed(() => benchmarks.find((b) => b.id === openId.value) ?? null)
const drawerItems = computed<DrawerItem[]>(() =>
  sorted.value.map((b) => ({ id: b.id, title: b.nickname, url: b.url, coverImage: b.avatar })),
)


const scopeOpen = ref(false)

const searchOpen = ref(false)
function onSearchDone(saved: number) {
  searchOpen.value = false
  toast(t('benchmarks.toastAdded', { n: saved }))
}


async function archiveBenchmark(b: Benchmark) {
  const ok = await confirm({
    title: t('benchmarks.confirmTitle', { name: b.nickname }),
    message: t('benchmarks.confirmMessage'),
    confirmText: t('benchmarks.confirmText'),
  })
  if (!ok) return
  fetch(`/__benchmark?file=${encodeURIComponent(`content/${b.file}`)}`, { method: 'DELETE' })
    .then((resp) => resp.json())
    .then((o) => {
      if (!o.ok) return toast(o.action || o.error || t('benchmarks.toastFail'))
      toast(t('benchmarks.toastRemoved'))
      openId.value = null
    })
}
</script>

<template>
  <div class="flex flex-col gap-4">
    
    <div class="station-toolbar">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="keyword" :placeholder="t('benchmarks.searchPlaceholder')" :label="t('benchmarks.searchLabel')" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <ClientOnly v-if="isRemote" :what="t('benchmarks.add')" />
          <button v-else class="btn-ghost !px-2" :aria-label="t('benchmarks.add')" :title="t('benchmarks.add')" @click="searchOpen = true">
            <IconTarget :size="15" />
          </button>
          <button class="btn-ghost !px-2" :aria-label="t('benchmarks.scope')" :title="t('benchmarks.scope')" @click="scopeOpen = true">
            <IconSlidersHorizontal :size="15" />
          </button>
        </div>
      </div>

      <div v-if="platforms.length > 1" class="flex flex-wrap items-center gap-1">
        <button class="seg" :class="platform === 'all' && 'is-selected'" @click="platform = 'all'">
          {{ t('benchmarks.all') }} <span class="tabular-nums text-ink-3">{{ benchmarks.length }}</span>
        </button>
        <button
          v-for="p in platforms"
          :key="p"
          class="seg"
          :class="platform === p && 'is-selected'"
          @click="platform = p"
        >
          <PlatformLogo :platform="labelOf(p)" :size="14" />
          {{ labelOf(p) }} <span class="tabular-nums text-ink-3">{{ benchmarks.filter((b) => b.platform === p).length }}</span>
        </button>
      </div>
    </div>

    <div class="overflow-x-auto">
      <table class="w-full min-w-[880px] text-left text-sm">
        <thead>
          <tr class="bg-surface-2">
            <th class="w-12 px-4 py-3 text-right font-medium text-ink-2">
              <button
                class="inline-flex items-center gap-1 font-medium hover:text-ink"
                :class="sort.key === 'score' ? 'text-ink' : 'text-ink-2'"
                :title="t('benchmarks.sortTitle')"
                @click="sortBy('score')"
              >
                #
                <IconChevronDown v-if="sort.key === 'score' && sort.dir === -1" :size="13" />
                <IconChevronUp v-else-if="sort.key === 'score'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="opacity-40" />
              </button>
            </th>
            <th class="px-4 py-3 font-medium text-ink-2">{{ t('benchmarks.colAccount') }}</th>
            <th v-for="c in cols" :key="c.key" class="px-4 py-3 text-right font-medium text-ink-2">
              <button
                class="inline-flex items-center gap-1 font-medium text-ink-2 hover:text-ink"
                :class="sort.key === c.key ? 'text-ink' : 'text-ink-2'"
                :title="c.title"
                @click="sortBy(c.key)"
              >
                {{ c.label }}
                <IconChevronDown v-if="sort.key === c.key && sort.dir === -1" :size="13" />
                <IconChevronUp v-else-if="sort.key === c.key" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="opacity-40" />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(b, i) in shown"
            :key="b.id"
            class="cursor-pointer border-b border-line transition-colors last:border-0 hover:bg-surface-2"
            :title="t('benchmarks.viewAccount')"
            @click="openId = b.id"
          >
            <td class="px-4 py-3 text-right tabular-nums text-ink-3">{{ (page - 1) * PAGE_SIZE + i + 1 }}</td>
            <td class="px-4 py-3">
              <div class="flex items-center gap-3">
                <img
                  v-if="b.avatar"
                  :src="b.avatar"
                  :alt="b.nickname"
                  loading="lazy"
                  class="h-9 w-9 shrink-0 rounded-full object-cover"
                />
                <span
                  v-else
                  class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-2"
                >
                  <PlatformLogo :platform="labelOf(b.platform)" :size="16" />
                </span>
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate font-medium text-ink">{{ b.nickname }}</span>
                    <PlatformLogo :platform="labelOf(b.platform)" :size="12" />
                  </div>
                  <div class="truncate text-sm text-ink-2">
                    {{ [b.ipLocation, b.keywords.join('、')].filter(Boolean).join(' · ') || '—' }}
                  </div>
                </div>
              </div>
            </td>
            <td class="px-4 py-3 text-right font-medium tabular-nums text-ink">{{ wan(b.followers) }}</td>
            <td class="px-4 py-3 text-right font-medium tabular-nums text-ink">{{ wan(b.likesCollects) }}</td>
            <td class="px-4 py-3 text-right font-medium tabular-nums text-ink-2">{{ b.works ?? '—' }}</td>
            <td class="px-4 py-3 text-right font-medium tabular-nums text-ink" :title="b.recentSample ? t('benchmarks.recentTopTitle', { n: b.recentSample }) : ''">
              {{ wan(b.recentTopLikes) }}
            </td>
            <td class="px-4 py-3 text-right font-medium tabular-nums" :class="(b.lastPublishDays ?? 99) > 14 ? 'text-ink-3' : 'text-ink-2'">
              {{ ago(b.lastPublishDays) }}
            </td>
          </tr>
          <tr v-if="!shown.length">
            <td colspan="7" class="px-4 py-16 text-center text-sm text-ink-2">
              <template v-if="!benchmarks.length">{{ t('benchmarks.emptyNone') }}</template>
              <template v-else>{{ t('benchmarks.emptyNoMatch') }}</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="pageCount > 1" class="flex items-center justify-center gap-3 text-sm text-ink-2">
      <button class="btn !px-2 !py-1" :disabled="page === 1" :aria-label="t('benchmarks.prevPage')" :title="t('benchmarks.prevPage')" @click="page--">
        <IconChevronLeft :size="13" class="shrink-0" />
      </button>
      <span class="tabular-nums">{{ t('benchmarks.pageInfo', { page, count: pageCount, total: sorted.length }) }}</span>
      <button class="btn !px-2 !py-1" :disabled="page === pageCount" :aria-label="t('benchmarks.nextPage')" :title="t('benchmarks.nextPage')" @click="page++">
        <IconChevronRight :size="13" class="shrink-0" />
      </button>
    </div>
  </div>

  
  <BenchmarkSearchModal v-if="searchOpen" @close="searchOpen = false" @done="onSearchDone" />

  
  <ViralScopeModal v-if="scopeOpen" scope="benchmark" @close="scopeOpen = false" />

  
  <DetailDrawer
    :items="drawerItems"
    :current="openId || ''"
    :label="t('benchmarks.drawerLabel')"
    @select="(id) => (openId = id)"
    @close="openId = null"
  >
    <template #meta>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
        <span class="flex items-center gap-1.5">
          <PlatformLogo :platform="labelOf(selected!.platform)" :size="13" />
          {{ labelOf(selected!.platform) }}
        </span>
        <span v-if="selected!.ipLocation">{{ selected!.ipLocation }}</span>
        <span v-if="selected!.keywords.length">{{ selected!.keywords.join('、') }}</span>
        <span v-if="selected!.capturedAt" class="ml-auto tabular-nums text-ink-3">{{ t('benchmarks.addedAt', { date: selected!.capturedAt }) }}</span>
      </div>
    </template>

    <template #default>
      <p v-if="selected!.desc" class="text-sm leading-6 text-ink-2">
        <RichText :text="selected!.desc" />
      </p>

      <section class="mt-5">
        <h3 class="text-section text-ink">{{ t('benchmarks.statsTitle') }}</h3>
        <div class="mt-2 grid grid-cols-3 gap-x-6 gap-y-4">
          <div v-for="m in ([
            [t('benchmarks.statFollowers'), wan(selected!.followers)],
            [t('benchmarks.statLikes'), wan(selected!.likesCollects)],
            [t('benchmarks.statWorks'), selected!.works ?? '—'],
            [t('benchmarks.statRecentTop'), wan(selected!.recentTopLikes)],
            [t('benchmarks.statMedianLikes'), wan(selected!.recentMedianLikes)],
            [t('benchmarks.statLastPublish'), ago(selected!.lastPublishDays)],
          ] as [string, string][]) " :key="m[0]">
            <div class="text-sm text-ink-2">{{ m[0] }}</div>
            <div class="mt-0.5 text-lg font-medium tabular-nums text-ink">{{ m[1] }}</div>
          </div>
        </div>
      </section>

      <section v-if="selected!.position || selected!.why" class="mt-5">
        <h3 class="text-section text-ink">{{ t('benchmarks.whyTitle') }}</h3>
        <div class="mt-2 flex items-start gap-2 text-sm">
          <IconTarget :size="15" class="mt-1 shrink-0 text-ink-3" />
          <RichText class="text-ink-2" :text="selected!.why || selected!.position" />
        </div>
      </section>

      
      <section v-if="selected!.snapshots.length > 1" class="mt-5">
        <div class="flex items-center gap-1.5">
          <IconChartLine :size="15" class="shrink-0 text-ink-3" />
          <h3 class="text-section text-ink">{{ t('benchmarks.changesTitle') }}</h3>
        </div>
        <div class="mt-2 flex flex-col gap-1">
          <div v-for="(s, i) in selected!.snapshots" :key="i" class="text-sm leading-6 text-ink-2">
            <RichText :text="s" />
          </div>
        </div>
      </section>

      <section v-if="selected!.patterns.length" class="mt-5">
        <div class="flex items-center gap-1.5">
          <IconLightbulb :size="15" class="shrink-0 text-ink-3" />
          <h3 class="text-section text-ink">{{ t('benchmarks.learnTitle') }}</h3>
        </div>
        <ul class="mt-2 flex flex-col gap-1.5">
          <li v-for="(p, i) in selected!.patterns" :key="i" class="text-sm leading-6 text-ink-2">
            <RichText :text="p" />
          </li>
        </ul>
      </section>
    </template>

    <template #footer>
      <a
        v-if="selected!.url"
        :href="selected!.url"
        target="_blank"
        rel="noopener"
        class="btn shrink-0 !px-3"
        :title="t('benchmarks.openProfileTip')"
      >
        <IconExternalLink :size="15" class="shrink-0" />
        {{ t('benchmarks.openProfile') }}
      </a>
      <button class="btn-ghost shrink-0 !px-3 !text-red-600" :title="t('benchmarks.unmarkTip')" @click="archiveBenchmark(selected!)">
        <IconTrash2 :size="15" class="shrink-0" />
        {{ t('benchmarks.unmark') }}
      </button>
    </template>
  </DetailDrawer>

</template>
