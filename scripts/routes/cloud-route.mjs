
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CODE_TTL_SEC, RESEND_SEC, SESSION_TTL_SEC, emailProblem, findById, findOrCreateByEmail, findOrCreateByWechat, issueCode,
  normalizeEmail, parseAllowEmails, emailAllowed, publicUser, readSession,
  redeemCode, resendWaitSec, sessionCookieValue, sessionSecret, setUserAvatar, signSession,
} from '../auth-core.mjs'
import { sendLoginCode, mailConfigured } from '../mail-core.mjs'
import { ensureAccount, memberStatus } from '../credits-core.mjs'
import { storeDir } from '../data-root.mjs'
import {
  bindInvite, inviteCodeFromLogin, inviteCodeOf, inviteUrlOf, markActivation,
  markClientSource, markSignupSource, redeemEarlybird,
} from '../analytics-core.mjs'
import { openSignup } from './auth-route.mjs'


const CLIENT_TOKEN_TTL_SEC = 90 * 24 * 3600
const CLOUD_URL = () => String(process.env.WORKBENCH_CLOUD_URL || 'https://media.buildhub.cn').replace(/\/+$/, '')

export const cloudBaseUrl = CLOUD_URL
const SESSION_FILE = () => join(storeDir(), 'cloud-session.json')


export const CLOUD_PUBLIC_PATHS = new Set([
  '/__cloud/code', '/__cloud/verify', '/__cloud/oauth', '/__cloud/session', '/__cloud/logout',
  '/__cloud/refresh', '/__cloud/activate', '/__invite/mine', '/__invite/redeem',
  '/__waitlist',
])

const say = (res, status, obj) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.statusCode = status
  res.end(JSON.stringify(obj))
}
const okJson = (res, obj) => say(res, 200, { ok: true, ...obj })
const failJson = (res, status, error, extra = {}) => say(res, status, { ok: false, error, ...extra })

const bearerUser = (req) => {
  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''))
  const uid = m ? readSession(sessionSecret(), m[1].trim())?.userId : null
  return uid ? findById(uid) : null
}


function cloudOpenTo(email, remote) {
  const allow = parseAllowEmails(process.env.WORKBENCH_ALLOW_EMAILS)
  if (allow.length) return emailAllowed(email, allow)
  return !remote || openSignup()
}

function tierOf(userId) {
  return memberStatus(userId)?.active ? 'pro' : 'free'
}

function memberView(userId) {
  const m = memberStatus(userId)
  return m ? { planId: m.planId, planName: m.planName, cycle: m.cycle, active: m.active, expiresAt: m.expiresAt, lifetime: !!m.lifetime } : null
}

function inviteView(userId, cloud) {
  if (!userId) return null
  return { code: inviteCodeOf(userId), url: inviteUrlOf(userId, { cloud }) }
}


async function afterLogin(user, p, { remote, cloud }) {
  if (p.source && typeof p.source === 'object') markSignupSource(user.id, p.source)
  if (p.clientSource) markClientSource(user.id, p.clientSource)
  
  const inviteCode = inviteCodeFromLogin(p)
  if (inviteCode) bindInvite(user.id, inviteCode)
  else {
    const channel = String(p.inviteOrChannel || p.invite || '').trim()
    if (channel) markClientSource(user.id, channel)
  }
  ensureAccount(user.id)
  return {
    user: publicUser(user),
    token: signSession(sessionSecret(), user.id, CLIENT_TOKEN_TTL_SEC),
    tier: tierOf(user.id),
    member: memberView(user.id),
    invite: inviteView(user.id, cloud),
  }
}



