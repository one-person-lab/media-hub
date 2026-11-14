<script setup lang="ts">
import { errLine } from '../utils/failText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  accounts, accountGroups, loginOf, holdSelfWrite, setHoldAutoRefresh, accountLabel, isRemote, stopRunningJob,
  groupIdOf, groupName, resync, DEFAULT_GROUP_ID, type Account, type LoginEntry,
  publishModesOf, publishModeOf, PUBLISH_MODES, PUBLISH_MODE_LABEL, type PublishMode,
} from '../data/store'
import PageHeader from '../components/PageHeader.vue'
import PlatformLogo from '../components/PlatformLogo.vue'
import AccountAvatar from '../components/AccountAvatar.vue'
import ClientOnly from '../components/ClientOnly.vue'
import FilterSelect from '../components/FilterSelect.vue'
import { useToast } from '../lib/useToast'
import { useConfirm } from '../lib/useConfirm'
import {
  ArrowRight as IconArrowRight, Check as IconCheck, ExternalLink as IconExternalLink,
  FolderPlus as IconFolderPlus, LayoutGrid as IconLayoutGrid, LoaderCircle as IconLoaderCircle,
  Pencil as IconPencil, Plus as IconPlus, QrCode as IconQrCode, RefreshCw as IconRefreshCw,
  Smartphone as IconSmartphone, Square as IconSquare, Trash2 as IconTrash2, Users as IconUsers, X as IconX,
} from 'lucide-vue-next'

const { toast } = useToast()
const { confirm } = useConfirm()

/* ==================== 状态读数 ==================== */
/** 没检测 = 这台机器上还没人测过，别拿别的平台的读数冒充。
 *  按账号 id 读（不是 platform）：同平台两个账号各有各的登录态 */
const stateOf = (a: Account): LoginEntry['state'] | 'none' => loginOf(a.id)?.state ?? 'none'

const LOGIN_TEXT: Record<string, string> = {
  ok: '已登录', out: '已失效', error: '检测失败', none: '未检测',
}
const LOGIN_CLS: Record<string, string> = {
  ok: 'status-published', out: 'status-failed', error: 'status-creating', none: 'status-not-start',
}

/** 要处理的排前面：进页面第一眼看到的就是需要动作的号 */
const URGENCY: Record<string, number> = { out: 0, error: 1, none: 2, ok: 3 }

/* ---- 后台自报的身份 ---- */
const readOf = (a: Account) => loginOf(a.id)?.account || ''
const readWrong = (a: Account) => {
  const who = readOf(a)
  return !!who && !!a.nickname && !who.startsWith(a.nickname)
}

/* ---- 账号头像：抖音/小红书核对发布结果出本人的那一刻顺带搬下来的（publish-check → public/accounts/）。
 *  没有读数就没有图，行首回落平台 logo；图片文件本身丢了（换机/手动清过）也当没读到，不留破图。 */
const avatarOf = (a: Account) => loginOf(a.id)?.avatar || ''

/** 这一轮读到多少条已发布：evidence 是发布核对发布结果写的「10 条已发布」，抠那个数。
 *  没有读数回空串，别拿 0 冒充「读到 0 条」 */
const publishedOf = (a: Account) => (loginOf(a.id)?.evidence || '').match(/(\d+)\s*条/)?.[1] ?? ''

/** 行内那一句红字只说状态点说不出的话：本机登的是别人的号——接口返回了数据只证明「有个账号登着」，不证明是这个账号。 */
const whyOf = (a: Account) => (readWrong(a) ? `浏览器当前登录的是「${readOf(a)}」` : '')

/* ---- 读数年龄：体检时间是几小时前的，就不能顶着一句「已登录」不撒口 ---- */
/** 每分钟推一次，悬浮读数才不会停在进页面那一刻 */
const nowTick = ref(Date.now())
/** 检测中的号：读数还是旧的，但已经知道它旧并在补，所以先报「检测中」而不是「已登录」。
 *  按 key 记账 —— 重采可以只点几个账号，不能把没在跑的行也标成检测中 */
const recheckingKeys = ref<string[]>([])
const rechecking = computed(() => recheckingKeys.value.length > 0)
/** 这一行正在重采吗：按 key 判，只标真在跑的那几行 */
const inCheck = (a: Account) => recheckingKeys.value.includes(a.key)

