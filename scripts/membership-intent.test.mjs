import test from 'node:test'
import assert from 'node:assert/strict'
import { parseMembershipSearch, stripMembershipSearch } from './membership-intent.mjs'

test('parse：open=membership 打开会员中心', () => {
  assert.deepEqual(parseMembershipSearch('?open=membership'), { plan: null })
  assert.deepEqual(parseMembershipSearch('open=membership'), { plan: null })
})

test('parse：plan=founding 落到永久版卡片', () => {
  assert.deepEqual(parseMembershipSearch('?open=membership&plan=founding'), { plan: 'founding' })
})

test('parse：open=credits 兼容旧写法', () => {
  assert.deepEqual(parseMembershipSearch('?open=credits&plan=founding'), { plan: 'founding' })
})

test('parse：无关参数不认', () => {
  assert.equal(parseMembershipSearch('?utm_source=x'), null)
  assert.equal(parseMembershipSearch(''), null)
})

test('strip：只拿掉 open/plan，其它参数留下', () => {
  assert.equal(stripMembershipSearch('?open=membership&plan=founding&utm=1'), 'utm=1')
  assert.equal(stripMembershipSearch('?open=membership'), '')
})
