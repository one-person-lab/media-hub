<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { copyToClipboard } from '../utils/clipboard'
import { classify, labelOf, nextOf } from '../../scripts/error-catalog.mjs'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  accounts, accountGroups, loginOf, loginVerdict, holdSelfWrite, setHoldAutoRefresh, accountLabel, accountQuota, isRemote, stopRunningJob,
  groupIdOf, groupName, resync, DEFAULT_GROUP_ID, type Account, type LoginEntry,
  publishModesOf, publishModeOf, PUBLISH_MODES, type PublishMode,
} from '../data/store'
import PageHeader from '../components/PageHeader.vue'
import PlatformLogo from '../components/PlatformLogo.vue'
import CreationSettings from '../components/CreationSettings.vue'
import AccountAvatar from '../components/AccountAvatar.vue'
import ClientOnly from '../components/ClientOnly.vue'
import FilterSelect from '../components/FilterSelect.vue'
import { useToast } from '../lib/useToast'
import { useConfirm } from '../lib/useConfirm'
import { openUpgradeGate } from '../lib/useCredits'
import {
  ArrowRight as IconArrowRight, Check as IconCheck, ExternalLink as IconExternalLink,
  LayoutGrid as IconLayoutGrid, LoaderCircle as IconLoaderCircle, PenLine as IconPenLine,
  Ellipsis as IconEllipsis, Settings2 as IconSettings2, Plus as IconPlus, QrCode as IconQrCode, RefreshCw as IconRefreshCw,
  Smartphone as IconSmartphone, Square as IconSquare, Users as IconUsers, X as IconX,
} from 'lucide-vue-next'

const { t } = useI18n()
const { toast } = useToast()
const { confirm } = useConfirm()



const stateOf = (a: Account): LoginEntry['state'] | 'none' => loginOf(a.id)?.state ?? 'none'

const loginText = (state: string) => t(`accounts.loginState.${state}`)


const URGENCY: Record<string, number> = { out: 0, error: 1, none: 2, ok: 3 }


const readOf = (a: Account) => loginOf(a.id)?.account || ''
const readWrong = (a: Account) => {
  const who = readOf(a)
  return !!who && !!a.nickname && !who.startsWith(a.nickname)
}


const avatarOf = (a: Account) => loginOf(a.id)?.avatar || ''


const publishedOf = (a: Account) => (loginOf(a.id)?.evidence || '').match(/(\d+)\s*条/)?.[1] ?? ''


const whyOf = (a: Account) => {
  if (readWrong(a)) return t('accounts.loginState.wrongAccount', { who: readOf(a) })
  const s = stateOf(a)
  return s === 'ok' ? '' : loginText(s)
}



const nowTick = ref(Date.now())

const recheckingKeys = ref<string[]>([])
const rechecking = computed(() => recheckingKeys.value.length > 0)

const inCheck = (a: Account) => recheckingKeys.value.includes(a.key)

const syncingKeys = ref<string[]>([])
const inSync = (a: Account) => syncingKeys.value.includes(a.key)


function ageOf(iso?: string) {
  if (!iso) return t('accounts.loginState.none')
  const min = Math.max(0, Math.floor((nowTick.value - new Date(iso).getTime()) / 60_000))
  if (min < 1) return t('accounts.loginState.justNow')
  if (min < 60) return t('accounts.loginState.minutesAgo', { n: min })
  const h = Math.floor(min / 60)
  if (h < 24) return t('accounts.loginState.hoursAgo', { n: h })
  return t('accounts.loginState.daysAgo', { n: Math.floor(h / 24) })
}


const statusTip = (a: Account) => {
  const iso = loginOf(a.id)?.checkedAt
  const age = !iso ? t('accounts.loginState.localUnchecked') : t('accounts.loginState.checkedAgo', { age: ageOf(iso) })
  return `${inCheck(a) ? t('accounts.loginState.checking') : loginText(stateOf(a))} · ${age}`
}


const needItems = computed(() => accounts.filter((a) => stateOf(a) !== 'ok'))



type RunJob = {
  task?: string
  startedAt?: number
  running?: boolean
  exitCode?: number | null
  tail?: string
  action?: string
  error?: string
  code?: string
  progress?: { current?: { platform?: string; phase?: string; note?: string } | null } | null
  result?: { ok: boolean; logged?: boolean; outcome?: string; error?: string; reason?: string; code?: string; action?: string; loginState?: string; bound?: { id: string } }
}
const timers: ReturnType<typeof setInterval>[] = []
const pendingWaits = new Set<() => void>()
let disposed = false
onBeforeUnmount(() => {
  disposed = true
  stopQr()
  for (const [key, b] of Object.entries(bindSessions.value)) {
    b.cancelled = true
    if (!b.err && (b.phase === 'scan' || b.phase === 'confirm' || b.phase === 'name')) {
      void loginSignal('cancel', undefined, b.startedAt)
    }
    delete bindSessions.value[key]
  }
  activeBindKey.value = ''
  busyMap.value = {}
  setHoldAutoRefresh(false)
  pendingWaits.forEach(cancel => cancel())
  timers.forEach(clearInterval)
  window.removeEventListener('keydown', closeAddOnEsc)
})
onMounted(() => {
  timers.push(setInterval(() => (nowTick.value = Date.now()), 60_000))
  window.addEventListener('keydown', closeAddOnEsc)
  loadCatalog()
})

async function startTask(task: string, arg?: string) {
  const r = await fetch('/__run-script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task, arg }),
  }).then((x) => x.json())
  if (!r.ok) throw new Error(r.error || t('accounts.toast.startFail'))
  return r.startedAt as number
}


function waitTask(task: string, startedAt: number, onJob?: (job: RunJob) => void) {
  if (disposed) return Promise.resolve<RunJob>({})
  return new Promise<RunJob>((done) => {
    let seen = false
    const t0 = Date.now()
    const finish = (job: RunJob) => {
      clearInterval(timer)
      pendingWaits.delete(cancel)
      done(job)
    }
    const cancel = () => finish({})
    const timer = setInterval(async () => {
      try {
        const { job } = await (await fetch(`/__run-script?startedAt=${startedAt}`)).json()
        if (job && job.task === task && job.startedAt === startedAt) {
          seen = true
          if (!job.running) finish(job)
          else onJob?.(job)
          return
        }
        
        
        if (seen || Date.now() - t0 > 8 * 60_000) finish({ tail: '' })
      } catch {  }
    }, 2000)
    pendingWaits.add(cancel)
  })
}


async function collectAfterLogin(a: Account) {
  syncingKeys.value.push(a.key)
  
  holdSelfWrite()
  try {
    const at = await startTask('collect', a.key)
    const job = await waitTask('collect', at)
    if (disposed) return
    if (!job.task || job.exitCode !== 0) {
      const why = errLine(job.action || job.error, '')
      toast(`${accountLabel(a.id)}：${why || t('accounts.toast.dataNotRefreshed')}，${t('accounts.toast.retryOnBoard')}`)
    } else holdSelfWrite()
  } catch (e) {
    if (!disposed) toast(`${accountLabel(a.id)}：${errLine(e, t('accounts.toast.dataNotRefreshed'))}，${t('accounts.toast.retryOnBoard')}`)
  } finally {
    syncingKeys.value = syncingKeys.value.filter((k) => k !== a.key)
  }
}


const detail = ref<Account | null>(null)
type BusyEntry = {
  kind: 'open' | 'login'
  nick: string
  hint: string
}

const busyMap = ref<Record<string, BusyEntry>>({})
const isBusy = (key: string) => !!key && !!busyMap.value[key]
const anyBusy = computed(() => Object.keys(busyMap.value).length > 0)

type BindState = {
  id: string
  startedAt: number
  platform: string
  nick: string
  
  phase: 'scan' | 'confirm' | 'name' | 'check'
  
  hint: string
  
  quick: boolean
  
  quickReady: boolean
  browserLogin: boolean
  
  a: Account
  run?: { task: string; arg: string }
  err: string
  advice: string
  errorCode: string
  retry: boolean
  qrSrc: string
  qrReady: boolean
  cancelled: boolean
  actionPending: '' | 'quick' | 'swap' | 'raise'
  fastPollUntil: number
}
const bindSessions = ref<Record<string, BindState>>({})
const activeBindKey = ref('')
const bind = computed<BindState | null>(() => (activeBindKey.value ? bindSessions.value[activeBindKey.value] ?? null : null))
const activeBindList = computed(() => Object.values(bindSessions.value))