/** 这一行读数自己的时间——账号页可以只核对发布结果一个账号，别拿全局时间冒充 */
function ageOf(iso?: string) {
  if (!iso) return '未检测'
  const min = Math.max(0, Math.floor((nowTick.value - new Date(iso).getTime()) / 60_000))
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} 小时前`
  return `${Math.floor(h / 24)} 天前`
}

/** 状态点悬浮那句：登录态是什么、什么时候测的，都收在这里，不摊在版面上 */
const statusTip = (a: Account) => {
  const iso = loginOf(a.id)?.checkedAt
  const age = !iso ? '本机未检测' : `${ageOf(iso)}检测`
  return `${inCheck(a) ? '检测中' : LOGIN_TEXT[stateOf(a)]} · ${age}`
}

/** 要处理的号：不在「已登录」上就得有人去点它，重采只点这几个 */
const needItems = computed(() => accounts.filter((a) => stateOf(a) !== 'ok'))

/* ==================== 同步任务：起一个、等它跑完 ==================== */
/** /__run-script 回的那一笔 */
type RunJob = {
  task?: string
  startedAt?: number
  running?: boolean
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
  if (bind.value) {
    if (!bind.value.err && (bind.value.phase === 'scan' || bind.value.phase === 'confirm' || bind.value.phase === 'name')) void loginSignal('cancel')
    closeBind()
  }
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
  if (!r.ok) throw new Error(r.error || '启动失败')
  return r.startedAt as number
}

/** 轮到这次任务结束为止，把它的收尾输出交回去（授权要看 logged）。
 *  问的时候带上自己那一笔的 startedAt：服务端内存只留最近一笔，跑完还早了一步的读数就得从「最近跑完」里取，
 *  不然报错会被下一笔顶掉，界面只能说「脚本没回话」（2026-10-23 实测）。
 *  onJob 在任务还在跑的时候每轮交一次实时读数（授权新号靠它认出「填名字」那一相）。 */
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
        // 见过它又查无此人 = 本地服务中途重启；到点还没见过 = 重启发生在第一次轮询之前。
        // 两种都按「没登录」收尾，别把按钮卡死
        if (seen || Date.now() - t0 > 8 * 60_000) finish({ tail: '' })
      } catch { /* 本地服务在重建，下一轮再问 */ }
    }, 2000)
    pendingWaits.add(cancel)
  })
}

/* ==================== 授权：点一下弹出浏览器，界面只摆一张实时登录屏，扫码即自己收工 ==================== */
const detail = ref<Account | null>(null)
/** 正在走授权的账号（行内那颗动作键读它） */
const busy = ref('')
/** 弹层与「授权还在跑」那句 toast 只报名字，不报内部键；授权新号那一趟还没有名字，报平台 */
const busyNick = computed(() => bind.value?.nick || accountLabel(busy.value))

type BindState = {
  platform: string
  nick: string
  /** scan = 等人扫码；confirm = 扫上了、等人点手机确认；name = 扫进去了但后台读不出名字，等人填一个显示名；check = 正在把登录态收进本机 */
  phase: 'scan' | 'confirm' | 'name' | 'check'
  /** 这一屏是「头像 + 微信快捷登录」：界面上给一颗按钮替人点那一下 */
  quick: boolean
  /** 这一趟的目标，失败时「重试」照原样重跑 */
  a: Account
  run?: { task: string; arg: string }
  err: string
}
const bind = ref<BindState | null>(null)

const qrSrc = ref('')
const qrReady = ref(false)
let qrTimer: ReturnType<typeof setTimeout> | undefined
function startQr(startedAt: number) {
  stopQr()
  const poll = () => {
    qrSrc.value = `/__login-qr?startedAt=${startedAt}&t=${Date.now()}`
    qrTimer = setTimeout(poll, qrReady.value ? 3000 : 500)
  }
  poll()
}
function stopQr() {
  if (qrTimer) clearTimeout(qrTimer)
  qrTimer = undefined
  qrSrc.value = ''
  qrReady.value = false
}

/** 扫进去了但后台读不出名字时才露出来的那一格 */
const bindName = ref('')
const nameInput = ref<HTMLInputElement | null>(null)

async function loginSignal(action: 'raise' | 'cancel' | 'quick' | 'swap' | 'nickname', value?: string) {
  // 点了「改用其他微信扫码」：这一屏之后摆的是二维码，快捷登录那颗按钮就该收起来
  if (action === 'swap' && bind.value) bind.value.quick = false
  try {
    await fetch('/__login-signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'nickname' ? { action, value } : { action }),
    })
  } catch (e) {
    toast(errLine(e, '操作未响应，请重试'))
  }
}

/** 已登录的号：只把这个账号的后台打开给他看，几秒完事，不进等扫码那一趟。
 *  脚本认出这个账号其实停在登录页（本机那份登录态掉了）就自动改走授权，不让他再点一次。 */
async function openOnly(a: Account) {
  detail.value = null
  busy.value = a.id
  try {
    const at = await startTask('open-backend', a.key)
    const job = (await waitTask('open-backend', at)) || {}
    if (disposed) return
    const result = job.result
    if (result?.outcome === 'need-scan') { await bindLogin(a); return }
    if (['wrong-account', 'identity-unknown'].includes(result?.outcome || '')) { await checkOne(a, result?.reason); return }
    if (!result?.ok) {
      failWith(errLine(result?.action || result?.error || job.error, `${a.platform}：后台未打开，请重试`))
    }
  } catch (e) {
    failWith(errLine(e, '打开后台失败，请重试'))
  } finally {
    busy.value = ''
  }
}

async function openBackend(a: Account) {
  if (busy.value) { toast(`${busyNick.value} 的授权还在跑，先等它结束`); return }
  if (stateOf(a) === 'ok') { await openOnly(a); return }
  await bindLogin(a)
}

/** 没登录的号：开登录页、界面摆那一屏、等人扫完。
 *  run 传 `{task:'login-new', arg:平台名}` 时是「授权账号」那一趟：清单上还没有这一行，
 *  扫进去的号由平台后台报名字，脚本自己添加完把 id 回给我们（a 只是给弹层和报错用的草稿）。 */
async function bindLogin(a: Account, run?: { task: string; arg: string }) {
  const me = run ? `new:${run.arg}` : a.id
  if (busy.value && busy.value !== me) { toast(`${busyNick.value} 的授权还在跑，先等它结束`); return }
  detail.value = null
  busy.value = me
  stopQr()
  bind.value = { platform: a.platform, nick: run ? a.platform : accountLabel(a.id), phase: 'scan', quick: !!a.quickLogin, a, run, err: '' }
  bindName.value = ''
  // 扫码这一趟要等两三分钟，期间服务端每次重建数据都会广播整页刷：刷一次就把这张弹层冲掉，
  // 人正扫到一半的码也没了（2026-10-23 装机版实测：点完「去授权」约 5 秒弹层自己消失，任务还在跑）。
  // 挂起自动刷新，收尾再放开——新登录态由 resyncUntil / waitForAccount 就地换回界面，不靠整页刷。
  setHoldAutoRefresh(true)
  const task = run?.task || 'login'
  try {
    const at = await startTask(task, run?.arg || a.key)
    if (bind.value) startQr(at)
    else await loginSignal('cancel')
    const job = (await waitTask(task, at, (j) => {
      const b = bind.value
      if (!b || b.err) return
      const ph = j.progress?.current?.phase
      // 授权新号时后台读不出名字，脚本会喊「填名字」：这一屏把二维码换成名字框
      if (b.phase === 'scan' && ph === '填名字') {
        stopQr()
        b.phase = 'name'
        void nextTick(() => nameInput.value?.focus())
      } else if (b.phase === 'scan' && ph === '等你确认') {
        // 扫上了：收掉二维码（那张已经扫过、过期了），换成等手机确认那一屏
        stopQr()
        b.phase = 'confirm'
      } else if (b.phase === 'confirm' && ph === '搬二维码') {
        // 确认过期或被取消，码重新摆出来了：换回等扫码，搬新码
        b.phase = 'scan'
        startQr(at)
      }
    })) || {}
    if (disposed) return
    const result = job.result
    if (result?.ok && result.logged) {
      if (bind.value) bind.value.phase = 'check'
      const boundId = result.bound?.id || ''
      // 扫成那一趟已经把这一行登录态直接落进读数文件了：界面只等它折进数据、就地换表，
      // 不必再开一趟浏览器核对发布结果（实测那一趟 4-16 秒，而它读的还是同一套刚收下的登录态）。
      const written = result.loginState === 'written'
      if (written) {
        await resyncUntil(() => (!boundId || accounts.some((x) => x.id === boundId)) && loginOf(boundId || a.id)?.state === 'ok')
      } else {
        // 脚本没落上（写文件失败那种）才回退到原来那一趟：核对发布结果前给几秒把 cookie 落定，别抢跑（2026-10-01 实测）
        await new Promise((r) => setTimeout(r, 5000))
      }
      if (disposed) return
      const who = boundId ? await waitForAccount(boundId) : (run ? null : a)
      if (disposed) return
      // 先扫后添加：号是脚本当场长出来的，归组由我们补这一笔（左栏选中了哪个组就进哪个组）
      if (who && run && pendingGroup.value !== DEFAULT_GROUP_ID) await moveToGroup(who.id, pendingGroup.value)
      if (who) { if (!written) await checkOne(who) }
      else failBind(`${a.platform}：账号信息未更新`)
      // 那颗对勾要让人看见，收尾多留一会儿
      await new Promise((r) => setTimeout(r, 900))
    } else if (!result?.ok) {
      failBind(errLine(result?.action || result?.error || job.error, `${a.platform}：授权失败，请重试`))
    } else if (result.outcome === 'closed') {
      failBind(`${a.platform}：登录页被关掉了`)
    } else if (result.outcome === 'cancelled') {
      // 主动取消不报错。
    } else if (result.outcome === 'blocked-by-dialog') {
      failBind(result.reason || `${a.platform}：请在登录窗口完成验证`)
    } else if (result.outcome === 'crashed') {
      failBind(errLine(result.error, `${a.platform}：授权中断，请重试`))
    } else if (['wrong-account', 'identity-unknown', 'already-authorized', 'register-failed'].includes(result.outcome || '')) {
      // 扫是扫进去了，可后台报的是别人家的号（或读不出是谁、这号早就在册）：那套 cookie 没进库。
      // 已有的一行让核对发布结果顺手改判；「授权账号」那一趟还没有行，没什么可改判，把脚本那句话报完就走。
      const why = result.reason || `${a.platform}：这次扫码没存进这台机器`
      if (run) failBind(why)
      else { await checkOne(a, why); failBind(why) }
    } else {
      failBind(`${a.platform}：登录超时 · 登录页面已保留，完成登录后请重试`)
    }
  } catch (e) {
    // 服务端那句「已有同步在跑：发布核对发布结果」是人话，直接摆出来；只有真起不来才说「没弹出来」
    const why = errLine(e, '')
    failBind(/在跑|正在跑/.test(why) ? `${why} · 请等待当前任务完成` : why || '授权窗口打开失败，请重启应用后重试')
  } finally {
    stopQr()
    busy.value = ''
    // 那句原因还摆在弹层上时先不放开：收尾会重建数据并广播，刷一下就把「授权没成」这种话冲没了
    // （2026-10-23 实测：点完取消 2 秒整页重刷，人只看见页面回到列表）
    if (!disposed && !bind.value?.err) {
      bind.value = null
      setHoldAutoRefresh(false)
    }
  }
}

/** 授权这一趟没走成：原因留在弹层里，人点头关闭才收（toast 一闪而过，人正盯着那一屏）；
 *  弹层已经被自己关掉了就改报 toast，别让那句话没人看见 */
function failBind(msg: string) {
  if (disposed) return
  if (bind.value) bind.value.err = msg
  else toast(msg)
}

function closeBind() {
  stopQr()
  bind.value = null
  setHoldAutoRefresh(false)
}

/** 弹层右上角那颗 X：还在等扫码、等手机确认或等填名字就是取消这一趟（顺手把界面收了，不等脚本回话），
 *  已经在收登录态或报错就只是关掉。 */
async function closeOrCancel() {
  const b = bind.value
  if (b && !b.err && (b.phase === 'scan' || b.phase === 'confirm' || b.phase === 'name')) await loginSignal('cancel')
  closeBind()
}

/** 后台没读出名字，人填的那一个：递给脚本去添加，这一屏进确认 */
async function submitName() {
  const name = bindName.value.trim()
  if (!name || bind.value?.phase !== 'name') return
  bind.value.phase = 'check'
  await loginSignal('nickname', name)
}

function retryBind() {
  const b = bind.value
  if (!b) return
  closeBind()
  bindLogin(b.a, b.run)
}

/** 报一句就走 */
function failWith(msg: string) {
  if (!disposed) toast(msg)
}

/** 确认登录态：只查这一个账号，读得到后台读数才算登上。
 *  能直连的三个平台走速检（刚扫完的那套 cookie 立刻问得动，两三秒），
 *  快手与视频号仍要开浏览器读页面。
 *  why 是脚本已经给出的那句报错（如「登录态其实是别人的」）——比状态名有用，优先摆它。 */
async function checkOne(a: Account, why?: string) {
  holdSelfWrite()
  const task = DIRECT_PLATFORMS.has(a.platform) ? 'login-probe' : 'publish-check'
  try {
    const at = await startTask(task, a.key)
    await waitTask(task, at)
    if (disposed) return
    holdSelfWrite()
    toast(why || `${a.platform}：${LOGIN_TEXT[stateOf(a)]}`)
  } catch (e) {
    toast(errLine(e, '检测失败'))
  }
}

/* ==================== 授权账号：一颗加号 → 选平台 → 直接扫码 ====================
 * 平台级的固定信息（后台地址、存草稿脚本、形态说明）住在 config/platforms.json，
 * 账号身份（id / key）由服务端现推：同平台的第二个账号各有各的登录态（本机按号存 cookie，干活时换进浏览器），
 * 不这样后扫码的那个会把前一个顶下线。
 * 五个平台一律先扫码后添加：名字由脚本扫完从后台读（抖音/小红书问接口，公众号/快手/视频号读页面），
 * 真读不到才在扫码弹层里补一个名字框，填完递 nickname 信号给脚本添加。 */
type PlatformTpl = { platform: string; quickLogin: string; hasScript: boolean; publishModes: PublishMode[]; accounts: number }
const catalog = ref<PlatformTpl[]>([])
const showAdd = ref(false)
/** 新号落进哪个组：左栏选中那一组，没选就算默认分组。
 *  五个平台都是先扫后添加，扫完长出来的那一行由这里补一次挪组。 */
const pendingGroup = ref(DEFAULT_GROUP_ID)

/* ==================== 左栏分组 + 平台筛选 ====================
 * 左栏一栏一个分组（蚁小二那张表的叫法）：推送与发布都按组交排，所以「这一批号是谁」先看组。
 * 平台降成右栏的一颗筛选：模板表里有的平台一律列出（还没号的那个筛出来是空态）。
 * 拿不到模板的那一份（远程托管）筛选退化成只列已添加过号的平台。 */
const groupId = ref('')
const plat = ref('')
const railItems = computed(() => accountGroups.map((g) => ({
  id: g.id,
  name: g.name,
  total: accounts.filter((a) => groupIdOf(a) === g.id).length,
})))
const platformOptions = computed(() => {
  const names = catalog.value.map((p) => p.platform)
  for (const a of accounts) if (!names.includes(a.platform)) names.push(a.platform)
  return [{ value: '', label: '全部平台' }, ...names.map((p) => ({ value: p, label: p, logo: p }))]
})
/** 右栏：要处理的号排最前，同紧迫度按清单顺序（sort 稳定，检测中途不跳位） */
const shown = computed(() => {
  const list = accounts.filter((a) => {
    if (groupId.value && groupIdOf(a) !== groupId.value) return false
    if (plat.value && a.platform !== plat.value) return false
    return true
  })
  return list.sort((x, y) => URGENCY[stateOf(x)] - URGENCY[stateOf(y)])
})
/** 空态那句话要说清是哪种空：筛了平台、选了组，还是这台机器一个账号都没有 */
const emptyText = computed(() => {
  if (plat.value && groupId.value) return `${groupName(groupId.value)}里没有${plat.value}的账号`
  if (plat.value) return `${plat.value}还没有账号`
  if (groupId.value) return `${groupName(groupId.value)}还没有账号`
  return '还没有授权账号'
})

/* ---- 建组 / 改名 / 删组：都落 config/account-groups.json，界面不碰那张表 ---- */
const showAddGroup = ref(false)
const groupNameInput = ref('')
const groupNickInput = ref<HTMLInputElement | null>(null)
/** 正在改名的那一行（组 id）：行内换成输入框，回车提交、Esc 还原 */
const renaming = ref('')
const renameValue = ref('')

async function postAccounts(body: Record<string, string>) {
  const r = await (await fetch('/__accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })).json()
  if (!r.ok) throw new Error(r.error || '保存失败')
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
    await postAccounts({ action: 'group-add', name })
    showAddGroup.value = false
  } catch (e) {
    toast(errLine(e, '新建分组失败'))
  }
}

function startRename(g: { id: string; name: string }) {
  renaming.value = g.id
  renameValue.value = g.name
}

/** 改名那一格一进来就全选：接着打字就是换名，不必先手动清空 */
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
    toast(errLine(e, '重命名失败'))
  }
}

/** 删组不删号：组里的号先回默认分组，这一条才从表里去掉（服务端一把做完，不留悬空引用） */
async function removeGroup(g: { id: string; name: string; total: number }) {
  const ok = await confirm({
    title: `删除分组「${g.name}」`,
    message: g.total ? `分组内的 ${g.total} 个账号将移至默认分组，账号不受影响。` : '该分组内没有账号。',
    confirmText: '删除分组',
    cancelText: '取消',
  })
  if (!ok) return
  try {
    await postAccounts({ action: 'group-delete', id: g.id })
    if (groupId.value === g.id) groupId.value = ''
  } catch (e) {
    toast(errLine(e, '删除分组失败'))
  }
}

/** 把一个账号移进某个组（详情弹层里点那一排组名） */
async function moveToGroup(accountId: string, group: string) {
  try {
    await postAccounts({ action: 'set-group', id: accountId, group })
  } catch (e) {
    toast(errLine(e, '移动分组失败'))
  }
}

/** 设账号的默认发布方式（详情弹层里点那一排方式名）：只动 publishMode，号本身和它的登录态都不动。
 *  先乐观换上，点完立刻看到高亮挪过去；服务端拒了（如平台不支持那一档）再退回原值并报原因。 */
async function setPublishMode(a: Account, mode: PublishMode) {
  if (publishModeOf(a) === mode) return
  const prev = a.publishMode
  a.publishMode = mode
  try {
    await postAccounts({ action: 'set-publish-mode', id: a.id, mode })
  } catch (e) {
    a.publishMode = prev
    toast(errLine(e, '设置默认发布方式失败'))
  }
}

/** 详情弹层盯着的那个账号要跟着清单换：服务端写完重建会就地换掉 accounts 里的对象，
 *  弹层若还攥着旧对象，挪组/默认发布方式的高亮就停在点之前那一下。按 id 重新认一次。 */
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
  } catch { /* 静态托管没有本地服务：点了拿不到模板，不给它开 */ }
}

function openAdd() {
  if (!catalog.value.length) { toast('平台列表加载失败，请刷新页面'); return }
  pendingGroup.value = groupId.value || DEFAULT_GROUP_ID
  showAdd.value = true
}

async function pickPlatform(p: PlatformTpl) {
  showAdd.value = false
  // 先扫码后添加：这一行还不存在，脚本扫成了才把它长出来（名字出自平台后台，读不到才问一次）
  await bindLogin({ id: '', platform: p.platform, key: '', nickname: '', quickLogin: p.quickLogin }, { task: 'login-new', arg: p.platform })
}

function closeAddOnEsc(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    showAdd.value = false
    showAddGroup.value = false
  }
}

/** 等这一行长进 accounts：写进文件 → gen:data 重建 → resync 换列表，中间有一小段窗口 */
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

/** 挂起自动刷新期间广播只会被记成待刷，界面不会自己换表：这一趟自己拉。
 *  等的是「脚本刚落的那一行折进数据」，最多 12 秒（重建防抖 1.2 秒 + 拉一次），到点就走、不空等。 */
async function resyncUntil(hit: () => boolean, timeoutMs = 12_000) {
  const t0 = Date.now()
  while (!disposed && !hit() && Date.now() - t0 < timeoutMs) {
    await resync().catch(() => {})
    await new Promise((r) => setTimeout(r, 500))
  }
}

/* ==================== 只重检点名的几个 ====================
 * 登录态是上一趟留下的读数：号在半路退出了登录，页面不会自己知道。
 * 补这件事的是 08:42 那趟排班和右上角那颗「重新检测」，不是进页面——
 * 进页面就自己叫一趟核对发布结果会把浏览器占住几分钟，人紧接着点授权就得等它（2026-11-05 那次「等它跑完再点」）。
 * 判登录态分两条路：小红书/抖音/公众号拿号库里的 cookie 直连问接口（login-probe，两三秒、不占浏览器），
 * 快手与视频号的读数只在页面自己发的请求里，那两行仍要开浏览器核对发布结果（publish-check）。
 * 表与 scripts/login-probe-core.mjs 的 DIRECT_PLATFORMS 同一份，改那边要改这里。 */
const DIRECT_PLATFORMS = new Set(['小红书', '抖音', '公众号'])
/** 这一轮跑到哪条路上了：停止键要把它正在跑的那一趟叫停，不能写死成核对发布结果 */
const checkTask = ref('')

async function runCheck(list: Account[]) {
  const runnable = list.filter((a) => !!a.key)
  if (!runnable.length || rechecking.value || busy.value) return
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
    toast(left ? `检测完成：${left} 个账号需要重新授权` : '检测完成：全部已登录')
  } catch (e) {
    toast(errLine(e, '检测失败'))
  } finally {
    recheckingKeys.value = []
    checkTask.value = ''
  }
}

/** 检测中那颗按钮点下去就是停：开着浏览器的那一轮要好几分钟，人想收手得有个出口。
 *  停了不重开支票——读数还停在上一轮，悬浮那句「几小时前」会继续说清楚它是旧的。 */
async function stopCheck() {
  const r = await stopRunningJob('sync', checkTask.value || 'publish-check')
  if (!r.ok) toast(r.error || '停止检测失败', 'fail')
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <PageHeader title="授权">
      <template #actions>
        <button
          v-if="accounts.length && !isRemote"
          class="btn-ghost shrink-0 !px-2"
          :disabled="!!busy"
          :aria-label="rechecking ? '停止检测' : '重新检测'"
          :title="rechecking ? '停止检测' : '重新检测'"
          @click="rechecking ? stopCheck() : runCheck(needItems.length ? needItems : accounts)"
        >
          <IconSquare v-if="rechecking" :size="15" />
          <IconRefreshCw v-else :size="15" />
        </button>
        <!-- 远程那份没有本机浏览器：码搬不过来，也不该让人空等一张转圈的二维码 -->
        <button
          v-if="!isRemote"
          class="btn-ghost shrink-0 !px-2"
          aria-label="新建分组"
          title="新建分组"
          @click="openAddGroup()"
        >
          <IconFolderPlus :size="15" />
        </button>
        <button
          v-if="!isRemote"
          class="btn-ghost shrink-0 !px-2"
          aria-label="授权账号"
          title="授权账号"
          @click="openAdd()"
        >
          <IconPlus :size="15" />
        </button>
        <ClientOnly v-else what="扫码授权" />
      </template>
    </PageHeader>

    <div class="flex flex-col items-start gap-4 md:flex-row md:gap-8">
      <!-- 左栏（即创菜单列的语言）：一个分组一行，行高 40、圆角 10、图标 18，
           选中只换底色和字重，不画线；靠 sticky 钉在页头下沿，右栏从它底下滚过去。
           窄屏上这一列横过来当筛选条，右栏仍是一列。
           改名与删组是行尾两颗悬浮图标（选中那一行常驻，别的行 hover 才露）。 -->
      <nav class="-mx-2 flex w-[calc(100%+1rem)] shrink-0 gap-1 overflow-x-auto px-2 pb-1 md:mx-0 md:sticky md:top-[var(--page-header-h,0px)] md:w-[216px] md:max-w-none md:flex-col md:overflow-visible md:px-0 md:pb-0">
        <button
          class="flex h-10 shrink-0 w-auto items-center gap-2.5 rounded-[10px] px-3 text-left text-sm transition-colors duration-150 md:w-full"
          :class="!groupId && !plat ? 'is-selected' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
          @click="groupId = ''; plat = ''"
        >
          <IconLayoutGrid :size="18" class="shrink-0" />
          <span class="truncate">全部</span>
          <span class="ml-1 shrink-0 text-[13px] tabular-nums text-ink-3 md:ml-auto">{{ accounts.length }}</span>
        </button>

        <div class="hidden h-3 shrink-0 md:block" />
        <div
          v-for="r in railItems"
          :key="r.id"
          class="group flex h-10 shrink-0 items-center gap-0.5 rounded-[10px] pe-1 transition-colors duration-150 md:w-full"
          :class="groupId === r.id ? 'is-selected' : 'hover:bg-surface-2'"
        >
          <button
            class="flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-3 text-left text-sm"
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
              <span class="ml-1 shrink-0 text-[13px] tabular-nums text-ink-3 md:ml-auto">{{ r.total }}</span>
            </template>
          </button>
          <button
            v-if="renaming !== r.id && !isRemote"
            class="btn-ghost shrink-0 !px-1.5 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
            :class="groupId === r.id && '!opacity-100'"
            :aria-label="`重命名：${r.name}`"
            :title="`重命名：${r.name}`"
            @click="startRename(r)"
          >
            <IconPencil :size="13" class="shrink-0" />
          </button>
          <button
            v-if="renaming !== r.id && !isRemote && r.id !== DEFAULT_GROUP_ID"
            class="btn-ghost shrink-0 !px-1.5 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
            :class="groupId === r.id && '!opacity-100'"
            :aria-label="`删除分组：${r.name}`"
            :title="`删除分组：${r.name}`"
            @click="removeGroup(r)"
          >
            <IconTrash2 :size="13" class="shrink-0" />
          </button>
        </div>
      </nav>

      <div class="min-w-0 flex-1">
        <div v-if="shown.length || plat" class="mb-2 flex items-center justify-end">
          <FilterSelect v-model="plat" placeholder="平台" :options="platformOptions" />
        </div>

        <div v-if="!shown.length" class="flex flex-col items-center gap-3 py-20">
          <p class="text-sm text-ink-2">{{ emptyText }}</p>
          <button v-if="!isRemote" class="btn-ghost !px-2" aria-label="授权账号" title="授权账号" @click="openAdd()">
            <IconPlus :size="15" />
          </button>
          <ClientOnly v-else what="扫码授权" />
        </div>

        <!-- 右栏：一行一号，要处理的排最前。
             正常号不报平安（绿点已经说完这件事了），不正常才多一句红字 -->
        <div v-else class="grid grid-cols-1 gap-2 xl:grid-cols-2">
          <article
            v-for="a in shown"
            :key="a.id"
            class="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 transition-colors duration-200 hover:border-line-strong"
            @click="detail = a"
          >
            <AccountAvatar :src="avatarOf(a)" :platform="a.platform" :size="36" />

            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <!-- 左栏已经按分组排了，是谁家的号靠这颗小 logo 说 -->
                <PlatformLogo :platform="a.platform" :size="13" class="shrink-0" />
                <span class="truncate text-sm leading-5 text-ink">{{ a.nickname || '未获取到昵称' }}</span>
                <IconLoaderCircle v-if="inCheck(a)" :size="13" class="shrink-0 animate-spin text-ink-3" :title="statusTip(a)" />
                <span
                  v-else-if="stateOf(a) !== 'ok'"
                  class="h-1.5 w-1.5 shrink-0 rounded-full"
                  :class="LOGIN_CLS[stateOf(a)]"
                  :title="statusTip(a)"
                />
                <span v-else class="h-1.5 w-1.5 shrink-0 rounded-full status-published" :title="statusTip(a)" />
              </div>
              <p v-if="whyOf(a)" class="mt-0.5 truncate text-aux text-red-600">{{ whyOf(a) }}</p>
            </div>

            <!-- 远程那份：登录态不在这台机器上，扫码只能回客户端做；后台是公网地址，链过去照常能看 -->
            <a
              v-if="isRemote && stateOf(a) === 'ok' && a.backend"
              class="btn-ghost shrink-0 !px-2"
              :href="a.backend"
              target="_blank"
              rel="noopener"
              aria-label="打开后台"
              title="打开后台"
              @click.stop
            >
              <IconExternalLink :size="15" />
            </a>
            <ClientOnly v-else-if="isRemote" what="扫码授权" />
            <button
              v-else
              class="btn-ghost shrink-0 !px-2"
              :disabled="!!busy && busy !== a.id"
              :aria-label="stateOf(a) === 'ok' ? '打开后台' : '去授权'"
              :title="stateOf(a) === 'ok' ? '打开后台' : '去授权'"
              @click.stop="openBackend(a)"
            >
              <IconLoaderCircle v-if="busy === a.id" :size="15" class="animate-spin" />
              <IconExternalLink v-else-if="stateOf(a) === 'ok'" :size="15" />
              <IconQrCode v-else :size="15" />
            </button>
          </article>
        </div>
      </div>
    </div>

    <!-- 授权进行中：这一屏只有实时登录页 + 一颗动作键，别的字都不摆 -->
    <div v-if="bind" v-dialog="`正在绑定 ${bind.nick}`" class="modal modal--center">
      <div class="bind-shell card w-[336px] p-4">
        <div class="flex items-center gap-2.5">
          <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2">
            <PlatformLogo :platform="bind.platform" :size="18" />
          </span>
          <div class="min-w-0 flex-1 truncate text-sm text-ink-2">{{ bind.nick }}</div>
          <button
            class="btn-ghost shrink-0 !px-1.5"
            :aria-label="bind.err || bind.phase === 'check' ? '关闭' : '取消'"
            :title="bind.err || bind.phase === 'check' ? '关闭' : '取消'"
            @click="closeOrCancel"
          >
            <IconX :size="15" />
          </button>
        </div>

        <!-- 没走成：那句原因留在弹层里，等人点头才收（toast 一闪而过，人正盯着那一屏） -->
        <template v-if="bind.err">
          <p class="mt-4 text-sm leading-6 text-red-600">{{ bind.err }}</p>
          <button class="btn btn-primary mt-4 w-full !py-1.5 text-sm" @click="retryBind">重试</button>
        </template>

        <div v-else-if="bind.phase === 'check'" class="mt-4">
          <div class="bind-stage">
            <span class="done-tile"><IconCheck :size="26" /></span>
          </div>
          <div class="mt-3 flex items-center justify-center gap-1.5 text-aux text-ink-3">
            <IconLoaderCircle :size="13" class="shrink-0 animate-spin" />
            正在确认
          </div>
        </div>

        <!-- 扫进去了但后台读不出名字：只补这一个显示名，填完脚本拿去添加 -->
        <div v-else-if="bind.phase === 'name'" class="mt-4">
          <form class="flex items-center gap-2" @submit.prevent="submitName">
            <input
              ref="nameInput"
              v-model="bindName"
              required
              maxlength="24"
              class="input min-w-0 flex-1"
              placeholder="后台没读出名字，填一个显示名"
            />
            <button type="submit" class="btn btn-primary shrink-0 !px-2.5" aria-label="完成" title="完成">
              <IconArrowRight :size="15" />
            </button>
          </form>
        </div>

        <!-- 扫上了：那张码已经扫过、过期了，收起来，换成「去手机上点确认」这一屏 -->
        <div v-else-if="bind.phase === 'confirm'" class="mt-4">
          <div class="bind-stage">
            <span class="done-tile"><IconSmartphone :size="26" /></span>
          </div>
          <div class="mt-3 text-center text-sm text-ink">扫描成功</div>
          <div class="mt-1 flex items-center justify-center gap-1.5 text-aux text-ink-3">
            <IconLoaderCircle :size="13" class="shrink-0 animate-spin" />
            请在手机上点「确认登录」
          </div>
          <div class="mt-3 flex items-center gap-2">
            <button class="btn btn-primary !py-1.5 text-sm" @click="loginSignal('raise')">
              <IconExternalLink :size="15" />
              打开浏览器
            </button>
          </div>
        </div>

        <template v-else>
          <div class="bind-stage mt-4">
            <!-- 先挂载后点亮：load 成功才露图，404 继续铺微光等下一次轮询 -->
            <img v-show="qrReady" :src="qrSrc" :alt="bind.platform" class="relative z-10" @load="qrReady = true" @error="qrReady = false">
            <div v-if="!qrReady" class="bind-skeleton" />
            <IconLoaderCircle v-if="!qrReady" :size="20" class="relative z-10 animate-spin text-ink-3" />
          </div>

          <div v-if="qrReady" class="mt-3 flex items-center justify-center gap-1.5 text-aux text-ink-3">
            <IconLoaderCircle :size="13" class="shrink-0 animate-spin" />
            等待扫码
          </div>
          <p v-else class="mt-3 text-center text-aux text-ink-3">正在打开登录页</p>

          <div class="mt-3 flex items-center gap-2">
            <button v-if="bind.quick" class="btn btn-primary !py-1.5 text-sm" @click="loginSignal('quick')">
              <PlatformLogo platform="微信" :size="15" />
              微信快捷登录
            </button>
            <button v-else class="btn btn-primary !py-1.5 text-sm" @click="loginSignal('raise')">
              <IconExternalLink :size="15" />
              打开浏览器
            </button>
            <button
              v-if="bind.quick"
              class="btn-ghost !px-2"
              aria-label="改用其他微信扫码"
              title="改用其他微信扫码"
              @click="loginSignal('swap')"
            >
              <IconQrCode :size="15" />
            </button>
          </div>
        </template>
      </div>
    </div>

    <!-- 账号详情：一屏只有「哪个账号 + 一个动作」，状态收在那颗点上 -->
    <div v-if="detail" v-dialog="detail.nickname || detail.platform" class="modal modal--center" @click.self="detail = null">
      <div class="bind-shell card w-[336px] p-4">
        <div class="flex items-center gap-2.5">
          <AccountAvatar :src="avatarOf(detail)" :platform="detail.platform" :size="40" />
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm text-ink">{{ detail.nickname || detail.platform }}</div>
            <div class="mt-1 flex items-center gap-1.5 text-aux text-ink-3">
              <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="LOGIN_CLS[stateOf(detail)]" :title="statusTip(detail)" />
              <span v-if="publishedOf(detail)" class="tabular-nums">已发布 {{ publishedOf(detail) }} 条</span>
              <span v-else>{{ detail.platform }}</span>
            </div>
          </div>
          <button class="btn-ghost shrink-0 !px-1.5" aria-label="关闭" title="关闭" @click="detail = null">
            <IconX :size="15" />
          </button>
        </div>

        <button
          v-if="!isRemote"
          class="btn btn-primary mt-4 w-full !py-1.5 text-sm"
          :disabled="!!busy"
          @click="openBackend(detail)"
        >
          <IconLoaderCircle v-if="busy === detail.id" :size="15" class="animate-spin" />
          <IconQrCode v-else-if="stateOf(detail) !== 'ok'" :size="15" />
          <IconExternalLink v-else :size="15" />
          {{ stateOf(detail) === 'ok' ? '打开后台' : '去授权' }}
        </button>
        <ClientOnly v-else what="扫码授权" />

        <!-- 挪组：点哪个组名就进哪个组，号本身和它的登录态都不动 -->
        <div v-if="!isRemote && accountGroups.length > 1" class="mt-3 flex flex-wrap gap-1">
          <button
            v-for="g in accountGroups"
            :key="g.id"
            class="seg !px-2.5 !py-1 text-sm"
            :class="groupIdOf(detail) === g.id && 'is-selected'"
            :aria-label="`移动到「${g.name}」`"
            :title="`移动到「${g.name}」`"
            @click="groupIdOf(detail) !== g.id && moveToGroup(detail.id, g.id)"
          >
            {{ g.name }}
          </button>
        </div>

        <!-- 默认发布方式：推送时默认走哪一档，点哪个就设哪个。平台不支持的那几档置灰（能力表在 config/platforms.json） -->
        <div v-if="!isRemote" class="mt-3">
          <p class="mb-1 text-aux text-ink-3">默认发布方式</p>
          <div class="flex flex-wrap gap-1">
            <button
              v-for="m in PUBLISH_MODES"
              :key="m"
              class="seg !px-2.5 !py-1 text-sm"
              :class="publishModeOf(detail) === m && 'is-selected'"
              :disabled="!publishModesOf(detail.platform).includes(m)"
              :aria-label="`默认${PUBLISH_MODE_LABEL[m]}`"
              :title="publishModesOf(detail.platform).includes(m) ? `默认${PUBLISH_MODE_LABEL[m]}` : `${detail.platform}暂不支持${PUBLISH_MODE_LABEL[m]}`"
              @click="setPublishMode(detail, m)"
            >
              {{ PUBLISH_MODE_LABEL[m] }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 新建分组：一个名字框，回车就建；建完左栏多出这一行 -->
    <div v-if="showAddGroup" v-dialog="'新建分组'" class="modal modal--center" @click.self="showAddGroup = false">
      <div class="bind-shell card w-[300px] p-4">
        <form class="flex items-center gap-2" @submit.prevent="confirmAddGroup">
          <input
            ref="groupNickInput"
            v-model="groupNameInput"
            required
            maxlength="24"
            class="input min-w-0 flex-1"
            placeholder="分组名称"
          />
          <button type="submit" class="btn btn-primary shrink-0 !px-2.5" aria-label="新建分组" title="新建分组">
            <IconArrowRight :size="15" />
          </button>
        </form>
      </div>
    </div>

    <!-- 授权账号：一排平台 logo，点一下就开扫；名字扫完由脚本从后台读 -->
    <div v-if="showAdd" v-dialog="'授权账号'" class="modal modal--center" @click.self="showAdd = false">
      <div class="bind-shell card w-[300px] p-4">
        <div class="flex flex-wrap gap-2">
          <button
            v-for="p in catalog"
            :key="p.platform"
            type="button"
            class="flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-surface transition-colors hover:border-line-strong"
            :aria-label="p.platform"
            :title="p.accounts ? `${p.platform} · 已有 ${p.accounts} 个账号` : p.platform"
            @click="pickPlatform(p)"
          >
            <PlatformLogo :platform="p.platform" :size="22" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 弹层进/出：只给一层极短的位移和淡入，扫码那一屏不能跳 */
.bind-shell {
  animation: bind-in 0.2s cubic-bezier(0.2, 0.9, 0.25, 1) both;
}

@keyframes bind-in {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

/* 实时登录屏那一格：正方形凹槽，图在里面等比缩放，不裁不变形 */
.bind-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  aspect-ratio: 1;
  overflow: hidden;
  border: var(--app-border-w) solid var(--app-line);
  border-radius: var(--app-radius-md);
  background: var(--app-surface-2);
}

.bind-stage img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

/* 还没搬进画面时铺一层微光，人看得出这一格在等东西，而不是一张空框 */
.bind-skeleton {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    100deg,
    transparent 25%,
    color-mix(in oklab, var(--app-ink) 7%, transparent) 50%,
    transparent 75%
  );
  background-size: 220% 100%;
  animation: bind-sweep 1.5s ease-in-out infinite;
}

@keyframes bind-sweep {
  from {
    background-position: 120% 0;
  }
  to {
    background-position: -120% 0;
  }
}

/* 扫完码那一下：一颗对勾弹出来，随后自动收工 */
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
</style>
