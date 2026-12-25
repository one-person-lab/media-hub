import type { CreationRecord, CreationSelection } from './creationSelection'
import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})


import { ref, computed } from 'vue'
import { agentChoice, agentModel, agentEffort } from './agentChoice'
import { absorbBroadcasts, holdSelfWrite, onSseMessage, resync, setHoldAutoRefresh, stopRunningJob } from '../data/store'
import { activePicks } from './useEngine'

export interface ChatMsg { role: 'user' | 'assistant'; text: string; at: string; ok?: boolean; refs?: ChatRef[]; images?: string[]; creation?: CreationRecord }

export interface ChatRef { label: string; file: string }

export interface ChatImage { label: string; file: string }
export interface ChatConv { id: string; title: string; at: string; sessionId?: string; messages: ChatMsg[] }
export interface ChatBrief { id: string; title: string; at: string; turns: number }


export const chatImageUrl = (file: string) => `/__chat-image?f=${encodeURIComponent(file)}`

const conversation = ref<ChatConv | null>(null)
const briefs = ref<ChatBrief[]>([])

const streaming = ref('')
const running = ref(false)

const stopping = ref(false)
const error = ref('')
const startedAt = ref(0)
const now = ref(Date.now())
let tick: ReturnType<typeof setInterval> | null = null
let poll: ReturnType<typeof setInterval> | null = null

const elapsed = computed(() =>
  startedAt.value ? Math.max(0, Math.round((now.value - startedAt.value) / 1000)) : 0,
)

async function api(url: string, body?: unknown) {
  const r = await fetch(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return r.json()
}

function stop() {
  if (poll) clearInterval(poll)
  poll = null
  if (tick) clearInterval(tick)
  tick = null
  setHoldAutoRefresh(false)
  running.value = false
}

function startTick() {
  if (tick) return
  tick = setInterval(() => (now.value = Date.now()), 1000)
}


let releaseAbsorb: (() => void) | null = null
function absorbRun() {
  if (!releaseAbsorb) releaseAbsorb = absorbBroadcasts()
}
function releaseRun() {
  releaseAbsorb?.()
  releaseAbsorb = null
  
  holdSelfWrite()
}


async function sync() {
  const q = conversation.value?.id ? `?id=${encodeURIComponent(conversation.value.id)}` : ''
  const o = await api(`/__chat${q}`).catch(() => null)
  if (!o) return
  if (Array.isArray(o.conversations)) briefs.value = o.conversations
  if (o.conversation) conversation.value = o.conversation
  const j = o.job
  if (j?.running) {
    running.value = true
    absorbRun()
    streaming.value = typeof j.answer === 'string' ? j.answer : ''
    startedAt.value = j.startedAt || Date.now()
    error.value = ''
    startTick()
    setHoldAutoRefresh(true)
    
    if (!poll) poll = setInterval(sync, 3000)
  } else if (running.value) {
    
    stop()
    releaseRun()
    stopping.value = false
    streaming.value = ''
    if (j && j.ok === false) {
      error.value = j.error || tt('chatLib.genFail')
    } else {
      void resync()
    }
  }
}


async function requestStop(): Promise<{ ok: boolean; error?: string }> {
  const r = await stopRunningJob('gen')
  if (r.ok) stopping.value = true
  return r
}


async function send(text: string, refs: ChatRef[] = [], images: ChatImage[] = [], creation?: CreationSelection): Promise<string> {
  const prompt = text.trim()
  if (!prompt) return tt('chatLib.nothing')
  if (running.value) return tt('chatLib.busy')
  error.value = ''
  stopping.value = false
  const files = images.map((i) => i.file).filter(Boolean)
  const o = await api('/__chat', { prompt, creation, id: conversation.value?.id, refs, images: files, picks: activePicks.value, agentChoice: agentChoice.value, agentModel: agentModel.value, agentEffort: agentEffort.value })
    .catch(() => ({ ok: false, error: tt('chatLib.genFail') }))
  if (!o.ok) return o.error || tt('chatLib.startFail')
  const msg = { role: 'user' as const, text: prompt, at: '', refs, images: files }
  if (conversation.value?.id !== o.id) {
    conversation.value = { id: o.id, title: prompt.slice(0, 24), at: '', messages: [msg] }
    location.hash = `#/chat/${encodeURIComponent(o.id)}`
  } else {
    conversation.value!.messages.push(msg)
  }
  streaming.value = ''
  running.value = true
  absorbRun()
  startedAt.value = now.value = Date.now()
  startTick()
  setHoldAutoRefresh(true)
  if (!poll) poll = setInterval(sync, 3000)
  return ''
}

function open(id: string) {
  if (!id) return reset()
  conversation.value = { id, title: '', at: '', messages: [] }
  location.hash = `#/chat/${encodeURIComponent(id)}`
  sync()
}

function reset() {
  conversation.value = null
  streaming.value = ''
  error.value = ''
  location.hash = '#/chat'
}


onSseMessage((m) => {
  if (m.type !== 'chat-text' || !m.id || conversation.value?.id !== m.id) return
  if (!running.value) {
    running.value = true
    absorbRun()
    startedAt.value = now.value = Date.now()
    startTick()
    setHoldAutoRefresh(true)
  }
  streaming.value = String(m.answer || '')
})


const deep = location.hash.match(/^#\/chat\/([^/]+)/)
if (deep) conversation.value = { id: decodeURIComponent(deep[1]), title: '', at: '', messages: [] }
sync()

export function useChat() {
  return { conversation, briefs, streaming, running, stopping, error, elapsed, send, requestStop, open, reset, sync }
}
