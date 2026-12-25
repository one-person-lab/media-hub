<script setup lang="ts">

import { errLine } from '../utils/failText'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { PLATFORM_META, absorbBroadcasts, accounts, accountLabel, isRemote, stopRunningJob } from '../data/store'
import { countText } from '../utils/count'
import ClientOnly from './ClientOnly.vue'
import PlatformLogo from './PlatformLogo.vue'
import SelectMenu from './SelectMenu.vue'
import {
  Flame as IconFlame,
  Images as IconImages,
  LoaderCircle as IconLoaderCircle,
  Search as IconSearch,
  Square as IconSquare,
  X as IconX,
} from 'lucide-vue-next'

const { t } = useI18n()
const emit = defineEmits<{ (e: 'close'): void; (e: 'done', saved: number): void }>()

const labelOf = (p: string) => PLATFORM_META[p]?.label ?? p

interface Candidate {
  platform: string
  id: string
  title: string
  author: string
  likes: string
  format: string
  url: string
  cover: string
  keyword: string
  publishedAt: string
  heat: number
  
  captured?: boolean
}

const rows = ref<Candidate[]>([])
const kw = ref('')
const gate = ref({ minLikes: 0, withinDays: 0 })

const poolAt = ref('')

const skipped = ref(0)

const lastKeywords = ref('')

const PLATS = ['xiaohongshu', 'douyin']
const plat = ref('xiaohongshu')

const acctOptions = computed(() => accounts.filter((a) => a.key === plat.value || a.platform === labelOf(plat.value)))
const acctSelectOptions = computed(() => acctOptions.value.map((a) => ({ value: a.key, label: accountLabel(a.id) })))
const acctPick = ref('')
const acctKey = computed({
  get: () => {
    const opts = acctOptions.value
    return opts.some((a) => a.key === acctPick.value) ? acctPick.value : opts[0]?.key || ''
  },
  set: (v) => { acctPick.value = v },
})

const poolAccount = ref('')
const poolAccountLabel = computed(() => {
  const a = accounts.find((x) => x.key === poolAccount.value)
  return a ? accountLabel(a.id) : poolAccount.value
})


type Current = { platform: string | null; phase: string; done?: number; total?: number; note?: string }
type Job = {
  task?: string
  startedAt?: number
  running?: boolean
  exitCode?: number
  error?: string
  stopped?: boolean
  stopping?: boolean
  progress?: { platforms?: string[]; current?: Current | null } | null
}
const phase = ref<'idle' | 'search' | 'capture'>('idle')
const busy = computed(() => phase.value !== 'idle')
const searching = computed(() => phase.value === 'search')
const capturing = computed(() => phase.value === 'capture')
const current = ref<Current | null>(null)
const elapsed = ref(0)
const err = ref('')

const note = ref('')

const stopping = ref(false)

const p2 = (n: number) => String(n).padStart(2, '0')
const clock = (sec: number) => `${Math.floor(sec / 60)}:${p2(Math.floor(sec) % 60)}`

const statusLine = computed(() => {
  const head = capturing.value ? t('viral.search.headCapturing') : t('viral.search.headSearching')
  const c = current.value
  const detail = c
    ? ` · ${(c.platform ? `${labelOf(c.platform)} ` : '') + c.phase + (Number.isFinite(c.total) ? ` ${c.done ?? 0}/${c.total}` : '')}`
    : ''
  return t('viral.search.statusLine', { head, time: clock(elapsed.value), detail })
})

const captureLine = computed(() => {
  const c = current.value
  const step = c && Number.isFinite(c.total) ? ` ${c.done ?? 0}/${c.total}` : ''
  return t('viral.search.captureLine', { time: clock(elapsed.value), detail: `${c ? c.phase : ''}${step}` })
})

let poll: ReturnType<typeof setInterval> | null = null
let ticker: ReturnType<typeof setInterval> | null = null

