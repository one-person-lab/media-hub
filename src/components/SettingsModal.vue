<script setup lang="ts">
import AgentSelect from './AgentSelect.vue'
import { applyLocalAgents, localAgents, refreshLocalAgents } from '../lib/agentChoice'
import { errLine } from '../utils/failText'
import { copyToClipboard } from '../utils/clipboard'
import { useI18n } from 'vue-i18n'
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { isRemote, isGuest, stopRunningJob, SYNC_TASK_LABEL, appVersion, appBuild } from '../data/store'
import { useTheme } from '../lib/useTheme'
import { engineReady, refreshEngine, type EngineId } from '../lib/useEngine'
import { isDesktopClient, openOnboarding, useAuth } from '../lib/useAuth'
import { creditsView, loadCredits, openCreditsOrders, openUpgradeGate } from '../lib/useCredits'
import { checkForUpdates, checkingUpdate, updateError, updateInfo } from '../lib/useUpdate'
import { useToast } from '../lib/useToast'
import {
  Bot as IconBot,
  Check as IconCheck,
  CircleAlert as IconCircleAlert,
  CircleCheck as IconCircleCheck,
  Compass as IconCompass,
  Copy as IconCopy,
  Cpu as IconCpu,
  Download as IconDownload,
  ExternalLink as IconExternalLink,
  Eye as IconEye,
  Gem as IconGem,
  HardDrive as IconHardDrive,
  ImagePlus as IconImagePlus,
  Info as IconInfo,
  LoaderCircle as IconLoaderCircle,
  LogOut as IconLogOut,
  Palette as IconPalette,
  Pencil as IconPencil,
  Plus as IconPlus,
  Receipt as IconReceipt,
  RefreshCw as IconRefreshCw,
  Sparkles as IconSparkles,
  Square as IconSquare,
  Trash2 as IconTrash2,
  User as IconUser,
  Wrench as IconWrench,
  X as IconX,
  Zap as IconZap,
} from 'lucide-vue-next'

const { t } = useI18n()
const { toast } = useToast()
const SITE_URL = 'https://loop.buildhub.cn/'

const props = defineProps<{ panel?: 'config' | 'machine' | 'engine' }>()
const emit = defineEmits<{ (e: 'close'): void }>()

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

const { current: themeId, themes, set: setTheme } = useTheme()
const { me, logout, updateProfileName } = useAuth()

type TabId = 'account' | 'ai' | 'theme' | 'env' | 'about'

const initialTab = (): TabId => {
  if (isGuest.value) return 'theme'
  if (props.panel === 'machine' && !isRemote.value) return 'env'
  if (props.panel === 'engine') return 'ai'
  return me.value ? 'account' : 'ai'
}
const activeTab = ref<TabId>(initialTab())

// 账号与订阅
const userName = computed(() => me.value?.name || me.value?.email || 'Loop 用户')
const userInitial = computed(() => userName.value.trim().slice(0, 1).toUpperCase() || 'L')
const member = computed(() => creditsView.value?.member || null)
const planBadge = computed(() => {
  if (!member.value?.active) return t('settings.account.planFree')
  return member.value.lifetime ? t('settings.account.planLifetime') : t('settings.account.planPro')
})
const fmtDate = (iso?: string) => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('zh-CN')
}

// 修改昵称
const editingName = ref(false)
const nameDraft = ref('')
const savingName = ref(false)
function startEditName() {
  nameDraft.value = me.value?.name || ''
  editingName.value = true
}
async function submitEditName() {
  const next = nameDraft.value.trim()
  if (!next || savingName.value) return
  savingName.value = true
  try {
    const r = await updateProfileName(next)
    if (!r.ok) {
      toast(r.error || t('settings.account.nameSaveFail'), 'fail')
      return
    }
    editingName.value = false
    toast(t('settings.account.nameSaved'))
  } finally {
    savingName.value = false
  }
}

function openCredits() {
  emit('close')
  openUpgradeGate('')
}

function openOrders() {
  emit('close')
  openCreditsOrders()
}

function reopenOnboarding() {
  emit('close')
  openOnboarding()
}

async function signOut() {
  emit('close')
  await logout()
  location.reload()
}

// AI 能力与自定义模型
type LlmForm = {
  baseUrl: string; model: string; models: string[]
  agentBaseUrl: string; agentModel: string; agentModels: string[]; agentCommand: string; agentArgs: string[]
  visionBaseUrl: string; visionModel: string; visionModels: string[]
  imageBaseUrl: string; imageModel: string; imageModels: string[]
}
type TextKey = { [K in keyof LlmForm]: LlmForm[K] extends string ? K : never }[keyof LlmForm]
type ListKey = 'models' | 'agentModels' | 'visionModels' | 'imageModels'
const llm = ref<LlmForm>({ baseUrl: '', model: '', models: [], agentBaseUrl: '', agentModel: '', agentModels: [], agentCommand: '', agentArgs: [], visionBaseUrl: '', visionModel: '', visionModels: [], imageBaseUrl: '', imageModel: '', imageModels: [] })

