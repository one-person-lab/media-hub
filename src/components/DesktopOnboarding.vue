<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ArrowLeft as IconArrowLeft,
  ArrowRight as IconArrowRight,
  Bot as IconBot,
  Check as IconCheck,
  Cpu as IconCpu,
  ExternalLink as IconExternalLink,
  Film as IconFilm,
  Globe as IconGlobe,
  KeyRound as IconKeyRound,
  LayoutGrid as IconLayoutGrid,
  LoaderCircle as IconLoaderCircle,
  Moon as IconMoon,
  Sparkles as IconSparkles,
  Sun as IconSun,
  X as IconX,
} from 'lucide-vue-next'
import PlatformLogo from './PlatformLogo.vue'
import { useAuth } from '../lib/useAuth'
import { useTheme } from '../lib/useTheme'
import { accounts, resync } from '../data/store'
import { defaultAgent, localAgents, refreshLocalAgents, setDefaultAgent } from '../lib/agentChoice'

const emit = defineEmits<{
  done: [target?: string]
}>()

const { t } = useI18n()
const { isDark, toggleMode } = useTheme()
const { me, completeOnboarding } = useAuth()

// ---- Guided Setup state (3 steps) ----
const setupStep = ref<1 | 2 | 3>(1)
const stepDir = ref<'forward' | 'back'>('forward')

const envLoading = ref(false)
const browserReady = ref(true)
const videoReady = ref(false)
const apiKeyConfigured = ref(false)
const apiKeyOpen = ref(false)
const apiKeyInput = ref('')
const apiKeySaving = ref(false)
const apiKeySaved = ref(false)
const apiKeyErr = ref('')

const AGENT_LOGOS: Record<string, string> = {
  claude: '/agents/claude.svg',
  codebuddy: '/agents/codebuddy.svg',
  codex: '/agents/chatgpt.svg',
}

const selectableAgents = computed(() =>
  localAgents.value.filter((a) => a.id !== 'default'),
)

async function hydrateSetup() {
  envLoading.value = true
  try {
    const [envRes, llmRes] = await Promise.all([
      fetch('/__env', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      fetch('/__llm', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      refreshLocalAgents(),
    ])
    if (envRes?.groups && Array.isArray(envRes.groups)) {
      const allItems = envRes.groups.flatMap((g: { items?: Array<{ id?: string; state?: string }> }) => g.items || [])
      const ego = allItems.find((i: { id?: string }) => i.id === 'ego')
      const ffmpeg = allItems.find((i: { id?: string }) => i.id === 'ffmpeg')
      browserReady.value = ego ? ego.state === 'ready' : true
      videoReady.value = ffmpeg ? ffmpeg.state === 'ready' : false
    }
    if (llmRes) {
      apiKeyConfigured.value = !!(llmRes.keyConfigured || llmRes.keys?.dashscope || llmRes.agentKeyConfigured)
    }
    if (!defaultAgent.value && selectableAgents.value.length > 0) {
      const first = selectableAgents.value[0]
      setDefaultAgent(first.id, first.models[0]?.id || '')
    }
  } finally {
    envLoading.value = false
  }
}

function selectAgent(agentId: string) {
  const found = localAgents.value.find((a) => a.id === agentId)
  if (!found) return
  setDefaultAgent(found.id, found.models[0]?.id || '')
}

async function saveApiKey() {
  const key = apiKeyInput.value.trim()
  if (!key || apiKeySaving.value) return
  apiKeySaving.value = true
  apiKeyErr.value = ''
  try {
    const r = await fetch('/__llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: key }),
    }).then((x) => x.json())
    if (!r.ok) {
      apiKeyErr.value = r.error || t('onboarding.accountErr')
      return
    }
    apiKeyConfigured.value = true
    apiKeySaved.value = true
    apiKeyInput.value = ''
    setTimeout(() => { apiKeySaved.value = false }, 2200)
  } catch {
    apiKeyErr.value = t('onboarding.accountErr')
  } finally {
    apiKeySaving.value = false
  }
}

// ---- Step 2: Platform account auth ----
const PLATFORMS = ['小红书', '抖音', '公众号', '快手', '视频号'] as const

const accountCountByPlatform = computed(() => {
  const map: Record<string, number> = {}
  for (const a of accounts) {
    map[a.platform] = (map[a.platform] || 0) + 1
  }
  return map
})

const hasAnyAccount = computed(() => accounts.length > 0)

interface AuthSession {
  platform: string
  startedAt: number
  phase: 'opening' | 'scan' | 'confirm' | 'done' | 'error'
  qrSrc: string
  qrReady: boolean
  err: string
}

const activeAuth = ref<AuthSession | null>(null)
let qrPollTimer: ReturnType<typeof setTimeout> | null = null
let jobPollTimer: ReturnType<typeof setInterval> | null = null
let disposed = false

function clearAuthTimers() {
  if (qrPollTimer) clearTimeout(qrPollTimer)
  if (jobPollTimer) clearInterval(jobPollTimer)
  qrPollTimer = null
  jobPollTimer = null
}

async function sendLoginSignal(action: 'raise' | 'cancel', startedAt: number) {
  try {
    await fetch('/__login-signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, startedAt }),
    })
  } catch {  }
}

