import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  envDir, envReady, markEnvReady, envStatus, chromeExecutable,
} from './account-context.mjs'
import { accountUsesEnv, platformNeedsEnv, accountKeyOf, staggerMs, ENV_STAGGER_MS, syncTaskUsesEnv } from './policy.mjs'
import { holdSlot, slotBusy, busyLabel, __test as slots } from './slot-lock.mjs'

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'env-'))
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config/platforms.json'), JSON.stringify({
    platforms: [{ platform: '抖音', key: 'douyin', backend: 'https://creator.douyin.com/', publishModes: ['draft'] }],
  }))
  return root
}

test('env 目录与 .ready 标记', () => {
  const root = fixtureRoot()
  try {
    assert.equal(envReady('douyin', root), false)
    markEnvReady('douyin', root)
    assert.equal(envReady('douyin', root), true)
    assert.ok(existsSync(envDir('douyin', root)))
    assert.ok(readFileSync(join(envDir('douyin', root), '.ready'), 'utf8').trim())
    const st = envStatus('douyin', root)
    assert.equal(st.ready, true)
    assert.equal(st.live, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('非法 key 拒绝', () => {
  assert.throws(() => envDir('../x'), /无效/)
  assert.throws(() => envDir('a/b'), /无效/)
})

test('统一 ego(lite) 单底座：accountUsesEnv / syncTaskUsesEnv 始终返回 false，不再分叉到 Playwright Chrome', () => {
  const root = fixtureRoot()
  try {
    writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
      { id: '抖音', platform: '抖音', key: 'douyin' },
    ]))
    assert.equal(platformNeedsEnv('抖音', root), false)
    assert.equal(accountUsesEnv('抖音', root), false)
    assert.equal(syncTaskUsesEnv('login-new', 'douyin', root), false)
    assert.equal(syncTaskUsesEnv('login', 'douyin', root), false)

    writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
      { id: '抖音', platform: '抖音', key: 'douyin' },
      { id: '抖音-二号', platform: '抖音', key: 'douyin-2' },
    ]))
    assert.equal(platformNeedsEnv('抖音', root), true)
    assert.equal(accountUsesEnv('抖音', root), false)
    assert.equal(accountUsesEnv('抖音-二号', root), false)
    assert.equal(syncTaskUsesEnv('login', 'douyin-2', root), false)
    assert.equal(syncTaskUsesEnv('open-backend', 'douyin-2', root), false)
    assert.equal(accountKeyOf('抖音-二号', root), 'douyin-2')

    writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
      { id: '小红书', platform: '小红书', key: 'xiaohongshu' },
    ]))
    markEnvReady('xiaohongshu', root)
    assert.equal(platformNeedsEnv('小红书', root), false)
    assert.equal(accountUsesEnv('小红书', root), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('分槽：同 key 互斥，跨 key 并行', () => {
  slots.clear()
  const a = holdSlot('douyin', '甲存草稿')
  assert.equal(slotBusy('douyin'), true)
  assert.throws(() => holdSlot('douyin', '再来'), /正忙/)
  const b = holdSlot('douyin-2', '乙存草稿')
  assert.equal(slots.size(), 2)
  assert.match(busyLabel(), /2 个账号环境/)
  a()
  assert.equal(slotBusy('douyin'), false)
  b()
  assert.equal(busyLabel(), '')
})

test('错峰间隔落在配置区间', () => {
  for (let i = 0; i < 20; i++) {
    const ms = staggerMs()
    assert.ok(ms >= ENV_STAGGER_MS.min && ms <= ENV_STAGGER_MS.max)
  }
})

test('本机有 Chrome 可执行文件（环境层依赖）', () => {
  
  const exe = chromeExecutable()
  assert.equal(typeof exe, 'string')
})

test('单底座切换后 login-new / login / open-backend 均不再命中 env 分叉', () => {
  const root = fixtureRoot()
  try {
    writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
      { id: '抖音', platform: '抖音', key: 'douyin' },
    ]))
    assert.equal(syncTaskUsesEnv('login-new', 'douyin', root), false)
    assert.equal(syncTaskUsesEnv('login', 'douyin', root), false)
    writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
      { id: '抖音', platform: '抖音', key: 'douyin' },
      { id: '抖音-二号', platform: '抖音', key: 'douyin-2' },
    ]))
    assert.equal(syncTaskUsesEnv('login', 'douyin-2', root), false)
    assert.equal(syncTaskUsesEnv('open-backend', 'douyin-2', root), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
