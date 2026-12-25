
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { findById as findUserById } from './auth-core.mjs'
import { pgConfigured, storeDir } from './data-root.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CONFIG_FILE = join(ROOT, 'config/credits.json')

const DAY_MS = 24 * 3600 * 1000

const LIFETIME_SPAN_MS = 100 * 366 * DAY_MS


export const PAY_TEST_PLAN = {
  id: 'pay-test',
  name: '支付验证',
  price: 0.01,
  days: 1,
  monthlyCredits: 100,
}


export function isPayTester(email, env = process.env, userId = '') {
  const emailRaw = env.WORKBENCH_PAY_TEST_EMAILS || env.OWNER_EMAIL || env.WORKBENCH_ALLOW_EMAILS || ''
  const emailList = String(emailRaw).split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (email && emailList.includes(String(email).trim().toLowerCase())) return true
  const userRaw = env.WORKBENCH_PAY_TEST_USERS || ''
  const userList = String(userRaw).split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (userId && (userList.includes(String(userId).trim().toLowerCase()) || emailList.includes(String(userId).trim().toLowerCase()))) {
    return true
  }
  return false
}

export const DEFAULT_CREDIT_CONFIG = {
  signupGrant: 0,
  dailyGrant: 0,
  trialDays: 14,
  showPacks: false,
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
  foundingMember: {
    planId: 'pro',
    lifetimePrice: 699,
    limit: 30,
    blurb: '一次买断永久使用 · 享与 Pro 相同标准权益 · 累计限量 30 份 · 售完即止',
  },
  plans: [
    { id: 'pro', name: 'Pro', monthlyPrice: 39, yearlyPrice: 299, monthlyCredits: 0 },
  ],
  packs: [],
}

export function readCreditConfig() {
  let file = {}
  try { file = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) } catch {  }
  return {
    ...DEFAULT_CREDIT_CONFIG,
    ...file,
    scenes: { ...DEFAULT_CREDIT_CONFIG.scenes, ...(file.scenes || {}) },
    plans: Array.isArray(file.plans) && file.plans.length ? file.plans : DEFAULT_CREDIT_CONFIG.plans,
    packs: Array.isArray(file.packs) && file.packs.length ? file.packs : DEFAULT_CREDIT_CONFIG.packs,
    foundingMember: {
      ...DEFAULT_CREDIT_CONFIG.foundingMember,
      ...(file.foundingMember && typeof file.foundingMember === 'object' ? file.foundingMember : {}),
    },
    showPacks: file.showPacks === true,
    trialDays: Number.isFinite(Number(file.trialDays)) ? Number(file.trialDays) : DEFAULT_CREDIT_CONFIG.trialDays,
  }
}

const dayKey = (now) => {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const monthKey = (now) => dayKey(now).slice(0, 7)
export const monthEndMs = (now) => {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999).getTime()
}

const CREDITS_FILE = () => join(storeDir(), 'credits.json')
const ORDERS_FILE = () => join(storeDir(), 'credit-orders.json')
const CREDITS_PG_NAME = 'credits'
const ORDERS_PG_NAME = 'credit-orders'

let memCredits = null
let memOrders = null
let pgWriteChain = Promise.resolve()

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