const qrSrc = computed(() => bind.value?.qrSrc || '')
const qrReady = computed({
  get: () => !!bind.value?.qrReady,
  set: (val: boolean) => { if (bind.value) bind.value.qrReady = val },
})
const qrTimers = new Map<string, ReturnType<typeof setTimeout>>()

function startQr(sessionKey: string, startedAt: number) {
  stopQr(sessionKey)
  const poll = () => {
    const b = bindSessions.value[sessionKey]
    if (!b || b.cancelled || disposed) return
    b.qrSrc = `/__login-qr?startedAt=${startedAt}&t=${Date.now()}`
    const fast = !b.qrReady || Date.now() < b.fastPollUntil
    qrTimers.set(sessionKey, setTimeout(poll, fast ? 350 : 2000))
  }
  poll()
}

function onQrLoad() {
  if (!bind.value) return
  bind.value.qrReady = true
  if (bind.value.actionPending === 'swap' || bind.value.actionPending === 'quick') {
    bind.value.actionPending = ''
  }
}

const bindStepIndex = computed(() => {
  const b = bind.value
  if (!b) return 0
  if (b.phase === 'check' || b.phase === 'name') return 2
  if (b.phase === 'confirm' || b.qrReady || b.quickReady) return 1
  return 0
})

const pendingOverlayText = computed(() => {
  const act = bind.value?.actionPending
  if (act === 'quick') return t('accounts.bind.wechatQuick')
  if (act === 'swap') return t('accounts.bind.switchingQr')
  if (act === 'raise') return t('accounts.bind.openingBrowser')
  return ''
})

function stopQr(sessionKey?: string) {
  if (!sessionKey) {
    for (const timer of qrTimers.values()) clearTimeout(timer)
    qrTimers.clear()
    for (const b of Object.values(bindSessions.value)) {
      b.qrSrc = ''
      b.qrReady = false
    }
    return
  }
  const timer = qrTimers.get(sessionKey)
  if (timer) clearTimeout(timer)
  qrTimers.delete(sessionKey)
  const b = bindSessions.value[sessionKey]
  if (b) {
    b.qrSrc = ''
    b.qrReady = false
  }
}

function syncAutoRefreshHold() {
  setHoldAutoRefresh(Object.keys(bindSessions.value).length > 0)
}

function busyHintOf(a: Account) {
  const b = bindSessions.value[a.id]
  if (b) {
    if (b.err) return b.err
    if (b.phase === 'confirm') return t('accounts.bind.confirmOnPhone')
    if (b.phase === 'name') return t('accounts.bind.fillName')
    if (b.phase === 'check') return t('accounts.bind.confirming')
    return b.qrReady ? t('accounts.bind.waitingScan') : (b.hint || t('accounts.bind.openingPage'))
  }
  return busyMap.value[a.id]?.hint || ''
}

function rowActionLabel(a: Account) {
  const entry = busyMap.value[a.id]
  if (entry) return entry.kind === 'open' ? t('accounts.action.openingBackend') : t('accounts.action.authorizing')
  return stateOf(a) === 'ok' ? t('accounts.action.openBackend') : t('accounts.action.goAuth')
}

function onRowClick(a: Account) {
  if (bindSessions.value[a.id]) {
    activeBindKey.value = a.id
    bindName.value = ''
    return
  }
  detail.value = a
}

function switchBind(sessionKey: string) {
  if (!bindSessions.value[sessionKey]) return
  activeBindKey.value = sessionKey
  bindName.value = ''
}


const bindName = ref('')
const nameInput = ref<HTMLInputElement | null>(null)