let poolTick: ReturnType<typeof setInterval> | null = null
function clearWatch() {
  if (poll) clearInterval(poll)
  if (ticker) clearInterval(ticker)
  if (poolTick) clearInterval(poolTick)
  poll = ticker = poolTick = null
  current.value = null
}

async function startTask(task: string, arg: string) {
  const r = await (
    await fetch('/__run-script', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task, arg }) })
  ).json()
  if (!r.ok) throw new Error(r.error || t('viral.search.startFail'))
  return r.startedAt as number
}


function watch(task: string, startedAt: number, onDone: (job: Job) => void) {
  elapsed.value = Math.round((Date.now() - startedAt) / 1000)
  ticker = setInterval(() => (elapsed.value = Math.round((Date.now() - startedAt) / 1000)), 1000)
  poll = setInterval(async () => {
    let job: Job | null = null
    try {
      job = (await (await fetch(`/__run-script?startedAt=${startedAt}`)).json()).job
    } catch {
      return 
    }
    if (!job || job.task !== task || job.startedAt !== startedAt) return
    if (job.running) {
      current.value = job.progress?.current ?? null
      stopping.value = !!job.stopping
      return
    }
    clearWatch()
    onDone(job)
  }, 2000)
}

async function loadPool() {
  try {
    const o = await (await fetch('/__viral-search')).json()
    if (!o?.ok) return
    rows.value = (o.rows ?? []) as Candidate[]
    poolAt.value = o.at || ''
    poolAccount.value = o.account || ''
    skipped.value = o.alreadyCollected ?? 0
    lastKeywords.value = (o.keywords ?? []).join('，')
    gate.value = { minLikes: o.minLikes ?? 0, withinDays: o.withinDays ?? 0 }
    
    const last = (o.platforms ?? [])[0]
    if (PLATS.includes(last)) plat.value = last
  } catch {
    
  }
}

async function search() {
  if (busy.value) return
  const kws = kw.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
  if (!kws.length) return
  err.value = ''
  note.value = ''
  stopping.value = false
  picked.value = []
  rows.value = [] 
  skipped.value = 0
  phase.value = 'search'
  poolTick = setInterval(loadPool, 2000)
  try {
    watch('viral-search', await startTask('viral-search', `${plat.value}${acctKey.value ? `@${acctKey.value}` : ''}:${kws.join(',')}`), async (job) => {
      phase.value = 'idle'
      stopping.value = false
      await loadPool()
      if (job.stopped) note.value = t('viral.search.stoppedSearch', { n: shown.value.length })
      else if (job.exitCode !== 0) err.value = job.error || t('viral.search.searchFail')
    })
  } catch (e) {
    clearWatch()
    phase.value = 'idle'
    err.value = errLine(e, t('viral.search.searchFail'))
  }
}

async function stop() {
  if (!busy.value || stopping.value) return
  
  const r = await stopRunningJob('sync', capturing.value ? 'viral-capture' : 'viral-search')
  if (r.ok) stopping.value = true
  else err.value = r.error || t('viral.search.stopFail')
}


const picked = ref<string[]>([])

const shown = computed(() => rows.value.filter((r) => !r.captured))

const collectedCount = computed(() => skipped.value + rows.value.filter((r) => r.captured).length)
const chosen = computed(() => shown.value.filter((r) => picked.value.includes(r.id)))
function toggle(id: string) {
  picked.value = picked.value.includes(id) ? picked.value.filter((x) => x !== id) : [...picked.value, id]
}

