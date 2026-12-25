import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'


const dir = mkdtempSync(join(tmpdir(), 'mh-credits-test-'))
process.env.MEDIA_HUB_STORE_DIR = dir
const { writeUsers } = await import('./auth-core.mjs')
const C = await import('./credits-core.mjs')

const DAY = 24 * 3600 * 1000

const NOW = new Date(2026, 10, 15, 12, 0, 0).getTime()
const uid = () => `u_${Math.random().toString(36).slice(2, 8)}`


function seedGrant(u, amount, { source = 'pack', expiresAtMs = NOW + 100 * DAY } = {}) {
  const all = C.readCredits()
  const a = all[u] || (all[u] = { grants: [], ledger: [] })
  a.grants.push({
    id: `g_${Math.random().toString(36).slice(2, 8)}`,
    amount, remaining: amount, source, label: '测试入账',
    issuedAt: new Date(NOW).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(), expiresAtMs,
  })
  C.writeCredits(all)
}

test('建账只建一次：重复 ensureAccount 幂等', () => {
  const u = uid()
  const first = C.ensureAccount(u, NOW)
  assert.equal(first.fresh, true)
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant)
  const again = C.ensureAccount(u, NOW)
  assert.equal(again.fresh, false)
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant)
})

test('v2 没有注册与每日赠送：两笔都是 0', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  assert.equal(C.DEFAULT_CREDIT_CONFIG.signupGrant, 0)
  assert.equal(C.DEFAULT_CREDIT_CONFIG.dailyGrant, 0)
  assert.equal(C.dailyLoginGrant(u, NOW).granted, 0)
  assert.equal(C.dailyLoginGrant(u, NOW + DAY).granted, 0)
})

test('消耗顺序：剩余有效期短的先花', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  seedGrant(u, 1000)
  const all = C.readCredits()
  all[u].grants.push({
    id: 'g_early', amount: 1, remaining: 1, source: 'signup', label: '测试礼',
    issuedAt: new Date(NOW).toISOString(),
    expiresAt: new Date(NOW + DAY).toISOString(), expiresAtMs: NOW + DAY,
  })
  C.writeCredits(all)
  const r = C.spend(u, 'image', NOW + 2 * DAY) 
  assert.equal(r.ok, true)
  const after = C.readCredits()[u]
  assert.equal(after.grants.find((g) => g.source === 'pack').remaining, 1000 - 4)
  
  const u2 = uid()
  C.ensureAccount(u2, NOW)
  seedGrant(u2, 1000)
  const all2 = C.readCredits()
  all2[u2].grants.push({
    id: 'g_early2', amount: 100, remaining: 100, source: 'signup', label: '测试礼',
    issuedAt: new Date(NOW).toISOString(),
    expiresAt: new Date(NOW + DAY).toISOString(), expiresAtMs: NOW + DAY,
  })
  all2[u2].grants.find((g) => g.source === 'pack').expiresAtMs = NOW + 100 * DAY
  C.writeCredits(all2)
  C.spend(u2, 'vision', NOW) 
  const after2 = C.readCredits()[u2].grants
  assert.equal(after2.find((g) => g.id === 'g_early2').remaining, 99)
  assert.equal(after2.find((g) => g.source === 'pack').remaining, 1000)
})

test('到期清零：过期批次不再计入余额，记录里留一条「到期清零」', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  seedGrant(u, 100, { expiresAtMs: NOW + DAY })
  C.spend(u, 'image', NOW + 31 * DAY)
  assert.equal(C.peekBalance(u, NOW + 31 * DAY), 0)
  const led = C.readCredits()[u].ledger
  assert.ok(led.some((l) => l.kind === 'expire' && l.reason === '到期清零'))
})

test('余额不足：一分都不扣，回所需与现有', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  seedGrant(u, 100)
  assert.equal(C.spend(u, 'video', NOW).ok, true)
  assert.equal(C.spend(u, 'video', NOW).ok, true)
  const r3 = C.spend(u, 'video', NOW)
  assert.equal(r3.ok, false)
  assert.equal(r3.needed, C.DEFAULT_CREDIT_CONFIG.scenes.video.cost)
  assert.equal(r3.balance, 0)
  assert.equal(C.peekBalance(u, NOW), 0)
})

test('canAfford 只判够不够，不动账', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  seedGrant(u, 5)
  assert.equal(C.canAfford(u, 'vision', NOW), true)
  assert.equal(C.canAfford(u, 'video', NOW), false)
  assert.equal(C.canAfford(u, 'nonexistent-scene', NOW), false) 
  assert.equal(C.peekBalance(u, NOW), 5)
})