async function cloudCode(req, res, { remote, readBody, errText, logger, maskEmail }) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  let p
  try { p = JSON.parse((await readBody(req)) || '{}') } catch { return failJson(res, 400, '邮箱格式不对') }
  const bad = emailProblem(p.email)
  if (bad) return failJson(res, 400, bad)
  if (!cloudOpenTo(p.email, remote)) return failJson(res, 403, '该邮箱不在白名单内')
  const issued = issueCode(p.email)
  if (issued.error === 'too_fast') return failJson(res, 429, `验证码已发送，请 ${issued.waitSec} 秒后重试`, { resendIn: issued.waitSec })
  if (issued.error) return failJson(res, 400, '邮箱格式不正确')
  if (!mailConfigured()) {
    if (remote) return failJson(res, 503, '服务器未配置邮件服务')
    logger?.info?.(`[cloud] 本机未配发件箱，${maskEmail ? maskEmail(p.email) : p.email} 的登录码：${issued.code}`)
    return okJson(res, { mailSent: false, ttlSec: CODE_TTL_SEC, resendSec: RESEND_SEC })
  }
  try {
    const sent = await sendLoginCode(normalizeEmail(p.email), issued.code)
    if (!sent.ok) {
      logger?.info?.(`[cloud] 发信失败 ${sent.error}`)
      return failJson(res, 502, '验证码发不出去，稍后再试')
    }
  } catch (e) {
    logger?.info?.(`[cloud] 发信异常 ${errText(e)}`)
    return failJson(res, 502, '验证码发不出去，稍后再试')
  }
  logger?.info?.(`[cloud] 已发登录码到 ${maskEmail ? maskEmail(p.email) : p.email}`)
  okJson(res, { mailSent: true, ttlSec: CODE_TTL_SEC, resendSec: RESEND_SEC })
}

async function cloudVerify(req, res, { remote, readBody, logger, maskEmail }) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  let p
  try { p = JSON.parse((await readBody(req)) || '{}') } catch { return failJson(res, 400, '邮箱格式不对') }
  if (!cloudOpenTo(p.email, remote)) return failJson(res, 403, '该邮箱不在白名单内')
  const r = redeemCode(p.email, p.code)
  if (!r.ok) {
    const sayMap = {
      invalid_email: '邮箱格式不对', no_code: '还没发验证码，或这码已经作废',
      expired: '这码过期了，重新发一封', bad_code: '验证码不对', too_many: '错过太多次，重新发一封',
    }
    return failJson(res, 401, sayMap[r.reason] || '验证码不对', { reason: r.reason, resendIn: resendWaitSec(p.email) })
  }
  const user = await findOrCreateByEmail(p.email)
  logger?.info?.(`[cloud] 客户端登录 ${maskEmail ? maskEmail(user.email) : user.email}`)
  okJson(res, await afterLogin(user, p, { remote, cloud: CLOUD_URL() }))
}

async function cloudSession(req, res, userOf) {
  if (req.method !== 'GET') return failJson(res, 405, 'GET only')
  const u = userOf(req)
  if (!u) return failJson(res, 401, '登录已失效，请重新登录')
  okJson(res, {
    user: publicUser(u),
    tier: tierOf(u.id),
    member: memberView(u.id),
    invite: inviteView(u.id, CLOUD_URL()),
  })
}

async function cloudActivate(req, res, { readBody }, userOf) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  const u = userOf(req)
  if (!u) return failJson(res, 401, '登录已失效，请重新登录')
  let p = {}
  try { p = JSON.parse((await readBody(req)) || '{}') } catch {  }
  const r = await markActivation(u.id, p.kind)
  okJson(res, r.ok ? { recorded: true } : { recorded: false })
}

function inviteMine(req, res, userOf) {
  if (req.method !== 'GET') return failJson(res, 405, 'GET only')
  const u = userOf(req)
  if (!u) return failJson(res, 401, '请先登录')
  okJson(res, { invite: inviteView(u.id, CLOUD_URL()) })
}

async function inviteRedeem(req, res, { readBody, logger }, userOf) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  const u = userOf(req)
  if (!u) return failJson(res, 401, '请先登录')
  let p = {}
  try { p = JSON.parse((await readBody(req)) || '{}') } catch {  }
  const r = await redeemEarlybird(u.id, p.code)
  if (!r.ok) return failJson(res, 400, r.error || '兑换失败')
  logger?.info?.(`[cloud] 早鸟码兑换 ${u.id} +${r.days} 天`)
  okJson(res, { days: r.days, tier: tierOf(u.id), member: memberView(u.id) })
}


const WAITLIST_FILE = () => join(storeDir(), 'waitlist.json')

function readWaitlist() {
  try {
    const o = JSON.parse(readFileSync(WAITLIST_FILE(), 'utf8'))
    return Array.isArray(o?.items) ? o.items : []
  } catch {
    return []
  }
}