async function cancelActiveAuth() {
  const cur = activeAuth.value
  clearAuthTimers()
  if (cur && cur.startedAt && (cur.phase === 'opening' || cur.phase === 'scan' || cur.phase === 'confirm')) {
    await sendLoginSignal('cancel', cur.startedAt)
  }
  activeAuth.value = null
}

async function startPlatformAuth(platform: string) {
  if (activeAuth.value) await cancelActiveAuth()
  activeAuth.value = {
    platform,
    startedAt: 0,
    phase: 'opening',
    qrSrc: '',
    qrReady: false,
    err: '',
  }
  try {
    const r = await fetch('/__run-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'login-new', arg: platform }),
    }).then((x) => x.json())
    if (!r.ok || !r.startedAt) {
      if (activeAuth.value) {
        activeAuth.value.phase = 'error'
        activeAuth.value.err = r.error || t('onboarding.accountErr')
      }
      return
    }
    const startedAt = Number(r.startedAt)
    if (!activeAuth.value || disposed) return
    activeAuth.value.startedAt = startedAt

    const pollQr = () => {
      if (disposed || !activeAuth.value || activeAuth.value.startedAt !== startedAt) return
      if (activeAuth.value.phase === 'done' || activeAuth.value.phase === 'error') return
      activeAuth.value.qrSrc = `/__login-qr?startedAt=${startedAt}&t=${Date.now()}`
      qrPollTimer = setTimeout(pollQr, activeAuth.value.qrReady ? 2800 : 600)
    }
    pollQr()

    jobPollTimer = setInterval(async () => {
      if (disposed || !activeAuth.value || activeAuth.value.startedAt !== startedAt) return
      try {
        const res = await fetch(`/__run-script?startedAt=${startedAt}`).then((x) => x.json())
        const job = res?.job
        if (!job) return
        const phaseText = String(job.progress?.current?.phase || '')
        if (job.running) {
          if (phaseText.includes('确认')) activeAuth.value.phase = 'confirm'
          else if (activeAuth.value.qrReady) activeAuth.value.phase = 'scan'
          return
        }
        clearAuthTimers()
        if (job.result?.ok || job.result?.logged || job.exitCode === 0) {
          activeAuth.value.phase = 'done'
          await resync()
        } else {
          activeAuth.value.phase = 'error'
          activeAuth.value.err = job.result?.error || job.error || t('onboarding.accountErr')
        }
      } catch {  }
    }, 1800)
  } catch {
    if (activeAuth.value) {
      activeAuth.value.phase = 'error'
      activeAuth.value.err = t('onboarding.accountErr')
    }
  }
}

function onQrLoaded() {
  if (activeAuth.value) {
    activeAuth.value.qrReady = true
    if (activeAuth.value.phase === 'opening') activeAuth.value.phase = 'scan'
  }
}

