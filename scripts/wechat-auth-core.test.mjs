import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  WECHAT_AUTHORIZE, WECHAT_TOKEN, WECHAT_USERINFO, authorizeUrl, exchangeCode, wechatConfigured, wechatIdentity,
} from './wechat-auth-core.mjs'

test('没配齐凭据就不算能用微信登录', () => {
  assert.equal(wechatConfigured({}), false)
  assert.equal(wechatConfigured({ WECHAT_APP_ID: 'id' }), false)
  assert.equal(wechatConfigured({ WECHAT_APP_SECRET: 'sec' }), false)
  assert.equal(wechatConfigured({ WECHAT_APP_ID: 'id', WECHAT_APP_SECRET: 'sec' }), true)
})

test('扫码页：appid、回调地址、state 原样带过去，scope 只要登录身份，结尾带 #wechat_redirect', () => {
  const raw = authorizeUrl({
    appId: 'wxAPPID',
    redirectUri: 'https://loop.buildhub.cn/__auth/wechat/callback',
    state: 'ST4TE',
  })
  assert.ok(raw.endsWith('#wechat_redirect'), '微信要求结尾带 #wechat_redirect')
  const url = new URL(raw)
  assert.equal(url.origin + url.pathname, WECHAT_AUTHORIZE)
  assert.equal(url.searchParams.get('appid'), 'wxAPPID')
  assert.equal(url.searchParams.get('redirect_uri'), 'https://loop.buildhub.cn/__auth/wechat/callback')
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('scope'), 'snsapi_login')
  assert.equal(url.searchParams.get('state'), 'ST4TE')
})

test('换 token：微信失败也回 HTTP 200，所以判据看 errcode 和 access_token', async () => {
  const ok = { ok: true, status: 200, json: async () => ({ access_token: 'TOKEN', openid: 'OP', unionid: 'UN', expires_in: 7200 }) }
  assert.deepEqual(await exchangeCode({ code: 'c', appId: 'i', appSecret: 's', fetchImpl: async () => ok }), {
    access_token: 'TOKEN', openid: 'OP', unionid: 'UN', expires_in: 7200,
  })

  const denied = { ok: true, status: 200, json: async () => ({ errcode: 40029, errmsg: 'invalid code' }) }
  await assert.rejects(exchangeCode({ code: 'c', appId: 'i', appSecret: 's', fetchImpl: async () => denied }), /invalid code/)

  const broken = { ok: false, status: 500, json: async () => ({}) }
  await assert.rejects(exchangeCode({ code: 'c', appId: 'i', appSecret: 's', fetchImpl: async () => broken }), /HTTP 500/)
})

test('换 token：appid、secret、code、grant_type 都按微信那套 query 交出去', async () => {
  let sent = ''
  const fetchImpl = async (url) => {
    sent = url
    return { ok: true, status: 200, json: async () => ({ access_token: 'TOKEN', openid: 'OP' }) }
  }
  await exchangeCode({ code: 'CODE', appId: 'wxAPPID', appSecret: 'SECRET', fetchImpl })
  const url = new URL(sent)
  assert.equal(url.origin + url.pathname, WECHAT_TOKEN)
  assert.equal(url.searchParams.get('appid'), 'wxAPPID')
  assert.equal(url.searchParams.get('secret'), 'SECRET')
  assert.equal(url.searchParams.get('code'), 'CODE')
  assert.equal(url.searchParams.get('grant_type'), 'authorization_code')
})

test('问身份：unionid 当身份键——同一主体下换一款应用 openid 会变，unionid 不变', async () => {
  const fetchImpl = async (url) => {
    const u = new URL(url)
    assert.equal(u.origin + u.pathname, WECHAT_USERINFO)
    assert.equal(u.searchParams.get('access_token'), 'TOKEN')
    assert.equal(u.searchParams.get('openid'), 'OP')
    return { ok: true, status: 200, json: async () => ({ openid: 'OP', unionid: 'UN', nickname: '醒醒', headimgurl: 'https://x/y.png' }) }
  }
  assert.deepEqual(await wechatIdentity({ accessToken: 'TOKEN', openid: 'OP' }, { fetchImpl }), {
    id: 'UN', openid: 'OP', unionid: 'UN', name: '醒醒', picture: 'https://x/y.png',
  })
})

test('问身份：没下发 unionid（没绑开放平清单号那几种）就退回 openid，不让身份键变空', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ openid: 'OP', nickname: '醒醒' }) })
  const who = await wechatIdentity({ accessToken: 'TOKEN', openid: 'OP' }, { fetchImpl })
  assert.equal(who.id, 'OP')
  assert.equal(who.unionid, '')
})

test('问身份：微信没给 openid 就算失败，不让上层建出一个没有身份的空号', async () => {
  await assert.rejects(
    wechatIdentity({ accessToken: 't', openid: 'OP' }, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ errcode: 40003, errmsg: 'invalid openid' }) }) }),
    /invalid openid/,
  )
  await assert.rejects(
    wechatIdentity({ accessToken: 't', openid: 'OP' }, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }) }),
    /没回身份/,
  )
})
