/**
 * 积分：发放、过期、消耗与账本的纯逻辑（照 LibTV 那一套机制复刻）。
 *
 * 为什么单开一份（照 auth-core.mjs / api-guard-core.mjs 的路子）：余额算错不会报错，
 * 只会静默变成「该拦的没拦住、不该扣的多扣了」，所以这里一个 http 都不碰，全部收输入吐输出，
 * 端点那层只做搬运。
 *
 * 机制口径（与主流 AI 平台一致）：
 * - 用 AI 能力按场景扣积分，定价在 config/credits.json，界面和扣费读同一份。
 * - 获取途径四种：注册赠送、每日登录赠送、会员每月赠送、购买积分包。
 * - 有效期分两档：赠送类（注册/每日/会员月赠）当月月底清零；购买积分包按 packValidDays 计天。
 * - 消耗顺序：剩余有效期短的先进账——快过期的先花掉，这是用户最认的一条。
 * - 扣费发生在任务成功之后：跑失败了还扣积分，是要被挂到投诉平台的。
 * - 会员本身不直接当钱花：开通/续费的档位决定每月赠多少，权益就是那份月赠。
 *
 * 底账为什么放 ~/.config/media-hub 而不是仓里：和 users.json 同一个理由——
 * 这个仓要出开源数据，谁的余额、谁的流水留在仓内迟早跟着 git 出门。
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CONFIG_FILE = join(ROOT, 'config/credits.json')

const DAY_MS = 24 * 3600 * 1000

export const DEFAULT_CREDIT_CONFIG = {
  signupGrant: 100,
  dailyGrant: 20,
  packValidDays: 180,
  expiringSoonDays: 7,
  ledgerLimit: 300,
  scenes: {
    chat: { label: 'AI 对话', cost: 2 },
    create: { label: '图文创作', cost: 30 },
    video: { label: '视频创作', cost: 50 },
    teardown: { label: '爆款拆解', cost: 5 },
    gate: { label: '选题自检', cost: 2 },
    clone: { label: '一键同款', cost: 8 },
    refine: { label: '优化改稿', cost: 5 },
    review: { label: '复盘预答', cost: 3 },
    vision: { label: '图片理解', cost: 1 },
    image: { label: '图片生成', cost: 4 },
  },
  plans: [
    { id: 'standard', name: '标准版', monthlyPrice: 59, yearlyPrice: 599, monthlyCredits: 2000 },
    { id: 'advanced', name: '高级版', monthlyPrice: 199, yearlyPrice: 1999, monthlyCredits: 8000 },
    { id: 'supreme', name: '至尊版', monthlyPrice: 499, yearlyPrice: 4999, monthlyCredits: 24000 },
  ],
  packs: [
    { id: 'pack-1000', credits: 1000, price: 10 },
    { id: 'pack-3500', credits: 3500, price: 30 },
    { id: 'pack-13000', credits: 13000, price: 100 },
  ],
}

/** 定价与档位都在这份文件里：改价不动代码，界面念的和服务端扣的是同一份。 */
export function readCreditConfig() {
  let file = {}
  try { file = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) } catch { /* 首次没有配置文件，用默认 */ }
  return {
    ...DEFAULT_CREDIT_CONFIG,
    ...file,
    scenes: { ...DEFAULT_CREDIT_CONFIG.scenes, ...(file.scenes || {}) },
    plans: Array.isArray(file.plans) && file.plans.length ? file.plans : DEFAULT_CREDIT_CONFIG.plans,
    packs: Array.isArray(file.packs) && file.packs.length ? file.packs : DEFAULT_CREDIT_CONFIG.packs,
  }
}

/* ==================== 时间口径 ====================
 * 日界与月界都按服务端本地时间算：这是个单机起的小平台，没有跨时区对账需求；
 * 「当月月底清零」的月底指的是自然月最后一个时刻，含到 23:59:59.999。 */
const dayKey = (now) => {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const monthKey = (now) => dayKey(now).slice(0, 7)
export const monthEndMs = (now) => {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999).getTime()
}