const CHANNELS = computed<{ id: EngineId; label: string; icon: any; urlKey: TextKey; modelKey: TextKey; listKey: ListKey }[]>(() => [
  { id: 'chat', label: t('settings.engine.channels.chat'), icon: IconSparkles, urlKey: 'baseUrl', modelKey: 'model', listKey: 'models' },
  { id: 'agent', label: t('settings.engine.channels.agent'), icon: IconBot, urlKey: 'agentBaseUrl', modelKey: 'agentModel', listKey: 'agentModels' },
  { id: 'vision', label: t('settings.engine.channels.vision'), icon: IconEye, urlKey: 'visionBaseUrl', modelKey: 'visionModel', listKey: 'visionModels' },
  { id: 'image', label: t('settings.engine.channels.image'), icon: IconImagePlus, urlKey: 'imageBaseUrl', modelKey: 'imageModel', listKey: 'imageModels' },
])
const engineState = computed(() => ({
  chat: engineReady('chat'), agent: engineReady('agent'), vision: engineReady('vision'), image: engineReady('image'),
}))
const engineOnCount = computed(() => Object.values(engineState.value).filter(Boolean).length)
const editingModel = ref(false)
const modelCapability = ref<EngineId>('agent')
const modelEndpoint = ref('')
const modelName = ref('')
const modelKey = ref('')
const modelChannel = computed(() => CHANNELS.value.find(({ id }) => id === modelCapability.value)!)
const agentGuides = [
  { id: 'antigravity', name: 'Antigravity', command: 'agy', docs: 'https://antigravity.google/' },
  { id: 'codex', name: 'Codex', command: 'codex', docs: 'https://developers.openai.com/codex/cli' },
  { id: 'claude', name: 'Claude Code', command: 'claude', docs: 'https://code.claude.com/docs/en/setup' },
  { id: 'codebuddy', name: 'CodeBuddy', command: 'codebuddy', docs: 'https://www.codebuddy.ai/' },
]

function editModelCapability() {
  modelEndpoint.value = llm.value[modelChannel.value.urlKey]
  modelName.value = ''
  modelKey.value = ''
}

function openModelForm() {
  editingModel.value = !editingModel.value
  if (editingModel.value) editModelCapability()
}

async function saveNewModel() {
  const channel = modelChannel.value
  const endpoint = modelEndpoint.value.trim()
  const name = modelName.value.trim()
  if (!endpoint || !name) return
  const currentModels = llm.value[channel.urlKey].replace(/\/$/, '') === endpoint.replace(/\/$/, '') ? llm.value[channel.listKey] : []
  await saveLlm({
    [channel.urlKey]: endpoint,
    [channel.modelKey]: name,
    [channel.listKey]: [...new Set([...currentModels, name])],
    modelCapability: channel.id,
    modelKey: modelKey.value,
  })
  if (saveOk.value) {
    editingModel.value = false
    modelKey.value = ''
  }
}
const llmSaving = ref(false)
const saveMsg = ref('')
const saveOk = ref(true)
const llmTesting = ref<'' | EngineId>('')

type TestResult = { ok: boolean; msg: string } | null
const results = ref<Record<EngineId, TestResult>>({ chat: null, agent: null, vision: null, image: null })

const fillLlm = (o: any) => ({
  baseUrl: o.baseUrl, model: o.model, models: o.models || [o.model],
  agentBaseUrl: o.agent.baseUrl, agentModel: o.agent.model, agentModels: o.agent.models || [o.agent.model],
  agentCommand: o.agent.command, agentArgs: o.agent.args,
  visionBaseUrl: o.vision.baseUrl, visionModel: o.vision.model, visionModels: o.vision.models || [o.vision.model],
  imageBaseUrl: o.image.baseUrl, imageModel: o.image.model, imageModels: o.image.models || [o.image.model],
})

function removeModel(c: (typeof CHANNELS.value)[number], name: string) {
  const list = llm.value[c.listKey].filter((m) => m !== name)
  llm.value[c.listKey] = list
  if (llm.value[c.modelKey] === name) llm.value[c.modelKey] = list[0] || ''
}
const useModel = (c: (typeof CHANNELS.value)[number], name: string) => { llm.value[c.modelKey] = name }

async function saveLlm(change: Record<string, unknown> = {}) {
  llmSaving.value = true
  saveMsg.value = ''
  try {
    const body = { ...llm.value, ...change }
    const o = await (await fetch('/__llm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
    if (!o.ok) throw new Error(o.error || t('settings.engine.saveFailed'))
    llm.value = fillLlm(o)
    if (Array.isArray(o.localAgents)) applyLocalAgents(o.localAgents)
    await refreshEngine()
    saveMsg.value = t('settings.engine.saved')
    saveOk.value = true
  } catch (e) {
    saveMsg.value = errLine(e, t('settings.engine.saveFailedRetry'))
    saveOk.value = false
  } finally {
    llmSaving.value = false
  }
}

async function testLlm(which: EngineId) {
  llmTesting.value = which
  results.value[which] = null
  try {
    const o = await (await fetch('/__llm-test', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: which }),
    })).json()
    results.value[which] = {
      ok: !!o.ok,
      msg: o.ok
        ? (which === 'image' ? t('settings.engine.testSuccess', { reply: o.reply }) : t('settings.engine.testSuccessReply', { reply: o.reply }))
        : t('settings.engine.testFailed', { error: o.error }),
    }
  } catch (e) {
    results.value[which] = { ok: false, msg: errLine(e, t('settings.engine.testConnectFailed')) }
  } finally {
    llmTesting.value = ''
  }
}

// 运行环境与本地存储
type EnvItem = { id: string; label: string; use: string; state: 'ready' | 'missing'; note?: string; optional?: boolean }
type EnvGroup = { id: string; title: string; on?: string; off?: string; task?: string; optional?: boolean; items: EnvItem[] }

const groups = ref<EnvGroup[]>([])
const installing = ref(false)
const envStopping = ref(false)
const envElapsed = ref(0)
const envStep = ref('')
const envBusy = ref('')
const envMsg = ref('')
let envPoll: ReturnType<typeof setInterval> | null = null

const storage = ref<{ workspaceBytes: number; cacheBytes: number } | null>(null)
const clearingCache = ref(false)

