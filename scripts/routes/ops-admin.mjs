
import { deleteUserById, findById, readUsers } from '../auth-core.mjs'
import { earlybirdStats, generateEarlybirdCodes, lookupEarlybirdCode, userMetaOf } from '../analytics-core.mjs'
import { storeDir } from '../data-root.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  activatePlan,
  adminGrantCredits,
  cancelOrder,
  confirmOrder,
  listOrders,
  memberStatus,
  peekBalance,
  readCredits,
  readOrders,
  revokeMember,
  trialStatus,
} from '../credits-core.mjs'
import { buildLoopSeries } from '../ops-series.mjs'

const VIA_CN = {
  github: 'GitHub',
  google: 'Google',
  wechat: '微信',
  mail: '邮箱验证码',
}

export function isOpsAdminPath(pathname) {
  return (
    pathname === '/api/admin/users' ||
    pathname === '/api/admin/orders' ||
    pathname === '/api/admin/orders/manual' ||
    pathname === '/api/admin/orders/manual/settle' ||
    pathname === '/api/admin/stats/overview' ||
    pathname === '/api/admin/stats/series' ||
    pathname === '/api/admin/earlybird' ||
    pathname === '/api/admin/waitlist' ||
    /^\/api\/admin\/users\/[^/]+$/.test(pathname) ||
    /^\/api\/admin\/users\/[^/]+\/credits$/.test(pathname) ||
    /^\/api\/admin\/users\/[^/]+\/member$/.test(pathname) ||
    /^\/api\/admin\/orders\/[^/]+\/confirm$/.test(pathname) ||
    /^\/api\/admin\/orders\/[^/]+\/cancel$/.test(pathname)
  )
}

function adminTokenOk(req) {
  const expected = String(process.env.OPS_ADMIN_TOKEN || '').trim()
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'admin_token_not_configured',
      message: 'OPS_ADMIN_TOKEN missing',
    }
  }
  const header = String(req.headers.authorization || '')
  const m = /^Bearer\s+(.+)$/i.exec(header)
  const token = m?.[1]?.trim()
  if (!token || token !== expected) {
    return { ok: false, status: 401, error: 'unauthorized', message: 'invalid admin token' }
  }
  return { ok: true }
}

function viaOf(u) {
  return VIA_CN[u.githubId ? 'github' : u.googleId ? 'google' : u.wechatId ? 'wechat' : 'mail']
}

function mapUser(u) {
  const member = memberStatus(u.id)
  return {
    id: u.id,
    name: u.name || '',
    email: u.email || null,
    via: viaOf(u),
    credits: peekBalance(u.id),
    created_at: u.createdAt || '',
    wx_nickname: u.wechatId ? (u.name || null) : null,
    gh_login: u.githubId ? (u.name || null) : null,
    gh_name: null,
    avatar_url: null,
    
    pro_until: member?.active ? member.expiresAt : null,
    member: member
      ? {
          planId: member.planId,
          planName: member.planName,
          cycle: member.cycle,
          active: member.active,
          expiresAt: member.expiresAt,
          lifetime: !!member.lifetime,
        }
      : null,
  }
}

function listUsersMapped() {
  return Object.values(readUsers())
    .map(mapUser)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
}

function orderChannel(o) {
  if (o.payChannel === 'wechat' || o.payChannel === 'wx') return 'wx'
  if (o.payChannel) return String(o.payChannel)
  return 'manual'
}


function mapOrder(o) {
  return {
    out_trade_no: o.id,
    user_id: o.userId,
    account: o.userEmail || o.userName || null,
    plan: o.cycle || o.refId || o.kind,
    name: o.label,
    money: String(o.price ?? ''),
    status: o.status,
    channel: orderChannel(o),
    trade_no: o.transactionId || null,
    paid_at: o.paidAt || null,
    created_at: o.createdAt || '',
    kind: o.kind,
    credits: o.credits,
    source: o.source ?? null,
  }
}

function dayStartMs(offsetDays = 0) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + offsetDays)
  return d.getTime()
}