function fileMtimeMs(file) {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

function enqueuePgSave(name, body) {
  if (!pgConfigured()) return
  pgWriteChain = pgWriteChain
    .then(async () => {
      const { pgSaveControlJson } = await import('./credits-pg.mjs')
      await pgSaveControlJson(name, body)
    })
    .catch((e) => {
      console.error(`[credits-pg] 回写 ${name} 失败：`, e?.message || e)
    })
}


export async function hydrateCreditsFromPg() {
  if (!pgConfigured()) return { ok: true, skipped: true }
  const { migratePg } = await import('./pg-core.mjs')
  const { pgLoadControlJson, pgSaveControlJson } = await import('./credits-pg.mjs')
  await migratePg()

  const pick = async (name, file, empty) => {
    const fromFile = readJson(file)
    const fileKeys = Object.keys(fromFile).length
    const fileMt = fileMtimeMs(file)
    const { body, updatedAt } = await pgLoadControlJson(name)
    const fromPg = body && typeof body === 'object' ? body : empty
    const pgKeys = Object.keys(fromPg).length
    const pgMt = updatedAt ? new Date(updatedAt).getTime() : 0
    
    let chosen = empty
    if (pgKeys && fileKeys) chosen = pgMt >= fileMt ? fromPg : fromFile
    else if (pgKeys) chosen = fromPg
    else if (fileKeys) chosen = fromFile
    writeJson(file, chosen)
    if (pgKeys === 0 && fileKeys > 0) await pgSaveControlJson(name, chosen)
    return chosen
  }

  memCredits = await pick(CREDITS_PG_NAME, CREDITS_FILE(), {})
  memOrders = await pick(ORDERS_PG_NAME, ORDERS_FILE(), {})
  return {
    ok: true,
    credits: Object.keys(memCredits).length,
    orders: Object.keys(memOrders).length,
  }
}

export async function flushCreditsPg() {
  await pgWriteChain
}

export function readCredits() {
  if (pgConfigured() && memCredits) return memCredits
  return readJson(CREDITS_FILE())
}
export function writeCredits(credits) {
  if (pgConfigured()) memCredits = credits
  writeJson(CREDITS_FILE(), credits)
  enqueuePgSave(CREDITS_PG_NAME, credits)
}
export function readOrders() {
  if (pgConfigured() && memOrders) return memOrders
  return readJson(ORDERS_FILE())
}
export function writeOrders(orders) {
  if (pgConfigured()) memOrders = orders
  writeJson(ORDERS_FILE(), orders)
  enqueuePgSave(ORDERS_PG_NAME, orders)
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

function pushLedger(a, row, cfg) {
  a.ledger.unshift({ at: iso(row.at), ...row })
  if (a.ledger.length > (cfg.ledgerLimit || 300)) a.ledger.length = cfg.ledgerLimit || 300
}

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


export function ensureAccount(userId, now = Date.now()) {
  const cfg = readCreditConfig()
  const credits = readCredits()
  const a = account(credits, userId)
  const fresh = !a.createdAt
  if (fresh) {
    a.createdAt = iso(now)
    const trialMs = Math.max(0, Number(cfg.trialDays) || 0) * DAY_MS
    a.trialEndsAtMs = now + trialMs
    a.trialEndsAt = iso(a.trialEndsAtMs)
    sweepExpired(a, now, cfg)
    if (cfg.signupGrant > 0) addGrant(a, { amount: cfg.signupGrant, source: 'signup', label: '注册赠送', issuedAt: now, expiresAt: monthEndMs(now) }, cfg)
    writeCredits(credits)
  } else if (a.trialEndsAtMs == null && a.createdAt) {
    
    const created = new Date(a.createdAt).getTime() || now
    const trialMs = Math.max(0, Number(cfg.trialDays) || 0) * DAY_MS
    a.trialEndsAtMs = created + trialMs
    a.trialEndsAt = iso(a.trialEndsAtMs)
    writeCredits(credits)
  }
  return { fresh, signupGrant: cfg.signupGrant }
}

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

export function canAfford(userId, scene, now = Date.now()) {
  const { cost } = costOf(scene)
  const need = Math.max(0, cost)
  return need === 0 || peekBalance(userId, now) >= need
}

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



export function trialStatus(userId, now = Date.now()) {
  ensureAccount(userId, now)
  const credits = readCredits()
  const a = credits[userId]
  const ends = Number(a?.trialEndsAtMs) || 0
  const active = ends > now
  return {
    active,
    endsAt: a?.trialEndsAt || (ends ? iso(ends) : null),
    endsAtMs: ends || null,
  }
}


export function hasPlatformAccess(userId, now = Date.now()) {
  const m = memberStatus(userId, now)
  if (m?.active) return { ok: true, via: m.cycle === 'lifetime' ? 'lifetime' : 'member', member: m, trial: trialStatus(userId, now) }
  const trial = trialStatus(userId, now)
  if (trial.active) return { ok: true, via: 'trial', member: m, trial }
  return { ok: false, via: 'none', member: m, trial }
}

export function memberStatus(userId, now = Date.now()) {
  const cfg = readCreditConfig()
  const credits = readCredits()
  const a = credits[userId]
  const m = a?.member
  if (!m) return null
  const plan = resolvePlan(m.planId) || cfg.plans.find((p) => p.id === m.planId)
  const active = Number(m.expiresAtMs) > now
  const lifetime = m.cycle === 'lifetime'
  const planName = lifetime ? 'Loop Pro 永久版' : m.cycle === 'test' ? PAY_TEST_PLAN.name : (plan?.name || m.planId)
  return {
    planId: m.planId,
    planName,
    cycle: m.cycle,
    monthlyCredits: plan?.monthlyCredits || 0,
    startedAt: m.startedAt,
    expiresAt: m.expiresAt,
    active,
    lifetime,
  }
}

function cycleSpanMs(cycle) {
  if (cycle === 'lifetime') return LIFETIME_SPAN_MS
  if (cycle === 'yearly') return 366 * DAY_MS
  if (cycle === 'test') return PAY_TEST_PLAN.days * DAY_MS
  return 31 * DAY_MS
}

function resolvePlan(planId) {
  if (planId === PAY_TEST_PLAN.id) return { ...PAY_TEST_PLAN, monthlyCredits: PAY_TEST_PLAN.monthlyCredits }
  return readCreditConfig().plans.find((p) => p.id === planId) || null
}


export function activatePlan(userId, planId, cycle, now = Date.now()) {
  const cfg = readCreditConfig()
  const plan = resolvePlan(planId)
  if (!plan) return { ok: false, error: '没有这个会员档位' }
  const c = cycle === 'lifetime' ? 'lifetime' : cycle === 'yearly' ? 'yearly' : cycle === 'test' ? 'test' : 'monthly'
  if (c === 'lifetime') {
    const fm = cfg.foundingMember
    if (!fm || fm.planId !== planId) return { ok: false, error: 'Loop Pro 永久版只挂在指定档位' }
  }
  if (c === 'test' && planId !== PAY_TEST_PLAN.id) return { ok: false, error: '没有这个验证单' }
  const credits = readCredits()
  const a = account(credits, userId)
  sweepExpired(a, now, cfg)
  const spanMs = cycleSpanMs(c)
  const prev = a.member && Number(a.member.expiresAtMs) > now && a.member.planId === planId && a.member.cycle === c
    ? Number(a.member.expiresAtMs)
    : now
  const expiresAtMs = c === 'lifetime' ? Math.max(prev, now) + spanMs : prev + spanMs
  a.member = {
    planId,
    cycle: c,
    startedAt: iso(now),
    expiresAt: iso(expiresAtMs),
    expiresAtMs,
    lastGrantMonth: monthKey(now),
  }
  const label = c === 'lifetime' ? 'Loop Pro 永久版' : c === 'test' ? PAY_TEST_PLAN.name : plan.name
  addGrant(a, { amount: plan.monthlyCredits, source: 'member', label: `${label}会员月赠`, issuedAt: now, expiresAt: monthEndMs(now) }, cfg)
  writeCredits(credits)
  return { ok: true, member: memberStatus(userId, now) }
}


export async function grantProDays(userId, days, { cycle = 'invite', label = '赠送' } = {}, now = Date.now()) {
  const n = Math.floor(Number(days))
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'invalid_days' }
  const cfg = readCreditConfig()
  const credits = readCredits()
  const a = account(credits, userId)
  sweepExpired(a, now, cfg)
  const spanMs = n * DAY_MS
  const m = a.member
  const active = m && Number(m.expiresAtMs) > now
  const base = active ? Number(m.expiresAtMs) : now
  a.member = {
    planId: active ? m.planId : 'pro',
    cycle: active ? m.cycle : cycle,
    startedAt: active ? m.startedAt : iso(now),
    expiresAt: iso(base + spanMs),
    expiresAtMs: base + spanMs,
    lastGrantMonth: monthKey(now),
    grantLabel: label,
  }
  pushLedger(a, { at: now, kind: 'in', amount: 0, reason: `${label} +${n} 天 Pro`, source: 'member', balanceAfter: totalOf(a) }, cfg)
  writeCredits(credits)
  await flushCreditsPg()
  return { ok: true, member: memberStatus(userId, now), days: n }
}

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


export function adminGrantCredits(userId, amount, label = '运营补发', now = Date.now()) {
  const n = Math.floor(Number(amount))
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) {
    return { ok: false, error: 'invalid_amount' }
  }
  if (!findUserById(userId)) return { ok: false, error: 'user_not_found' }
  const cfg = readCreditConfig()
  const credits = readCredits()
  const a = account(credits, userId)
  sweepExpired(a, now, cfg)
  const days = Math.max(1, Number(cfg.packValidDays) || 180)
  addGrant(a, {
    amount: n,
    source: 'admin',
    label: String(label || '运营补发').slice(0, 40),
    issuedAt: now,
    expiresAt: now + days * DAY_MS,
  }, cfg)
  writeCredits(credits)
  return { ok: true, granted: n, balance: totalOf(a) }
}


