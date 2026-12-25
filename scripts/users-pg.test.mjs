import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pgConfigured } from './data-root.mjs'

test('未配 DATABASE_URL 时 pg 读写入口不误伤', async () => {
  assert.equal(pgConfigured({}), false)
  const { pgReadUsersMap } = await import('./users-pg.mjs')
  assert.equal(typeof pgReadUsersMap, 'function')
})

test('hydrateUsersFromPg 无库时跳过', async () => {
  const prev = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
  const { hydrateUsersFromPg } = await import('./users-db.mjs')
  const r = await hydrateUsersFromPg()
  assert.equal(r.skipped, true)
  if (prev !== undefined) process.env.DATABASE_URL = prev
})