/* ==================== 底账读写 ==================== */
function storeDir() {
  return process.env.MEDIA_HUB_STORE_DIR || join(homedir(), '.config/media-hub')
}
const CREDITS_FILE = () => join(storeDir(), 'credits.json')
const ORDERS_FILE = () => join(storeDir(), 'credit-orders.json')

function writeJson(file, obj) {
  mkdirSync(storeDir(), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(obj, null, 1), { mode: 0o600 })
  renameSync(tmp, file)
}

function readJson(file) {
  try {
    const o = JSON.parse(readFileSync(file, 'utf8'))
    return o && typeof o === 'object' ? o : {}
  } catch {
    return {}
  }
}

export function readCredits() {
  return readJson(CREDITS_FILE())
}
export function writeCredits(credits) {
  writeJson(CREDITS_FILE(), credits)
}
export function readOrders() {
  return readJson(ORDERS_FILE())
}
export function writeOrders(orders) {
  writeJson(ORDERS_FILE(), orders)
}

const iso = (ms) => new Date(ms).toISOString()

function account(credits, userId) {
  if (!credits[userId]) credits[userId] = { grants: [], ledger: [], lastDaily: '', member: null }
  const a = credits[userId]
  a.grants = Array.isArray(a.grants) ? a.grants : []
  a.ledger = Array.isArray(a.ledger) ? a.ledger : []
  return a
}

const totalOf = (a) => a.grants.reduce((n, g) => n + Math.max(0, Number(g.remaining) || 0), 0)

/** 记账：新条目插最前，超过 ledgerLimit 的旧账剪掉——这本账是给人翻最近几十条的，不是审计仓 */
function pushLedger(a, row, cfg) {
  a.ledger.unshift({ at: iso(row.at), ...row })
  if (a.ledger.length > (cfg.ledgerLimit || 300)) a.ledger.length = cfg.ledgerLimit || 300
}

/* ==================== 过期清扫 ====================
 * 没有定时器：到期与否在每次读写前就地扫一遍。这个平台大部分时间是静的，
 * 养一个 cron 只为清零一件事，不如让「谁下一次来谁看到的就是清干净的」来得准。 */
export function sweepExpired(a, now, cfg = readCreditConfig()) {
  let lost = 0
  const keep = []
  for (const g of a.grants) {
    const expMs = Number(g.expiresAtMs) || new Date(g.expiresAt).getTime()
    if (expMs <= now) lost += Math.max(0, Number(g.remaining) || 0)
    else keep.push(g)
  }
  a.grants = keep
  if (lost > 0) pushLedger(a, { at: now, kind: 'expire', amount: -lost, reason: '到期清零', balanceAfter: totalOf(a) }, cfg)
  return lost
}

/* ==================== 发放 ==================== */
function addGrant(a, { amount, source, label, issuedAt, expiresAt }, cfg) {
  if (!(amount > 0)) return null
  a.grants.push({
    id: `g_${randomBytes(5).toString('hex')}`,
    amount,
    remaining: amount,
    source,
    label,
    issuedAt: iso(issuedAt),
    expiresAt: iso(expiresAt),
    expiresAtMs: expiresAt,
  })
  pushLedger(a, { at: issuedAt, kind: 'in', amount, reason: label, source, balanceAfter: totalOf(a) }, cfg)
  return a.grants[a.grants.length - 1]
}

/** 注册礼只发一次：账号第一次被碰到（登录、进积分中心）时建账并发放。 */
export function ensureAccount(userId, now = Date.now()) {
  const cfg = readCreditConfig()
  const credits = readCredits()
  const a = account(credits, userId)
  const fresh = !a.createdAt
  if (fresh) {
    a.createdAt = iso(now)
    sweepExpired(a, now, cfg)
    if (cfg.signupGrant > 0) addGrant(a, { amount: cfg.signupGrant, source: 'signup', label: '注册赠送', issuedAt: now, expiresAt: monthEndMs(now) }, cfg)
    writeCredits(credits)
  }
  return { fresh, signupGrant: cfg.signupGrant }
}