export function revokeMember(userId, now = Date.now()) {
  if (!findUserById(userId)) return { ok: false, error: 'user_not_found' }
  const credits = readCredits()
  const a = account(credits, userId)
  if (!a.member) return { ok: false, error: 'not_member' }
  a.member = null
  writeCredits(credits)
  return { ok: true, member: null, at: iso(now) }
}



export function foundingSoldCount(cfg = readCreditConfig()) {
  const planId = cfg.foundingMember?.planId
  if (!planId) return 0
  return Object.values(readOrders()).filter(
    (o) => o.status === 'paid' && o.kind === 'plan' && o.cycle === 'lifetime' && o.refId === planId,
  ).length
}

export function foundingOffer(cfg = readCreditConfig()) {
  const fm = cfg.foundingMember
  if (!fm?.planId) return null
  const plan = cfg.plans.find((p) => p.id === fm.planId)
  if (!plan) return null
  const sold = foundingSoldCount(cfg)
  const limit = Math.max(0, Number(fm.limit) || 0)
  const remaining = Math.max(0, limit - sold)
  return {
    planId: fm.planId,
    planName: plan.name,
    lifetimePrice: Number(fm.lifetimePrice) || 0,
    limit,
    sold,
    remaining,
    open: remaining > 0,
    blurb: fm.blurb || '终身买断 · 后续不再开放',
    monthlyCredits: plan.monthlyCredits,
  }
}

