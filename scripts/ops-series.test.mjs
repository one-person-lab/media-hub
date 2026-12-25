import assert from 'node:assert/strict'
import test from 'node:test'

import { buildLoopSeries } from './ops-series.mjs'

test('按东八区分月，验证单剔除到 testRevenue 不计营收', () => {
  const orders = [
    { id: 'co_real', status: 'paid', price: 299, kind: 'plan', paidAt: '2026-10-05T06:00:00.000Z' },
    { id: 'co_test', status: 'paid', price: 0.01, kind: 'test', paidAt: '2026-10-21T06:00:00.000Z' },
    { id: 'co_pending', status: 'pending', price: 9.9, kind: 'plan', createdAt: '2026-10-28T06:00:00.000Z' },
  ]
  const users = [{ id: 'u1', createdAt: '2026-10-03T06:00:00.000Z' }]

  const result = buildLoopSeries({
    from: '2026-09-01',
    granularity: 'month',
    orders,
    to: '2026-11-01',
    users,
  }, Date.parse('2026-11-01T00:00:00Z'))
  assert.equal(result.granularity, 'month')
  assert.deepEqual(result.buckets.map((b) => b.bucket), ['2026-09', '2026-10', '2026-11'])
  const oct = result.buckets.find((b) => b.bucket === '2026-10')
  assert.equal(oct.revenue, 299)
  assert.equal(oct.orders, 1)
  assert.equal(oct.testRevenue, 0.01)
  assert.equal(oct.testOrders, 1)
  assert.equal(oct.newUsers, 1)
})

test('空桶补齐，未付订单不进营收', () => {
  const result = buildLoopSeries({
    from: '2026-08-01',
    granularity: 'month',
    orders: [{ id: 'co_p', status: 'pending', price: 9.9, createdAt: '2026-11-16T06:00:00.000Z' }],
    to: '2026-11-21',
    users: [],
  }, Date.parse('2026-11-21T00:00:00Z'))
  assert.equal(result.buckets.length, 4)
  assert.ok(result.buckets.every((b) => b.revenue === 0 && b.orders === 0))
})

test('时间范围不合法返回 null', () => {
  assert.equal(buildLoopSeries({ from: '2026-11-21', to: '2026-11-01' }), null)
})
