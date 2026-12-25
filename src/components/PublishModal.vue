<script setup lang="ts">
import { errLine } from '../utils/failText'
import { requiresBrowserAction } from '../../scripts/error-catalog.mjs'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { openAccountBackend } from '../lib/openBackend'
import PlatformLogo from './PlatformLogo.vue'
import { ArrowUp as IconArrowUp, CircleCheck as IconCircleCheck, Clock as IconClock, ExternalLink as IconExternalLink, LoaderCircle as IconLoaderCircle, TriangleAlert as IconTriangleAlert, X as IconX } from 'lucide-vue-next'


export interface PressTarget {
  
  account: string
  platform: string
  
  rel: string
  
  backend: string
  
  pressable: boolean
  
  env?: string
  upload?: boolean
}

const props = defineProps<{
  
  targets: PressTarget[]
  
  label?: string
  
  how: 'publish' | 'schedule'
  
  auto?: boolean
}>()
const { t, te } = useI18n()
const emit = defineEmits<{ close: []; published: [keys: string] }>()

type Phase = 'pick' | 'locating' | 'confirm' | 'pressing' | 'done' | 'fallback' | 'summary'
type Result = PressTarget & { state: 'done' | 'fail' | 'manual'; key?: string; evidence?: string; error?: string }

function outcomeText(outcome: string) {
  const key = `publish.modal.outcome.${outcome}`
  return te(key) ? t(key) : t('publish.modal.outcome.fallback')
}

const phase = ref<Phase>(props.how === 'schedule' ? 'pick' : 'locating')
const note = ref(t('publish.modal.noteOpeningDraft'))

const index = ref(0)
const results = ref<Result[]>([])

const batch = computed(() => props.targets.length > 1)
const current = computed<PressTarget | null>(() => props.targets[index.value] ?? null)
const doneCount = computed(() => results.value.filter((r) => r.state === 'done').length)

const needManual = computed(() => results.value.filter((r) => r.state !== 'done'))


const stamp = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const at = ref(stamp(new Date(Date.now() + 3600_000)))
const atMin = stamp(new Date(Date.now() + 3600_000))
const atMax = stamp(new Date(Date.now() + 14 * 86400_000))
const atText = computed(() => at.value.replace('T', ' '))
const waited = ref(0)

const shot = ref('')
const shotReady = ref(false)

const waiting = ref(false)
const evidence = ref('')
const failText = ref('')

let jobTimer: ReturnType<typeof setInterval> | undefined
let shotTimer: ReturnType<typeof setInterval> | undefined
let clock: ReturnType<typeof setInterval> | undefined
let startedAt = 0
let acctKey = ''
let pressed = false
let seenJob = false
let misses = 0

let stopped = false