function writeWaitlist(items) {
  const file = WAITLIST_FILE()
  mkdirSync(storeDir(), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ items }, null, 1), { mode: 0o600 })
  renameSync(tmp, file)
}

async function waitlist(req, res, { readBody, logger }) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  let p = {}
  try { p = JSON.parse((await readBody(req)) || '{}') } catch { return failJson(res, 400, '格式不对') }
  const contact = String(p.contact || '').trim().slice(0, 120)
  const platform = String(p.platform || '').trim().slice(0, 40)
  if (!contact) return failJson(res, 400, '留个邮箱或微信号就行')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$|^\S{5,40}$/.test(contact)) return failJson(res, 400, '联系方式格式不对')
  const items = readWaitlist()
  if (items.some((x) => x.contact === contact)) return okJson(res, { saved: true, dup: true })
  const utm = p.utm && typeof p.utm === 'object'
    ? Object.fromEntries(Object.entries(p.utm).map(([k, v]) => [String(k).slice(0, 30), String(v).slice(0, 120)]).slice(0, 12))
    : null
  items.push({ contact, platform, utm, at: new Date().toISOString() })
  writeWaitlist(items)
  logger?.info?.(`[waitlist] +1 ${platform || '-'} ${contact.slice(0, 3)}***`)
  okJson(res, { saved: true })
}



export function readCloudSession() {
  try {
    const o = JSON.parse(readFileSync(SESSION_FILE(), 'utf8'))
    return o && o.token ? o : null
  } catch {
    return null
  }
}

export function clearCloudSession() {
  try {
    rmSync(SESSION_FILE(), { force: true })
  } catch {  }
}

export function writeCloudSession(s) {
  const file = SESSION_FILE()
  mkdirSync(storeDir(), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o600 })
  renameSync(tmp, file)
}

export function updateCloudSession(patch) {
  const cur = readCloudSession()
  if (!cur) return null
  const next = { ...cur, ...patch }
  writeCloudSession(next)
  return next
}