function fmtBytes(b: number) {
  if (!b || b < 1024) return `${b || 0} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / (1024 * 1024)).toFixed(1)} MB`
}

async function loadStorage() {
  try {
    const o = await (await fetch('/__storage', { cache: 'no-store' })).json()
    if (o?.ok) storage.value = { workspaceBytes: Number(o.workspaceBytes) || 0, cacheBytes: Number(o.cacheBytes) || 0 }
  } catch { }
}

async function clearCache() {
  if (clearingCache.value) return
  clearingCache.value = true
  try {
    const o = await (await fetch('/__storage/clear-cache', { method: 'POST' })).json()
    if (o?.ok) {
      storage.value = { workspaceBytes: Number(o.workspaceBytes) || 0, cacheBytes: Number(o.cacheBytes) || 0 }
      toast(o.freedBytes > 0 ? t('settings.env.cacheCleared', { size: fmtBytes(o.freedBytes) }) : t('settings.env.cacheEmpty'))
    }
  } catch { } finally {
    clearingCache.value = false
  }
}

const taskName = (j: { task?: string; label?: string }) => SYNC_TASK_LABEL[j.task ?? ''] ?? j.label ?? j.task ?? ''
const coreItems = computed(() =>
  groups.value
    .filter((g) => !g.optional)
    .flatMap((g) => g.items.map((i) => ({ ...i, on: g.on || t('settings.env.installed'), off: g.off || t('settings.env.notInstalled'), task: g.task }))),
)
const optionalItems = computed(() =>
  groups.value
    .filter((g) => g.optional)
    .flatMap((g) => g.items.map((i) => ({ ...i, on: g.on || t('settings.env.installed'), off: g.off || t('settings.env.optionalOff') }))),
)
const coreTotal = computed(() => coreItems.value.length)
const coreReady = computed(() => coreItems.value.filter((i) => i.state === 'ready').length)
const envClock = computed(() => `${Math.floor(envElapsed.value / 60)}:${String(envElapsed.value % 60).padStart(2, '0')}`)

function lastStep(tail: unknown): string {
  const line = String(tail ?? '').split(/\r?\n/).filter(Boolean).pop() ?? ''
  return line.replace(/^[…✓]\s*/, '').replace(/^darwin-\w+\//, '')
}

async function loadEnv() {
  try {
    const o = await (await fetch('/__env')).json()
    if (o.ok) groups.value = o.groups
  } catch { }
}

function stopEnvPoll() {
  if (envPoll) clearInterval(envPoll)
  envPoll = null
}

async function pollEnv() {
  const o = await (await fetch('/__run-script')).json().catch(() => null)
  const j = o?.job
  if (!j) return
  if (j.running) {
    if (j.task === 'fetch-bin') {
      installing.value = true
      envStopping.value = !!j.stopping
      envElapsed.value = Math.round((Date.now() - j.startedAt) / 1000)
      envStep.value = lastStep(j.tail)
    } else {
      envBusy.value = t('settings.env.busy', { task: taskName(j) })
    }
    return
  }
  envBusy.value = ''
  if (j.task === 'fetch-bin' && installing.value) {
    installing.value = false
    envStopping.value = false
    envStep.value = ''
    stopEnvPoll()
    if (j.exitCode === 0) loadEnv()
    else {
      const reason = lastStep(j.tail) || t('settings.env.exitCode', { code: j.exitCode })
      envMsg.value = t('settings.env.installFailed', { reason })
    }
  }
}

async function installTask(task?: string) {
  if (!task) return
  envMsg.value = ''
  envBusy.value = ''
  envStep.value = ''
  const o = await (await fetch('/__run-script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task }),
  })).json().catch(() => null)
  if (!o?.ok) {
    envMsg.value = o?.error || t('settings.env.startFailed')
    return
  }
  installing.value = true
  envStopping.value = false
  envElapsed.value = 0
  stopEnvPoll()
  envPoll = setInterval(pollEnv, 2000)
}

async function stopInstall() {
  if (envStopping.value) return
  const r = await stopRunningJob('sync', 'fetch-bin')
  if (r.ok) envStopping.value = true
  else envMsg.value = r.error || t('settings.env.stopFailed')
}

// 诊断摘要复制
const diagCopied = ref(false)
let diagTimer: ReturnType<typeof setTimeout> | undefined
async function copyDiagnostics() {
  const lines = [
    `Loop Version: ${versionLine.value || 'unknown'}`,
    `Client: ${isDesktopClient.value ? 'Desktop' : 'Web'}`,
    `Plan: ${planBadge.value}`,
    `User: ${me.value?.id || 'guest'}`,
    `Runtime: ${coreReady.value}/${coreTotal.value}`,
    `Agents: ${localAgents.value.map((a) => a.id).join(', ') || 'none'}`,
  ]
  try {
    await copyToClipboard(lines.join('\n'))
    diagCopied.value = true
    clearTimeout(diagTimer)
    diagTimer = setTimeout(() => (diagCopied.value = false), 1800)
  } catch {
    toast(t('settings.about.copyDiagnostics'), 'fail')
  }
}

onMounted(() => {
  if (!isGuest.value) {
    if (me.value) loadCredits()
    fetch('/__llm').then((r) => r.json()).then((o) => {
      if (!o.ok) return
      llm.value = fillLlm(o)
      if (Array.isArray(o.localAgents)) applyLocalAgents(o.localAgents)
    }).catch(() => {})
  }
  if (!isRemote.value && !isGuest.value) {
    loadEnv()
    loadStorage()
    fetch('/__run-script').then((r) => r.json()).then((o) => {
      const j = o?.job
      if (!j?.running) return
      if (j.task === 'fetch-bin') {
        installing.value = true
        envStopping.value = !!j.stopping
        envPoll = setInterval(pollEnv, 2000)
      } else {
        envBusy.value = t('settings.env.busy', { task: taskName(j) })
      }
    }).catch(() => {})
  }
})
onBeforeUnmount(() => {
  stopEnvPoll()
  clearTimeout(diagTimer)
})

