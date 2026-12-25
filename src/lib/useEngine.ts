
import { computed, ref } from 'vue'

export type EngineId = 'chat' | 'agent' | 'vision' | 'image'

export type EngineRoute = { id: EngineId; label: string; models: string[]; using: string; ready: boolean }

type EngineView = {
  ok?: boolean
  keyConfigured?: boolean
  agentKeyConfigured?: boolean
  visionKeyConfigured?: boolean
  imageKeyConfigured?: boolean
  agent?: { command?: string; model?: string }
  routes?: EngineRoute[]
}

const raw = ref<EngineView | null>(null)


const ready = computed<Record<EngineId, boolean>>(() => ({
  chat: raw.value?.keyConfigured !== false,
  agent: raw.value?.agentKeyConfigured !== false,
  vision: raw.value?.visionKeyConfigured !== false,
  image: raw.value?.imageKeyConfigured !== false,
}))


export const engineLoaded = computed(() => raw.value !== null)

let pending: Promise<void> | null = null
async function load() {
  try {
    raw.value = await (await fetch('/__llm')).json()
  } catch {  }
}

export function engineReady(id: EngineId): boolean {
  if (!raw.value && !pending) pending = load().finally(() => { pending = null })
  return ready.value[id]
}

export const engineAgent = computed(() => raw.value?.agent || null)


export async function refreshEngine() {
  await load()
}


export type EngineRow = { key: string; id: EngineId; label: string; model: string; using: boolean }

export const engineRows = computed<EngineRow[]>(() =>
  (raw.value?.routes || [])
    .filter((r) => r.ready && Array.isArray(r.models) && r.models.length)
    .flatMap((r) => r.models.map((model) => ({ key: `${r.id}:${model}`, id: r.id, label: r.label, model, using: model === r.using }))),
)


const rowPick = ref<Record<string, string>>({})


const defaultKeyOf = (id: EngineId) => {
  const rows = engineRows.value.filter((r) => r.id === id)
  return (rows.find((r) => r.using) || rows[0])?.key || ''
}


const selectedKeyOf = (id: EngineId) => {
  const picked = rowPick.value[id]
  return picked && engineRows.value.some((r) => r.key === picked) ? picked : defaultKeyOf(id)
}

export const rowChecked = (key: string) => {
  const row = engineRows.value.find((r) => r.key === key)
  return !!row && selectedKeyOf(row.id) === key
}


export function selectRow(key: string) {
  const row = engineRows.value.find((r) => r.key === key)
  if (!row) return
  rowPick.value = { ...rowPick.value, [row.id]: key }
}


export function routeUsable(id: EngineId) {
  if (!raw.value?.routes?.length) return engineReady(id)
  return engineRows.value.some((r) => r.id === id && rowChecked(r.key))
}


export const activePicks = computed(() =>
  engineRows.value.filter((r) => rowChecked(r.key)).map((r) => ({ id: r.id, model: r.model })),
)