async function cloudFetch(path, { method = 'GET', body, token } = {}, { json, errText }) {
  const ctrl = new AbortController()
  const killer = setTimeout(() => ctrl.abort(), 15_000)
  try {
    const resp = await fetch(`${CLOUD_URL()}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    })
    const data = await resp.json().catch(() => ({}))
    return { status: resp.status, data }
  } catch (e) {
    return { status: 0, data: { ok: false, error: `连不上云端：${errText(e)}` } }
  } finally {
    clearTimeout(killer)
  }
}

async function proxyCode(req, res, deps) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  let p = {}
  try { p = JSON.parse((await deps.readBody(req)) || '{}') } catch {  }
  const r = await cloudFetch('/__cloud/code', { method: 'POST', body: { email: p.email } }, deps)
  say(res, r.status || 502, r.data)
}

async function bindLocalDesktopSession(req, res, cloudData, token) {
  const cu = cloudData.user || {}
  writeCloudSession({
    token,
    userId: cu.id || '',
    email: cu.email || '',
    name: cu.name || '',
    wechatBound: !!cu.wechatBound,
    hasEmail: cu.hasEmail !== undefined ? !!cu.hasEmail : !!cu.email,
    tier: cloudData.tier || 'free',
    member: cloudData.member || null,
    invite: cloudData.invite || null,
    at: new Date().toISOString(),
  })
  let localUser = null
  if (cu.email) {
    localUser = await findOrCreateByEmail(cu.email)
  } else if (cu.id) {
    localUser = await findOrCreateByWechat({ id: cu.id, name: cu.name || '微信用户', picture: cu.avatar })
  }
  if (localUser && cu.avatar && localUser.avatar !== cu.avatar) {
    try {
      await setUserAvatar(localUser.id, cu.avatar)
      localUser.avatar = cu.avatar
    } catch {  }
  }
  if (localUser) {
    const secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || !!req.socket?.encrypted
    res.setHeader('Set-Cookie', sessionCookieValue(signSession(sessionSecret(), localUser.id), { maxAgeSec: SESSION_TTL_SEC, secure }))
    return { ...cu, ...publicUser(localUser), name: cu.name || localUser.name, wechatBound: !!cu.wechatBound || !!localUser.wechatId }
  }
  return cu
}

async function proxyVerify(req, res, deps) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  let p = {}
  try { p = JSON.parse((await deps.readBody(req)) || '{}') } catch { return failJson(res, 400, '邮箱格式不对') }
  const r = await cloudFetch('/__cloud/verify', {
    method: 'POST',
    body: {
      email: p.email, code: p.code,
      inviteOrChannel: p.inviteOrChannel || p.invite || '',
      source: p.source || null,
      
      clientSource: p.clientSource || 'desktop',
    },
  }, deps)
  if (r.data?.ok && r.data.token) {
    r.data.user = await bindLocalDesktopSession(req, res, r.data, r.data.token)
  }
  say(res, r.status || 502, r.data)
}

async function proxyOAuth(req, res, deps) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  let p = {}
  try { p = JSON.parse((await deps.readBody(req)) || '{}') } catch { return failJson(res, 400, '参数格式不对') }
  const provider = String(p.provider || '').trim()
  if (!['wechat', 'github', 'google'].includes(provider)) {
    return failJson(res, 400, '不支持的登录方式')
  }
  const embUrl = process.env.MEDIA_HUB_EMBEDDED_BROWSER_URL
  const embToken = process.env.MEDIA_HUB_EMBEDDED_BROWSER_TOKEN
  if (!embUrl || !embToken) {
    return failJson(res, 503, '请在桌面客户端内使用第三方登录')
  }
  let rpc
  try {
    const resp = await fetch(`${embUrl}/cloudOAuth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-embedded-browser-token': embToken,
      },
      body: JSON.stringify({ provider, cloudUrl: CLOUD_URL() }),
    })
    rpc = await resp.json()
  } catch (e) {
    return failJson(res, 502, `无法拉起登录页签：${deps.errText(e)}`)
  }
  if (!rpc?.ok || !rpc?.data?.ok) {
    if (rpc?.data?.cancelled) return say(res, 200, { ok: false, cancelled: true })
    const failedReason = {
      github: '连接 GitHub 登录服务超时或失败，请重试，或改用微信 / 邮箱登录',
      google: '连接 Google 登录服务超时或失败，请重试，或改用微信 / 邮箱登录',
      wechat: '微信登录未完成，请重试，或改用邮箱登录',
      state: '登录状态校验已过期，请重新点击登录',
      denied: '已取消授权，请重新登录',
      notallowed: '当前账号暂未开通访问权限，请换一个账号或联系管理员',
    }[String(rpc?.data?.failed || '')]
    return failJson(res, 401, rpc?.data?.error || failedReason || rpc?.error || '登录未完成，请重试', rpc?.data?.failed ? { failed: rpc.data.failed } : {})
  }
  const tok = String(rpc.data.token || '')
  const sessionRes = await cloudFetch('/__cloud/session', { token: tok }, deps)
  if (!sessionRes.data?.ok || !sessionRes.data.user) {
    return failJson(res, 401, sessionRes.data?.error || '获取账号信息失败，请重试')
  }
  const mergedUser = await bindLocalDesktopSession(req, res, sessionRes.data, tok)
  deps.logger?.info?.(`[cloud] 客户端 ${provider} 登录 ${mergedUser.name || mergedUser.email || mergedUser.id}`)
  okJson(res, {
    user: mergedUser,
    tier: sessionRes.data.tier || 'free',
    member: sessionRes.data.member || null,
    invite: sessionRes.data.invite || null,
  })
}

function proxySession(req, res) {
  if (req.method !== 'GET') return failJson(res, 405, 'GET only')
  const s = readCloudSession()
  if (!s?.token) return okJson(res, { loggedIn: false })
  okJson(res, {
    loggedIn: true,
    user: { id: s.userId, email: s.email },
    tier: s.tier || 'free',
    member: s.member || null,
    invite: s.invite || null,
  })
}

async function proxyLogout(req, res) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  clearCloudSession()
  const secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || !!req.socket?.encrypted
  res.setHeader('Set-Cookie', sessionCookieValue('', { maxAgeSec: 0, secure }))
  okJson(res, {})
}