async function loginSignal(action: 'raise' | 'cancel' | 'quick' | 'swap' | 'nickname', value?: string, startedAt?: number) {
  const targetAt = startedAt ?? bind.value?.startedAt ?? 0
  const b = bind.value
  if (b && (action === 'quick' || action === 'swap' || action === 'raise')) {
    b.actionPending = action
    b.fastPollUntil = Date.now() + 6000
    if (action === 'swap') {
      b.quick = false
      b.qrReady = false
    }
    const key = b.id
    if (b.startedAt) startQr(key, b.startedAt)
    setTimeout(() => {
      const cur = bindSessions.value[key]
      if (cur && cur.actionPending === action) cur.actionPending = ''
    }, 4500)
  }
  try {
    const body: Record<string, unknown> = action === 'nickname' ? { action, value } : { action }
    if (targetAt) body.startedAt = targetAt
    await fetch('/__login-signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (e) {
    if (b && b.actionPending === action) b.actionPending = ''
    toast(errLine(e, t('accounts.toast.signalFail')))
  }
}


async function openOnly(a: Account) {
  if (isBusy(a.id)) {
    toast(t('accounts.toast.busyWait', { nick: accountLabel(a.id) }))
    return
  }
  detail.value = null
  busyMap.value[a.id] = { kind: 'open', nick: accountLabel(a.id), hint: t('accounts.action.openingBackend') }
  let handoffToBind = false
  try {
    const at = await startTask('open-backend', a.key)
    const job = (await waitTask('open-backend', at)) || {}
    if (disposed) return
    const result = job.result
    if (result?.outcome === 'need-scan') {
      handoffToBind = true
      delete busyMap.value[a.id]
      await bindLogin(a)
      return
    }
    if (['wrong-account', 'identity-unknown'].includes(result?.outcome || '')) { await checkOne(a, result?.reason); return }
    if (!result?.ok) {
      failWith(errLine(result?.action || result?.error || job.error, t('accounts.toast.openBackendFail', { platform: a.platform })))
    }
  } catch (e) {
    failWith(errLine(e, t('accounts.toast.openBackendFailShort')))
  } finally {
    if (!handoffToBind) delete busyMap.value[a.id]
  }
}

async function openBackend(a: Account) {
  if (isBusy(a.id)) {
    toast(t('accounts.toast.busyWait', { nick: accountLabel(a.id) }))
    return
  }
  if (stateOf(a) === 'ok') { await openOnly(a); return }
  await bindLogin(a)
}


async function bindLogin(a: Account, run?: { task: string; arg: string }) {
  const me = run ? `new:${run.arg}` : a.id
  const nick = run ? a.platform : accountLabel(a.id)
  if (isBusy(me)) {
    toast(t('accounts.toast.busyWait', { nick }))
    return
  }
  detail.value = null
  busyMap.value[me] = { kind: 'login', nick, hint: t('accounts.bind.openingPage') }
  stopQr(me)
  bindSessions.value[me] = {
    id: me,
    startedAt: 0,
    platform: a.platform,
    nick,
    phase: 'scan',
    hint: t('accounts.bind.openingPage'),
    quick: !!a.quickLogin,
    quickReady: false,
    browserLogin: false,
    a,
    run,
    err: '',
    advice: '',
    errorCode: '',
    retry: true,
    qrSrc: '',
    qrReady: false,
    cancelled: false,
    actionPending: '',
    fastPollUntil: 0,
  }
  activeBindKey.value = me
  bindName.value = ''
  
  
  
  syncAutoRefreshHold()
  const task = run?.task || 'login'
  try {
    const at = await startTask(task, run?.arg || a.key)
    const session = bindSessions.value[me]
    if (!disposed && session && !session.cancelled) {
      session.startedAt = at
      startQr(me, at)
    } else {
      await loginSignal('cancel', undefined, at)
      return
    }
    const job = (await waitTask(task, at, (j) => {
      const b = bindSessions.value[me]
      if (!b || b.err || b.cancelled) return
      const ph = j.progress?.current?.phase
      b.browserLogin = ph === '浏览器登录'
      b.quickReady = ph === '快捷登录'
      
      if (b.phase === 'scan' && !b.qrReady && ph) {
        b.hint = ph === '获取二维码' ? t('accounts.bind.gettingQr') : t('accounts.bind.openingPage')
      }
      
      if (b.phase === 'scan' && ph === '快捷登录') {
        b.hint = t('accounts.bind.wechatQuick')
      }
      
      if (b.phase === 'scan' && ph === '填名字') {
        stopQr(me)
        b.phase = 'name'
        if (activeBindKey.value === me) void nextTick(() => nameInput.value?.focus())
      } else if ((b.phase === 'scan' || b.phase === 'confirm') && ph === '确认登录') {
        
        stopQr(me)
        b.phase = 'check'
      } else if (b.phase === 'scan' && ph === '等你确认') {
        
        stopQr(me)
        b.phase = 'confirm'
      } else if ((b.phase === 'confirm' || b.phase === 'check') && (ph === '获取二维码' || ph === '浏览器登录')) {
        
        b.phase = 'scan'
        b.hint = ph === '获取二维码' ? t('accounts.bind.gettingQr') : t('accounts.bind.openingPage')
        startQr(me, at)
      }
    })) || {}
    if (disposed) return
    const result = job.result
    if (result?.ok && result.logged) {
      if (bindSessions.value[me]) bindSessions.value[me].phase = 'check'
      const boundId = result.bound?.id || ''
      
      
      const written = result.loginState === 'written'
      if (written) {
        await resyncUntil(() => (!boundId || accounts.some((x) => x.id === boundId)) && loginOf(boundId || a.id)?.state === 'ok')
      } else {
        
        await new Promise((r) => setTimeout(r, 5000))
      }
      if (disposed) return
      const who = boundId ? await waitForAccount(boundId) : (run ? null : a)
      if (disposed) return
      
      if (who && run && pendingGroup.value !== DEFAULT_GROUP_ID) await moveToGroup(who, pendingGroup.value)
      if (who) {
        if (!written) await checkOne(who)
        
        void collectAfterLogin(who)
      } else failBindFor(me, t('accounts.toast.accountInfoStale', { platform: a.platform }))
      
      await new Promise((r) => setTimeout(r, 900))
    } else if (!result?.ok) {
      failLoginFor(me, result?.error || job.error, result?.code || job.code)
    } else if (result.outcome === 'closed') {
      failBindFor(me, t('accounts.toast.loginPageClosed', { platform: a.platform }))
    } else if (result.outcome === 'cancelled') {
      
    } else if (result.outcome === 'blocked-by-dialog') {
      failBindFor(me, t('accounts.toast.needVerify'), t('accounts.toast.verifyAdvice'))
    } else if (result.outcome === 'crashed') {
      failLoginFor(me, result.error, result.code)
    } else if (['wrong-account', 'identity-unknown', 'already-authorized', 'register-failed'].includes(result.outcome || '')) {
      
      
      const why = result.reason || t('accounts.toast.loginNotSaved', { platform: a.platform })
      if (run) failBindFor(me, why)
      else { await checkOne(a, why); failBindFor(me, why) }
    } else {
      failBindFor(me, t('accounts.toast.loginTimeout'))
    }
  } catch (e) {
    const why = errLine(e, '')
    failBindFor(me, /进行中/.test(why) ? `${why}${t('accounts.toast.busySuffix')}` : why || t('accounts.toast.authWindowFail'))
  } finally {
    stopQr(me)
    delete busyMap.value[me]
    const cur = bindSessions.value[me]
    
    if (!disposed && cur && (!cur.err || activeBindKey.value !== me)) {
      delete bindSessions.value[me]
      if (activeBindKey.value === me) activeBindKey.value = ''
    }
    if (!disposed) syncAutoRefreshHold()
  }
}


function failBindFor(sessionKey: string, msg: string, advice = '', retry = true, errorCode = '') {
  if (disposed) return
  const b = bindSessions.value[sessionKey]
  if (b && activeBindKey.value === sessionKey) {
    Object.assign(b, { err: msg, advice, retry, errorCode })
  } else {
    if (b) delete bindSessions.value[sessionKey]
    toast(b && !msg.includes(b.nick) ? `${b.nick}：${msg}` : msg)
  }
}

function failLoginFor(sessionKey: string, error?: string, code = classify(error) || '') {
  if (!code || code === 'script_crashed') {
    failBindFor(sessionKey, t('accounts.toast.authIncomplete'))
    return
  }
  failBindFor(sessionKey, labelOf(code) || t('accounts.toast.authIncomplete'), nextOf(code), ![
    'browser_login_access_denied', 'browser_missing', 'browser_takeover', 'login_device_limit',
  ].includes(code), code)
}

async function copyBrowserSettings() {
  try {
    await copyToClipboard('chrome://flags/#allow-ego-node-cdp-cookie-reads')
    toast(t('accounts.bind.copiedEgo'))
  } catch (error) {
    toast(errLine(error, t('accounts.bind.copyFail')))
  }
}

function hideBind() {
  const b = bind.value
  if (!b) return
  if (b.err) {
    closeBind(b.id)
    return
  }
  activeBindKey.value = ''
}

function closeBind(sessionKey = activeBindKey.value) {
  if (!sessionKey) return
  stopQr(sessionKey)
  delete bindSessions.value[sessionKey]
  if (activeBindKey.value === sessionKey) activeBindKey.value = ''
  syncAutoRefreshHold()
}


async function closeOrCancel() {
  const b = bind.value
  if (!b) return
  b.cancelled = true
  if (!b.err && (b.phase === 'scan' || b.phase === 'confirm' || b.phase === 'name')) {
    await loginSignal('cancel', undefined, b.startedAt)
  }
  closeBind(b.id)
}


async function submitName() {
  const name = bindName.value.trim()
  if (!name || bind.value?.phase !== 'name') return
  bind.value.phase = 'check'
  await loginSignal('nickname', name, bind.value.startedAt)
}

function retryBind() {
  const b = bind.value
  if (!b) return
  const { a, run, id } = b
  closeBind(id)
  void bindLogin(a, run)
}


function failWith(msg: string) {
  if (!disposed) toast(msg)
}


async function checkOne(a: Account, why?: string) {
  holdSelfWrite()
  const task = DIRECT_PLATFORMS.has(a.platform) ? 'login-probe' : 'publish-check'
  try {
    const at = await startTask(task, a.key)
    await waitTask(task, at)
    if (disposed) return
    holdSelfWrite()
    toast(why || `${a.platform}：${loginText(stateOf(a))}`)
  } catch (e) {
    toast(errLine(e, t('accounts.toast.checkFail')))
  }
}


type PlatformTpl = { platform: string; quickLogin: string; hasScript: boolean; publishModes: PublishMode[]; accounts: number }
const catalog = ref<PlatformTpl[]>([])
const showAdd = ref(false)

const pendingGroup = ref(DEFAULT_GROUP_ID)


const groupId = ref('')
const plat = ref('')
const railItems = computed(() => accountGroups.map((g) => ({
  id: g.id,
  name: g.name,
  total: accounts.filter((a) => groupIdOf(a) === g.id).length,
})))
const activeGroupCount = computed(() => railItems.value.find((item) => item.id === groupId.value)?.total ?? 0)
const platformOptions = computed(() => {
  const names = catalog.value.map((p) => p.platform)
  for (const a of accounts) if (!names.includes(a.platform)) names.push(a.platform)
  return [{ value: '', label: t('accounts.allPlatforms') }, ...names.map((p) => ({ value: p, label: p, logo: p }))]
})

const shown = computed(() => {
  const list = accounts.filter((a) => {
    if (groupId.value && groupIdOf(a) !== groupId.value) return false
    if (plat.value && a.platform !== plat.value) return false
    return true
  })
  return list.sort((x, y) => URGENCY[stateOf(x)] - URGENCY[stateOf(y)])
})

const emptyText = computed(() => {
  if (plat.value && groupId.value) return t('accounts.empty.groupNoPlat', { group: groupName(groupId.value), platform: plat.value })
  if (plat.value) return t('accounts.empty.platNoAccount', { platform: plat.value })
  if (groupId.value) return t('accounts.empty.groupNoAccount', { group: groupName(groupId.value) })
  return t('accounts.empty.noAuth')
})


const showAddGroup = ref(false)
const groupNameInput = ref('')
const groupNickInput = ref<HTMLInputElement | null>(null)

const settingsGroup = ref('')
const groupMenu = ref('')
const groupMenuAt = ref({ left: '0px', top: '0px' })
const groupMenuPanel = ref<HTMLElement | null>(null)
function setGroupMenuPanel(element: unknown) {
  groupMenuPanel.value = element instanceof HTMLElement ? element : null
}
function toggleGroupMenu(id: string, event: MouseEvent) {
  if (groupMenu.value === id) {
    groupMenu.value = ''
    return
  }
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  groupMenuAt.value = {
    left: `${Math.max(8, Math.min(rect.right - 144, window.innerWidth - 152))}px`,
    top: `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 180))}px`,
  }
  groupMenu.value = id
  nextTick(() => groupMenuPanel.value?.querySelector('button')?.focus())
}
const manageGroup = ref('')
const managing = ref(false)
async function toggleGroupAccount(account: Account) {
  if (managing.value) return
  managing.value = true
  try {
    await moveToGroup(account, groupIdOf(account) === manageGroup.value ? DEFAULT_GROUP_ID : manageGroup.value)
  } finally {
    managing.value = false
  }
}

const renaming = ref('')
const renameValue = ref('')

async function postAccounts(body: Record<string, string>) {
  const r = await (await fetch('/__accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })).json()
  if (!r.ok) {
    if (r.gate === 'group_limit') openUpgradeGate(r.gate)
    throw new Error(r.error || t('accounts.toast.saveFail'))
  }
  holdSelfWrite()
  return r
}

function openAddGroup() {
  groupNameInput.value = ''
  showAddGroup.value = true
  nextTick(() => groupNickInput.value?.focus())
}

async function confirmAddGroup() {
  const name = groupNameInput.value.trim()
  if (!name) return
  try {
    const result = await postAccounts({ action: 'group-add', name })
    await resync()
    groupId.value = result.group.id
    showAddGroup.value = false
  } catch (e) {
    toast(errLine(e, t('accounts.toast.groupAddFail')))
  }
}

function startRename(g: { id: string; name: string }) {
  renaming.value = g.id
  renameValue.value = g.name
}


function selectOnFocus(e: Event) {
  (e.target as HTMLInputElement | null)?.select()
}

async function commitRename(id: string) {
  const name = renameValue.value.trim()
  renaming.value = ''
  if (!name || name === groupName(id)) return
  try {
    await postAccounts({ action: 'group-rename', id, name })
  } catch (e) {
    toast(errLine(e, t('accounts.toast.renameFail')))
  }
}


async function removeGroup(g: { id: string; name: string; total: number }) {
  const ok = await confirm({
    title: t('accounts.group.deleteTitle', { name: g.name }),
    message: g.total ? t('accounts.group.deleteMsgHas', { n: g.total }) : t('accounts.group.deleteMsgEmpty'),
    confirmText: t('accounts.group.deleteConfirm'),
    cancelText: t('common.cancel'),
  })
  if (!ok) return
  try {
    await postAccounts({ action: 'group-delete', id: g.id })
    if (groupId.value === g.id) groupId.value = ''
  } catch (e) {
    toast(errLine(e, t('accounts.toast.groupDeleteFail')))
  }
}

const pendingGroups = ref<Partial<Record<string, string>>>({})
const detailPendingGroup = computed(() => detail.value ? pendingGroups.value[detail.value.id] : undefined)
const detailGroup = computed(() => detailPendingGroup.value ?? groupIdOf(detail.value ?? undefined))

const detailGroupOptions = computed(() => accountGroups.map(({ id, name }) => ({ value: id, label: name })))

function changeDetailGroup(group: string) {
  if (detail.value) void moveToGroup(detail.value, group)
}

async function moveToGroup(account: Account, group: string) {
  if (pendingGroups.value[account.id] || groupIdOf(account) === group) return
  pendingGroups.value[account.id] = group
  holdSelfWrite()
  try {
    const { account: saved } = await postAccounts({ action: 'set-group', id: account.id, group })
    const current = accounts.find((item) => item.id === account.id)
    if (current) current.group = saved.group
    if (detail.value?.id === account.id) detail.value.group = saved.group
    toast(t('accounts.group.movedTo', { name: groupName(saved.group) }))
  } catch {
    toast(errLine(undefined, t('accounts.toast.groupSaveFail')))
  } finally {
    delete pendingGroups.value[account.id]
  }
}


const modeFace = (mode: PublishMode) => t(`accounts.mode.${mode}`)

const detailPublishModes = computed(() => detail.value ? publishModesOf(detail.value.platform) : [])
const detailModeOptions = computed(() => PUBLISH_MODES.map((mode) => ({
  value: mode, label: modeFace(mode), disabled: !detailPublishModes.value.includes(mode),
})))

function changeDetailPublishMode(value: string) {
  const a = detail.value
  if (!a) return
  const mode = value as PublishMode
  if (!publishModesOf(a.platform).includes(mode)) {
    toast(t('accounts.mode.unsupported', { platform: a.platform, mode: modeFace(mode) }))
    return
  }
  void setPublishMode(a, mode)
}


async function setPublishMode(a: Account, mode: PublishMode) {
  if (publishModeOf(a) === mode) return
  const prev = a.publishMode
  a.publishMode = mode
  try {
    await postAccounts({ action: 'set-publish-mode', id: a.id, mode })
  } catch (e) {
    a.publishMode = prev
    toast(errLine(e, t('accounts.toast.modeSaveFail')))
  }
}


watch(accounts, () => {
  const cur = detail.value
  if (!cur) return
  const fresh = accounts.find((a) => a.id === cur.id)
  if (fresh && fresh !== cur) detail.value = fresh
}, { deep: true })

async function loadCatalog() {
  try {
    const o = await (await fetch('/__accounts')).json()
    if (o?.ok) catalog.value = o.platforms as PlatformTpl[]
  } catch {  }
}

async function openAdd() {
  if (!catalog.value.length) await loadCatalog()
  if (!catalog.value.length) { toast(t('accounts.toast.platformLoadFail')); return }
  pendingGroup.value = groupId.value || DEFAULT_GROUP_ID
  showAdd.value = true
}

async function pickPlatform(p: PlatformTpl) {
  showAdd.value = false
  
  await bindLogin({ id: '', platform: p.platform, key: '', nickname: '', quickLogin: p.quickLogin }, { task: 'login-new', arg: p.platform })
}

function closeAddOnEsc(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    showAdd.value = false
    showAddGroup.value = false
  }
}


function waitForAccount(id: string) {
  if (disposed) return Promise.resolve(null)
  return new Promise<Account | null>((done) => {
    const t0 = Date.now()
    const finish = (account: Account | null) => {
      clearInterval(timer)
      pendingWaits.delete(cancel)
      done(account)
    }
    const cancel = () => finish(null)
    const timer = setInterval(() => {
      const hit = accounts.find((a) => a.id === id)
      if (hit) finish(hit)
      else if (Date.now() - t0 > 30_000) finish(null)
    }, 500)
    pendingWaits.add(cancel)
  })
}


async function resyncUntil(hit: () => boolean, timeoutMs = 12_000) {
  const t0 = Date.now()
  while (!disposed && !hit() && Date.now() - t0 < timeoutMs) {
    await resync().catch(() => {})
    await new Promise((r) => setTimeout(r, 500))
  }
}


const DIRECT_PLATFORMS = new Set(['小红书', '抖音', '公众号'])

const checkTask = ref('')

async function runCheck(list: Account[]) {
  const runnable = list.filter((a) => !!a.key)
  if (!runnable.length || rechecking.value || anyBusy.value) return
  const groups = [
    ['login-probe', runnable.filter((a) => DIRECT_PLATFORMS.has(a.platform))],
    ['publish-check', runnable.filter((a) => !DIRECT_PLATFORMS.has(a.platform))],
  ] as const
  recheckingKeys.value = runnable.map((a) => a.key)
  holdSelfWrite()
  try {
    for (const [task, group] of groups) {
      if (!group.length) continue
      checkTask.value = task
      const at = await startTask(task, group.map((a) => a.key).join(','))
      await waitTask(task, at)
      if (disposed) return
      holdSelfWrite()
    }
    const left = accounts.filter((a) => stateOf(a) !== 'ok').length
    toast(left ? t('accounts.toast.checkDoneNeedAuth', { n: left }) : t('accounts.toast.checkDoneAll'))
  } catch (e) {
    toast(errLine(e, t('accounts.toast.checkFail')))
  } finally {
    recheckingKeys.value = []
    checkTask.value = ''
  }
}


async function stopCheck() {
  const r = await stopRunningJob('sync', checkTask.value || 'publish-check')
  if (!r.ok) toast(r.error || t('accounts.toast.stopCheckFail'), 'fail')
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <PageHeader :title="t('accounts.title')" />

    <div class="flex flex-col items-start gap-4 md:flex-row md:gap-8">
      
      <nav class="-mx-2 flex w-[calc(100%+1rem)] shrink-0 gap-1 overflow-x-auto px-2 pb-1 md:mx-0 md:sticky md:top-[var(--page-header-h,0px)] md:w-[224px] md:max-w-none md:flex-col md:overflow-visible md:px-0 md:pb-0">
        <div
          class="relative flex h-10 shrink-0 items-center rounded-[10px] transition-colors duration-150 md:w-full"
          :class="!groupId && !plat ? 'is-selected' : 'hover:bg-surface-2'"
        >
          <button
            class="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-3 text-left text-sm md:pe-12"
            :class="!groupId && !plat ? '' : 'text-ink-2 hover:text-ink'"
            @click="groupId = ''; plat = ''"
          >
            <IconLayoutGrid :size="18" class="shrink-0" />
            <span class="truncate">{{ t('accounts.all') }}</span>
            <span class="ml-1 shrink-0 text-[13px] tabular-nums text-ink-3 md:absolute md:right-3 md:top-1/2 md:ml-0 md:-translate-y-1/2">{{ accounts.length }}</span>
          </button>
        </div>

        <div class="hidden h-3 shrink-0 md:block" />
        <div
          v-for="r in railItems"
          :key="r.id"
          class="group relative flex h-10 shrink-0 items-center rounded-[10px] transition-colors duration-150 md:w-full"
          :class="groupId === r.id ? 'is-selected' : 'hover:bg-surface-2'"
        >
          <button
            class="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-3 text-left text-sm md:pe-12"
            :class="groupId === r.id ? '' : 'text-ink-2 group-hover:text-ink'"
            @click="groupId = groupId === r.id ? '' : r.id"
          >
            <template v-if="renaming === r.id">
              <input
                v-model="renameValue"
                maxlength="24"
                class="input !h-7 min-w-0 flex-1 !px-2 !py-0 text-sm"
                @focus="selectOnFocus"
                @keyup.enter="commitRename(r.id)"
                @keyup.esc="renaming = ''"
                @blur="commitRename(r.id)"
              />
            </template>
            <template v-else>
              <IconUsers :size="18" class="shrink-0" />
              <span class="truncate">{{ r.name }}</span>
              
              <span class="ml-1 shrink-0 text-[13px] tabular-nums text-ink-3 transition-opacity md:absolute md:right-3 md:top-1/2 md:ml-0 md:-translate-y-1/2 md:group-hover:opacity-0">{{ r.total }}</span>
            </template>
          </button>
          <div v-if="renaming !== r.id" class="absolute right-1 top-1/2 -translate-y-1/2 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100" :class="groupMenu === r.id && '!opacity-100'">
            <button class="btn-ghost !px-1.5" :aria-label="t('creationSettings.moreFor', { name: r.name })" :title="t('creationSettings.more')" :aria-expanded="groupMenu === r.id" @click="toggleGroupMenu(r.id, $event)">
              <IconEllipsis :size="15" />
            </button>
            <Teleport v-if="groupMenu === r.id" to="body">
              <div class="fixed inset-0 z-[1490]" @click="groupMenu = ''" />
              <div :ref="setGroupMenuPanel" class="fixed z-[1491] grid w-36 gap-1 rounded-xl border border-line bg-surface p-1 shadow-lg" :style="groupMenuAt" @keydown.esc="groupMenu = ''">
                <button class="btn-ghost justify-start" @click="settingsGroup = r.id; groupMenu = ''">{{ t('creationSettings.title') }}</button>
                <button class="btn-ghost justify-start" @click="startRename(r); groupMenu = ''">{{ t('creationSettings.rename') }}</button>
                <button v-if="r.id !== DEFAULT_GROUP_ID" class="btn-ghost justify-start" @click="manageGroup = r.id; groupMenu = ''">{{ t('creationSettings.manage') }}</button>
                <button v-if="r.id !== DEFAULT_GROUP_ID" class="btn-ghost justify-start text-red-600" @click="removeGroup(r); groupMenu = ''">{{ t('creationSettings.removeGroup') }}</button>
              </div>
            </Teleport>
          </div>
        </div>

        <button
          class="flex h-10 shrink-0 items-center gap-2.5 rounded-[10px] px-3 text-left text-sm text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink md:mt-1 md:w-full"
          @click="openAddGroup()"
        >
          <IconPlus :size="18" class="shrink-0" />
          <span class="truncate">{{ t('accounts.addGroup') }}</span>
        </button>

        <div v-if="accountQuota !== null" class="mt-3 grid shrink-0 gap-1 rounded-xl border border-line px-3 py-2 text-xs">
          <span>{{ t('creationSettings.freeUsage', { count: accounts.length }) }}</span>
          <span v-if="accounts.length > accountQuota" class="text-ink-3">{{ t('creationSettings.overLimit') }}</span>
          <span v-else class="text-ink-3">{{ t('creationSettings.limit', { limit: accountQuota }) }}</span>
          <button v-if="accounts.length >= accountQuota" class="btn-ghost !px-0 text-accent" @click="openUpgradeGate('account_limit')">{{ t('creationSettings.viewLimits') }}</button>
        </div>
      </nav>

      <div class="w-full min-w-0 flex-1">
        <header class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <h2 class="truncate text-sm font-medium text-ink">{{ groupId ? groupName(groupId) : t('accounts.all') }}</h2>
            <span class="shrink-0 text-xs tabular-nums text-ink-3">{{ t('creationSettings.accountCount', { count: groupId ? activeGroupCount : shown.length }) }}</span>
            <button
              v-if="groupId"
              type="button"
              class="btn ml-1 inline-flex shrink-0 items-center gap-1.5 !px-2.5 !py-1 text-xs"
              @click="settingsGroup = groupId"
            >
              <IconSettings2 :size="13" class="shrink-0" />
              <span>{{ t('creationSettings.title') }}</span>
            </button>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <FilterSelect v-if="accounts.length" v-model="plat" :placeholder="t('accounts.filterPlatform')" :options="platformOptions" />
            <button
              v-if="accounts.length && !isRemote"
              class="btn-ghost shrink-0 !px-2"
              :disabled="!rechecking && anyBusy"
              :aria-label="rechecking ? t('accounts.action.stopCheck') : t('accounts.action.recheck')"
              :title="rechecking ? t('accounts.action.stopCheck') : t('accounts.action.recheck')"
              @click="rechecking ? stopCheck() : runCheck(needItems.length ? needItems : accounts)"
            >
              <IconSquare v-if="rechecking" :size="15" />
              <IconRefreshCw v-else :size="15" />
            </button>
            <button
              v-if="!isRemote"
              class="btn btn-primary flex shrink-0 items-center gap-1.5 !px-3 !py-1.5"
              @click="openAdd()"
            >
              <IconPlus :size="15" />
              {{ t('accounts.addAccount') }}
            </button>
            <ClientOnly v-else :what="t('accounts.scanAuth')" />
          </div>
        </header>
        <div v-if="!shown.length" class="flex flex-col items-center gap-3.5 py-20 text-center">
          <p class="text-sm text-ink-2">{{ emptyText }}</p>
          <button
            v-if="!isRemote && !accounts.length"
            type="button"
            class="btn btn-primary inline-flex items-center gap-1.5 !px-4 !py-2 text-sm"
            @click="openAdd()"
          >
            <IconPlus :size="15" />
            {{ t('accounts.addFirstAccount') }}
          </button>
          <ClientOnly v-else-if="isRemote" :what="t('accounts.scanAuth')" />
        </div>

        
        <div v-else class="grid grid-cols-1 gap-2 xl:grid-cols-2">
          <article
            v-for="a in shown"
            :key="a.id"
            class="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 transition-colors duration-200 hover:border-line-strong"
            @click="onRowClick(a)"
          >
            <AccountAvatar :src="avatarOf(a)" :platform="a.platform" :size="36" />

            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <span class="truncate text-sm font-medium leading-5 text-ink">{{ a.nickname || t('accounts.loginState.noNickname') }}</span>
                <span class="shrink-0 text-xs text-ink-3">{{ a.platform }}</span>
                <IconLoaderCircle v-if="inCheck(a) || inSync(a)" :size="13" class="shrink-0 animate-spin text-ink-3" :title="inSync(a) ? t('accounts.loginState.syncing') : statusTip(a)" />
                <span v-else-if="stateOf(a) === 'ok'" class="shrink-0 text-aux text-emerald-500/90">{{ t('creationSettings.authorized') }}</span>
              </div>
              <p v-if="busyHintOf(a)" class="mt-0.5 truncate text-aux text-ink-3" :title="busyHintOf(a)">{{ busyHintOf(a) }}</p>
              <p v-else-if="whyOf(a)" class="mt-0.5 truncate text-aux text-red-600" :title="statusTip(a)">{{ whyOf(a) }}</p>
            </div>

            
            <a
              v-if="isRemote && stateOf(a) === 'ok' && a.backend"
              class="btn-ghost shrink-0 !px-2"
              :href="a.backend"
              target="_blank"
              rel="noopener"
              :aria-label="t('accounts.action.openBackend')"
              :title="t('accounts.action.openBackend')"
              @click.stop
            >
              <IconExternalLink :size="15" />
            </a>
            <ClientOnly v-else-if="isRemote" :what="t('accounts.scanAuth')" />
            <button
              v-else
              class="btn-ghost shrink-0 !px-2 disabled:opacity-50"
              :disabled="isBusy(a.id)"
              :aria-label="rowActionLabel(a)"
              :title="rowActionLabel(a)"
              @click.stop="openBackend(a)"
            >
              <IconLoaderCircle v-if="isBusy(a.id)" :size="15" class="animate-spin" />
              <IconExternalLink v-else-if="stateOf(a) === 'ok'" :size="15" />
              <IconQrCode v-else :size="15" />
            </button>
          </article>
        </div>
      </div>
    </div>

    
    <div v-if="bind" v-dialog="t('accounts.bind.title', { nick: bind.nick })" class="modal modal--center" @click.self="hideBind()">
      <div class="bind-shell card w-[368px] p-5">
        <div v-if="activeBindList?.length > 1" class="mb-3.5 flex flex-wrap gap-1.5 border-b border-line pb-3">
          <button
            v-for="item in activeBindList"
            :key="item.id"
            type="button"
            class="flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors"
            :class="item.id === bind.id ? 'is-selected' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
            @click="switchBind(item.id)"
          >
            <PlatformLogo :platform="item.platform" :size="13" class="shrink-0" />
            <span class="truncate">{{ item.nick }}</span>
          </button>
        </div>

        <div class="flex items-center gap-3">
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2">
            <PlatformLogo :platform="bind.platform" :size="18" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm font-medium text-ink">{{ bind.platform }}</div>
            <div v-if="bind.nick && bind.nick !== bind.platform" class="truncate text-xs text-ink-3">{{ bind.nick }}</div>
          </div>
          <button
            class="btn-ghost shrink-0 !px-1.5"
            :aria-label="bind.err || bind.phase === 'check' ? t('accounts.bind.close') : t('accounts.bind.cancel')"
            :title="bind.err || bind.phase === 'check' ? t('accounts.bind.close') : t('accounts.bind.cancel')"
            @click="closeOrCancel"
          >
            <IconX :size="15" />
          </button>
        </div>

        <div v-if="!bind.err" class="bind-steps mt-4" aria-hidden="true">
          <div class="bind-step" :class="{ 'is-active': bindStepIndex >= 0, 'is-done': bindStepIndex > 0 }">
            <span class="bind-step-dot" />
            <span>{{ t('accounts.bind.stepConnect') }}</span>
          </div>
          <span class="bind-step-bar" :class="{ 'is-filled': bindStepIndex >= 1 }" />
          <div class="bind-step" :class="{ 'is-active': bindStepIndex >= 1, 'is-done': bindStepIndex > 1 }">
            <span class="bind-step-dot" />
            <span>{{ t('accounts.bind.stepScan') }}</span>
          </div>
          <span class="bind-step-bar" :class="{ 'is-filled': bindStepIndex >= 2 }" />
          <div class="bind-step" :class="{ 'is-active': bindStepIndex >= 2 }">
            <span class="bind-step-dot" />
            <span>{{ t('accounts.bind.stepDone') }}</span>
          </div>
        </div>

        <Transition name="bind-fade" mode="out-in">
          <div v-if="bind.err" key="err" class="mt-4">
            <div class="rounded-xl border border-red-500/20 bg-red-500/5 px-3.5 py-3 text-sm leading-6" role="alert">
              <p class="font-medium text-red-500">{{ bind.err }}</p>
              <p v-if="bind.advice" class="mt-1 text-xs text-ink-2">{{ bind.advice }}</p>
            </div>
            <button v-if="bind.errorCode === 'browser_login_access_denied'" class="btn btn-primary mt-4 w-full !py-2 text-sm" @click="copyBrowserSettings">{{ t('accounts.bind.copyEgoSettings') }}</button>
            <button v-else-if="bind.retry" class="btn btn-primary mt-4 w-full !py-2 text-sm" @click="retryBind">{{ t('accounts.bind.reauth') }}</button>
          </div>

          <div v-else-if="bind.phase === 'check'" key="check" class="mt-4 flex flex-col items-center">
            <div class="bind-stage">
              <span class="done-tile"><IconCheck :size="28" /></span>
            </div>
            <div class="mt-3.5 flex items-center justify-center gap-1.5 text-sm text-ink-2">
              <IconLoaderCircle :size="14" class="shrink-0 animate-spin" />
              {{ t('accounts.bind.confirming') }}
            </div>
          </div>

          <div v-else-if="bind.phase === 'name'" key="name" class="mt-4">
            <form class="flex items-center gap-2" @submit.prevent="submitName">
              <input
                ref="nameInput"
                v-model="bindName"
                required
                maxlength="24"
                class="input min-w-0 flex-1"
                :placeholder="t('accounts.bind.namePlaceholder')"
              />
              <button type="submit" class="btn btn-primary shrink-0 !px-2.5" :aria-label="t('accounts.bind.done')" :title="t('accounts.bind.done')">
                <IconArrowRight :size="15" />
              </button>
            </form>
          </div>

          <div v-else-if="bind.phase === 'confirm'" key="confirm" class="mt-4 flex flex-col items-center">
            <div class="bind-stage">
              <span class="done-tile"><IconSmartphone :size="28" /></span>
            </div>
            <div class="mt-3.5 text-center text-sm font-medium text-ink">{{ t('accounts.bind.scanSuccess') }}</div>
            <div class="mt-1 flex items-center justify-center gap-1.5 text-xs text-ink-3">
              <IconLoaderCircle :size="13" class="shrink-0 animate-spin" />
              {{ t('accounts.bind.confirmOnPhoneHint') }}
            </div>
          </div>

          <div v-else key="scan" class="mt-4 flex flex-col items-center">
            <div class="bind-stage" :class="{ 'is-loading': !qrReady }">
              <img
                v-show="qrReady"
                :src="qrSrc || undefined"
                :alt="bind.platform"
                class="bind-qr-img"
                @load="onQrLoad"
                @error="qrReady = false"
              >
              <div v-if="!qrReady" class="bind-skeleton" role="status">
                <span class="bind-pulse-ring">
                  <IconLoaderCircle :size="22" class="animate-spin text-ink-2" />
                </span>
              </div>
              <div v-if="qrReady && !bind.actionPending && !bind.browserLogin" class="bind-scan-beam" aria-hidden="true" />
              <Transition name="bind-fade">
                <div v-if="bind.actionPending" class="bind-overlay" role="status">
                  <IconLoaderCircle :size="20" class="animate-spin text-ink" />
                  <span class="text-xs font-medium text-ink">{{ pendingOverlayText }}</span>
                </div>
              </Transition>
            </div>

            <div class="mt-3.5 flex min-h-[20px] items-center justify-center gap-1.5 text-center text-xs text-ink-2" role="status">
              <template v-if="bind.browserLogin">
                <span v-if="!qrReady">{{ t('accounts.bind.qrUnavailable') }}</span>
              </template>
              <template v-else-if="bind.quickReady">
                <PlatformLogo platform="微信" :size="14" />
                <span>{{ t('accounts.bind.wechatLoggedIn') }}</span>
              </template>
              <template v-else-if="!qrReady">
                <span>{{ bind.hint }}</span>
              </template>
              <template v-else>
                <span class="bind-live-dot" aria-hidden="true" />
                <span>{{ t('accounts.bind.waitingScanHint') }}</span>
              </template>
            </div>

            <div v-if="bind.browserLogin" class="mt-3.5 w-full">
              <button
                class="btn btn-primary w-full justify-center !py-2 text-sm"
                :disabled="!!bind.actionPending"
                @click="loginSignal('raise')"
              >
                <IconLoaderCircle v-if="bind.actionPending === 'raise'" :size="15" class="animate-spin" />
                <IconExternalLink v-else :size="15" />
                {{ t('accounts.bind.loginInBrowser') }}
              </button>
            </div>

            <div v-else-if="bind.quick && (qrReady || bind.quickReady)" class="mt-3.5 flex w-full items-center gap-2">
              <button
                class="btn btn-primary min-w-0 flex-1 justify-center !py-2 text-sm"
                :disabled="!!bind.actionPending"
                @click="loginSignal('quick')"
              >
                <IconLoaderCircle v-if="bind.actionPending === 'quick'" :size="15" class="animate-spin" />
                <PlatformLogo v-else platform="微信" :size="15" />
                {{ t('accounts.bind.wechatQuickLogin') }}
              </button>
              <button
                class="btn shrink-0 !px-3 !py-2 text-xs text-ink-2 hover:text-ink"
                :disabled="!!bind.actionPending"
                :aria-label="t('accounts.bind.useOtherWechat')"
                :title="t('accounts.bind.useOtherWechat')"
                @click="loginSignal('swap')"
              >
                <IconLoaderCircle v-if="bind.actionPending === 'swap'" :size="14" class="animate-spin" />
                <IconQrCode v-else :size="14" />
                <span>{{ t('accounts.bind.switchToQr') }}</span>
              </button>
            </div>

            <div v-if="!bind.browserLogin" class="mt-4 flex w-full justify-center border-t border-line pt-3">
              <button
                type="button"
                class="btn-ghost !px-3 !py-1 text-xs text-ink-3 hover:text-ink"
                :disabled="!!bind.actionPending"
                @click="loginSignal('raise')"
              >
                <IconLoaderCircle v-if="bind.actionPending === 'raise'" :size="13" class="animate-spin" />
                <IconExternalLink v-else :size="13" />
                {{ t('accounts.bind.loginInBrowser') }}
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </div>

    
    <div v-if="detail" v-dialog="detail.nickname || detail.platform" class="modal modal--center account-detail-modal" @click.self="detail = null">
      <div class="bind-shell card modal-card account-detail-card w-full max-w-[28rem]">
        <div class="flex shrink-0 items-center gap-3 border-b border-line px-5 py-4">
          <AccountAvatar :src="avatarOf(detail)" :platform="detail.platform" :size="36" />
          <div class="min-w-0 flex-1">
            <div class="truncate text-[15px] font-medium text-ink">{{ detail.nickname || detail.platform }}</div>
            <div class="mt-0.5 flex items-center gap-1.5 text-aux text-ink-3">
              <span v-if="stateOf(detail) === 'ok'" class="h-1.5 w-1.5 shrink-0 rounded-full status-published" :title="statusTip(detail)" />
              <span>{{ detail.platform }}</span>
              <template v-if="stateOf(detail) === 'ok'">
                <span>·</span>
                <span :title="loginVerdict(detail.id).tip">{{ inCheck(detail) ? t('accounts.loginState.checking') : loginVerdict(detail.id).text }}</span>
              </template>
              <template v-if="publishedOf(detail)">
                <span>·</span>
                <span class="tabular-nums">{{ t('accounts.loginState.publishedCount', { n: publishedOf(detail) }) }}</span>
              </template>
            </div>
          </div>
          <button
            v-if="!isRemote && stateOf(detail) === 'ok'"
            class="btn-ghost shrink-0 !px-1.5 disabled:opacity-50"
            :disabled="isBusy(detail.id)"
            :aria-label="t('accounts.action.openBackend')"
            :title="t('accounts.action.openBackend')"
            @click="openBackend(detail)"
          >
            <IconLoaderCircle v-if="isBusy(detail.id)" :size="15" class="animate-spin" />
            <IconExternalLink v-else :size="15" />
          </button>
          <a class="btn-ghost shrink-0 !px-1.5" :href="'#/chat?account=' + encodeURIComponent(detail.id)" :aria-label="t('creationSettings.createFromAccount')" :title="t('creationSettings.createFromAccount')">
            <IconPenLine :size="15" />
          </a>
          <button class="btn-ghost shrink-0 !px-1.5" :aria-label="t('accounts.bind.close')" :title="t('accounts.bind.close')" @click="detail = null">
            <IconX :size="15" />
          </button>
        </div>

        <div v-if="!isRemote">
          <div
            v-if="readWrong(detail) || stateOf(detail) !== 'ok'"
            class="flex items-center justify-between gap-3 border-b border-line bg-red-500/[0.06] px-5 py-3"
          >
            <div class="flex min-w-0 items-center gap-2 text-xs text-red-400">
              <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
              <span class="truncate" :title="loginVerdict(detail.id).tip">
                {{ readWrong(detail) ? t('accounts.loginState.wrongAccount', { who: readOf(detail) }) : (inCheck(detail) ? t('accounts.loginState.checking') : loginVerdict(detail.id).text) }}
              </span>
            </div>
            <button
              v-if="stateOf(detail) !== 'ok'"
              type="button"
              class="btn btn-primary shrink-0 !px-3.5 !py-1.5 text-xs disabled:opacity-50"
              :disabled="isBusy(detail.id)"
              @click="openBackend(detail)"
            >
              <IconLoaderCircle v-if="isBusy(detail.id)" :size="13" class="animate-spin" />
              <IconQrCode v-else :size="13" />
              {{ t('accounts.action.goAuth') }}
            </button>
          </div>

          <div class="divide-y divide-line px-5 py-1">
            <div class="account-setting">
              <div class="flex shrink-0 flex-wrap items-center gap-x-2">
                <span class="font-medium">{{ t('accounts.detail.group') }}</span>
                <span role="status" class="text-aux text-ink-2">{{ detailPendingGroup ? t('accounts.detail.saving') : '' }}</span>
              </div>
              <span v-if="accountGroups.length <= 1" class="truncate px-3 text-right">
                {{ groupName(detailGroup) }}
              </span>
              <FilterSelect v-else :label="t('accounts.detail.group')" :placeholder="t('accounts.detail.group')" stretch :model-value="detailGroup"
                :options="detailGroupOptions" :disabled="!!detailPendingGroup"
                @update:model-value="changeDetailGroup" />
            </div>

            <div class="account-setting">
              <span class="shrink-0 font-medium">{{ t('accounts.detail.publishMode') }}</span>
              <span v-if="detailPublishModes.length <= 1" class="truncate px-3 text-right">
                {{ modeFace(publishModeOf(detail)) }}
              </span>
              <FilterSelect v-else :label="t('accounts.detail.publishMode')" :placeholder="t('accounts.detail.publishMode')" stretch
                :model-value="publishModeOf(detail)" :options="detailModeOptions"
                @update:model-value="changeDetailPublishMode" />
            </div>
          </div>
        </div>
        <div v-else class="px-4 py-4">
          <ClientOnly :what="t('accounts.scanAuth')" />
        </div>
      </div>
    </div>

    
    <div v-if="showAddGroup" v-dialog="t('accounts.addGroup')" class="modal modal--center" @click.self="showAddGroup = false">
      <div class="bind-shell card w-[300px] p-4">
        <form class="flex items-center gap-2" @submit.prevent="confirmAddGroup">
          <input
            ref="groupNickInput"
            v-model="groupNameInput"
            required
            maxlength="24"
            class="input min-w-0 flex-1"
            :placeholder="t('accounts.group.namePlaceholder')"
          />
          <button type="submit" class="btn btn-primary shrink-0 !px-2.5" :aria-label="t('accounts.addGroup')" :title="t('accounts.addGroup')">
            <IconArrowRight :size="15" />
          </button>
        </form>
      </div>
    </div>

    
    <div v-if="showAdd" v-dialog="t('accounts.addAccount')" class="modal modal--center" @click.self="showAdd = false">
      <div class="bind-shell card w-[300px] p-4">
        <div class="flex flex-wrap gap-2">
          <button
            v-for="p in catalog"
            :key="p.platform"
            type="button"
            class="flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-surface transition-colors hover:border-line-strong"
            :aria-label="p.platform"
            :title="p.accounts ? t('accounts.toast.platformHasAccounts', { platform: p.platform, n: p.accounts }) : p.platform"
            @click="pickPlatform(p)"
          >
            <PlatformLogo :platform="p.platform" :size="22" />
          </button>
        </div>
      </div>
    </div>
    <CreationSettings v-if="settingsGroup" :key="settingsGroup" :group="settingsGroup" :name="groupName(settingsGroup)" @close="settingsGroup = ''" />
    <Teleport v-if="manageGroup" to="body">
      <div v-dialog="t('creationSettings.manage')" class="modal" @click.self="manageGroup = ''" @keydown.esc.stop="manageGroup = ''">
        <section class="card modal-card max-w-md">
          <header class="mb-3 flex items-center justify-between">
            <h2 class="font-semibold">{{ t('creationSettings.manageNamed', { name: groupName(manageGroup) }) }}</h2>
            <button class="btn-ghost !px-2" :title="t('creationSettings.close')" :aria-label="t('creationSettings.close')" @click="manageGroup = ''"><IconX :size="15" /></button>
          </header>
          <p v-if="!accounts.length" class="text-sm text-ink-3">{{ t('creationSettings.noAccount') }}</p>
          <ul v-else class="max-h-72 divide-y divide-line overflow-auto">
            <li v-for="account in accounts" :key="account.id">
              <label class="flex items-center gap-2 py-2">
                <input type="checkbox" :checked="groupIdOf(account) === manageGroup" :disabled="managing" @change="toggleGroupAccount(account)" />
                <AccountAvatar :src="avatarOf(account)" :platform="account.platform" :size="24" />
                <span>{{ accountLabel(account.id) }}</span>
                <span class="ml-auto text-sm text-ink-3">{{ groupName(groupIdOf(account)) }}</span>
              </label>
            </li>
          </ul>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.account-setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  min-height: 3.75rem;
  padding-block: 0.5rem;
  font-size: 0.875rem;
}

.account-detail-modal {
  align-items: safe center;
  overflow-y: auto;
}

.account-detail-card {
  max-height: none;
  overflow: visible;
}

/* 弹层进/出与阶段切换 */
.bind-shell {
  animation: bind-in 0.24s cubic-bezier(0.16, 1, 0.3, 1) both;
}

@keyframes bind-in {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.975);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.bind-fade-enter-active,
.bind-fade-leave-active {
  transition: opacity 0.18s ease, transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}

.bind-fade-enter-from,
.bind-fade-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

/* 三步进度条 */
.bind-steps {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 11px;
  color: var(--app-ink-3);
}

.bind-step {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  white-space: nowrap;
  transition: color 0.2s ease;
}

.bind-step.is-active {
  color: var(--app-ink);
  font-weight: 500;
}

.bind-step-dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: var(--app-line-strong);
  transition: background-color 0.2s ease, transform 0.2s ease;
}

.bind-step.is-active .bind-step-dot {
  background: var(--app-accent);
  transform: scale(1.15);
}

.bind-step.is-done .bind-step-dot {
  background: var(--app-tone-published);
}

.bind-step-bar {
  flex: 1;
  height: 1.5px;
  border-radius: 9999px;
  background: var(--app-line);
  transition: background-color 0.25s ease;
}

.bind-step-bar.is-filled {
  background: var(--app-accent);
}

/* 居中正方形登录舞台：固定尺寸防跳动 */
.bind-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 244px;
  aspect-ratio: 1;
  overflow: hidden;
  border: var(--app-border-w) solid var(--app-line);
  border-radius: var(--app-radius-lg);
  background: var(--app-surface-2);
}