/** 每日登录礼：按自然日一条，同一天里重复登录只发一次。当天没领就过期，不滚存。 */
export function dailyLoginGrant(userId, now = Date.now()) {
  ensureAccount(userId, now)
  const cfg = readCreditConfig()
  const credits = readCredits()
  const a = account(credits, userId)
  sweepExpired(a, now, cfg)
  const today = dayKey(now)
  let granted = 0
  if (a.lastDaily !== today && cfg.dailyGrant > 0) {
    addGrant(a, { amount: cfg.dailyGrant, source: 'daily', label: '每日登录赠送', issuedAt: now, expiresAt: monthEndMs(now) }, cfg)
    a.lastDaily = today
    granted = cfg.dailyGrant
    writeCredits(credits)
  } else {
    writeCredits(credits)
  }
  return { granted, balance: totalOf(a) }
}

/** 会员月赠：档位生效期内每个自然月发一次，当月月底清零；续费/升档当月不重复发。 */
export function memberMonthlyGrant(userId, now = Date.now()) {
  const cfg = readCreditConfig()
  const credits = readCredits()
  const a = account(credits, userId)
  const m = a.member
  if (!m || Number(m.expiresAtMs) <= now) return 0
  const plan = cfg.plans.find((p) => p.id === m.planId)
  if (!plan) return 0
  const month = monthKey(now)
  if (m.lastGrantMonth === month) return 0
  sweepExpired(a, now, cfg)
  addGrant(a, { amount: plan.monthlyCredits, source: 'member', label: `${plan.name}会员月赠`, issuedAt: now, expiresAt: monthEndMs(now) }, cfg)
  m.lastGrantMonth = month
  writeCredits(credits)
  return plan.monthlyCredits
}

/* ==================== 查看与扣费 ==================== */
export function peekBalance(userId, now = Date.now()) {
  const credits = readCredits()
  const a = credits[userId]
  if (!a) return 0
  const cfg = readCreditConfig()
  sweepExpired(a, now, cfg)
  return totalOf(a)
}

export function costOf(scene, cfg = readCreditConfig()) {
  const s = cfg.scenes[scene]
  return s || { label: scene, cost: 10 }
}

/** 够不够：只回答能不能开工，真正扣账是任务成功后的 spend。 */
export function canAfford(userId, scene, now = Date.now()) {
  const { cost } = costOf(scene)
  const need = Math.max(0, cost)
  return need === 0 || peekBalance(userId, now) >= need
}

/**
 * 扣一笔：先按「剩余有效期短的先进账」排队，再从队头扣。
 * 余额不足时一个子都不动，回 needed/balance 给界面拼那句「还差多少、去哪充」。
 */
export function spend(userId, scene, now = Date.now()) {
  const cfg = readCreditConfig()
  const { label, cost } = costOf(scene, cfg)
  const credits = readCredits()
  const a = account(credits, userId)
  sweepExpired(a, now, cfg)
  const balance = totalOf(a)
  if (cost > 0 && balance < cost) {
    writeCredits(credits)
    return { ok: false, needed: cost, balance, label }
  }
  // 快过期的先花；同一批里按发的先后，先发的先花
  const expOf = (g) => Number(g.expiresAtMs) || new Date(g.expiresAt).getTime()
  const queue = a.grants
    .filter((g) => (Number(g.remaining) || 0) > 0)
    .sort((x, y) => (expOf(x) - expOf(y)) || String(x.issuedAt).localeCompare(String(y.issuedAt)))
  let left = cost
  for (const g of queue) {
    if (left <= 0) break
    const take = Math.min(Number(g.remaining), left)
    g.remaining -= take
    left -= take
  }
  pushLedger(a, { at: now, kind: 'out', amount: -cost, reason: label, scene, balanceAfter: totalOf(a) }, cfg)
  writeCredits(credits)
  return { ok: true, spent: cost, balance: totalOf(a), label }
}

/* ==================== 会员 ====================
 * 档位只管两件事：有效期（月/年）和每月赠多少。到期不自动续费——那是接了支付渠道之后的事。 */