const tabs = computed(() => {
  const list: { id: TabId; label: string; icon: any; badge?: string; dot?: boolean }[] = []
  if (!isGuest.value && me.value) {
    list.push({ id: 'account', label: t('settings.sections.account'), icon: IconUser })
  }
  if (!isGuest.value) {
    list.push({ id: 'ai', label: t('settings.sections.ai'), icon: IconCpu, badge: `${engineOnCount.value}/4` })
  }
  list.push({ id: 'theme', label: t('settings.sections.theme'), icon: IconPalette })
  if (!isRemote.value && !isGuest.value) {
    list.push({
      id: 'env',
      label: t('settings.sections.env'),
      icon: IconWrench,
      badge: coreTotal.value ? `${coreReady.value}/${coreTotal.value}` : '',
    })
  }
  list.push({ id: 'about', label: t('settings.sections.about'), icon: IconInfo, dot: !!updateInfo.value?.hasUpdate })
  return list
})

const versionLine = computed(() => {
  const v = appVersion.value
  if (!v) return ''
  const git = appBuild.value.git
  return git ? `v${v} · ${git}` : `v${v}`
})
</script>

<template>
  <div v-dialog="t('settings.title')" class="modal" @click.self="emit('close')">
    <div class="card modal-card max-w-4xl overflow-hidden !rounded-[18px]">
      <div class="flex shrink-0 items-center justify-between border-b border-line px-5 py-3.5">
        <h2 class="text-[16px] font-semibold tracking-tight text-ink">{{ t('settings.title') }}</h2>
        <button class="btn-ghost !h-8 !w-8 !p-0" :aria-label="t('settings.close')" :title="t('settings.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="flex min-h-[500px] flex-1 overflow-hidden">
        <nav class="hidden w-[196px] shrink-0 flex-col gap-1 border-r border-line bg-surface-2/30 px-2.5 py-3 sm:flex">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            type="button"
            class="flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-sm transition-colors"
            :class="activeTab === tab.id ? 'is-selected font-medium' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
            @click="activeTab = tab.id"
          >
            <component :is="tab.icon" :size="15" class="shrink-0 opacity-85" />
            <span class="min-w-0 flex-1 truncate">{{ tab.label }}</span>
            <span v-if="tab.badge" class="shrink-0 font-metric text-aux tabular-nums text-ink-3">{{ tab.badge }}</span>
            <span v-else-if="tab.dot" class="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
          </button>
          <div v-if="versionLine" class="mt-auto px-2.5 pt-3 font-metric text-[11px] tabular-nums text-ink-3">
            {{ versionLine }}
          </div>
        </nav>

        <div class="modal-body min-w-0 flex-1 overflow-y-auto px-6 py-5">
          <!-- 移动端顶部切换 -->
          <div class="mb-4 flex gap-1 overflow-x-auto pb-1 sm:hidden">
            <button
              v-for="tab in tabs"
              :key="tab.id"
              type="button"
              class="seg shrink-0 !px-2.5 !py-1 !text-xs"
              :class="activeTab === tab.id && 'is-selected'"
              @click="activeTab = tab.id"
            >
              {{ tab.label }}
            </button>
          </div>

          <!-- 账号与订阅 -->
          <section v-if="activeTab === 'account' && me" class="flex flex-col gap-5">
            <h3 class="text-section text-ink">{{ t('settings.sections.account') }}</h3>

            <div class="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface-2/40 p-4">
              <div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-base font-semibold text-accent ring-1 ring-accent/25">
                {{ userInitial }}
              </div>
              <div class="min-w-0 flex-1">
                <form v-if="editingName" class="flex flex-wrap items-center gap-2" @submit.prevent="submitEditName">
                  <input
                    v-model="nameDraft"
                    maxlength="30"
                    class="input !h-8 w-44 !px-2.5 text-sm"
                    :placeholder="t('settings.account.namePlaceholder')"
                    autofocus
                  />
                  <button type="submit" class="btn btn-primary !h-8 !px-2.5 text-xs" :disabled="savingName || !nameDraft.trim()">
                    {{ t('settings.account.saveName') }}
                  </button>
                  <button type="button" class="btn-ghost !h-8 !px-2 text-xs" @click="editingName = false">
                    {{ t('settings.account.cancelName') }}
                  </button>
                </form>
                <div v-else class="flex flex-wrap items-center gap-2">
                  <span class="truncate text-[15px] font-semibold text-ink">{{ userName }}</span>
                  <button
                    type="button"
                    class="btn-ghost !h-6 !w-6 !p-0 text-ink-3 hover:text-ink"
                    :title="t('settings.account.editName')"
                    :aria-label="t('settings.account.editName')"
                    @click="startEditName"
                  >
                    <IconPencil :size="13" />
                  </button>
                  <span
                    class="rounded-full border px-2 py-0.5 text-[11px] font-medium"
                    :class="member?.active ? 'border-accent/35 bg-accent-soft text-accent' : 'border-line bg-surface text-ink-2'"
                  >
                    {{ planBadge }}
                  </span>
                </div>
                <div v-if="me.email || me.wechatBound || member?.active" class="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-3">
                  <span v-if="me.email">{{ me.email }}</span>
                  <span v-else-if="me.wechatBound">{{ t('settings.account.wechatAccount') }}</span>
                  <template v-if="member?.active">
                    <span v-if="me.email || me.wechatBound">·</span>
                    <span>{{ member.lifetime ? t('settings.account.lifetimeValid') : t('settings.account.expiresAt', { date: fmtDate(member.expiresAt) }) }}</span>
                  </template>
                </div>
              </div>
              <button type="button" class="btn btn-primary shrink-0 !px-3.5 !py-1.5 text-xs" @click="openCredits">
                <IconGem :size="13" />
                {{ member?.active ? t('settings.account.managePlan') : t('settings.account.upgradePro') }}
              </button>
            </div>

            <div class="divide-y divide-line overflow-hidden rounded-inset border border-line">
              <div class="flex items-center justify-between gap-3 px-4 py-3">
                <div class="flex items-center gap-2.5 text-sm text-ink">
                  <IconReceipt :size="15" class="text-ink-2" />
                  <span>{{ t('settings.account.ordersLabel') }}</span>
                </div>
                <button type="button" class="btn !px-3 !py-1 text-xs" @click="openOrders">
                  {{ t('settings.account.ordersAction') }}
                </button>
              </div>

              <div v-if="!isRemote" class="flex items-center justify-between gap-3 px-4 py-3">
                <div class="flex items-center gap-2.5 text-sm text-ink">
                  <IconCompass :size="15" class="text-ink-2" />
                  <span>{{ t('settings.account.onboardingLabel') }}</span>
                </div>
                <button type="button" class="btn !px-3 !py-1 text-xs" @click="reopenOnboarding">
                  {{ t('settings.account.onboardingAction') }}
                </button>
              </div>

              <div class="flex items-center justify-between gap-3 px-4 py-3">
                <div class="flex items-center gap-2.5 text-sm text-ink">
                  <IconLogOut :size="15" class="text-ink-2" />
                  <span>{{ t('settings.account.signOut') }}</span>
                </div>
                <button type="button" class="btn !px-3 !py-1 text-xs text-red-500 hover:border-red-500/40" @click="signOut">
                  {{ t('settings.account.signOut') }}
                </button>
              </div>
            </div>
          </section>

          <!-- AI 能力 -->
          <section v-else-if="activeTab === 'ai'" class="flex flex-col gap-6">
            <div v-if="!isRemote && !isGuest" class="flex flex-col gap-2.5">
              <h3 class="text-section text-ink">{{ t('settings.sections.agent') }}</h3>
              <div class="flex items-center gap-2 rounded-inset border border-line px-3.5 py-2.5">
                <span class="mr-auto text-sm font-medium text-ink">{{ t('settings.agent.defaultAgent') }}</span>
                <AgentSelect v-if="localAgents.length" settings />
                <span v-else class="text-aux text-ink-3">{{ t('settings.agent.noAgent') }}</span>
                <button type="button" class="btn-ghost" :title="t('settings.agent.redetect')" :aria-label="t('settings.agent.redetect')" @click="refreshLocalAgents">
                  <IconRefreshCw :size="15" />
                </button>
              </div>
              <details class="rounded-inset border border-line">
                <summary class="cursor-pointer px-3.5 py-2.5 text-sm font-medium text-ink">{{ t('settings.agent.guide') }}</summary>
                <div v-for="guide in agentGuides" :key="guide.id" class="flex flex-wrap items-center gap-3 border-t border-line px-3.5 py-2.5 text-sm">
                  <a class="font-medium text-ink hover:underline" :href="guide.docs" target="_blank" rel="noopener noreferrer">{{ t('settings.agent.installGuide', { name: guide.name }) }}</a>
                  <span class="text-ink-2">{{ t('settings.agent.runAndLogin', { command: guide.command }) }}</span>
                  <span class="ml-auto text-aux" :class="localAgents.some(({ id }) => id === guide.id) ? 'text-success font-medium' : 'text-ink-3'">
                    {{ localAgents.some(({ id }) => id === guide.id) ? t('settings.agent.detected') : t('settings.agent.notDetected') }}
                  </span>
                </div>
              </details>
            </div>

            <div class="flex flex-col gap-2.5">
              <div class="flex items-center justify-between">
                <h3 class="text-section text-ink">{{ t('settings.sections.engine') }}</h3>
                <button type="button" class="btn-ghost" :title="t('settings.engine.addModel')" :aria-label="t('settings.engine.addModel')" :aria-expanded="editingModel" @click="openModelForm">
                  <IconPlus :size="15" />
                </button>
              </div>
              <form v-if="editingModel" class="grid gap-3 rounded-inset border border-line p-3.5 sm:grid-cols-2" @submit.prevent="saveNewModel">
                <fieldset class="min-w-0 sm:col-span-2">
                  <legend class="mb-2 text-sm font-medium">{{ t('settings.engine.purpose') }}</legend>
                  <div class="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface-2 p-1 sm:grid-cols-4">
                    <label v-for="channel in CHANNELS" :key="channel.id" class="relative min-w-0 cursor-pointer">
                      <input v-model="modelCapability" type="radio" name="model-capability" :value="channel.id" class="peer sr-only" @change="editModelCapability">
                      <span class="flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-center text-sm text-ink-2 hover:bg-surface peer-checked:bg-surface peer-checked:font-medium peer-checked:text-ink peer-checked:shadow-sm">
                        <component :is="channel.icon" :size="15" class="shrink-0" />
                        {{ channel.label }}
                      </span>
                    </label>
                  </div>
                </fieldset>
                <label class="flex min-w-0 flex-col gap-1 text-sm sm:col-span-2">
                  {{ t('settings.engine.modelName') }}
                  <input v-model="modelName" class="input" required>
                </label>
                <label class="flex min-w-0 flex-col gap-1 text-sm">
                  {{ t('settings.engine.endpoint') }}
                  <input v-model="modelEndpoint" class="input" type="url" required>
                </label>
                <label class="flex min-w-0 flex-col gap-1 text-sm">
                  {{ t('settings.engine.apiKey') }}
                  <input v-model="modelKey" class="input" type="password" autocomplete="off">
                </label>
                <p v-if="modelEndpoint && llm[modelChannel.urlKey] && modelEndpoint.trim().replace(/\/$/, '') !== llm[modelChannel.urlKey].replace(/\/$/, '')" class="text-aux text-ink-3 sm:col-span-2">
                  {{ t('settings.engine.endpointChanged') }}
                </p>
                <div class="flex justify-end gap-2 sm:col-span-2">
                  <button type="button" class="btn-ghost" @click="editingModel = false">{{ t('settings.engine.cancel') }}</button>
                  <button type="submit" class="btn btn-primary" :disabled="llmSaving">{{ t('settings.engine.addModel') }}</button>
                </div>
              </form>

              <div class="overflow-hidden rounded-inset border border-line">
                <div v-for="c in CHANNELS" :key="c.id" class="flex flex-wrap items-center gap-2.5 border-b border-line px-3.5 py-2.5 last:border-b-0">
                  <component :is="c.icon" :size="15" class="shrink-0 text-ink-2" />
                  <span class="w-[68px] shrink-0 text-sm font-medium text-ink">{{ c.label }}</span>
                  <div class="flex min-w-0 flex-[1_1_220px] flex-wrap items-center gap-1.5">
                    <span
                      v-for="m in llm[c.listKey]"
                      :key="m"
                      class="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border pl-2 pr-1 font-metric text-aux transition-colors"
                      :class="m === llm[c.modelKey] ? 'border-accent/40 bg-accent-soft text-ink' : 'border-line text-ink-2 hover:border-ink-3'"
                    >
                      <button type="button" class="leading-none" :title="t('settings.engine.defaultFor', { name: m })" @click="useModel(c, m)">{{ m }}</button>
                      <button type="button" class="flex leading-none text-ink-3 transition-colors hover:text-red-500" :title="t('settings.engine.remove', { name: m })" :aria-label="t('settings.engine.remove', { name: m })" @click="removeModel(c, m)">
                        <IconX :size="13" />
                      </button>
                    </span>
                  </div>
                  <span v-if="results[c.id]" class="flex min-w-0 items-center gap-1.5 text-aux font-medium" :class="results[c.id]?.ok ? 'text-success' : 'text-red-500'">
                    <component :is="results[c.id]?.ok ? IconCircleCheck : IconCircleAlert" :size="13" class="shrink-0" />
                    <span class="min-w-0 truncate">{{ results[c.id]?.msg }}</span>
                  </span>
                  <span v-else class="chip shrink-0" :class="engineState[c.id] ? 'status-published' : 'status-not-start'">
                    {{ engineState[c.id] ? t('settings.engine.ready') : t('settings.engine.notConfigured') }}
                  </span>
                  <button type="button" class="btn shrink-0 !px-2 !py-1" :disabled="!!llmTesting || !engineState[c.id]" :title="t('settings.engine.testConnection')" :aria-label="t('settings.engine.testNamed', { name: c.label })" @click="testLlm(c.id)">
                    <IconLoaderCircle v-if="llmTesting === c.id" :size="13" class="animate-spin" />
                    <IconZap v-else :size="13" />
                  </button>
                </div>
              </div>

              <div class="flex items-center gap-2">
                <button type="button" class="btn btn-primary shrink-0 !px-3.5 !py-1.5 text-xs" :disabled="llmSaving" @click="saveLlm()">
                  <IconLoaderCircle v-if="llmSaving" :size="13" class="animate-spin" />
                  {{ llmSaving ? t('settings.engine.saving') : t('settings.engine.save') }}
                </button>
                <span v-if="saveMsg" class="flex min-w-0 items-center gap-1.5 text-aux font-medium" :class="saveOk ? 'text-success' : 'text-red-500'">
                  <component :is="saveOk ? IconCircleCheck : IconCircleAlert" :size="13" class="shrink-0" />
                  <span class="min-w-0 truncate">{{ saveMsg }}</span>
                </span>
              </div>
            </div>
          </section>

          <!-- 外观配色 -->
          <section v-else-if="activeTab === 'theme'" class="flex flex-col gap-4">
            <h3 class="text-section text-ink">{{ t('settings.sections.theme') }}</h3>
            <div class="grid gap-3.5 sm:grid-cols-3">
              <button
                v-for="item in themes"
                :key="item.id"
                type="button"
                class="overflow-hidden rounded-bento border p-2.5 text-left transition-all"
                :class="themeId === item.id ? 'border-accent shadow-neo ring-2 ring-accent/25' : 'border-line hover:border-ink-3/50 hover:shadow-neo'"
                @click="setTheme(item.id)"
              >
                <div :data-theme="item.id" class="tp flex flex-col gap-1.5 overflow-hidden rounded-inset border p-2.5">
                  <div class="flex shrink-0 items-center gap-1.5">
                    <span class="tp-dot h-2.5 w-2.5 shrink-0 rounded-full" />
                    <span class="tp-sunk h-2 w-10 shrink-0 rounded-full" />
                    <span class="tp-rule ml-auto h-2 w-2 shrink-0 rounded-full" />
                  </div>
                  <div class="flex min-h-0 flex-1 gap-1.5">
                    <span class="tp-face w-5 shrink-0 rounded-[5px]" />
                    <span class="tp-face tp-bordered flex min-w-0 flex-1 flex-col gap-1 rounded-[5px] p-1.5">
                      <span class="tp-ink h-1.5 w-1/2 rounded-full" />
                      <span class="tp-rule h-1.5 w-3/4 rounded-full" />
                      <span class="tp-rule h-1.5 w-2/3 rounded-full" />
                    </span>
                  </div>
                </div>
                <div class="mt-2.5 flex items-baseline gap-1.5 px-1 pb-0.5">
                  <span class="text-sm font-medium text-ink">{{ item.label }}</span>
                  <span class="min-w-0 flex-1 truncate text-aux text-ink-3">{{ item.hint }}</span>
                  <IconCircleCheck v-if="themeId === item.id" :size="15" class="shrink-0 text-accent" />
                </div>
              </button>
            </div>
          </section>

          <!-- 运行环境与本地缓存 -->
          <section v-else-if="activeTab === 'env' && !isRemote" class="flex flex-col gap-5">
            <div class="flex flex-wrap items-center gap-x-2.5 gap-y-2">
              <h3 class="text-section text-ink">{{ t('settings.env.coreTitle') }}</h3>
              <span class="chip shrink-0" :class="coreTotal && coreReady === coreTotal ? 'status-published' : 'status-creating'">
                {{ coreTotal ? (coreReady === coreTotal ? t('settings.env.allReady') : t('settings.env.readyCount', { ready: coreReady, total: coreTotal })) : t('settings.env.unread') }}
              </span>
              <span class="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-surface-2">
                <span class="block h-full bg-accent transition-all" :style="{ width: `${coreTotal ? (coreReady / coreTotal) * 100 : 0}%` }" />
              </span>
              <div class="ml-auto flex shrink-0 items-center gap-1.5">
                <button
                  v-if="installing"
                  type="button"
                  class="btn shrink-0 !px-2 !py-1 !text-aux"
                  :disabled="envStopping"
                  :title="t('settings.env.stop')"
                  :aria-label="t('settings.env.stop')"
                  @click="stopInstall"
                >
                  <IconSquare :size="13" />
                </button>
                <button type="button" class="btn shrink-0 !px-2.5 !py-1 !text-aux" :disabled="installing" @click="loadEnv">
                  <IconRefreshCw :size="13" />
                  {{ t('settings.env.redetect') }}
                </button>
              </div>
            </div>

            <div v-if="installing" class="truncate text-aux text-ink-2">
              {{ envStopping ? t('settings.env.stopping') : envStep ? t('settings.env.installingStep', { step: envStep }) : t('settings.env.installing') }}
            </div>
            <div v-if="envBusy" class="truncate text-aux text-ink-2">{{ envBusy }}</div>
            <div v-if="envMsg" class="truncate text-aux font-medium text-red-500">{{ envMsg }}</div>

            <div v-if="!coreItems.length" class="bento-inset px-4 py-3 text-sm text-ink-2">{{ t('settings.env.empty') }}</div>
            <div v-else class="grid gap-3 sm:grid-cols-2">
              <div
                v-for="c in coreItems"
                :key="c.id"
                class="flex flex-col rounded-inset border px-3.5 py-3 transition-colors"
                :class="c.state === 'ready' ? 'border-line bg-surface' : 'border-amber-500/35 bg-surface-2/40'"
              >
                <div class="flex items-center gap-2">
                  <span class="min-w-0 flex-1 truncate text-sm font-medium text-ink">{{ c.label }}</span>
                  <span class="chip shrink-0 !py-0 !text-aux" :class="c.state === 'ready' ? 'status-published' : 'status-creating'">
                    {{ c.state === 'ready' ? c.on : c.off }}
                  </span>
                </div>
                <div class="mt-1 truncate text-aux text-ink-3">{{ c.use }}</div>
                <div v-if="c.note || (c.task && c.state !== 'ready')" class="mt-2.5 flex items-center gap-2">
                  <span v-if="c.note" class="min-w-0 flex-1 truncate text-aux text-ink-2" :title="c.note">{{ c.note }}</span>
                  <span v-else class="min-w-0 flex-1" />
                  <button
                    v-if="c.task && c.state !== 'ready'"
                    type="button"
                    class="btn btn-primary shrink-0 !px-2.5 !py-0.5 !text-aux"
                    :disabled="installing || !!envBusy"
                    @click="installTask(c.task)"
                  >
                    <IconLoaderCircle v-if="installing" :size="13" class="animate-spin" />
                    {{ installing ? `${envClock}` : t('settings.env.install') }}
                  </button>
                </div>
              </div>
            </div>

            <div v-if="optionalItems.length" class="flex flex-col gap-2.5 pt-1">
              <h4 class="text-xs font-medium tracking-wide text-ink-3">{{ t('settings.env.optionalTitle') }}</h4>
              <div class="divide-y divide-line overflow-hidden rounded-inset border border-line bg-surface">
                <div v-for="c in optionalItems" :key="c.id" class="flex items-center gap-3 px-3.5 py-2.5">
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-sm font-medium text-ink">{{ c.label }}</div>
                    <div class="truncate text-aux text-ink-3">{{ c.note || c.use }}</div>
                  </div>
                  <span class="chip shrink-0 !py-0 !text-aux" :class="c.state === 'ready' ? 'status-published' : 'status-not-start'">
                    {{ c.state === 'ready' ? c.on : c.off }}
                  </span>
                </div>
              </div>
            </div>

            <div v-if="storage" class="flex flex-col gap-2.5 pt-1">
              <h4 class="text-xs font-medium tracking-wide text-ink-3">{{ t('settings.env.storageTitle') }}</h4>
              <div class="flex flex-wrap items-center gap-4 rounded-inset border border-line bg-surface px-4 py-3">
                <IconHardDrive :size="18" class="shrink-0 text-ink-2" />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span class="text-ink-2">{{ t('settings.env.workspaceSize') }}：<strong class="font-metric font-medium tabular-nums text-ink">{{ fmtBytes(storage.workspaceBytes) }}</strong></span>
                    <span class="text-ink-2">{{ t('settings.env.cacheSize') }}：<strong class="font-metric font-medium tabular-nums text-ink">{{ fmtBytes(storage.cacheBytes) }}</strong></span>
                  </div>
                </div>
                <button type="button" class="btn shrink-0 !px-3 !py-1 text-xs" :disabled="clearingCache" @click="clearCache">
                  <IconLoaderCircle v-if="clearingCache" :size="13" class="animate-spin" />
                  <IconTrash2 v-else :size="13" />
                  {{ clearingCache ? t('settings.env.clearingCache') : t('settings.env.clearCache') }}
                </button>
              </div>
            </div>
          </section>

          <!-- 关于 -->
          <section v-else-if="activeTab === 'about'" class="flex flex-col gap-5">
            <div class="flex items-center gap-3.5 rounded-2xl border border-line bg-surface-2/40 p-4">
              <img :src="'/favicon.svg'" alt="" class="h-11 w-11 shrink-0 rounded-xl" />
              <div class="min-w-0 flex-1">
                <div class="text-[15px] font-semibold text-ink">{{ t('settings.about.productName') }}</div>
                <div v-if="versionLine" class="mt-0.5 font-metric text-xs tabular-nums text-ink-3">{{ versionLine }}</div>
              </div>
            </div>

            <div class="divide-y divide-line overflow-hidden rounded-inset border border-line">
              <div v-if="isDesktopClient" class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div class="min-w-0">
                  <div class="text-ink">{{ t('settings.about.updateLabel') }}</div>
                  <div v-if="updateError" class="mt-0.5 text-xs text-red-500">{{ updateError }}</div>
                  <div v-else-if="updateInfo?.hasUpdate" class="mt-0.5 text-xs font-medium text-accent">
                    {{ t('settings.about.newVersion', { version: updateInfo.latestVersion }) }}
                  </div>
                  <div v-else-if="updateInfo" class="mt-0.5 text-xs text-ink-3">
                    {{ t('settings.about.upToDate') }}
                  </div>
                </div>
                <div class="flex items-center gap-2">
                  <a
                    v-if="updateInfo?.hasUpdate && updateInfo.downloadUrl"
                    :href="updateInfo.downloadUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="btn btn-primary !px-3 !py-1 text-xs"
                  >
                    <IconDownload :size="13" />
                    {{ t('settings.about.downloadUpdate') }}
                  </a>
                  <button type="button" class="btn !px-3 !py-1 text-xs" :disabled="checkingUpdate" @click="checkForUpdates(true)">
                    <IconLoaderCircle v-if="checkingUpdate" :size="13" class="animate-spin" />
                    <IconRefreshCw v-else :size="13" />
                    {{ checkingUpdate ? t('settings.about.checkingUpdate') : t('settings.about.checkUpdate') }}
                  </button>
                </div>
              </div>

              <div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span class="text-ink">{{ t('settings.about.dataLocation') }}</span>
                <span class="text-ink-3">{{ isRemote ? t('settings.about.dataCloud') : t('settings.about.dataLocal') }}</span>
              </div>

              <div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span class="text-ink">{{ t('settings.about.website') }}</span>
                <a :href="SITE_URL" target="_blank" rel="noopener noreferrer" class="btn-ghost inline-flex !h-8 items-center gap-1 !px-2.5 text-xs">
                  loop.buildhub.cn
                  <IconExternalLink :size="13" />
                </a>
              </div>

              <div v-if="!isGuest" class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span class="text-ink">{{ t('settings.about.membership') }}</span>
                <button type="button" class="btn !px-3 !py-1 text-xs" @click="openCredits">
                  {{ t('settings.about.openMembership') }}
                </button>
              </div>

              <div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span class="text-ink">{{ t('settings.about.diagnostics') }}</span>
                <button type="button" class="btn !px-3 !py-1 text-xs" @click="copyDiagnostics">
                  <IconCheck v-if="diagCopied" :size="13" class="text-success" />
                  <IconCopy v-else :size="13" />
                  {{ diagCopied ? t('settings.about.diagnosticsCopied') : t('settings.about.copyDiagnostics') }}
                </button>
              </div>

              <div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span class="text-ink">{{ t('settings.about.feedback') }}</span>
                <a :href="SITE_URL" target="_blank" rel="noopener noreferrer" class="btn-ghost inline-flex !h-8 items-center gap-1 !px-2.5 text-xs">
                  {{ t('settings.about.feedbackAction') }}
                  <IconExternalLink :size="13" />
                </a>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tp {
  height: 76px;
  background: var(--app-canvas);
  border-color: var(--app-line);
}
.tp-face { background: var(--app-surface); }
.tp-bordered {
  border-style: solid;
  border-width: var(--app-border-w);
  border-color: var(--app-line);
  box-shadow: var(--app-shadow-sm);
}
.tp-dot { background: var(--app-accent); }
.tp-sunk { background: var(--app-surface-2); }
.tp-rule { background: var(--app-line-strong); }
.tp-ink { background: var(--app-ink-3); }
</style>