.bind-stage.is-loading {
  background: linear-gradient(
    110deg,
    var(--app-surface-2) 25%,
    var(--app-surface) 50%,
    var(--app-surface-2) 75%
  );
  background-size: 200% 100%;
  animation: bind-shimmer 1.6s linear infinite;
}

@keyframes bind-shimmer {
  from { background-position: 200% 0; }
  to { background-position: -200% 0; }
}

.bind-qr-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  animation: bind-img-in 0.22s ease both;
}

@keyframes bind-img-in {
  from { opacity: 0; transform: scale(0.98); }
  to { opacity: 1; transform: none; }
}

.bind-skeleton {
  display: flex;
  align-items: center;
  justify-content: center;
}

.bind-pulse-ring {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  border-radius: 9999px;
  border: 1px solid var(--app-line);
  background: var(--app-surface);
  animation: bind-ring 1.8s ease-in-out infinite;
}

@keyframes bind-ring {
  0%, 100% { transform: scale(1); opacity: 0.9; }
  50% { transform: scale(1.06); opacity: 1; }
}

.bind-scan-beam {
  pointer-events: none;
  position: absolute;
  inset-inline: 12px;
  top: 0;
  height: 2px;
  border-radius: 9999px;
  background: linear-gradient(90deg, transparent, var(--app-accent), transparent);
  opacity: 0.55;
  animation: bind-scan 2.4s ease-in-out infinite;
}

