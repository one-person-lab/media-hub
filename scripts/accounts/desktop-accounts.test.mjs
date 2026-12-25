import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readAccounts } from '../accounts-core.mjs'
import { createDesktopAccounts, removedAccounts, validPartition } from './desktop-accounts.mjs'
import { allowedNavigation } from './electron-browser.mjs'
import { creators } from './platform-identity.mjs'
import { holdSlot } from '../env/slot-lock.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'loop-accounts-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'config'))
  cpSync(join(import.meta.dirname, '../../config/platforms.json'), join(root, 'config/platforms.json'))
  writeFileSync(join(root, 'config/accounts.json'), '[]')
  const storage = new Map()
  const browser = {
    async login({ id }) { storage.set(id, browser.next); return browser.next },
    async inspect({ id }) { return storage.get(id) || { code: 'login_expired' } },
    async clear(id) { storage.delete(id) },
  }
  const create = () => createDesktopAccounts({ root, browser })
  const service = create()
  const add = async (platform, id, extra = {}) => {
    browser.next = { who: { nickname: '测试', id } }
    return service.run({ task: 'login-new', arg: platform, signal: new AbortController().signal, ...extra })
  }
  return { service, create, browser, storage, add, root, list: () => readAccounts(root) }
}
for (const platform of Object.keys(creators)) {
  test(platform + ' 同名账号隔离、重复授权、重启、误扫、过期与恢复', async t => {
    const { service, create, storage, add, list } = fixture(t)
    assert.equal((await add(platform, '1')).logged, true)
    assert.equal((await add(platform, '1')).code, 'account_duplicate')
    assert.equal((await add(platform, '2')).logged, true)
    const [a,b] = list()
    assert.notEqual(a.partitionId, b.partitionId)
    assert.equal(storage.size, 2)
    assert.equal((await add(platform, '3', { task: 'login', arg: a.key })).code, 'wrong_account')
    assert.deepEqual(list(), [a,b])
    const restarted = create()
    await restarted.recover()
    assert.equal((await restarted.checked(a)).ok, true)
    storage.delete(a.partitionId)
    assert.equal((await restarted.checked(a)).code, 'login_expired')
    assert.equal((await restarted.checked(b)).ok, true)
    assert.equal((await add(platform, '1', { task: 'login', arg: a.key })).logged, true)
    assert.notEqual(list()[0].partitionId, a.partitionId)
    assert.equal(service.preflight(a).code, 'account_changed')
    assert.equal(storage.size, 2)
  })
}
test('拒绝未验证身份，提交时重新检查账号额度，取消和网络异常不留分区', async t => {
  const { service, add, storage, list, browser } = fixture(t)
  assert.equal((await add('抖音', '')).code, 'identity_unknown')
  assert.equal((await add('抖音', '1', { allowed: () => false })).code, 'account_limit')
  assert.equal((await add('抖音', '1', { signal: AbortSignal.abort() })).outcome, 'cancelled')
  for (const code of ['risk_verify','account_timeout','account_closed','account_network']) {
    browser.next = { code }
    assert.equal((await service.run({ task:'login-new', arg:'快手', signal:new AbortController().signal })).code, code)
  }
  assert.equal(storage.size, 0)
  assert.equal(list().length, 0)
})
test('任务期间不能移除账号，成功后仅清理该账号并保留历史目录标识', async t => {
  const { service, add, storage, list, root } = fixture(t)
  await add('抖音', '1')
  await add('快手', '2')
  const [a,b] = list()
  const release = holdSlot(a.key)
  try { assert.equal((await service.remove(a.id)).code, 'account_busy') } finally { release() }
  assert.equal((await service.remove(a.id)).ok, true)
  assert.deepEqual(list(), [b])
  assert.ok(storage.has(b.partitionId))
  assert.ok(!storage.has(a.partitionId))
  assert.deepEqual(removedAccounts(root), [{id:a.id, key:a.key, platform:a.platform}])
  assert.ok(!(a.id in JSON.parse(readFileSync(join(root, 'metrics/login-state.json'))).platforms))
  await add('抖音', '3')
  assert.notEqual(list()[1].id, a.id)
  assert.notEqual(list()[1].key, a.key)
})
test('授权窗口仅接受平台 HTTPS 地址和有效分区', () => {
  for (const [platform,url] of Object.entries(creators)) {
    assert.ok(allowedNavigation(platform, url))
    for (const unsafe of ['http://localhost', 'file:///tmp/a', 'https://evil.com', new URL(url).origin+'.example.org', 'javascript:alert(1)']) {
      assert.equal(allowedNavigation(platform, unsafe), false)
    }
  }
  assert.equal(validPartition('../'),false)
  assert.equal(validPartition(''),false)
})
