import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gateVerdict, gatePayload, capabilitiesOf, TIERS, GATES, FREE_LIMITS } from './entitlement-core.mjs'

test('unlimited 与 pro 全通：任何 gate 都放行', () => {
  for (const tier of [TIERS.UNLIMITED, TIERS.PRO]) {
    for (const gate of Object.values(GATES)) {
      assert.equal(gateVerdict(tier, gate, { accounts: 99, groups: 99, products: 99 }).ok, true, `${tier}/${gate}`)
    }
  }
})

test('免费版数量闸：账号/分组/人设按 FREE_LIMITS 卡边界', () => {
  
  assert.equal(gateVerdict(TIERS.FREE, GATES.ACCOUNT, { accounts: 0 }).ok, true)
  assert.equal(gateVerdict(TIERS.FREE, GATES.ACCOUNT, { accounts: 1 }).ok, true)
  const a3 = gateVerdict(TIERS.FREE, GATES.ACCOUNT, { accounts: 2 })
  assert.equal(a3.ok, false)
  assert.equal(a3.gate, GATES.ACCOUNT)
  assert.match(a3.message, /最多 2 个发布账号/)
  
  assert.equal(gateVerdict(TIERS.FREE, GATES.GROUP, { groups: 0 }).ok, true)
  assert.equal(gateVerdict(TIERS.FREE, GATES.GROUP, { groups: 1 }).ok, false)
  
  assert.equal(gateVerdict(TIERS.FREE, GATES.PERSONA, { products: 0 }).ok, true)
  assert.equal(gateVerdict(TIERS.FREE, GATES.PERSONA, { products: 1 }).ok, false)
  assert.equal(FREE_LIMITS.groups, 1)
  assert.equal(FREE_LIMITS.accounts, 2)
  assert.equal(FREE_LIMITS.products, 1)
})

test('免费版功能闸：定时/同步/采集/云同步/平台AI 拦截，无强制尾标', () => {
  assert.notEqual(GATES.SYNC, GATES.AUTO_COLLECT)
  for (const gate of [
    GATES.SCHEDULE, GATES.SYNC, GATES.AUTO_COLLECT,
    GATES.CLOUD_SYNC, GATES.COLLECT, GATES.PLATFORM_AI,
  ]) {
    const v = gateVerdict(TIERS.FREE, gate)
    assert.equal(v.ok, false, gate)
    assert.equal(v.gate, gate)
    assert.ok(v.message.length > 0)
  }
  assert.match(gateVerdict(TIERS.FREE, GATES.AUTO_COLLECT).message, /自动化增长引擎/)
  assert.match(gateVerdict(TIERS.FREE, GATES.SYNC).message, /多平台一键同步/)
  assert.equal(gateVerdict(TIERS.FREE, GATES.WATERMARK).ok, true)
  assert.equal(gateVerdict(TIERS.FREE, 'nope').ok, true)
})

test('gatePayload：统一 membership_required + gate + 人话错误', () => {
  const v = gateVerdict(TIERS.FREE, GATES.SCHEDULE)
  const p = gatePayload(v)
  assert.equal(p.ok, false)
  assert.equal(p.reason, 'membership_required')
  assert.equal(p.gate, GATES.SCHEDULE)
  assert.match(p.error, /定时发布/)
})

test('capabilitiesOf：全档位无强制尾标，免费版受上限约束，pro/unlimited 不限', () => {
  const free = capabilitiesOf(TIERS.FREE)
  assert.equal(free.watermark, false)
  assert.deepEqual(free.limits, FREE_LIMITS)
  assert.equal(capabilitiesOf(TIERS.PRO).watermark, false)
  assert.equal(capabilitiesOf(TIERS.PRO).limits, null)
  assert.equal(capabilitiesOf(TIERS.UNLIMITED).unlimited, true)
})