function monthStartMs() {
  const d = new Date()
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function inRange(isoStr, sinceMs) {
  const t = Date.parse(isoStr || '')
  return Number.isFinite(t) && t >= sinceMs
}

function readJsonBody(req, readBody) {
  return Promise.resolve(readBody(req)).then((raw) => {
    try {
      return JSON.parse(raw || '{}')
    } catch {
      return null
    }
  })
}


export async function handleOpsAdmin(req, res, url, { json, readBody }) {
  const auth = adminTokenOk(req)
  if (!auth.ok) {
    return json(res, auth.status, { code: auth.status, error: auth.error, message: auth.message })
  }

  
  if (url.pathname === '/api/admin/users' && req.method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1)
    const pageSize = Math.min(
      100,
      Math.max(1, Number(url.searchParams.get('pageSize') || 20) || 20),
    )
    let items = listUsersMapped()
    if (q) {
      items = items.filter((u) =>
        `${u.name || ''} ${u.email || ''} ${u.via || ''} ${u.id}`.toLowerCase().includes(q),
      )
    }
    const total = items.length
    const start = (page - 1) * pageSize
    return json(res, 200, {
      code: 0,
      data: {
        items: items.slice(start, start + pageSize),
        total,
        page,
        pageSize,
      },
    })
  }

  
  const userGet = /^\/api\/admin\/users\/([^/]+)$/.exec(url.pathname)
  if (userGet && req.method === 'GET') {
    const id = decodeURIComponent(userGet[1])
    const raw = findById(id)
    if (!raw) {
      return json(res, 404, { code: 404, error: 'user_not_found', message: 'user not found' })
    }
    const user = mapUser(raw)
    const orders = listOrders()
      .filter((o) => o.userId === id)
      .slice(0, 30)
      .map(mapOrder)
    const creditsStore = readCredits()
    const acct = creditsStore[id]
    const ledger = Array.isArray(acct?.ledger) ? acct.ledger.slice(0, 40) : []
    return json(res, 200, {
      code: 0,
      data: {
        user,
        orders,
        member: user.member,
        trial: trialStatus(id),
        credits: {
          balance: peekBalance(id),
          ledger,
        },
        copies: null,
        forks: [],
      },
    })
  }

  
  if (userGet && req.method === 'DELETE') {
    const id = decodeURIComponent(userGet[1])
    if (!(await deleteUserById(id))) {
      return json(res, 404, { code: 404, error: 'user_not_found', message: 'user not found' })
    }
    return json(res, 200, { code: 0, data: { ok: true, id } })
  }

  
  const creditsPost = /^\/api\/admin\/users\/([^/]+)\/credits$/.exec(url.pathname)
  if (creditsPost && req.method === 'POST') {
    const id = decodeURIComponent(creditsPost[1])
    const body = await readJsonBody(req, readBody)
    if (!body) return json(res, 400, { code: 400, error: 'invalid_json' })
    const r = adminGrantCredits(id, body.amount, body.label)
    if (!r.ok) {
      const status = r.error === 'user_not_found' ? 404 : 400
      return json(res, status, { code: status, error: r.error })
    }
    return json(res, 200, { code: 0, data: r })
  }

  
  const memberPath = /^\/api\/admin\/users\/([^/]+)\/member$/.exec(url.pathname)
  if (memberPath && req.method === 'POST') {
    const id = decodeURIComponent(memberPath[1])
    if (!findById(id)) {
      return json(res, 404, { code: 404, error: 'user_not_found' })
    }
    const body = await readJsonBody(req, readBody)
    if (!body) return json(res, 400, { code: 400, error: 'invalid_json' })
    const planId = String(body.planId || 'standard')
    const cycle = String(body.cycle || 'monthly')
    const r = activatePlan(id, planId, cycle)
    if (!r.ok) return json(res, 400, { code: 400, error: r.error || 'activate_failed' })
    return json(res, 200, {
      code: 0,
      data: { ok: true, member: r.member, user: mapUser(findById(id)) },
    })
  }
  if (memberPath && req.method === 'DELETE') {
    const id = decodeURIComponent(memberPath[1])
    const r = revokeMember(id)
    if (!r.ok) {
      const status = r.error === 'user_not_found' ? 404 : 409
      return json(res, status, { code: status, error: r.error })
    }
    return json(res, 200, {
      code: 0,
      data: { ok: true, user: mapUser(findById(id)) },
    })
  }

  
  if (url.pathname === '/api/admin/orders' && req.method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    const status = (url.searchParams.get('status') || '').trim()
    const channel = (url.searchParams.get('channel') || '').trim()
    const plan = (url.searchParams.get('plan') || '').trim()
    const source = (url.searchParams.get('source') || '').trim()
    const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1)
    const pageSize = Math.min(
      100,
      Math.max(1, Number(url.searchParams.get('pageSize') || 20) || 20),
    )
    let items = listOrders().map(mapOrder)
    if (status) items = items.filter((o) => o.status === status)
    if (source) items = items.filter((o) => o.source === source)
    if (channel) items = items.filter((o) => o.channel === channel)
    if (plan) items = items.filter((o) => o.plan === plan || String(o.plan).includes(plan))
    if (q) {
      items = items.filter((o) =>
        `${o.out_trade_no} ${o.account || ''} ${o.name || ''} ${o.trade_no || ''} ${o.user_id}`
          .toLowerCase()
          .includes(q),
      )
    }
    const total = items.length
    const start = (page - 1) * pageSize
    return json(res, 200, {
      code: 0,
      data: {
        items: items.slice(start, start + pageSize),
        total,
        page,
        pageSize,
      },
    })
  }

  
  if (url.pathname === '/api/admin/orders/manual' && req.method === 'GET') {
    const orders = listOrders()
      .filter((o) => o.status === 'pending')
      .map((o) => ({
        outTradeNo: o.id,
        account: o.userEmail || o.userName || null,
        plan: o.cycle || o.refId || o.kind,
        name: o.label,
        money: String(o.price ?? ''),
        createdAt: o.createdAt || '',
      }))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    return json(res, 200, { code: 0, data: { orders } })
  }

  
  if (url.pathname === '/api/admin/orders/manual/settle' && req.method === 'POST') {
    const body = await readJsonBody(req, readBody)
    if (!body) return json(res, 400, { code: 400, error: 'invalid_json' })
    const outTradeNo = String(body.out_trade_no || '').trim()
    if (!outTradeNo) {
      return json(res, 400, { code: 400, error: 'invalid_order', message: 'out_trade_no required' })
    }
    const r = await confirmOrder(outTradeNo)
    if (!r.ok) {
      const status = r.error === '没有这张订单' ? 404 : 400
      return json(res, status, { code: status, error: r.error || 'confirm_failed' })
    }
    return json(res, 200, { code: 0, data: { ok: true, out_trade_no: outTradeNo } })
  }

  const confirmPath = /^\/api\/admin\/orders\/([^/]+)\/confirm$/.exec(url.pathname)
  if (confirmPath && req.method === 'POST') {
    const id = decodeURIComponent(confirmPath[1])
    const r = await confirmOrder(id)
    if (!r.ok) {
      const status = r.error === '没有这张订单' ? 404 : 400
      return json(res, status, { code: status, error: r.error || 'confirm_failed' })
    }
    return json(res, 200, { code: 0, data: { ok: true, out_trade_no: id } })
  }

  const cancelPath = /^\/api\/admin\/orders\/([^/]+)\/cancel$/.exec(url.pathname)
  if (cancelPath && req.method === 'POST') {
    const id = decodeURIComponent(cancelPath[1])
    const r = await cancelOrder(id)
    if (!r.ok) {
      const status = r.error === '没有这张订单' ? 404 : 400
      return json(res, status, { code: status, error: r.error || 'cancel_failed' })
    }
    return json(res, 200, { code: 0, data: { ok: true, out_trade_no: id } })
  }

  
  if (url.pathname === '/api/admin/stats/overview' && req.method === 'GET') {
    const users = Object.values(readUsers())
    const usersTotal = users.length
    let proActive = 0
    let trialActive = 0
    for (const u of users) {
      const m = memberStatus(u.id)
      if (m?.active) proActive += 1
      else if (trialStatus(u.id).active) trialActive += 1
    }

    const todayMs = dayStartMs(0)
    const weekMs = Date.now() - 7 * 24 * 3600 * 1000
    const mtdMs = monthStartMs()
    let newUsersToday = 0
    let newUsers7d = 0
    for (const u of users) {
      if (inRange(u.createdAt, todayMs)) newUsersToday += 1
      if (inRange(u.createdAt, weekMs)) newUsers7d += 1
    }

    const orders = Object.values(readOrders())
    let paidOrdersToday = 0
    let paidAmountToday = 0
    let paidOrders7d = 0
    let paidAmount7d = 0
    let paidOrdersMtd = 0
    let paidAmountMtd = 0
    let manualPending = 0
    for (const o of orders) {
      if (o.status === 'pending') manualPending += 1
      if (o.status !== 'paid') continue
      const paidAt = o.paidAt || o.createdAt
      const price = Number(o.price) || 0
      if (inRange(paidAt, todayMs)) {
        paidOrdersToday += 1
        paidAmountToday += price
      }
      if (inRange(paidAt, weekMs)) {
        paidOrders7d += 1
        paidAmount7d += price
      }
      if (inRange(paidAt, mtdMs)) {
        paidOrdersMtd += 1
        paidAmountMtd += price
      }
    }

    const spendByUser = new Map()
    const allCredits = readCredits()
    for (const [uid, acct] of Object.entries(allCredits)) {
      const ledger = Array.isArray(acct?.ledger) ? acct.ledger : []
      let spent = 0
      for (const row of ledger) {
        if (row.kind !== 'out') continue
        if (!inRange(row.at, weekMs)) continue
        spent += Math.abs(Number(row.amount) || 0)
      }
      if (spent > 0) spendByUser.set(uid, spent)
    }
    const copyTop7d = [...spendByUser.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([user_id, copies]) => {
        const u = findById(user_id)
        return {
          user_id,
          account: u?.email || u?.name || `#${user_id}`,
          copies,
        }
      })

    
    let activated = 0
    const signupBySource = {}
    let invited = 0
    for (const u of users) {
      const meta = userMetaOf(u.id)
      if (meta.firstDraftAt || meta.firstPublishAt) activated += 1
      if (meta.invitedBy) invited += 1
      const src = meta.signupSource?.source || meta.clientSource || 'direct'
      signupBySource[src] = (signupBySource[src] || 0) + 1
    }
    const inviteShare = usersTotal ? Number((invited / usersTotal).toFixed(4)) : 0

    
    let waitlistTotal = 0
    try {
      const w = JSON.parse(readFileSync(join(storeDir(), 'waitlist.json'), 'utf8'))
      waitlistTotal = Array.isArray(w?.items) ? w.items.length : 0
    } catch {  }

    return json(res, 200, {
      code: 0,
      data: {
        usersTotal,
        proActive,
        trialActive,
        newUsersToday,
        newUsers7d,
        paidOrdersToday,
        paidAmountToday: Number(paidAmountToday.toFixed(2)),
        paidOrders7d,
        paidAmount7d: Number(paidAmount7d.toFixed(2)),
        paidOrdersMtd,
        paidAmountMtd: Number(paidAmountMtd.toFixed(2)),
        manualPending,
        copyTop7d,
        activation: activated,
        activationRate: usersTotal ? Number((activated / usersTotal).toFixed(4)) : 0,
        signupBySource,
        inviteShare,
        waitlistTotal,
      },
    })
  }

  
  if (url.pathname === '/api/admin/earlybird') {
    if (req.method === 'GET') {
      const codeParam = (url.searchParams.get('code') || '').trim()
      if (codeParam) {
        const hit = lookupEarlybirdCode(codeParam)
        if (!hit) {
          return json(res, 404, { code: 404, error: 'earlybird_not_found', message: 'earlybird code not found' })
        }
        return json(res, 200, { code: 0, data: hit })
      }
      return json(res, 200, { code: 0, data: earlybirdStats() })
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req, readBody)
      const n = Math.min(500, Math.max(1, Number(body?.n) || 100))
      return json(res, 200, { code: 0, data: generateEarlybirdCodes(n) })
    }
    return json(res, 405, { code: 405, error: 'method_not_allowed' })
  }

  
  if (url.pathname === '/api/admin/waitlist' && req.method === 'GET') {
    let items = []
    try {
      const o = JSON.parse(readFileSync(join(storeDir(), 'waitlist.json'), 'utf8'))
      items = Array.isArray(o?.items) ? o.items : []
    } catch {  }
    return json(res, 200, { code: 0, data: { total: items.length, items } })
  }

  
  if (url.pathname === '/api/admin/stats/series' && req.method === 'GET') {
    const result = buildLoopSeries({
      from: url.searchParams.get('from') || undefined,
      granularity: url.searchParams.get('granularity') || undefined,
      orders: Object.values(readOrders()),
      to: url.searchParams.get('to') || undefined,
      users: Object.values(readUsers()),
    })
    if (!result) return json(res, 400, { code: 400, error: 'invalid-range' })
    return json(res, 200, { code: 0, data: result })
  }

  return json(res, 405, { code: 405, error: 'method_not_allowed', message: 'unsupported' })
}
