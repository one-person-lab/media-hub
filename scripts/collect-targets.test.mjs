import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { resolveCollectTargets } from './collect-targets.mjs'

const accounts = [
  { id: '视频号', key: 'sph', platform: '视频号', backend: 'https://channels.weixin.qq.com/' },
  { id: '视频号二', key: 'sph-2', platform: '视频号', backend: 'https://channels.weixin.qq.com/' },
  { id: '小红书', key: 'xiaohongshu', platform: '小红书', backend: 'https://creator.xiaohongshu.com/' },
  { id: '公众号', key: 'mp', platform: '公众号', backend: 'https://mp.weixin.qq.com/' },
]

test('补采按账号 key 或 id 只选刚授权的账号', () => {
  assert.equal(resolveCollectTargets(accounts, 'sph-2')[0].key, 'sph-2')
  assert.equal(resolveCollectTargets(accounts, '视频号二')[0].key, 'sph-2')
})

test('补采不存在的账号会拒绝，不退回采集全部平台', () => {
  assert.throws(() => resolveCollectTargets(accounts, 'sph-3'), /未找到该账号/)
})

test('整轮采集保留平台顺序，同平台多号按注册表顺序排在一起', () => {
  assert.deepEqual(resolveCollectTargets(accounts).map((a) => a.key), ['xiaohongshu', 'sph', 'sph-2', 'mp'])
})

test('部分成功后的重采支持多个账号，--only 同时认 key 和 id', () => {
  assert.deepEqual(resolveCollectTargets(accounts, 'sph,mp').map((a) => a.key), ['sph', 'mp'])
  assert.deepEqual(resolveCollectTargets(accounts, '视频号二,mp').map((a) => a.key), ['sph-2', 'mp'])
})

test('产物断言只核本账号自己的平台，其它平台的空桶不判失败', () => {
  const source = readFileSync(new URL('./collect-platforms.mjs', import.meta.url), 'utf8')
  const checks = source.match(/const cur = result\.platforms\[KEY\][\s\S]*?(?=\n  \} finally)/)?.[0]
  assert.ok(checks)
  const bases = ['xiaohongshu', 'douyin', 'kuaishou', 'sph', 'mp']
  const others = (base) => new Set(bases.filter((b) => b !== base))
  
  const okErrors = {}
  runInNewContext(checks, {
    KEY: 'k1', BASE_KEY: 'xiaohongshu', skipped: others('xiaohongshu'),
    result: {
      platforms: { k1: { nickname: 'n', metrics: { 曝光数: '1' } }, sph: {}, mp: {} },
      errors: okErrors,
    },
    fail: (p, message) => { okErrors[p] = message },
  })
  assert.deepEqual(okErrors, {})
  
  for (const base of bases) {
    const errors = {}
    runInNewContext(checks, {
      KEY: 'k1', BASE_KEY: base, skipped: others(base),
      result: { platforms: { k1: { nickname: 'n', metrics: {}, daily: null, followers: null } }, errors },
      fail: (p, message) => { errors[p] = message },
    })
    assert.ok(errors[base], `${base} 读空要记失败`)
  }
})
