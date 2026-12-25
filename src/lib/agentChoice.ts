import { computed, ref, watch } from 'vue'

const key = 'media-hub:agent-choice'
export const defaultAgent = ref(localStorage.getItem(key) || 'codebuddy')
export const agentOverride = ref('inherit')
const defaultModelKey = 'media-hub:agent-default-model'
export const defaultAgentModel = ref(localStorage.getItem(defaultModelKey) || '')
const overrideModel = ref('')
export const agentModel = computed({
  get: () => agentOverride.value === 'inherit' ? defaultAgentModel.value : overrideModel.value,
  set: (value) => { overrideModel.value = value },
})
export function setDefaultAgent(id: string, model: string) {
  defaultAgent.value = id
  defaultAgentModel.value = model
  agentOverride.value = 'inherit'
}
export const localAgents = ref<{ id: string; label: string; efforts?: string[]; models: { id: string; label: string; efforts?: string[] }[] }[]>([])
export const agentChoice = computed(() => agentOverride.value === 'inherit' ? defaultAgent.value : agentOverride.value)
watch(defaultAgent, (value) => {
  localStorage.setItem(key, value)
  agentOverride.value = 'inherit'
  overrideModel.value = ''
})

watch(defaultAgentModel, (value) => localStorage.setItem(defaultModelKey, value))

export function applyLocalAgents(agents: typeof localAgents.value) {
  localAgents.value = agents
  if (agents.length && !agents.some(({ id }) => id === defaultAgent.value)) defaultAgent.value = agents[0]!.id
  const preferred = agents.find(({ id }) => id === defaultAgent.value)
  if (!preferred?.models.some(({ id }) => id === defaultAgentModel.value)) defaultAgentModel.value = ''
  const override = agents.find(({ id }) => id === agentOverride.value)
  if (!override) agentOverride.value = 'inherit'
  if (!override?.models.some(({ id }) => id === overrideModel.value)) overrideModel.value = ''
}

export async function refreshLocalAgents() {
  try {
    const response = await fetch('/__llm')
    if (!response.ok) return
    const config = await response.json()
    if (Array.isArray(config.localAgents)) applyLocalAgents(config.localAgents)
  } catch {
    // 检测失败沿用上一次成功的结果
  }
}


const effortKey = 'media-hub:agent-effort'
const effortByModel = ref<Record<string, string>>({})
try {
  const saved = JSON.parse(localStorage.getItem(effortKey) || '{}')
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) effortByModel.value = saved
} catch {
  // 存的偏好无效时退回智能体默认
}

const modelKey = (agent: string, model: string) => JSON.stringify([agent, model])
export function effortOptions(agent: string, model: string) {
  const item = localAgents.value.find(({ id }) => id === agent)
  return item?.models.find(({ id }) => id === model)?.efforts ?? item?.efforts ?? []
}
export function selectedEffort(agent: string, model: string) {
  const effort = effortByModel.value[modelKey(agent, model)] ?? ''
  return effortOptions(agent, model).includes(effort) ? effort : ''
}
export function setAgentEffort(agent: string, model: string, effort: string) {
  if (effort && !effortOptions(agent, model).includes(effort)) return
  effortByModel.value = { ...effortByModel.value, [modelKey(agent, model)]: effort }
  localStorage.setItem(effortKey, JSON.stringify(effortByModel.value))
}
export const agentEffort = computed(() => selectedEffort(agentChoice.value, agentModel.value))