async function capture() {
  if (busy.value || !chosen.value.length) return
  err.value = ''
  note.value = ''
  stopping.value = false
  const before = new Set(rows.value.filter((r) => r.captured).map((r) => r.id))
  const ids = chosen.value.map((r) => r.id)
  phase.value = 'capture'
  try {
    watch('viral-capture', await startTask('viral-capture', ids.join(',')), async (job) => {
      phase.value = 'idle'
      stopping.value = false
      picked.value = []
      await loadPool()
      const saved = rows.value.filter((r) => r.captured && !before.has(r.id)).length
      if (job.stopped) {
        note.value = t('viral.search.stoppedCapture', { n: saved })
        if (saved) emit('done', saved)
        return
      }
      if (job.exitCode !== 0) {
        err.value = job.error || t('viral.search.captureFail')
        return
      }
      if (!saved) {
        err.value = t('viral.search.alreadyCollected')
        return
      }
      emit('done', saved)
    })
  } catch (e) {
    phase.value = 'idle'
    err.value = errLine(e, t('viral.search.captureFail'))
  }
}


let releaseAbsorb: (() => void) | null = null

onMounted(async () => {
  releaseAbsorb = absorbBroadcasts()
  await loadPool()
  kw.value = lastKeywords.value
  
  try {
    const { job } = await (await fetch('/__run-script')).json()
    if (job?.running && (job.task === 'viral-search' || job.task === 'viral-capture')) {
      phase.value = job.task === 'viral-capture' ? 'capture' : 'search'
      stopping.value = !!job.stopping
      if (phase.value === 'search') poolTick = setInterval(loadPool, 2000)
      watch(job.task, job.startedAt, async (job) => {
        phase.value = 'idle'
        stopping.value = false
        await loadPool()
        if (job.stopped) note.value = job.task === 'viral-capture' ? t('viral.search.stoppedOnly') : t('viral.search.stoppedSearch', { n: shown.value.length })
      })
    }
  } catch {
    
  }
})
onBeforeUnmount(() => {
  clearWatch()
  releaseAbsorb?.()
  releaseAbsorb = null
})

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && !busy.value) emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

const needAuth = computed(() => /登录|扫码|风控|验证码/.test(err.value))

const metaOf = (v: Candidate) => [labelOf(v.platform), v.publishedAt, v.keyword].filter(Boolean).join(' · ')
</script>

