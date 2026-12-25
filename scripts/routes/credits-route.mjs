
import {
  creditView,
  creditCatalogView,
  createOrder,
  listOrders,
  confirmOrder,
  cancelOrder,
  findOrder,
  readOrders,
} from '../credits-core.mjs'
import {
  wechatPayConfigured,
  createNativePay,
  queryNativePay,
  parsePayNotify,
  notifyOkBody,
  notifyFailBody,
} from '../wechat-pay-core.mjs'

export function payNotifyUrl(req) {
  const base = process.env.WECHAT_PAY_NOTIFY_URL
    || process.env.PUBLIC_BASE_URL
    || (() => {
      const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost'
      const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
        || (req.socket?.encrypted ? 'https' : 'http')
      return `${proto}://${host}`
    })()
  return `${String(base).replace(/\/$/, '')}/__pay/wechat/notify`
}

export async function startWechatPayForOrder(req, order) {
  const pay = await createNativePay({
    outTradeNo: order.id,
    description: order.label,
    amountYuan: order.price,
    notifyUrl: payNotifyUrl(req),
  })
  if (!pay.ok) return { ok: false, error: pay.error || '微信支付下单失败' }
  return { ok: true, pay: { mode: 'wechat_native', codeUrl: pay.codeUrl } }
}


export async function settlePendingWechatOrders(userId) {
  if (!wechatPayConfigured() || !userId) return
  const pending = Object.values(readOrders())
    .filter((o) => o.userId === userId && o.status === 'pending')
    .slice(0, 5)
  for (const o of pending) {
    try {
      const tx = await queryNativePay(o.id)
      if (tx.ok && tx.tradeState === 'SUCCESS') {
        await confirmOrder(o.id, Date.now(), { transactionId: tx.transactionId, payChannel: 'wechat' })
      }
    } catch {  }
  }
}


import { findById, readSession, sessionSecret } from '../auth-core.mjs'

function bearerUserFromReq(req) {
  const m = /^Bearer\s+(.+)$/i.exec(String(req?.headers?.authorization || ''))
  if (!m) return null
  const uid = readSession(sessionSecret(), m[1].trim())?.userId
  return uid ? findById(uid) : null
}

export function createCreditsRoutes(deps) {
  const {
    logger, json, readBody, errText, currentUser,
    remote = false,
    cloudBaseUrl,
    readCloudSession,
    updateCloudSession,
  } = deps

  async function proxyDesktopCredits(req, res) {
    const base = typeof cloudBaseUrl === 'function' ? cloudBaseUrl() : ''
    if (!base) return json(res, 503, { ok: false, error: '云端服务地址未配置，无法获取会员信息' })
    const session = typeof readCloudSession === 'function' ? readCloudSession() : null
    if (req.method !== 'GET' && !session?.token) {
      return json(res, 401, { ok: false, error: '请先登录 Loop 账号' })
    }
    const headers = { Accept: 'application/json' }
    if (session?.token) {
      headers.Cookie = `mh_session=${session.token}`
      headers.Authorization = `Bearer ${session.token}`
    }
    let body
    if (req.method === 'POST') {
      headers['Content-Type'] = 'application/json'
      body = (await readBody(req)) || '{}'
    } else if (req.method !== 'GET') {
      return json(res, 405, { ok: false, error: 'GET/POST only' })
    }
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 15_000)
    try {
      const resp = await fetch(`${base}/__credits`, {
        method: req.method,
        headers,
        body,
        signal: ctrl.signal,
      })
      const data = await resp.json().catch(() => ({ ok: false, error: `云端支付服务响应异常（${resp.status}）` }))
      if (resp.ok && data?.ok && session?.token && typeof updateCloudSession === 'function') {
        if ('member' in data) {
          const active = !!data.member?.active
          updateCloudSession({
            tier: active ? 'pro' : 'free',
            member: data.member || null,
          })
        }
      }
      return json(res, resp.status || 502, data)
    } catch (e) {
      logger?.info?.(`[credits-proxy] 请求云端失败：${errText(e)}`)
      return json(res, 502, { ok: false, error: '无法连接云端支付服务，请检查网络后重试' })
    } finally {
      clearTimeout(timer)
    }
  }

  async function creditsApi(req, res) {
    if (!remote && req.headers?.['x-desktop-client'] === '1' && typeof cloudBaseUrl === 'function') {
      return proxyDesktopCredits(req, res)
    }
    const u = currentUser(req) || bearerUserFromReq(req)
    if (req.method === 'GET') {
      if (u) await settlePendingWechatOrders(u.id)
      return json(res, 200, u ? creditView(u.id) : creditCatalogView())
    }
    if (!u) return json(res, 401, { ok: false, error: '请先登录' })
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')

      if (p.action === 'pay') {
        if (!wechatPayConfigured()) {
          return json(res, 503, { ok: false, error: '微信支付暂不可用，请稍后再试' })
        }
        const o = findOrder(p.orderId)
        if (!o || o.userId !== u.id) return json(res, 404, { ok: false, error: '没有这张订单' })
        if (o.status !== 'pending') return json(res, 400, { ok: false, error: '这张订单已经处理过了' })
        const pay = await startWechatPayForOrder(req, o)
        if (!pay.ok) return json(res, 502, pay)
        return json(res, 200, { ok: true, order: o, ...pay })
      }

      if (!wechatPayConfigured()) {
        return json(res, 503, { ok: false, error: '微信支付暂不可用，请稍后再试' })
      }

      const r = await createOrder(u.id, { kind: p.kind, refId: p.refId, cycle: p.cycle, source: p.source })
      if (!r.ok) return json(res, 400, r)
      const pay = await startWechatPayForOrder(req, r.order)
      if (!pay.ok) {
        await cancelOrder(r.order.id)
        return json(res, 502, { ok: false, error: pay.error || '微信支付下单失败' })
      }
      json(res, 200, { ...r, ...pay })
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  async function wechatPayNotify(req, res) {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' })
      return res.end(notifyFailBody('POST only'))
    }
    const body = await readBody(req)
    const parsed = parsePayNotify(body, req.headers)
    if (!parsed.ok) {
      logger.info(`[pay] 微信通知未通过：${parsed.error}`)
      res.writeHead(400, { 'Content-Type': 'application/json' })
      return res.end(notifyFailBody(parsed.error))
    }
    const o = findOrder(parsed.outTradeNo)
    if (!o) {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      return res.end(notifyFailBody('没有这张订单'))
    }
    if (o.status === 'paid') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(notifyOkBody())
    }
    const done = await confirmOrder(parsed.outTradeNo, Date.now(), {
      transactionId: parsed.transactionId,
      payChannel: 'wechat',
    })
    if (!done.ok) {
      logger.info(`[pay] 确认失败：${done.error}`)
      res.writeHead(400, { 'Content-Type': 'application/json' })
      return res.end(notifyFailBody(done.error))
    }
    logger.info(`[pay] 微信已收款 ${parsed.outTradeNo}`)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(notifyOkBody())
  }

  
  async function creditOrdersApi(req, res) {
    if (req.method === 'GET') return json(res, 200, { ok: true, orders: listOrders() })
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      const r = p.action === 'cancel' ? await cancelOrder(p.id) : await confirmOrder(p.id)
      json(res, r.ok ? 200 : 400, r)
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  return { creditsApi, creditOrdersApi, wechatPayNotify }
}
