import test from 'node:test'
import assert from 'node:assert/strict'
import { nightlyAccountFor } from './viral-account-core.mjs'

const ACCOUNTS = [
  { key: 'xiaohongshu', platform: '小红书', nickname: '醒醒老己' },
  { key: 'douyin', platform: '抖音', nickname: '醒醒老己' },
  { key: 'douyin-2', platform: '抖音', nickname: '今晚整花活' },
]
const CN = { xiaohongshu: '小红书', douyin: '抖音' }

test('有绑定的账号平台走账号页', () => {
  const bound = new Set(['xiaohongshu'])
  const acct = nightlyAccountFor('xiaohongshu', ACCOUNTS, CN, (k) => bound.has(k))
  assert.equal(acct?.key, 'xiaohongshu')
})

test('没有绑定的平台留默认空间', () => {
  const bound = new Set(['xiaohongshu'])
  assert.equal(nightlyAccountFor('douyin', ACCOUNTS, CN, (k) => bound.has(k)), null)
})

test('同平台多账号时挑第一个有绑定的', () => {
  const bound = new Set(['douyin-2'])
  const acct = nightlyAccountFor('douyin', ACCOUNTS, CN, (k) => bound.has(k))
  assert.equal(acct?.key, 'douyin-2')
})

test('平台没有中文映射或账号表为空时返回 null', () => {
  const has = () => true
  assert.equal(nightlyAccountFor('bilibili', ACCOUNTS, CN, has), null)
  assert.equal(nightlyAccountFor('xiaohongshu', [], CN, has), null)
  assert.equal(nightlyAccountFor('xiaohongshu', null, CN, has), null)
})
