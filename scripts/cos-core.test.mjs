import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cosConfigured, userObjectKey, getSignedUrl, resetCosClient } from './cos-core.mjs'

test('userObjectKey 按用户隔离前缀', () => {
  assert.equal(userObjectKey('u_1', 'covers', 'a.webp'), 'users/u_1/covers/a.webp')
  assert.equal(userObjectKey('../evil', '/x'), 'users/___evil/x')
})

test('未配置 COS 时 getSignedUrl 抛错', () => {
  resetCosClient()
  const env = { COS_SECRET_ID: '', COS_SECRET_KEY: '', COS_BUCKET: '', COS_REGION: '' }
  assert.equal(cosConfigured(env), false)
  assert.throws(() => getSignedUrl('a.webp', 60, env), /未配置 COS/)
})