function raiseAuthTab() {
  if (activeAuth.value?.startedAt) {
    void sendLoginSignal('raise', activeAuth.value.startedAt)
  }
}

// ---- Step 3: Launchpad ----
type LaunchTarget = 'delegation' | 'chat' | 'board'
const chosenStart = ref<LaunchTarget>('delegation')

const startOptions = computed(() => [
  {
    id: 'delegation' as LaunchTarget,
    icon: IconBot,
    title: t('onboarding.startDelegationTitle'),
    desc: t('onboarding.startDelegationDesc'),
    recommended: true,
  },
  {
    id: 'chat' as LaunchTarget,
    icon: IconSparkles,
    title: t('onboarding.startChatTitle'),
    desc: t('onboarding.startChatDesc'),
    recommended: false,
  },
  {
    id: 'board' as LaunchTarget,
    icon: IconLayoutGrid,
    title: t('onboarding.startBoardTitle'),
    desc: t('onboarding.startBoardDesc'),
    recommended: false,
  },
])

async function goStep(next: 1 | 2 | 3) {
  if (activeAuth.value && next !== 2) await cancelActiveAuth()
  stepDir.value = next >= setupStep.value ? 'forward' : 'back'
  setupStep.value = next
}

async function finishSetup(target?: string) {
  if (activeAuth.value) await cancelActiveAuth()
  completeOnboarding(me.value?.id)
  emit('done', target)
}

onMounted(() => {
  void hydrateSetup()
})

onBeforeUnmount(() => {
  disposed = true
  clearAuthTimers()
  if (activeAuth.value?.startedAt && (activeAuth.value.phase === 'opening' || activeAuth.value.phase === 'scan' || activeAuth.value.phase === 'confirm')) {
    void sendLoginSignal('cancel', activeAuth.value.startedAt)
  }
})
</script>

