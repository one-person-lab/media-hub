import assert from 'node:assert/strict'
import { test } from 'node:test'
import { payNotifyUrl, createCreditsRoutes } from './credits-route.mjs'

test('payNotifyUrl：优先 WECHAT_PAY_NOTIFY_URL，否则拼 PUBLIC_BASE_URL', () => {
  const prev = { ...process.env }
  process.env.WECHAT_PAY_NOTIFY_URL = 'https://pay.example.com'
  assert.equal(
    payNotifyUrl({ headers: {} }),
    'https://pay.example.com/__pay/wechat/notify',
  )
  delete process.env.WECHAT_PAY_NOTIFY_URL
  process.env.PUBLIC_BASE_URL = 'https://app.example.com/'
  assert.equal(
    payNotifyUrl({ headers: {} }),
    'https://app.example.com/__pay/wechat/notify',
  )
  Object.assign(process.env, prev)
  if (!prev.WECHAT_PAY_NOTIFY_URL) delete process.env.WECHAT_PAY_NOTIFY_URL
  if (!prev.PUBLIC_BASE_URL) delete process.env.PUBLIC_BASE_URL
})

test('createCreditsRoutes 交出三条路由函数，并在桌面端代理云端会员与支付并回写会话', async () => {
  const { createServer } = await import('node:http')
  let seenCookie = ''
  let seenBody = ''
  const cloud = createServer((req, res) => {
    seenCookie = String(req.headers.cookie || '')
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      seenBody = raw
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (req.method === 'GET') {
        res.end(JSON.stringify({ ok: true, account: true, member: { planId: 'pro', active: true, cycle: 'monthly' }, orders: [] }))
      } else {
        res.end(JSON.stringify({ ok: true, order: { id: 'co_1', price: 0.01 }, pay: { mode: 'wechat_native', codeUrl: 'weixin://wxpay/bizpayurl?pr=test' } }))
      }
    })
  })
  await new Promise((r) => cloud.listen(0, '127.0.0.1', r))
  const port = cloud.address().port
  let synced = null
  const responses = []
  const r = createCreditsRoutes({
    logger: { info() {} },
    json(_res, status, obj) { responses.push({ status, obj }) },
    readBody: async () => JSON.stringify({ kind: 'test', refId: 'pay-test' }),
    errText: (e) => String(e),
    currentUser: () => null,
    remote: false,
    cloudBaseUrl: () => `http://127.0.0.1:${port}`,
    readCloudSession: () => ({ token: 'tok_abc' }),
    updateCloudSession: (patch) => { synced = patch },
  })
  assert.equal(typeof r.creditsApi, 'function')
  assert.equal(typeof r.creditOrdersApi, 'function')
  assert.equal(typeof r.wechatPayNotify, 'function')

  await r.creditsApi({ method: 'GET', headers: { 'x-desktop-client': '1' } }, {})
  assert.equal(seenCookie, 'mh_session=tok_abc')
  assert.equal(responses[0].status, 200)
  assert.equal(synced?.tier, 'pro')

  await r.creditsApi({ method: 'POST', headers: { 'x-desktop-client': '1' } }, {})
  assert.equal(responses[1].status, 200)
  assert.equal(responses[1].obj.pay.codeUrl, 'weixin://wxpay/bizpayurl?pr=test')
  assert.match(seenBody, /pay-test/)
  cloud.close()
})
