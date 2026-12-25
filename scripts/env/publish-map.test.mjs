import test from 'node:test'
import assert from 'node:assert/strict'
import { envPublishScriptPath, pushPathOf } from './publish-map.mjs'
import { accountUsesEnv, syncTaskUsesEnv } from './policy.mjs'

test('Playwright env 路径已退役：envPublishScriptPath / accountUsesEnv / syncTaskUsesEnv 恒返回空或 false', () => {
  assert.equal(envPublishScriptPath('公众号', '/tmp'), '')
  assert.equal(envPublishScriptPath('抖音', '/tmp'), '')
  assert.equal(accountUsesEnv('mp-2'), false)
  assert.equal(accountUsesEnv('mp'), false)
  assert.equal(syncTaskUsesEnv('login', 'mp-2'), false)
  assert.equal(syncTaskUsesEnv('open-backend', 'mp'), false)
  assert.equal(syncTaskUsesEnv('login-new', '公众号'), false)
})

test('pushPathOf：单底座 ego(lite) 下只要账号有存草稿脚本一律返回 ego（多号无罐也可用）', () => {
  assert.equal(pushPathOf({ platform: '公众号', hasScript: true, multi: true, hasVault: false }), 'ego')
  assert.equal(pushPathOf({ platform: '小红书', hasScript: true, multi: true, hasVault: false }), 'ego')
  assert.equal(pushPathOf({ platform: '抖音', hasScript: true, multi: false, hasVault: false }), 'ego')
  assert.equal(pushPathOf({ platform: '快手', hasScript: true }), 'ego')
})

test('pushPathOf：没配脚本的一律走不通', () => {
  assert.equal(pushPathOf({ platform: '快手', hasScript: false }), '')
  assert.equal(pushPathOf({}), '')
})