<template>
  <div class="ob-shell fixed inset-0 z-[2400] flex items-center justify-center overflow-y-auto bg-canvas p-6">
    <!-- Subtle ambient gradient locked strictly to Loop accent token -->
    <div class="ob-ambient pointer-events-none fixed inset-0" aria-hidden="true" />

    <!-- Top-right minimal utility controls -->
    <div class="fixed right-6 top-5 z-20 flex items-center gap-2">
      <button
        type="button"
        class="h-8 cursor-pointer rounded-lg px-2.5 text-sm text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
        @click="finishSetup()"
      >
        {{ t('onboarding.skip') }}
      </button>
      <button
        type="button"
        class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
        :aria-label="isDark ? t('topBar.toLight') : t('topBar.toDark')"
        :title="isDark ? t('topBar.toLight') : t('topBar.toDark')"
        @click="toggleMode"
      >
        <component :is="isDark ? IconMoon : IconSun" :size="18" />
      </button>
    </div>

    <section class="ob-card relative z-10 flex w-full max-w-[780px] flex-col overflow-hidden rounded-[24px] border border-line bg-surface">
      <!-- Wizard top stepper bar -->
      <header class="flex items-center justify-between border-b border-line px-8 py-4">
        <div class="flex items-center gap-2.5">
          <img src="/favicon.svg" alt="Loop" class="h-6 w-6 rounded-[6px]" />
          <span class="font-display text-sm font-semibold tracking-[-0.01em] text-ink">Loop</span>
        </div>

        <nav class="flex items-center gap-1.5" aria-label="Setup steps">
          <button
            v-for="(item, i) in [
              { n: 1 as const, label: t('onboarding.stepEnv') },
              { n: 2 as const, label: t('onboarding.stepAccount') },
              { n: 3 as const, label: t('onboarding.stepStart') },
            ]"
            :key="item.n"
            type="button"
            class="flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors"
            :class="setupStep === item.n
              ? 'bg-accent-soft text-accent'
              : setupStep > item.n
                ? 'text-ink-2 hover:bg-surface-2'
                : 'text-ink-3 hover:bg-surface-2'"
            @click="goStep(item.n)"
          >
            <span
              class="flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums"
              :class="setupStep === item.n
                ? 'bg-accent text-accent-ink'
                : setupStep > item.n
                  ? 'bg-emerald-500/15 text-emerald-500'
                  : 'bg-surface-2 text-ink-3'"
            >
              <IconCheck v-if="setupStep > item.n" :size="13" />
              <template v-else>{{ i + 1 }}</template>
            </span>
            <span>{{ item.label }}</span>
          </button>
        </nav>

        <div class="w-14" aria-hidden="true" />
      </header>

      <!-- Step body -->
      <div class="min-h-[420px] px-8 py-8">
        <Transition :name="stepDir === 'forward' ? 'ob-step-forward' : 'ob-step-back'" mode="out-in">
          <!-- STEP 1: Environment & Local Agents -->
          <div v-if="setupStep === 1" key="step-1" class="flex flex-col">
            <h2 class="font-display text-[22px] font-semibold tracking-[-0.02em] text-ink">
              {{ t('onboarding.envTitle') }}
            </h2>

            <!-- Built-in components readiness -->
            <div class="mt-6 grid grid-cols-2 gap-3">
              <div class="flex items-center justify-between rounded-[14px] border border-line bg-surface-2/70 px-4 py-3.5">
                <div class="flex items-center gap-2.5">
                  <span class="flex h-8 w-8 items-center justify-center rounded-[9px] border border-line bg-surface text-ink-2">
                    <IconGlobe :size="15" />
                  </span>
                  <span class="text-sm font-medium text-ink">{{ t('onboarding.envBrowser') }}</span>
                </div>
                <span
                  class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium"
                  :class="browserReady ? 'bg-emerald-500/12 text-emerald-500' : 'bg-amber-500/12 text-amber-500'"
                >
                  <span class="h-1.5 w-1.5 rounded-full" :class="browserReady ? 'bg-emerald-500' : 'bg-amber-500'" />
                  {{ browserReady ? t('onboarding.envReady') : t('onboarding.envMissing') }}
                </span>
              </div>

              <div class="flex items-center justify-between rounded-[14px] border border-line bg-surface-2/70 px-4 py-3.5">
                <div class="flex items-center gap-2.5">
                  <span class="flex h-8 w-8 items-center justify-center rounded-[9px] border border-line bg-surface text-ink-2">
                    <IconFilm :size="15" />
                  </span>
                  <span class="text-sm font-medium text-ink">{{ t('onboarding.envVideo') }}</span>
                </div>
                <span
                  class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium"
                  :class="videoReady ? 'bg-emerald-500/12 text-emerald-500' : 'bg-surface text-ink-3'"
                >
                  <span class="h-1.5 w-1.5 rounded-full" :class="videoReady ? 'bg-emerald-500' : 'bg-ink-3'" />
                  {{ envLoading ? t('onboarding.envInstalling') : (videoReady ? t('onboarding.envReady') : t('onboarding.envInstalling')) }}
                </span>
              </div>
            </div>

            <!-- Local Agents selection -->
            <div class="mt-7">
              <div class="flex items-center justify-between">
                <span class="text-xs font-medium text-ink-2">{{ t('onboarding.agentsHeading') }}</span>
                <span v-if="apiKeyConfigured" class="inline-flex items-center gap-1 text-xs text-emerald-500">
                  <IconCheck :size="13" />
                  {{ t('onboarding.apiKeyConfigured') }}
                </span>
              </div>

              <div v-if="selectableAgents.length" class="mt-3 grid grid-cols-3 gap-3">
                <button
                  v-for="agent in selectableAgents"
                  :key="agent.id"
                  type="button"
                  class="group relative flex cursor-pointer items-center gap-3 rounded-[14px] border p-3.5 text-left transition-all"
                  :class="defaultAgent === agent.id
                    ? 'border-accent bg-accent-soft/50 shadow-[0_0_0_1px_var(--app-accent)]'
                    : 'border-line bg-surface-2/50 hover:border-line-strong hover:bg-surface-2'"
                  @click="selectAgent(agent.id)"
                >
                  <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-line bg-surface">
                    <img v-if="AGENT_LOGOS[agent.id]" :src="AGENT_LOGOS[agent.id]" :alt="agent.label" class="h-5 w-5" />
                    <IconCpu v-else :size="18" class="text-ink-2" />
                  </span>
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-medium text-ink">{{ agent.label }}</p>
                    <p class="mt-0.5 text-xs tabular-nums text-ink-3">
                      {{ t('onboarding.agentsModels', { n: agent.models.length }) }}
                    </p>
                  </div>
                  <span
                    v-if="defaultAgent === agent.id"
                    class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink"
                  >
                    <IconCheck :size="13" />
                  </span>
                </button>
              </div>

              <div
                v-else
                class="mt-3 flex items-center justify-between rounded-[14px] border border-dashed border-line bg-surface-2/40 px-4 py-4 text-sm text-ink-3"
              >
                <span>{{ t('onboarding.agentsEmpty') }}</span>
              </div>

              <!-- Optional inline API key setup -->
              <div class="mt-4">
                <button
                  v-if="!apiKeyOpen"
                  type="button"
                  class="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-3 transition-colors hover:text-ink"
                  @click="apiKeyOpen = true"
                >
                  <IconKeyRound :size="13" />
                  <span>{{ t('onboarding.apiKeyToggle') }}</span>
                </button>
                <div v-else class="flex items-center gap-2">
                  <input
                    v-model="apiKeyInput"
                    type="password"
                    :placeholder="t('onboarding.apiKeyPlaceholder')"
                    class="h-9 flex-1 rounded-[10px] border border-line bg-surface-2 px-3 text-xs text-ink outline-none focus:border-accent"
                    @keydown.enter.prevent="saveApiKey"
                  />
                  <button
                    type="button"
                    class="flex h-9 cursor-pointer items-center gap-1 rounded-[10px] bg-accent px-3.5 text-xs font-medium text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50"
                    :disabled="apiKeySaving || !apiKeyInput.trim()"
                    @click="saveApiKey"
                  >
                    <IconCheck v-if="apiKeySaved" :size="13" />
                    <span>{{ apiKeySaved ? t('onboarding.apiKeySaved') : t('onboarding.apiKeySave') }}</span>
                  </button>
                  <button
                    type="button"
                    class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-ink"
                    :aria-label="t('onboarding.accountCancel')"
                    @click="apiKeyOpen = false"
                  >
                    <IconX :size="15" />
                  </button>
                </div>
                <p v-if="apiKeyErr" class="mt-1.5 text-xs text-red-500">{{ apiKeyErr }}</p>
              </div>
            </div>
          </div>

          <!-- STEP 2: Authorize First Platform Account -->
          <div v-else-if="setupStep === 2" key="step-2" class="flex flex-col">
            <h2 class="font-display text-[22px] font-semibold tracking-[-0.02em] text-ink">
              {{ t('onboarding.accountTitle') }}
            </h2>

            <div class="mt-6 grid grid-cols-5 gap-3">
              <button
                v-for="p in PLATFORMS"
                :key="p"
                type="button"
                class="flex cursor-pointer flex-col items-center gap-2.5 rounded-[16px] border px-3 py-4 transition-all"
                :class="activeAuth?.platform === p
                  ? 'border-accent bg-accent-soft/50 shadow-[0_0_0_1px_var(--app-accent)]'
                  : accountCountByPlatform[p]
                    ? 'border-emerald-500/35 bg-emerald-500/5 hover:border-emerald-500/55'
                    : 'border-line bg-surface-2/50 hover:border-line-strong hover:bg-surface-2'"
                @click="startPlatformAuth(p)"
              >
                <PlatformLogo :platform="p" :size="30" />
                <span class="text-sm font-medium text-ink">{{ p }}</span>
                <span
                  class="text-[11px] tabular-nums"
                  :class="accountCountByPlatform[p] ? 'font-medium text-emerald-500' : 'text-ink-3'"
                >
                  {{ accountCountByPlatform[p]
                    ? t('onboarding.accountConnected', { n: accountCountByPlatform[p] })
                    : t('onboarding.accountTapToAdd') }}
                </span>
              </button>
            </div>

            <!-- Inline live QR / in-tab auth panel -->
            <div
              v-if="activeAuth"
              class="mt-5 flex items-center justify-between gap-6 rounded-[16px] border border-line bg-surface-2/60 p-5"
            >
              <div class="flex items-center gap-4">
                <div
                  class="relative flex h-36 w-36 shrink-0 items-center justify-center overflow-hidden rounded-[12px] border border-line bg-[#ffffff] p-2"
                >
                  <img
                    v-if="activeAuth.qrSrc && activeAuth.phase !== 'done' && activeAuth.phase !== 'error'"
                    :src="activeAuth.qrSrc"
                    :alt="activeAuth.platform"
                    class="h-full w-full object-contain"
                    :class="activeAuth.qrReady ? 'opacity-100' : 'opacity-0'"
                    @load="onQrLoaded"
                  />
                  <IconCheck v-if="activeAuth.phase === 'done'" :size="28" class="text-emerald-500" />
                  <IconLoaderCircle
                    v-else-if="!activeAuth.qrReady && activeAuth.phase !== 'error'"
                    :size="22"
                    class="absolute animate-spin text-neutral-400"
                  />
                </div>

                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <PlatformLogo :platform="activeAuth.platform" :size="18" />
                    <span class="text-sm font-semibold text-ink">{{ activeAuth.platform }}</span>
                  </div>
                  <p
                    class="mt-2 text-sm"
                    :class="activeAuth.phase === 'error' ? 'text-red-500' : activeAuth.phase === 'done' ? 'text-emerald-500' : 'text-ink-2'"
                  >
                    <template v-if="activeAuth.phase === 'done'">
                      {{ t('onboarding.accountDone', { platform: activeAuth.platform }) }}
                    </template>
                    <template v-else-if="activeAuth.phase === 'error'">
                      {{ activeAuth.err || t('onboarding.accountErr') }}
                    </template>
                    <template v-else-if="activeAuth.phase === 'confirm'">
                      {{ t('onboarding.accountConfirmHint') }}
                    </template>
                    <template v-else-if="activeAuth.qrReady">
                      {{ t('onboarding.accountScanHint', { platform: activeAuth.platform }) }}
                    </template>
                    <template v-else>
                      {{ t('onboarding.accountOpening', { platform: activeAuth.platform }) }}
                    </template>
                  </p>

                  <div v-if="activeAuth.phase !== 'done'" class="mt-4 flex items-center gap-2">
                    <button
                      v-if="activeAuth.startedAt && activeAuth.phase !== 'error'"
                      type="button"
                      class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[9px] border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-line-strong"
                      @click="raiseAuthTab"
                    >
                      <IconExternalLink :size="13" />
                      <span>{{ t('onboarding.accountOpenTab') }}</span>
                    </button>
                    <button
                      type="button"
                      class="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[9px] px-2.5 text-xs text-ink-3 transition-colors hover:bg-surface hover:text-ink"
                      @click="cancelActiveAuth"
                    >
                      {{ t('onboarding.accountCancel') }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- STEP 3: Choose Launchpad -->
          <div v-else key="step-3" class="flex flex-col">
            <h2 class="font-display text-[22px] font-semibold tracking-[-0.02em] text-ink">
              {{ t('onboarding.startTitle') }}
            </h2>

            <div class="mt-7 grid grid-cols-3 gap-4">
              <button
                v-for="opt in startOptions"
                :key="opt.id"
                type="button"
                class="group relative flex cursor-pointer flex-col justify-between rounded-[18px] border p-5 text-left transition-all"
                :class="chosenStart === opt.id
                  ? 'border-accent bg-accent-soft/50 shadow-[0_0_0_1px_var(--app-accent)]'
                  : 'border-line bg-surface-2/50 hover:border-line-strong hover:bg-surface-2'"
                @click="chosenStart = opt.id"
                @dblclick="finishSetup(opt.id)"
              >
                <div>
                  <div class="flex items-center justify-between">
                    <span
                      class="flex h-10 w-10 items-center justify-center rounded-[12px] border transition-colors"
                      :class="chosenStart === opt.id
                        ? 'border-accent/30 bg-accent text-accent-ink'
                        : 'border-line bg-surface text-ink-2'"
                    >
                      <component :is="opt.icon" :size="22" />
                    </span>
                    <span
                      v-if="opt.recommended"
                      class="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent"
                    >
                      {{ t('onboarding.startRecommended') }}
                    </span>
                  </div>
                  <p class="mt-5 text-base font-semibold tracking-[-0.01em] text-ink">{{ opt.title }}</p>
                  <p class="mt-1.5 text-xs leading-relaxed text-ink-3">{{ opt.desc }}</p>
                </div>

                <div class="mt-6 flex items-center justify-end">
                  <span
                    class="flex h-5 w-5 items-center justify-center rounded-full border transition-colors"
                    :class="chosenStart === opt.id
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line-strong bg-transparent'"
                  >
                    <IconCheck v-if="chosenStart === opt.id" :size="13" />
                  </span>
                </div>
              </button>
            </div>
          </div>
        </Transition>
      </div>

      <!-- Wizard footer action bar -->
      <footer class="flex items-center justify-between border-t border-line bg-surface-2/40 px-8 py-4">
        <div>
          <button
            v-if="setupStep > 1"
            type="button"
            class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] px-3 text-sm text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            @click="goStep((setupStep - 1) as 1 | 2)"
          >
            <IconArrowLeft :size="15" />
            <span>{{ t('onboarding.prev') }}</span>
          </button>
        </div>

        <div class="flex items-center gap-2.5">
          <button
            v-if="setupStep === 2 && !hasAnyAccount"
            type="button"
            class="h-9 cursor-pointer rounded-[10px] px-3 text-sm text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
            @click="goStep(3)"
          >
            {{ t('onboarding.later') }}
          </button>

          <button
            v-if="setupStep < 3"
            type="button"
            class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] bg-accent px-4 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover"
            @click="goStep((setupStep + 1) as 2 | 3)"
          >
            <span>{{ t('onboarding.next') }}</span>
            <IconArrowRight :size="15" />
          </button>

          <button
            v-else
            type="button"
            class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] bg-accent px-5 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover"
            @click="finishSetup(chosenStart)"
          >
            <span>{{ t('onboarding.enterWorkbench') }}</span>
            <IconArrowRight :size="15" />
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.ob-ambient {
  background:
    radial-gradient(640px 420px at 22% 18%, color-mix(in srgb, var(--app-accent) 9%, transparent), transparent 72%),
    radial-gradient(520px 380px at 80% 82%, color-mix(in srgb, var(--app-accent) 6%, transparent), transparent 74%);
}

.ob-card {
  box-shadow:
    0 24px 80px -24px rgba(0, 0, 0, 0.36),
    0 1px 0 0 rgba(255, 255, 255, 0.04) inset;
}

.ob-step-forward-enter-active,
.ob-step-forward-leave-active,
.ob-step-back-enter-active,
.ob-step-back-leave-active {
  transition:
    opacity 240ms cubic-bezier(0.16, 1, 0.3, 1),
    transform 240ms cubic-bezier(0.16, 1, 0.3, 1);
}

.ob-step-forward-enter-from {
  opacity: 0;
  transform: translateX(16px);
}
.ob-step-forward-leave-to {
  opacity: 0;
  transform: translateX(-16px);
}

.ob-step-back-enter-from {
  opacity: 0;
  transform: translateX(-16px);
}
.ob-step-back-leave-to {
  opacity: 0;
  transform: translateX(16px);
}

@media (prefers-reduced-motion: reduce) {
  .ob-step-forward-enter-active,
  .ob-step-forward-leave-active,
  .ob-step-back-enter-active,
  .ob-step-back-leave-active {
    transition: none;
  }
}
</style>
