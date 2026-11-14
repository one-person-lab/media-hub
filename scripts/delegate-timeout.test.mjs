import test from 'node:test'
import assert from 'node:assert/strict'
import { clampGenTimeoutMs } from './server-core.mjs'

test('单集上限夹在 5–120 分钟，缺省 25 分钟', () => {
  assert.equal(clampGenTimeoutMs(undefined), 25 * 60_000)
  assert.equal(clampGenTimeoutMs(40), 40 * 60_000) // 分钟数直接给也行
  assert.equal(clampGenTimeoutMs(40 * 60_000), 40 * 60_000)
  assert.equal(clampGenTimeoutMs(1), 5 * 60_000)
  assert.equal(clampGenTimeoutMs(99999), 120 * 60_000)
  assert.equal(clampGenTimeoutMs('abc'), 25 * 60_000)
})
