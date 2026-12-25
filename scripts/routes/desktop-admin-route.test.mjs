import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDesktopAdminRoutes } from './desktop-admin-route.mjs'

test('createDesktopAdminRoutes 交出配置与后台 handler', () => {
  const r = createDesktopAdminRoutes({
    root: '/tmp',
    content: '/tmp/content',
    remote: false,
    logger: { info() {} },
    json() {},
    readBody: async () => '{}',
    errText: String,
    refresh() {},
    getDelegate: () => null,
  })
  for (const k of [
    'knowledgeMd', 'extensionPath', 'envReport', 'selfCheck', 'accountsApi',
    'viralConfigApi', 'delegateApi', 'adminUsers', 'skillsApi',
  ]) {
    assert.equal(typeof r[k], 'function', k)
  }
})