export function memberStatus(userId, now = Date.now()) {
  const cfg = readCreditConfig()
  const credits = readCredits()
  const a = credits[userId]
  const m = a?.member
  if (!m) return null
  const plan = cfg.plans.find((p) => p.id === m.planId)
  const active = Number(m.expiresAtMs) > now
  return {
    planId: m.planId,
    planName: plan?.name || m.planId,
    cycle: m.cycle,
    monthlyCredits: plan?.monthlyCredits || 0,
    startedAt: m.startedAt,
    expiresAt: m.expiresAt,
    active,
  }
}

/** 确认收款后落地档位：新开通从头算有效期；续费在同档上往后加。当月月赠当场发，下个月起按自然月发。 */
export function activatePlan(userId, planId, cycle, now = Date.now()) {
  const cfg = readCreditConfig()
  const plan = cfg.plans.find((p) => p.id === planId)
  if (!plan) return { ok: false, error: '没有这个会员档位' }
  const credits = readCredits()
  const a = account(credits, userId)
  sweepExpired(a, now, cfg)
  const spanMs = cycle === 'yearly' ? 366 * DAY_MS : 31 * DAY_MS
  const prev = a.member && Number(a.member.expiresAtMs) > now && a.member.planId === planId ? Number(a.member.expiresAtMs) : now
  const expiresAtMs = prev + spanMs
  a.member = {
    planId,
    cycle,
    startedAt: iso(now),
    expiresAt: iso(expiresAtMs),
    expiresAtMs,
    lastGrantMonth: monthKey(now),
  }
  addGrant(a, { amount: plan.monthlyCredits, source: 'member', label: `${plan.name}会员月赠`, issuedAt: now, expiresAt: monthEndMs(now) }, cfg)
  writeCredits(credits)
  return { ok: true, member: memberStatus(userId, now) }
}

/** 充值包到账：这档积分按 packValidDays 计天，不跟着自然月清零。 */
export function grantPack(userId, packId, now = Date.now()) {
  const cfg = readCreditConfig()
  const pack = cfg.packs.find((p) => p.id === packId)
  if (!pack) return { ok: false, error: '没有这个积分包' }
  const credits = readCredits()
  const a = account(credits, userId)
  sweepExpired(a, now, cfg)
  addGrant(a, { amount: pack.credits, source: 'pack', label: `购买积分 ${pack.credits}`, issuedAt: now, expiresAt: now + cfg.packValidDays * DAY_MS }, cfg)
  writeCredits(credits)
  return { ok: true, granted: pack.credits, balance: totalOf(a) }
}

/* ==================== 积分中心那份视图 ==================== */
/** 价目这份是公开的：没登录、本机模式也要看得见会员多少钱、哪个动作扣几分 */
export function creditCatalog() {
  const cfg = readCreditConfig()
  return {
    signupGrant: cfg.signupGrant,
    dailyGrant: cfg.dailyGrant,
    packValidDays: cfg.packValidDays,
    scenes: cfg.scenes,
    plans: cfg.plans,
    packs: cfg.packs,
  }
}

/** 没有账号时的那一屏：只有价目，账目位置留空——形状跟登录那份一致，界面不用分两套读法 */
export function creditCatalogView() {
  return {
    ok: true, account: false, balance: null, expiringSoon: 0,
    expiringSoonDays: readCreditConfig().expiringSoonDays,
    buckets: [], member: null, ledger: [], config: creditCatalog(), orders: [],
  }
}