<template>
  <div v-dialog="t('viral.search.title')" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="!busy && emit('close')" />
    <div class="card modal-card relative z-10 max-w-2xl">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div class="flex items-center gap-2 text-sm font-medium">
          <IconFlame :size="15" />
          {{ t('viral.search.title') }}
        </div>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="t('viral.search.closeTitle')" :aria-label="t('common.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body p-5">
        <div class="flex items-center gap-2">
          <div class="flex shrink-0 items-center gap-1">
            <button
              v-for="p in PLATS"
              :key="p"
              class="seg"
              :class="plat === p && 'is-selected'"
              :disabled="busy"
              @click="plat = p"
            >{{ labelOf(p) }}</button>
          </div>
          <SelectMenu
            v-model="acctKey"
            class="w-36 shrink-0 !py-1.5 text-sm"
            :options="acctSelectOptions"
            :disabled="busy || !acctOptions.length"
            :label="t('viral.search.accountLabel')"
            :title="t('viral.search.accountTitle')"
          />
          <input
            v-model="kw"
            :disabled="busy"
            class="input min-w-0 flex-1 !px-3 !py-1.5"
            :placeholder="t('viral.search.kwPlaceholder')"
            :aria-label="t('viral.search.kwLabel')"
            @keyup.enter="search"
          />
          <button
            v-if="!busy"
            class="btn btn-primary shrink-0 !px-2.5 !py-1.5"
            :disabled="!kw.trim()"
            :title="t('viral.search.searchTitle')"
            :aria-label="t('viral.search.searchTitle')"
            @click="search"
          >
            <IconSearch :size="15" />
          </button>
          <button
            v-else
            class="btn shrink-0 !px-2.5 !py-1.5"
            :disabled="stopping"
            :title="stopping ? t('viral.search.stopping') : t('viral.search.stop')"
            :aria-label="stopping ? t('viral.search.stopping') : t('viral.search.stop')"
            @click="stop"
          >
            <IconSquare :size="15" />
          </button>
        </div>

        <ClientOnly v-if="isRemote" :what="t('viral.search.remoteWhat')" class="mt-4" />

        <template v-else>
          
          <p v-if="searching" class="mt-3 flex items-center gap-2 text-aux tabular-nums text-ink-3">
            <IconLoaderCircle :size="13" class="shrink-0 animate-spin" />
            {{ statusLine }}
          </p>
          <p v-if="!searching && poolAccountLabel" class="mt-3 text-aux tabular-nums text-ink-3">{{ t('viral.search.poolAccount', { account: poolAccountLabel }) }}</p>
          <p v-if="!searching && !shown.length" class="mt-4 rounded-bento border border-line bg-surface px-6 py-10 text-center">
            <IconImages :size="28" class="mx-auto text-ink-3" />
            <span v-if="poolAt && collectedCount" class="mt-3 block text-sm text-ink-2">{{ t('viral.search.emptyAllCollected', { n: collectedCount }) }}</span>
            <span v-else-if="poolAt" class="mt-3 block text-sm text-ink-2">
              {{ t('viral.search.emptyNone', { days: gate.withinDays, likes: countText(gate.minLikes) }) }}
            </span>
            <span v-else class="mt-3 block text-sm text-ink-2">{{ t('viral.search.emptyNever') }}</span>
          </p>

          <ul v-if="shown.length" class="mt-3 flex flex-col divide-y divide-line rounded-inset border border-line">
            <li v-for="v in shown" :key="v.id">
              <button class="flex w-full items-center gap-3 px-3 py-2.5 text-left" @click="toggle(v.id)">
                <input
                  type="checkbox"
                  class="h-3.5 w-3.5 shrink-0 accent-accent"
                  :checked="picked.includes(v.id)"
                  @click.stop="toggle(v.id)"
                />
                <img
                  v-if="v.cover"
                  :src="v.cover"
                  :alt="v.title"
                  class="h-12 w-9 shrink-0 rounded border border-line object-cover"
                  loading="lazy"
                />
                <span v-else class="grid h-12 w-9 shrink-0 place-items-center rounded border border-line bg-surface-2">
                  <IconImages :size="13" class="text-ink-3" />
                </span>
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="truncate text-sm text-ink">{{ v.title }}</span>
                  <span class="flex min-w-0 items-center gap-1 truncate text-aux text-ink-3">
                    <PlatformLogo :platform="labelOf(v.platform)" :size="12" />
                    {{ metaOf(v) }}
                  </span>
                </span>
                <span class="shrink-0 text-right font-metric text-aux tabular-nums text-ink-2">
                  {{ countText(v.likes) || '—' }} {{ t('viral.search.likesSuffix') }}
                </span>
              </button>
            </li>
          </ul>
        </template>
      </div>

      <div v-if="shown.length || err || note" class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        <button
          class="btn btn-primary flex !px-3 !py-1.5 items-center gap-1.5"
          :disabled="busy || !picked.length"
          @click="capture"
        >
          <IconLoaderCircle v-if="capturing" :size="13" class="animate-spin" />
          {{ capturing ? t('viral.search.capturing') : t('viral.search.captureCount', { n: picked.length }) }}
        </button>
        <a v-if="needAuth" class="btn-ghost shrink-0 !px-2.5" href="#/accounts" :title="t('viral.search.goAuthTitle')">{{ t('viral.search.goAuth') }}</a>
        <span v-if="capturing" class="min-w-0 flex-1 truncate text-aux tabular-nums text-ink-3">{{ captureLine }}</span>
        <span v-else-if="err" class="min-w-0 flex-1 truncate text-sm font-medium text-red-600">{{ err }}</span>
        <span v-else-if="note" class="min-w-0 flex-1 truncate text-aux tabular-nums text-ink-3">{{ note }}</span>
      </div>
    </div>
  </div>
</template>