export function creditCatalog() {
  const cfg = readCreditConfig()
  return {
    signupGrant: cfg.signupGrant,
    dailyGrant: cfg.dailyGrant,
    trialDays: cfg.trialDays,
    packValidDays: cfg.packValidDays,
    showPacks: cfg.showPacks === true,
    scenes: cfg.scenes,
    plans: cfg.plans,
    packs: cfg.showPacks === true ? cfg.packs : [],
    founding: foundingOffer(cfg),
  }
}

export function creditCatalogView() {
  return {
    ok: true, account: false, balance: null, expiringSoon: 0,
    expiringSoonDays: readCreditConfig().expiringSoonDays,
    buckets: [], member: null, trial: null, access: null, payTest: null, ledger: [], config: creditCatalog(), orders: [],
  }
}

function userEmailOf(userId) {
  try {
    return findUserById(userId)?.email || ''
  } catch {
    return ''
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
  const access = hasPlatformAccess(userId, now)
  const email = userEmailOf(userId)
  return {
    ok: true,
    account: true,
    balance: totalOf(a),
    expiringSoon: buckets.filter((b) => new Date(b.expiresAt).getTime() <= soonMs).reduce((n, b) => n + b.remaining, 0),
    expiringSoonDays: cfg.expiringSoonDays,
    buckets,
    member: memberStatus(userId, now),
    trial: access.trial,
    access: { ok: access.ok, via: access.via },
    
    payTest: isPayTester(email, process.env, userId) ? { id: PAY_TEST_PLAN.id, name: PAY_TEST_PLAN.name, price: PAY_TEST_PLAN.price, days: PAY_TEST_PLAN.days } : null,
    ledger: a.ledger.slice(0, 50),
    config: creditCatalog(),
    orders: Object.values(readOrders())
      .filter((o) => o.userId === userId)
      .sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)))
      .slice(0, 20),
  }
}



function cycleLabel(c) {
  if (c === 'lifetime') return 'Loop Pro 永久版'
  if (c === 'yearly') return '年卡'
  return '月卡'
}