async function post(url: string, body: unknown) {
  return (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
}

function refreshShot() {
  if (shotReady.value) return 
  
  if (!waiting.value) return
  const url = `/__publish-preview?t=${Date.now()}`
  
  const probe = new Image()
  probe.onload = () => {
    shot.value = url
    shotReady.value = true
  }
  probe.onerror = () => {
    
  }
  probe.src = url
}

async function signal(action: 'publish' | 'cancel' | 'raise') {
  try {
    const o = await post('/__publish-signal', { action })
    if (!o.ok) failClose(o.error || t('publish.modal.browserNoResponse'))
  } catch (e) {
    failClose(errLine(e, t('publish.modal.signalFail')))
  }
}


function failClose(msg: string) {
  stopTimers()
  const t = current.value
  if (batch.value && t) {
    finishTarget({ ...t, state: 'fail', error: msg })
    return
  }
  phase.value = 'fallback'
  failText.value = msg
}

function stopTimers() {
  for (const t of [jobTimer, shotTimer, clock]) if (t) clearInterval(t)
  jobTimer = shotTimer = clock = undefined
}


function readResult(tail: string) {
  const line = (tail || '').split('\n').filter((l) => l.startsWith('[press-publish] ')).pop()
  if (!line) return null
  try {
    return JSON.parse(line.slice('[press-publish] '.length)) as Record<string, unknown> & { outcome?: string; error?: string; at?: string }
  } catch {
    return null
  }
}

const sched = computed(() => props.how === 'schedule')
const evidenceOf = (out: Record<string, unknown> & { at?: string }) => {
  if (typeof out.warning === 'string') return out.warning
  if (typeof out.evidence === 'string') return out.evidence
  let text = out.drafts
    ? t('publish.modal.draftsEvidence', {
        before: (out.drafts as { before: number; after: number }).before,
        after: (out.drafts as { before: number; after: number }).after,
      })
    : t('publish.modal.draftsGone')
  if (out.at) text = `${out.at} · ${text}`
  return text
}


function finishTarget(r: Result) {
  results.value.push(r)
  if (!batch.value) {
    if (r.state === 'done') {
      evidence.value = r.evidence || ''
      phase.value = 'done'
      emit('published', r.key || '')
    } else {
      
      failText.value = r.error || t('publish.modal.versionNotPublished')
      phase.value = 'fallback'
    }
    return
  }
  const next = index.value + 1
  if (!stopped && next < props.targets.length) {
    index.value = next
    void runCurrent()
    return
  }
  const keys = results.value.filter((x) => x.state === 'done' && x.key).map((x) => x.key)
  if (keys.length) emit('published', keys.join(','))
  phase.value = 'summary'
}

function settle(tail: string, error?: string) {
  const out = readResult(tail)
  const target = current.value
  stopTimers()
  if (!target) return
  if (!out) {
    finishTarget({ ...target, state: 'fail', error: error || t('publish.modal.resultUnconfirmed') })
    return
  }
  if (out.outcome === 'cancelled') {
    emit('close')
    return
  }
  if (out.outcome === 'published' || out.outcome === 'scheduled') {
    finishTarget({ ...target, state: 'done', key: acctKey, evidence: evidenceOf(out) })
    return
  }
  finishTarget({
    ...target,
    state: 'fail',
    error: errLine(out.error, outcomeText(String(out.outcome))),
  })
}

async function pollJob() {
  let job: { task?: string; running?: boolean; tail?: string; startedAt?: number; code?: string; error?: string; action?: string; progress?: { current?: { phase?: string; note?: string } | null } | null } | null = null
  try {
    job = (await (await fetch(`/__run-script?startedAt=${startedAt}`)).json()).job
  } catch {
    return 
  }
  if (stopped) return
  if (!job || job.task !== 'press-publish' || job.startedAt !== startedAt) {
    
    if (seenJob && ++misses >= 3) {
      failClose(t('publish.modal.recordLost'))
    }
    return
  }
  seenJob = true
  misses = 0
  if (job.running) {
    const cur = job.progress?.current
    if (cur) {
      note.value = [cur.phase, cur.note].filter(Boolean).join(' · ')
      if (cur.phase === t('publish.modal.waitConfirmPhase') && !waiting.value) {
        waiting.value = true
        refreshShot()
        
        if (props.auto) {
          pressed = true
          phase.value = 'pressing'
          void signal('publish')
        }
      }
    }
    if (!props.auto && shotReady.value && waiting.value && !pressed) phase.value = 'confirm'
    return
  }
  const error = job.code === 'browser_missing'
    ? t('publish.modal.browserMissing')
    : errLine(job.action || job.error, '')
  if (requiresBrowserAction(job.code)) {
    stopped = true
    failClose(error || t('publish.modal.browserAction'))
    return
  }
  settle(job.tail || '', error)
}


async function runCurrent() {
  const target = current.value
  if (!target) return
  acctKey = ''
  pressed = false
  seenJob = false
  misses = 0
  waiting.value = false
  shotReady.value = false
  shot.value = ''
  failText.value = ''
  note.value = t(target.upload ? 'publish.modal.noteOpeningUpload' : 'publish.modal.noteOpeningDraft')
  phase.value = 'locating'
  if (!target.pressable) {
    finishTarget({ ...target, state: 'manual', error: t('publish.modal.manualOnly') })
    return
  }
  let params: { ok?: boolean; key?: string; error?: string }
  try {
    params = await post('/__press-params', { rel: target.rel, account: target.account, mode: props.how, at: atText.value })
  } catch (e) {
    failClose(errLine(e, t('publish.modal.serviceConnFail')))
    return
  }
  if (!params.ok || !params.key) {
    failClose(params.error || (sched.value ? t('publish.modal.notSupportedSchedule') : t('publish.modal.notSupportedPublish')))
    return
  }
  if (stopped) return
  acctKey = params.key
  let started: { ok?: boolean; error?: string; startedAt?: number }
  try {
    started = await post('/__run-script', { task: 'press-publish', arg: params.key })
  } catch (e) {
    failClose(errLine(e, t('publish.modal.startFailRestart')))
    return
  }
  if (!started.ok) {
    failClose(started.error || t('publish.modal.startFail'))
    return
  }
  if (stopped) {
    void post('/__publish-signal', { action: 'cancel' }).catch(() => {})
    return
  }
  startedAt = started.startedAt || 0
  clock = setInterval(() => (waited.value += 1), 1000)
  shotTimer = setInterval(refreshShot, 3000)
  jobTimer = setInterval(pollJob, 2000)
  refreshShot()
}

onMounted(() => {
  if (props.how !== 'schedule') void runCurrent()
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  stopped = true
  
  if (jobTimer && !pressed) void post('/__publish-signal', { action: 'cancel' }).catch(() => {})
  stopTimers()
})


function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (phase.value === 'confirm') void signal('cancel')
  else if (phase.value !== 'locating' && phase.value !== 'pressing') emit('close')
}