@keyframes bind-scan {
  0% { transform: translateY(14px); opacity: 0; }
  15% { opacity: 0.55; }
  85% { opacity: 0.55; }
  100% { transform: translateY(226px); opacity: 0; }
}

.bind-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  background: color-mix(in srgb, var(--app-surface) 76%, transparent);
  backdrop-filter: blur(5px);
}

.bind-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: var(--app-accent);
  animation: bind-dot 1.5s ease-in-out infinite;
}

@keyframes bind-dot {
  0%, 100% { opacity: 0.45; transform: scale(0.9); }
  50% { opacity: 1; transform: scale(1.15); }
}

/* 扫完码那一下：一颗对勾弹出来，随后自动结束 */
.done-tile {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72px;
  height: 72px;
  border-radius: 9999px;
  color: var(--app-ink);
  background: var(--app-tone-published);
  animation: bind-pop 0.32s cubic-bezier(0.2, 0.9, 0.25, 1) both;
}

@keyframes bind-pop {
  from {
    opacity: 0;
    transform: scale(0.6);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .bind-shell,
  .bind-stage.is-loading,
  .bind-qr-img,
  .bind-pulse-ring,
  .bind-scan-beam,
  .bind-live-dot,
  .done-tile {
    animation: none !important;
  }
  .bind-fade-enter-active,
  .bind-fade-leave-active {
    transition: none !important;
  }
}
</style>
