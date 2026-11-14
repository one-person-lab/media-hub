/**
 * AI 模型能不能用，界面只有一份规则：服务端 GET /__llm 按「这一路的端点落在哪家、那家的 Key 填没填」算好，
 * 前端不自己判域名——判一次就多一份和代码不一致的规则。
 * 模块级单例：配置面板与对话框都要问同一件事，只打一次 /__llm。
 */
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

/** 读不到就当能用：那是「还没读到」，不是「不能用」，不许因为一次没取到就把获取方式锁死 */
const ready = computed<Record<EngineId, boolean>>(() => ({
  chat: raw.value?.keyConfigured !== false,
  agent: raw.value?.agentKeyConfigured !== false,
  vision: raw.value?.visionKeyConfigured !== false,
  image: raw.value?.imageKeyConfigured !== false,
}))

let pending: Promise<void> | null = null
async function load() {
  try {
    raw.value = await (await fetch('/__llm')).json()
  } catch { /* 按「还没读到」处理 */ }
}

export function engineReady(id: EngineId): boolean {
  if (!raw.value && !pending) pending = load().finally(() => { pending = null })
  return ready.value[id]
}

export const engineAgent = computed(() => raw.value?.agent || null)

/** 保存完配置要顶掉旧读数：下拉里那份名单就是它带的 routes，配置页一改这里当场跟着变 */
export async function refreshEngine() {
  await load()
}

/* ==================== 底栏那颗「模型」菜单 ====================
 * 菜单里一行 = 配置页 AI 模型那几行里配着的某一个模型名，这份名单服务端跟 GET /__llm 一起交出来：
 * 配置页里没配过的名字不出现在这里，配置页改完这里当场跟着变。
 * 每条能力单选一颗：点哪颗这一趟就用哪颗，✓ 只落在选中的那颗上，随话交一次给服务端——不改配置页。 */
export type EngineRow = { key: string; id: EngineId; label: string; model: string; using: boolean }

export const engineRows = computed<EngineRow[]>(() =>
  (raw.value?.routes || [])
    .filter((r) => r.ready && Array.isArray(r.models) && r.models.length)
    .flatMap((r) => r.models.map((model) => ({ key: `${r.id}:${model}`, id: r.id, label: r.label, model, using: model === r.using }))),
)

/** 记的是「人手动把每条能力切到了哪一颗」；没点过就落回配置里正在用的那颗 */
const rowPick = ref<Record<string, string>>({})

/** 没手动选过时的默认：配置里在用的那颗；在用那颗不在名单里就取名单第一颗 */
const defaultKeyOf = (id: EngineId) => {
  const rows = engineRows.value.filter((r) => r.id === id)
  return (rows.find((r) => r.using) || rows[0])?.key || ''
}

/** 这条能力当前选中的 key：手动选的那颗还在名单里就用它，被配置页删了就退回默认，不留一颗勾不上的死选择 */
const selectedKeyOf = (id: EngineId) => {
  const picked = rowPick.value[id]
  return picked && engineRows.value.some((r) => r.key === picked) ? picked : defaultKeyOf(id)
}

export const rowChecked = (key: string) => {
  const row = engineRows.value.find((r) => r.key === key)
  return !!row && selectedKeyOf(row.id) === key
}

/** 单选：点哪颗就把这条能力切到哪颗，✓ 跟着走；再点已选中的那颗保持不变 */
export function selectRow(key: string) {
  const row = engineRows.value.find((r) => r.key === key)
  if (!row) return
  rowPick.value = { ...rowPick.value, [row.id]: key }
}

/** 获取方式给不给出现（贴图那颗跟着「图片理解」走）：读数没拿到时按「能用」处理，不许因为一次没取到就把按钮藏掉 */
export function routeUsable(id: EngineId) {
  if (!raw.value?.routes?.length) return engineReady(id)
  return engineRows.value.some((r) => r.id === id && rowChecked(r.key))
}

/** 这一趟每条能力选中的那一颗 */
export const activePicks = computed(() =>
  engineRows.value.filter((r) => rowChecked(r.key)).map((r) => ({ id: r.id, model: r.model })),
)