test('会员开通：落档位、当月不重复发月赠（v2 档位不赠积分）', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const plan = C.DEFAULT_CREDIT_CONFIG.plans[0]
  const r = C.activatePlan(u, plan.id, 'monthly', NOW)
  assert.equal(r.ok, true)
  assert.equal(r.member.active, true)
  assert.equal(r.member.planName, plan.name)
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant + plan.monthlyCredits)
  
  assert.equal(C.memberMonthlyGrant(u, NOW + DAY), 0)
  assert.equal(C.memberMonthlyGrant(u, NOW + 16 * DAY), plan.monthlyCredits) 
  assert.equal(C.memberMonthlyGrant(u, NOW + 16 * DAY), 0)
})

test('续费同档往后加有效期，换周期从头算', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const p = C.DEFAULT_CREDIT_CONFIG.plans[0]
  const first = C.activatePlan(u, p.id, 'monthly', NOW)
  const end1 = new Date(first.member.expiresAt).getTime()
  C.activatePlan(u, p.id, 'monthly', end1 - 5 * DAY)
  const end2 = new Date(C.memberStatus(u, NOW).expiresAt).getTime()
  assert.ok(end2 > end1, '同档在到期前续费应该往后加')
  C.activatePlan(u, p.id, 'yearly', NOW)
  assert.equal(C.memberStatus(u, NOW).cycle, 'yearly')
})

test('订单闭环：月卡下单待支付，确认后落档位', async () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const plan = C.DEFAULT_CREDIT_CONFIG.plans[0]
  const o = await C.createOrder(u, { kind: 'plan', refId: plan.id, cycle: 'monthly', source: 'loop-c-trial-261126' }, NOW)
  assert.equal(o.ok, true)
  assert.equal(o.order.status, 'pending')
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant)
  const bad = await C.confirmOrder('co_nope', NOW)
  assert.equal(bad.ok, false)
  const done = await C.confirmOrder(o.order.id, NOW)
  assert.equal(done.ok, true)
  assert.equal(done.order.status, 'paid')
  assert.equal(C.findOrder(o.order.id).source, 'loop-c-trial-261126')
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant + plan.monthlyCredits)
  assert.equal(C.memberStatus(u, NOW).active, true)
  const again = await C.confirmOrder(o.order.id, NOW)
  assert.equal(again.ok, false, '重复确认要挡')
})

test('积分包货架默认关闭；存量包仍可履约', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  assert.equal(C.DEFAULT_CREDIT_CONFIG.packs.length, 0)
  const blocked = C.grantPack(u, 'pack-1000', NOW)
  assert.equal(blocked.ok, false)
  
  seedGrant(u, 1000)
  assert.equal(C.peekBalance(u, NOW), 1000)
})

test('取消订单后不能再确认', async () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const plan = C.DEFAULT_CREDIT_CONFIG.plans[0]
  const o = await C.createOrder(u, { kind: 'plan', refId: plan.id, cycle: 'monthly' }, NOW)
  assert.equal((await C.cancelOrder(o.order.id)).ok, true)
  assert.equal((await C.confirmOrder(o.order.id, NOW)).ok, false)
})

test('试用期内有平台权益，到期后没有；开通会员后恢复', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const trialDays = C.DEFAULT_CREDIT_CONFIG.trialDays
  assert.equal(C.hasPlatformAccess(u, NOW).ok, true)
  assert.equal(C.hasPlatformAccess(u, NOW).via, 'trial')
  assert.equal(C.hasPlatformAccess(u, NOW + (trialDays + 1) * DAY).ok, false)
  C.activatePlan(u, 'pro', 'monthly', NOW + (trialDays + 1) * DAY)
  assert.equal(C.hasPlatformAccess(u, NOW + (trialDays + 1) * DAY).ok, true)
  assert.equal(C.hasPlatformAccess(u, NOW + (trialDays + 1) * DAY).via, 'member')
})