export function creditView(userId, now = Date.now()) {
  const cfg = readCreditConfig()
  dailyLoginGrant(userId, now)
  memberMonthlyGrant(userId, now)
  const credits = readCredits()
  const a = account(credits, userId)
  sweepExpired(a, now, cfg)
  const soonMs = now + cfg.expiringSoonDays * DAY_MS
  const buckets = a.grants
    .filter((g) => (Number(g.remaining) || 0) > 0)
    .map((g) => ({ remaining: g.remaining, source: g.source, label: g.label, expiresAt: g.expiresAt }))
    .sort((x, y) => String(x.expiresAt).localeCompare(String(y.expiresAt)))
  return {
    ok: true,
    account: true,
    balance: totalOf(a),
    expiringSoon: buckets.filter((b) => new Date(b.expiresAt).getTime() <= soonMs).reduce((n, b) => n + b.remaining, 0),
    expiringSoonDays: cfg.expiringSoonDays,
    buckets,
    member: memberStatus(userId, now),
    ledger: a.ledger.slice(0, 50),
    config: creditCatalog(),
    orders: Object.values(readOrders())
      .filter((o) => o.userId === userId)
      .sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)))
      .slice(0, 20),
  }
}

/* ==================== 订单 ====================
 * 支付渠道还没接之前，这里管的是「单」而不是「钱」：界面下单落一条待支付，
 * 平台主在后台确认收款（或在服务器上核账）后成交并发积分。钱走哪条路不影响这本账的形状。 */
export function createOrder(userId, { kind, refId, cycle }, now = Date.now()) {
  const cfg = readCreditConfig()
  if (kind === 'plan') {
    const plan = cfg.plans.find((p) => p.id === refId)
    if (!plan) return { ok: false, error: '没有这个会员档位' }
    const c = cycle === 'yearly' ? 'yearly' : 'monthly'
    const order = {
      id: `co_${randomBytes(5).toString('hex')}`,
      userId,
      kind: 'plan',
      refId: plan.id,
      label: `${plan.name}会员 · ${c === 'yearly' ? '年付' : '月付'}`,
      price: c === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice,
      credits: plan.monthlyCredits,
      cycle: c,
      status: 'pending',
      createdAt: iso(now),
    }
    const orders = readOrders()
    orders[order.id] = order
    writeOrders(orders)
    return { ok: true, order }
  }
  if (kind === 'pack') {
    const pack = cfg.packs.find((p) => p.id === refId)
    if (!pack) return { ok: false, error: '没有这个积分包' }
    const order = {
      id: `co_${randomBytes(5).toString('hex')}`,
      userId,
      kind: 'pack',
      refId: pack.id,
      label: `${pack.credits} 积分`,
      price: pack.price,
      credits: pack.credits,
      status: 'pending',
      createdAt: iso(now),
    }
    const orders = readOrders()
    orders[order.id] = order
    writeOrders(orders)
    return { ok: true, order }
  }
  return { ok: false, error: '未知的购买类型' }
}

export function listOrders(now = Date.now()) {
  const cfg = readCreditConfig()
  const users = readJson(join(storeDir(), 'users.json'))
  return Object.values(readOrders())
    .map((o) => ({
      ...o,
      userEmail: users[o.userId]?.email || '',
      userName: users[o.userId]?.name || '',
    }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 200)
}

/** 确认收款 = 成交：会员单落档位发月赠，积分单直接发货。只认待支付的那批，防止重复点。 */
export function confirmOrder(orderId, now = Date.now()) {
  const orders = readOrders()
  const o = orders[String(orderId || '')]
  if (!o) return { ok: false, error: '没有这张订单' }
  if (o.status !== 'pending') return { ok: false, error: '这张订单已经处理过了' }
  const r = o.kind === 'plan'
    ? activatePlan(o.userId, o.refId, o.cycle, now)
    : grantPack(o.userId, o.refId, now)
  if (!r.ok) return r
  o.status = 'paid'
  o.paidAt = iso(now)
  orders[o.id] = o
  writeOrders(orders)
  return { ok: true, order: o }
}

export function cancelOrder(orderId) {
  const orders = readOrders()
  const o = orders[String(orderId || '')]
  if (!o) return { ok: false, error: '没有这张订单' }
  if (o.status !== 'pending') return { ok: false, error: '这张订单已经处理过了' }
  o.status = 'cancelled'
  o.cancelledAt = iso(Date.now())
  orders[o.id] = o
  writeOrders(orders)
  return { ok: true, order: o }
}
