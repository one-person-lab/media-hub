import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 底账落在临时目录里测：不碰 ~/.config/media-hub 那份真账
const dir = mkdtempSync(join(tmpdir(), 'mh-credits-test-'))
process.env.MEDIA_HUB_STORE_DIR = dir
const C = await import('./credits-core.mjs')

const DAY = 24 * 3600 * 1000
// 固定用 2026-11-15 中午（本地时区），月底/日界都算得出来
const NOW = new Date(2026, 10, 15, 12, 0, 0).getTime()
const uid = () => `u_${Math.random().toString(36).slice(2, 8)}`

test('注册赠送只发一次，当月月底过期', () => {
  const u = uid()
  const first = C.ensureAccount(u, NOW)
  assert.equal(first.fresh, true)
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant)
  const again = C.ensureAccount(u, NOW)
  assert.equal(again.fresh, false)
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant)
  const view = C.creditView(u, NOW)
  assert.equal(view.buckets[0].source, 'signup')
  assert.ok(new Date(view.buckets[0].expiresAt).getTime() >= NOW, '注册当天不该已过期')
})

test('每日登录赠送按自然日一条，重复登录不重发', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const d1 = C.dailyLoginGrant(u, NOW)
  assert.equal(d1.granted, C.DEFAULT_CREDIT_CONFIG.dailyGrant)
  const d2 = C.dailyLoginGrant(u, NOW + 3600 * 1000)
  assert.equal(d2.granted, 0)
  const d3 = C.dailyLoginGrant(u, NOW + DAY)
  assert.equal(d3.granted, C.DEFAULT_CREDIT_CONFIG.dailyGrant)
})

test('消耗顺序：剩余有效期短的先花', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  // 手动发两笔：一笔月底清零（先过期的先花）、一笔半年后才过期
  C.grantPack(u, 'pack-1000', NOW)
  const all = C.readCredits()
  const signup = all[u].grants.find((g) => g.source === 'signup')
  signup.expiresAtMs = NOW + DAY // 把注册礼改成明天过期
  signup.remaining = 1
  C.writeCredits(all)
  const r = C.spend(u, 'image', NOW + 2 * DAY) // 后天来扣 4：注册礼那 1 分已过期，只能花充值包
  assert.equal(r.ok, true)
  const after = C.readCredits()[u]
  assert.equal(after.grants.find((g) => g.source === 'pack').remaining, 1000 - 4)
  // 另一条时间线：两笔都活着时，先到期的先被扣
  const u2 = uid()
  C.ensureAccount(u2, NOW)
  C.grantPack(u2, 'pack-1000', NOW)
  const all2 = C.readCredits()
  all2[u2].grants.find((g) => g.source === 'signup').expiresAtMs = NOW + DAY
  all2[u2].grants.find((g) => g.source === 'pack').expiresAtMs = NOW + 100 * DAY
  C.writeCredits(all2)
  C.spend(u2, 'vision', NOW) // 1 分：应该从明天过期的注册礼里扣
  const after2 = C.readCredits()[u2].grants
  assert.equal(after2.find((g) => g.source === 'signup').remaining, C.DEFAULT_CREDIT_CONFIG.signupGrant - 1)
  assert.equal(after2.find((g) => g.source === 'pack').remaining, 1000)
})

test('到期清零：过期批次不再计入余额，账上留一条「到期清零」', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  C.spend(u, 'image', NOW + 31 * DAY) // 下个月月中：注册礼（本月底过期）早没了
  assert.equal(C.peekBalance(u, NOW + 31 * DAY), 0)
  const led = C.readCredits()[u].ledger
  assert.ok(led.some((l) => l.kind === 'expire' && l.reason === '到期清零'))
})

test('余额不足：一分都不扣，回所需与现有', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const r = C.spend(u, 'video', NOW) // 视频创作 50 > 注册礼 100? 不是——先把它花光
  const r2 = C.spend(u, 'video', NOW)
  // 100 - 50 = 50，再来一次 video 恰好够；直接测不够的那笔
  const r3 = C.spend(u, 'video', NOW)
  assert.equal(r.ok, true)
  assert.equal(r2.ok, true)
  assert.equal(r3.ok, false)
  assert.equal(r3.needed, C.DEFAULT_CREDIT_CONFIG.scenes.video.cost)
  assert.equal(r3.balance, 0)
  assert.equal(C.peekBalance(u, NOW), 0)
})

