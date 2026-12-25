import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AUTH_ROUTES, openSignup, createAuthRoutes } from './auth-route.mjs'

test('AUTH_ROUTES 含邮箱与三家 OAuth 与绑定', () => {
  assert.ok(AUTH_ROUTES.has('/__auth/code'))
  assert.ok(AUTH_ROUTES.has('/__auth/github/callback'))
  assert.ok(AUTH_ROUTES.has('/__auth/wechat'))
  assert.ok(AUTH_ROUTES.has('/__auth/bind/wechat'))
  assert.ok(AUTH_ROUTES.has('/__auth/bind/email/code'))
  assert.ok(AUTH_ROUTES.has('/__auth/bind/email/verify'))
})

test('openSignup 认 1/true/yes', () => {
  const prev = process.env.WORKBENCH_OPEN_SIGNUP
  process.env.WORKBENCH_OPEN_SIGNUP = '1'
  assert.equal(openSignup(), true)
  process.env.WORKBENCH_OPEN_SIGNUP = 'no'
  assert.equal(openSignup(), false)
  if (prev === undefined) delete process.env.WORKBENCH_OPEN_SIGNUP
  else process.env.WORKBENCH_OPEN_SIGNUP = prev
})

test('createAuthRoutes 交出登录 handler 与 touchSession', () => {
  const r = createAuthRoutes({
    remote: false,
    logger: { info() {} },
    readBody: async () => '{}',
    errText: String,
    authJson() {},
    maskEmail: (e) => e,
    currentUser: () => null,
  })
  assert.equal(typeof r.authCode, 'function')
  assert.equal(typeof r.authMe, 'function')
  assert.equal(typeof r.touchSession, 'function')
  assert.equal(typeof r.githubStart, 'function')
  assert.equal(typeof r.bindWechatStart, 'function')
  assert.equal(typeof r.bindEmailCode, 'function')
  assert.equal(typeof r.bindEmailVerify, 'function')
})