async function proxyRefresh(req, res, deps) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  const s = readCloudSession()
  if (!s?.token) return failJson(res, 401, '还未登录')
  const r = await cloudFetch('/__cloud/session', { token: s.token }, deps)
  if (r.status === 401 || r.data?.ok === false) {
    try {
      const { rmSync } = await import('node:fs')
      rmSync(SESSION_FILE(), { force: true })
    } catch {  }
    return failJson(res, 401, r.data?.error || '登录已失效，请重新登录')
  }
  if (r.data?.ok) {
    writeCloudSession({ ...s, tier: r.data.tier || 'free', member: r.data.member || null, invite: r.data.invite || null, userId: r.data.user?.id || s.userId, email: r.data.user?.email || s.email })
  }
  say(res, 200, r.data)
}

async function proxyActivate(req, res, deps) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  const s = readCloudSession()
  if (!s?.token) return okJson(res, { recorded: false, reason: '未登录' })
  let p = {}
  try { p = JSON.parse((await deps.readBody(req)) || '{}') } catch {  }
  const r = await cloudFetch('/__cloud/activate', { method: 'POST', token: s.token, body: { kind: p.kind } }, deps)
  say(res, r.status || 502, r.data)
}

async function proxyInvite(req, res, deps, redeem) {
  const s = readCloudSession()
  if (!s?.token) return failJson(res, 401, '请先登录')
  if (redeem) {
    if (req.method !== 'POST') return failJson(res, 405, 'POST only')
    let p = {}
    try { p = JSON.parse((await deps.readBody(req)) || '{}') } catch {  }
    const r = await cloudFetch('/__invite/redeem', { method: 'POST', token: s.token, body: { code: p.code } }, deps)
    if (r.data?.ok) {
      const cur = readCloudSession() || {}
      writeCloudSession({ ...cur, tier: r.data.tier || cur.tier, member: r.data.member || cur.member })
    }
    return say(res, r.status || 502, r.data)
  }
  if (req.method !== 'GET') return failJson(res, 405, 'GET only')
  const r = await cloudFetch('/__invite/mine', { token: s.token }, deps)
  say(res, r.status || 502, r.data)
}

async function proxyWaitlist(req, res, deps) {
  if (req.method !== 'POST') return failJson(res, 405, 'POST only')
  let p = {}
  try { p = JSON.parse((await deps.readBody(req)) || '{}') } catch { return failJson(res, 400, '格式不对') }
  const r = await cloudFetch('/__waitlist', { method: 'POST', body: p }, deps)
  say(res, r.status || 502, r.data)
}


export function createCloudRoutes(deps) {
  const { remote, logger, readBody, errText, maskEmail, currentUser } = deps
  const d = { readBody, errText, logger, maskEmail }
  
  const userOf = (req) => bearerUser(req) || (currentUser ? currentUser(req) : null)
  const route = (req, res, url) => {
    const path = url.pathname
    if (remote) {
      if (path === '/__cloud/code') return cloudCode(req, res, { remote, readBody, errText, logger, maskEmail })
      if (path === '/__cloud/verify') return cloudVerify(req, res, { remote, readBody, logger, maskEmail })
      if (path === '/__cloud/session') return cloudSession(req, res, userOf)
      if (path === '/__cloud/activate') return cloudActivate(req, res, { readBody }, userOf)
      if (path === '/__invite/mine') return inviteMine(req, res, userOf)
      if (path === '/__invite/redeem') return inviteRedeem(req, res, { readBody, logger }, userOf)
      if (path === '/__waitlist') return waitlist(req, res, { readBody, logger })
      return failJson(res, 404, 'not found')
    }
    if (path === '/__cloud/code') return proxyCode(req, res, d)
    if (path === '/__cloud/verify') return proxyVerify(req, res, d)
    if (path === '/__cloud/oauth') return proxyOAuth(req, res, d)
    if (path === '/__cloud/session') return proxySession(req, res)
    if (path === '/__cloud/logout') return proxyLogout(req, res)
    if (path === '/__cloud/refresh') return proxyRefresh(req, res, d)
    if (path === '/__cloud/activate') return proxyActivate(req, res, d)
    if (path === '/__invite/mine') return proxyInvite(req, res, d, false)
    if (path === '/__invite/redeem') return proxyInvite(req, res, d, true)
    if (path === '/__waitlist') return proxyWaitlist(req, res, d)
    return failJson(res, 404, 'not found')
  }
  return { cloudApi: (req, res, url) => route(req, res, url) }
}