function onPress() {
  pressed = true
  phase.value = 'pressing'
  void signal('publish')
}


async function stopAll() {
  stopped = true
  if (jobTimer && !pressed) await signal('cancel')
  stopTimers()
  emit('close')
}
</script>

<template>
  <div v-dialog="`${label || current?.account || ''} · ${sched ? t('publish.modal.modeSchedule') : t('publish.modal.modePublish')}`" class="modal modal--center z-[2110]">
    <div class="absolute inset-0 bg-black/35" @click="phase === 'confirm' ? signal('cancel') : (phase === 'pick' && emit('close'))" />
    <div class="card modal-card relative z-10 flex w-full max-w-[720px] flex-col">
      <div class="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
        <PlatformLogo :platform="(current?.platform || targets[0]?.platform || '')" :size="18" />
        <span class="min-w-0 flex-1 truncate text-[15px] font-medium">
          {{ batch && label ? label : current?.account }}
          <span v-if="batch" class="ml-1 text-sm font-normal tabular-nums text-ink-3">
            {{ Math.min(index + 1, targets.length) }}/{{ targets.length }}
          </span>
          · {{ sched ? t('publish.modal.modeSchedule') : t('publish.modal.modePublish') }}
        </span>
        <span v-if="phase !== 'pick'" class="shrink-0 text-sm font-medium tabular-nums text-ink-2">{{ waited }} {{ t('publish.modal.seconds') }}</span>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="phase === 'pick' ? t('common.close') : t('publish.modal.stop')"
          :aria-label="phase === 'pick' ? t('common.close') : t('publish.modal.stop')"
          @click="phase === 'pick' ? emit('close') : stopAll()">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body flex flex-col gap-4 p-5">
        
        <div v-if="phase === 'pick'" class="flex flex-col items-center gap-3 py-8">
          <IconClock :size="28" />
          <div class="text-lg font-medium">{{ t('publish.modal.pickTitle') }}</div>
          <input v-model="at" type="datetime-local" :min="atMin" :max="atMax" step="60"
            class="input !w-auto !px-3 !py-1.5 text-center text-[15px] tabular-nums" />
          <div class="text-sm font-medium tabular-nums text-ink-3">{{ t('publish.modal.pickHint') }}</div>
          <ul class="mt-2 flex w-full max-w-[420px] flex-col divide-y divide-line rounded-inset border border-line">
            <li v-for="tg in targets" :key="tg.account" class="flex items-center gap-2.5 px-3 py-2">
              <PlatformLogo :platform="tg.platform" :size="15" />
              <span class="min-w-0 flex-1 truncate text-sm font-medium text-ink">{{ tg.account }}</span>
              <span v-if="tg.env" class="shrink-0 text-aux text-ink-3">{{ tg.env }}</span>
              <span v-if="!tg.pressable" class="shrink-0 text-aux text-ink-3">{{ t('publish.modal.manualBackend') }}</span>
            </li>
          </ul>
        </div>

        
        <div v-else-if="phase === 'locating' || phase === 'pressing'" class="flex flex-col items-center gap-3 py-10">
          <IconLoaderCircle :size="28" class="animate-spin" />
          <div class="text-lg font-medium">{{ phase === 'locating' ? (current?.upload ? t('publish.modal.locatingUpload') : t('publish.modal.locatingDraft')) : t(sched ? 'publish.modal.pressingSchedule' : 'publish.modal.pressingPublish') }}</div>
          <div class="text-sm font-medium tabular-nums text-ink-2">{{ note }}</div>
          <div v-if="batch && current?.env" class="text-aux text-ink-3">
            {{ current.account }} · {{ current.env }}
          </div>
          <div v-if="batch" class="flex items-center gap-1.5 text-sm tabular-nums text-ink-3">
            {{ t('publish.modal.batchProgress', { done: doneCount, total: targets.length }) }}
          </div>
        </div>

        
        <div v-else-if="phase === 'done'" class="flex flex-col items-center gap-3 py-10">
          <IconCircleCheck :size="28" class="text-green-700" />
          <div class="text-lg font-medium">{{ sched ? t('publish.modal.doneSchedule') : t('publish.modal.donePublish') }}</div>
          <div class="text-sm font-medium tabular-nums text-ink-2">{{ evidence }}</div>
        </div>

        
        <div v-else-if="phase === 'fallback'" class="flex flex-col items-center gap-3 py-10">
          <IconTriangleAlert :size="28" class="text-red-700" />
          <div class="text-lg font-medium">{{ sched ? t('publish.modal.fallbackSchedule') : t('publish.modal.fallbackPublish') }}</div>
          <div class="max-w-[520px] text-center text-sm leading-6 font-medium text-ink-2">{{ failText }}</div>
        </div>

        
        <div v-else-if="phase === 'summary'" class="flex flex-col gap-1.5">
          <div v-for="r in results" :key="r.account" class="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
            <PlatformLogo :platform="r.platform" :size="18" />
            <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ r.account }}</span>
            <span v-if="r.env" class="shrink-0 text-aux text-ink-3">{{ r.env }}</span>
            <span v-if="r.state === 'done'" class="chip shrink-0 !px-2.5 !py-0 !bg-tone-published">{{ r.evidence }}</span>
            <button v-else type="button"
              class="chip shrink-0 !px-2.5 !py-0 !bg-tone-failed" :title="r.error" :aria-label="t('publish.modal.openBackendAria', { account: r.account })"
              @click="openAccountBackend(r.account, r.backend)">
              {{ r.error }}
              <IconExternalLink :size="13" class="ml-1 inline shrink-0" />
            </button>
          </div>
        </div>

        
        <template v-else>
          <div class="overflow-hidden rounded-md border border-line bg-surface-2">
            <img :src="shot" :alt="t('publish.modal.shotAlt')" class="block max-h-[46vh] w-full object-contain object-top" />
          </div>
          <div class="text-sm font-medium leading-6">{{ t('publish.modal.confirmCaption', { platform: current?.platform }) }}{{ sched ? t('publish.modal.confirmScheduleSuffix', { at: atText }) : '' }}</div>
        </template>
      </div>

      <div class="flex shrink-0 flex-wrap items-center justify-end gap-2 px-5 pb-5">
        <template v-if="phase === 'pick'">
          <button class="btn !px-4 !py-1.5" @click="emit('close')">{{ t('publish.modal.cancelPublish') }}</button>
          <button class="btn btn-primary !px-4 !py-1.5" @click="runCurrent">
            <IconClock :size="15" class="shrink-0" />
            {{ t('publish.modal.scheduleBtn') }}
          </button>
        </template>
        <template v-else-if="phase === 'confirm'">
          <button class="btn !px-4 !py-1.5" :title="t('publish.modal.showWindowTitle')" @click="signal('raise')">
            {{ t('publish.modal.showWindow') }}
          </button>
          <button class="btn !px-4 !py-1.5" @click="signal('cancel')">{{ t('publish.modal.cancelPublish') }}</button>
          <button class="btn btn-primary !px-4 !py-1.5" @click="onPress">
            <IconArrowUp :size="15" class="shrink-0 -rotate-45" />
            {{ sched ? t('publish.modal.scheduleBtn') : t('publish.modal.confirmPublish') }}
          </button>
        </template>
        <template v-else-if="phase === 'fallback'">
          <button
            v-if="current?.backend"
            type="button"
            class="btn btn-primary !px-4 !py-1.5"
            :title="t('publish.modal.backendTitle', { account: current.account, mode: sched ? t('publish.modal.backendManualMode') : t('publish.modal.backendPublishMode') })"
            @click="openAccountBackend(current.account, current.backend)"
          >
            {{ t('publish.modal.goBackend') }}
            <IconExternalLink :size="13" class="shrink-0" />
          </button>
          <button class="btn !px-4 !py-1.5" @click="emit('close')">{{ t('common.close') }}</button>
        </template>
        <template v-else-if="phase === 'summary'">
          <button
            v-if="needManual.length"
            type="button"
            class="btn !px-4 !py-1.5"
            :title="t('publish.modal.failedHintTitle')"
            @click="openAccountBackend(needManual[0]?.account, needManual[0]?.backend)"
          >
            {{ t('publish.modal.goBackend') }}
            <IconExternalLink :size="13" class="shrink-0" />
          </button>
          <button class="btn btn-primary !px-4 !py-1.5" @click="emit('close')">{{ t('publish.modal.gotIt') }}</button>
        </template>
        <button v-else-if="phase === 'done'" class="btn btn-primary !px-4 !py-1.5" @click="emit('close')">{{ t('publish.modal.gotIt') }}</button>
      </div>
    </div>
  </div>
</template>