test('canAfford 只判够不够，不动账', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const all = C.readCredits()
  all[u].grants = [{ id: 'g_x', amount: 5, remaining: 5, source: 'pack', label: 'x', issuedAt: new Date(NOW).toISOString(), expiresAt: new Date(NOW + DAY).toISOString(), expiresAtMs: NOW + DAY }]
  C.writeCredits(all)
  assert.equal(C.canAfford(u, 'vision', NOW), true)
  assert.equal(C.canAfford(u, 'video', NOW), false)
  assert.equal(C.canAfford(u, 'nonexistent-scene', NOW), false) // 未知场景按 10 分起判
  assert.equal(C.peekBalance(u, NOW), 5)
})

test('会员开通：落档位、当场发月赠、当月不重复发、下月再发', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const plan = C.DEFAULT_CREDIT_CONFIG.plans[0]
  const r = C.activatePlan(u, plan.id, 'monthly', NOW)
  assert.equal(r.ok, true)
  assert.equal(r.member.active, true)
  assert.equal(r.member.planName, plan.name)
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant + plan.monthlyCredits)
  // 月赠函数当月再叫一次不该再发
  assert.equal(C.memberMonthlyGrant(u, NOW + DAY), 0)
  assert.equal(C.memberMonthlyGrant(u, NOW + 16 * DAY), plan.monthlyCredits) // 12-01 进入下个月
  assert.equal(C.memberMonthlyGrant(u, NOW + 16 * DAY), 0)
})

test('续费同档往后加有效期，换档从头算', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const p = C.DEFAULT_CREDIT_CONFIG.plans[0]
  const first = C.activatePlan(u, p.id, 'monthly', NOW)
  const end1 = new Date(first.member.expiresAt).getTime()
  C.activatePlan(u, p.id, 'monthly', end1 - 5 * DAY)
  const end2 = new Date(C.memberStatus(u, NOW).expiresAt).getTime()
  assert.ok(end2 > end1, '同档在到期前续费应该往后加')
  const q = C.DEFAULT_CREDIT_CONFIG.plans[1]
  C.activatePlan(u, q.id, 'yearly', NOW)
  assert.equal(C.memberStatus(u, NOW).planName, q.name)
})

test('订单闭环：下单待支付，确认后才发积分/落档位', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const pack = C.DEFAULT_CREDIT_CONFIG.packs[0]
  const o = C.createOrder(u, { kind: 'pack', refId: pack.id }, NOW)
  assert.equal(o.ok, true)
  assert.equal(o.order.status, 'pending')
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant) // 没确认前不发
  const bad = C.confirmOrder('co_nope', NOW)
  assert.equal(bad.ok, false)
  const done = C.confirmOrder(o.order.id, NOW)
  assert.equal(done.ok, true)
  assert.equal(done.order.status, 'paid')
  assert.equal(C.peekBalance(u, NOW), C.DEFAULT_CREDIT_CONFIG.signupGrant + pack.credits)
  const again = C.confirmOrder(o.order.id, NOW)
  assert.equal(again.ok, false, '重复确认要挡')
  // 积分包按天计有效期，不跟自然月清零
  const g = C.readCredits()[u].grants.find((x) => x.source === 'pack')
  const days = Math.round((g.expiresAtMs - NOW) / (24 * 3600 * 1000))
  assert.equal(days, C.DEFAULT_CREDIT_CONFIG.packValidDays)
})

test('取消订单后不能再确认', () => {
  const u = uid()
  C.ensureAccount(u, NOW)
  const o = C.createOrder(u, { kind: 'pack', refId: 'pack-1000' }, NOW)
  assert.equal(C.cancelOrder(o.order.id).ok, true)
  assert.equal(C.confirmOrder(o.order.id, NOW).ok, false)
})

test('流水形状：收支都记原因与余额', () => {
  const u = uid()
  C.creditView(u, NOW) // 走一遍：建账 + 日赠
  C.spend(u, 'chat', NOW)
  const led = C.creditView(u, NOW).ledger
  assert.ok(led.find((l) => l.kind === 'in' && l.reason === '注册赠送'))
  assert.ok(led.find((l) => l.kind === 'in' && l.reason === '每日登录赠送'))
  const out = led.find((l) => l.kind === 'out' && l.reason === 'AI 对话')
  assert.equal(out.amount, -C.DEFAULT_CREDIT_CONFIG.scenes.chat.cost)
  assert.ok(Number.isFinite(out.balanceAfter))
})

process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }) } catch { /* 临时目录清不掉不算失败 */ } })