test('Loop Pro 永久版：一次买断、限量 30 份、售罄后拒单', async () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const offer = C.foundingOffer()
  assert.ok(offer.open)
  assert.equal(offer.limit, 30)
  assert.equal(offer.planId, 'pro')
  const o = await C.createOrder(u, { kind: 'plan', refId: 'pro', cycle: 'lifetime' }, NOW)
  assert.equal(o.ok, true)
  assert.equal(o.order.price, C.DEFAULT_CREDIT_CONFIG.foundingMember.lifetimePrice)
  assert.equal((await C.confirmOrder(o.order.id, NOW)).ok, true)
  const m = C.memberStatus(u, NOW)
  assert.equal(m.lifetime, true)
  assert.equal(m.planName, 'Loop Pro 永久版')
  assert.equal(C.hasPlatformAccess(u, NOW + 50 * 366 * DAY).ok, true)
  
  const orders = C.readOrders()
  const limit = C.DEFAULT_CREDIT_CONFIG.foundingMember.limit
  for (let i = C.foundingSoldCount(); i < limit; i++) {
    const id = `co_fill_${i}`
    orders[id] = {
      id, userId: 'u_fill', kind: 'plan', refId: 'pro', cycle: 'lifetime',
      label: 'Loop Pro 永久版', price: 699, credits: 0, status: 'paid', createdAt: new Date(NOW).toISOString(),
    }
  }
  C.writeOrders(orders)
  assert.equal(C.foundingOffer().open, false)
  const u2 = uid()
  C.ensureAccount(u2, NOW)
  assert.equal((await C.createOrder(u2, { kind: 'plan', refId: 'pro', cycle: 'lifetime' }, NOW)).ok, false)
})

test('一分钱支付验证：白名单才能下单，确认后开通 1 天', async () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  
  await writeUsers({
    'owner@example.test': {
      id: u,
      email: 'owner@example.test',
      name: 'owner',
      createdAt: new Date(NOW).toISOString(),
    },
  })

  process.env.WORKBENCH_PAY_TEST_EMAILS = 'owner@example.test'
  assert.equal(C.isPayTester('owner@example.test'), true)
  assert.equal(C.isPayTester('stranger@example.test'), false)
  process.env.WORKBENCH_PAY_TEST_USERS = 'u_wx_tester'
  assert.equal(C.isPayTester('', process.env, 'u_wx_tester'), true)
  assert.equal(C.isPayTester('', process.env, 'u_other'), false)
  delete process.env.WORKBENCH_PAY_TEST_USERS

  const denied = await C.createOrder('u_stranger', { kind: 'test' }, NOW)
  assert.equal(denied.ok, false)

  const o = await C.createOrder(u, { kind: 'test' }, NOW)
  assert.equal(o.ok, true)
  assert.equal(o.order.price, 0.01)
  assert.equal(o.order.cycle, 'test')
  assert.equal(o.order.refId, C.PAY_TEST_PLAN.id)
  assert.equal((await C.confirmOrder(o.order.id, NOW)).ok, true)
  const m = C.memberStatus(u, NOW)
  assert.equal(m.active, true)
  assert.equal(m.cycle, 'test')
  assert.equal(m.planName, C.PAY_TEST_PLAN.name)
  assert.equal(C.hasPlatformAccess(u, NOW).ok, true)
  assert.equal(C.memberStatus(u, NOW + 2 * DAY)?.active, false)

  const view = C.creditView(u, NOW)
  assert.equal(view.payTest?.price, 0.01)
  delete process.env.WORKBENCH_PAY_TEST_EMAILS
})

test('流水形状：收支都记原因与余额', async () => {
  const u = uid()
  await writeUsers({
    [`${u}@t.dev`]: { id: u, email: `${u}@t.dev`, name: 't', createdAt: new Date(NOW).toISOString() },
  })
  C.adminGrantCredits(u, 100, '测试入账', NOW)
  C.spend(u, 'chat', NOW)
  const led = C.creditView(u, NOW).ledger
  assert.ok(led.find((l) => l.kind === 'in' && l.reason === '测试入账'))
  const out = led.find((l) => l.kind === 'out' && l.reason === 'AI 对话')
  assert.equal(out.amount, -C.DEFAULT_CREDIT_CONFIG.scenes.chat.cost)
  assert.ok(Number.isFinite(out.balanceAfter))
})

test('会员档位年付应低于 12 倍月付，不允许价格倒挂', () => {
  for (const list of [C.DEFAULT_CREDIT_CONFIG.plans, C.readCreditConfig().plans]) {
    for (const p of list) {
      assert.ok(p.yearlyPrice < p.monthlyPrice * 12, `${p.name} 年付 ¥${p.yearlyPrice} 应低于 12×¥${p.monthlyPrice}`)
    }
  }
})

process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }) } catch {  } })