export async function createOrder(userId, { kind, refId, cycle, source }, now = Date.now()) {
  const cfg = readCreditConfig()
  if (kind === 'test') {
    const email = userEmailOf(userId)
    if (!isPayTester(email, process.env, userId)) return { ok: false, error: '没有这个会员档位' }
    const order = {
      id: `co_${randomBytes(5).toString('hex')}`,
      userId,
      kind: 'plan',
      refId: PAY_TEST_PLAN.id,
      label: PAY_TEST_PLAN.name,
      price: PAY_TEST_PLAN.price,
      credits: PAY_TEST_PLAN.monthlyCredits,
      cycle: 'test',
      status: 'pending',
      createdAt: iso(now),
    }
    const orders = readOrders()
    orders[order.id] = order
    writeOrders(orders)
    await flushCreditsPg()
    return { ok: true, order }
  }
  if (kind === 'plan') {
    const plan = cfg.plans.find((p) => p.id === refId)
    if (!plan) return { ok: false, error: '没有这个会员档位' }
    const c = cycle === 'lifetime' ? 'lifetime' : cycle === 'yearly' ? 'yearly' : 'monthly'
    if (c === 'lifetime') {
      const offer = foundingOffer(cfg)
      if (!offer || offer.planId !== plan.id) return { ok: false, error: 'Loop Pro 永久版只挂在指定档位' }
      if (!offer.open) return { ok: false, error: 'Loop Pro 永久版已售罄，后续不再开放' }
    }
    const price = c === 'lifetime'
      ? Number(cfg.foundingMember.lifetimePrice)
      : c === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice
    const order = {
      id: `co_${randomBytes(5).toString('hex')}`,
      userId,
      kind: 'plan',
      refId: plan.id,
      label: c === 'lifetime' ? 'Loop Pro 永久版' : `${plan.name} · ${cycleLabel(c)}`,
      price,
      credits: plan.monthlyCredits,
      cycle: c,
      status: 'pending',
      createdAt: iso(now),
    }
    if (typeof source === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(source)) {
      order.source = source
    }
    const orders = readOrders()
    orders[order.id] = order
    writeOrders(orders)
    await flushCreditsPg()
    return { ok: true, order }
  }
  if (kind === 'pack') {
    if (cfg.showPacks !== true) return { ok: false, error: '积分包暂不开放' }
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
    await flushCreditsPg()
    return { ok: true, order }
  }
  return { ok: false, error: '未知的购买类型' }
}

export function listOrders(now = Date.now()) {
  return Object.values(readOrders())
    .map((o) => {
      const u = findUserById(o.userId)
      return {
        ...o,
        userEmail: u?.email || '',
        userName: u?.name || '',
      }
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 200)
}

export async function confirmOrder(orderId, now = Date.now(), extra = {}) {
  const orders = readOrders()
  const o = orders[String(orderId || '')]
  if (!o) return { ok: false, error: '没有这张订单' }
  if (o.status !== 'pending') return { ok: false, error: '这张订单已经处理过了' }
  if (o.kind === 'plan' && o.cycle === 'lifetime') {
    const offer = foundingOffer()
    if (!offer?.open) return { ok: false, error: 'Loop Pro 永久版已售罄，后续不再开放' }
  }
  const r = o.kind === 'plan'
    ? activatePlan(o.userId, o.refId, o.cycle, now)
    : grantPack(o.userId, o.refId, now)
  if (!r.ok) return r
  o.status = 'paid'
  o.paidAt = iso(now)
  if (extra.transactionId) o.transactionId = String(extra.transactionId)
  if (extra.payChannel) o.payChannel = String(extra.payChannel)
  orders[o.id] = o
  writeOrders(orders)
  await flushCreditsPg()
  return { ok: true, order: o }
}

export async function cancelOrder(orderId) {
  const orders = readOrders()
  const o = orders[String(orderId || '')]
  if (!o) return { ok: false, error: '没有这张订单' }
  if (o.status !== 'pending') return { ok: false, error: '这张订单已经处理过了' }
  o.status = 'cancelled'
  o.cancelledAt = iso(Date.now())
  orders[o.id] = o
  writeOrders(orders)
  await flushCreditsPg()
  return { ok: true, order: o }
}

export function findOrder(orderId) {
  return readOrders()[String(orderId || '')] || null
}
