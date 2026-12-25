import type { CreationSelection } from './creationSelection'
import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})


import { ref, computed } from 'vue'
import { agentChoice, agentModel, agentEffort } from './agentChoice'
import { errLine } from '../utils/failText'

import { setHoldAutoRefresh } from '../data/store'
import { useToast } from './useToast'

export type GenKind = 'teardown' | 'create' | 'gate'

const GEN_TEXT: Record<GenKind, string> = { teardown: tt('gen.teardown'), create: tt('gen.create'), gate: tt('gen.gate') }

const runningKind = ref<GenKind | ''>('')
const progress = ref('')
const genError = ref('')

const jobKey = ref('')

const errorKey = ref('')
const errorKind = ref<GenKind | ''>('')

const startedAt = ref(0)

const limitMs = ref(0)
const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | null = null
const { toast } = useToast()

const elapsed = computed(() =>
  startedAt.value ? Math.max(0, Math.round((now.value - startedAt.value) / 1000)) : 0,
)

let polling: ReturnType<typeof setInterval> | null = null

function stopPolling() {
  if (polling) clearInterval(polling)
  polling = null
  if (clock) clearInterval(clock)
  clock = null
  setHoldAutoRefresh(false)
  runningKind.value = ''
  progress.value = ''
  jobKey.value = ''
  startedAt.value = 0
  limitMs.value = 0
}

function startClock() {
  if (clock) return
  clock = setInterval(() => (now.value = Date.now()), 1000)
}

async function api(url: string, body?: unknown) {
  const r = await fetch(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return r.json()
}

function pollUntilDone() {
  setHoldAutoRefresh(true)
  polling = setInterval(async () => {
    try {
      const o = await api('/__generate')
      if (!o.job?.running) {
        stopPolling()
        
        if (o.job && o.job.ok === false) {
          const kind = o.job.kind as GenKind
          const name = GEN_TEXT[kind] || tt('gen.generic')
          errorKey.value = o.job.key || ''
          errorKind.value = kind || ''
          genError.value = o.job.stopped ? tt('gen.stopped', { name }) : tt('gen.failed', { name, error: errLine(o.job.error, tt('gen.retry')) })
          
          toast(genError.value, 'fail')
        } else location.reload()
      } else {
        progress.value = o.job.progress || ''
        jobKey.value = o.job.key || ''
        limitMs.value = o.job.limitMs || 0
        if (o.job.startedAt) startedAt.value = o.job.startedAt
        startClock()
      }
    } catch {  }
  }, 4000)
}


async function run(kind: GenKind, body: Record<string, unknown>): Promise<string> {
  if (runningKind.value) return tt('gen.busy', { name: GEN_TEXT[runningKind.value] })
  genError.value = ''
  errorKey.value = ''
  errorKind.value = ''
  const o = await api('/__generate', { kind, ...body }).catch(() => ({ ok: false, error: tt('gen.genFail') }))
  if (!o.ok) return o.error || tt('gen.startFail')
  runningKind.value = kind
  jobKey.value = typeof body.key === 'string' ? body.key : ''
  startedAt.value = Date.now()
  now.value = startedAt.value
  startClock()
  pollUntilDone()
  return ''
}



api('/__generate').then((o) => {
  if (o.job?.running && o.job.kind !== 'chat') {
    runningKind.value = o.job.kind
    progress.value = o.job.progress || ''
    jobKey.value = o.job.key || ''
    startedAt.value = o.job.startedAt || Date.now()
    limitMs.value = o.job.limitMs || 0
    pollUntilDone()
  }
}).catch(() => {})

export function useGenerate() {
  return {
    runningKind,
    genError,
    busy: computed(() => !!runningKind.value),
    runningText: computed(() => (runningKind.value ? GEN_TEXT[runningKind.value] : '')),
    progress,
    elapsed,
    limitMs,
    jobKey,
    errorKey,
    errorKind,
    run,
    teardown: (file: string) => run('teardown', { file }),
    gate: (file: string) => run('gate', { file }),
    agentTask: (kind: 'create', prompt: string, detail: string, key = '', draftFiles: string[] = [], videoSlug?: string, creation?: CreationSelection) =>
      run(kind, { prompt, detail, key, draftFiles, videoSlug, creation, agentChoice: agentChoice.value, agentModel: agentModel.value, agentEffort: agentEffort.value }),
    dismissError: () => {
      genError.value = ''
      errorKey.value = ''
      errorKind.value = ''
    },
  }
}
