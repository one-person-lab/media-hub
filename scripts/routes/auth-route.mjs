
import { randomBytes, timingSafeEqual } from 'node:crypto'
import {
  SESSION_COOKIE, SESSION_TTL_SEC, emailProblem, normalizeEmail,
  signSession, readSession, shouldRenewSession, sessionCookieValue, parseCookies, publicUser,
  findOrCreateByEmail, findOrCreateByGithub, findOrCreateByGoogle, findOrCreateByWechat, sessionSecret,
  issueCode, redeemCode, resendWaitSec, CODE_TTL_SEC, RESEND_SEC,
  parseAllowEmails, emailAllowed,
  bindWechatToUser, bindEmailToUser, updateUserName,
} from '../auth-core.mjs'
import { sendLoginCode, mailConfigured } from '../mail-core.mjs'
import { githubConfigured, authorizeUrl, exchangeCode, githubIdentity } from '../github-auth-core.mjs'
import { googleConfigured, pkcePair, authorizeUrl as googleAuthorizeUrl, exchangeCode as googleExchangeCode, googleIdentity } from '../google-auth-core.mjs'
import { wechatConfigured, authorizeUrl as wechatAuthorizeUrl, exchangeCode as wechatExchangeCode, wechatIdentity } from '../wechat-auth-core.mjs'
import { dailyLoginGrant, peekBalance, hasPlatformAccess, memberStatus } from '../credits-core.mjs'
import { wechatPayConfigured } from '../wechat-pay-core.mjs'
import { bindInvite, inviteCodeFromLogin, markClientSource, markSignupSource, inviteCodeOf, inviteUrlOf } from '../analytics-core.mjs'

export const AUTH_ROUTES = new Set([
  '/__auth/code', '/__auth/verify', '/__auth/logout', '/__auth/me', '/__auth/profile',
  '/__auth/github', '/__auth/github/callback',
  '/__auth/google', '/__auth/google/callback',
  '/__auth/wechat', '/__auth/wechat/callback',
  '/__auth/bind/wechat', '/__auth/bind/email/code', '/__auth/bind/email/verify',
])

const WX_BIND_COOKIE = 'mh_wx_bind'

export function openSignup() {
  const v = String(process.env.WORKBENCH_OPEN_SIGNUP || '').trim().toLowerCase()
  return v === '1' || v === 'true' || v === 'yes'
}


export function createAuthRoutes(deps) {
  const {
    remote, logger, readBody, errText, authJson, maskEmail, currentUser,
    clearCloudSession, getCloudMember, cloudBaseUrl, readCloudSession, updateCloudSession,
  } = deps

  const openTo = (email) => {
    const allow = parseAllowEmails(process.env.WORKBENCH_ALLOW_EMAILS)
    if (allow.length) return emailAllowed(email, allow)
    return !remote || openSignup()
  }

  const openToWechat = (id) => {
    const list = String(process.env.WORKBENCH_ALLOW_WECHAT || '').split(',').map((s) => s.trim()).filter(Boolean)
    if (list.length) return list.includes('*') || list.includes(String(id || ''))
    return !remote || openSignup()
  }

  const isSecureReq = (req) =>
    String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || !!req.socket?.encrypted

  const authCookie = (req, token, maxAgeSec) =>
    sessionCookieValue(token, { maxAgeSec, secure: isSecureReq(req) })

  const freshSessionCookie = (req, userId) =>
    authCookie(req, signSession(sessionSecret(), userId), SESSION_TTL_SEC)

  const signMeIn = (req, res, user) => {
    res.setHeader('Set-Cookie', freshSessionCookie(req, user.id))
    if (remote) dailyLoginGrant(user.id)
    return publicUser(user)
  }

  function touchSession(req, res) {
    const s = readSession(sessionSecret(), parseCookies(req.headers.cookie)[SESSION_COOKIE])
    if (!s || !shouldRenewSession(s.exp)) return
    res.setHeader('Set-Cookie', freshSessionCookie(req, s.userId))
  }

  const sayError = (res, status, message, extra = {}) => authJson(res, status, { ok: false, error: message, ...extra })

  async function authCode(req, res) {
    if (req.method !== 'POST') return sayError(res, 405, 'POST only')
    let p
    try {
      p = JSON.parse((await readBody(req)) || '{}')
    } catch {
      return sayError(res, 400, '邮箱格式不对')
    }
    const bad = emailProblem(p.email)
    if (bad) return sayError(res, 400, bad)
    if (!openTo(p.email)) return sayError(res, 403, '该邮箱不在白名单内')
    const issued = issueCode(p.email)
    if (issued.error === 'too_fast') {
      return sayError(res, 429, `验证码已发送，请 ${issued.waitSec} 秒后重试`, { resendIn: issued.waitSec })
    }
    if (issued.error) return sayError(res, 400, '邮箱格式不正确')
    if (!mailConfigured()) {
      if (remote) return sayError(res, 503, '该服务器未配置邮件服务，请先使用 GitHub 登录')
      logger.info(`[auth] 本机未配发件箱，${maskEmail(p.email)} 的登录码：${issued.code}`)
      return authJson(res, 200, { ok: true, mailSent: false, ttlSec: CODE_TTL_SEC, resendSec: RESEND_SEC })
    }
    let sent
    try {
      sent = await sendLoginCode(normalizeEmail(p.email), issued.code)
    } catch (e) {
      logger.info(`[auth] 发信抛异常 ${errText(e)}`)
      return sayError(res, 502, '验证码发不出去，稍后再试或改用 GitHub 登录')
    }
    if (!sent.ok) {
      logger.info(`[auth] 发信失败 ${sent.error}`)
      return sayError(res, 502, '验证码发不出去，稍后再试或改用 GitHub 登录')
    }
    logger.info(`[auth] 已发登录码到 ${maskEmail(p.email)}`)
    authJson(res, 200, { ok: true, mailSent: true, ttlSec: CODE_TTL_SEC, resendSec: RESEND_SEC })
  }

  async function authVerify(req, res) {
    if (req.method !== 'POST') return sayError(res, 405, 'POST only')
    let p
    try {
      p = JSON.parse((await readBody(req)) || '{}')
    } catch {
      return sayError(res, 400, '邮箱格式不对')
    }
    if (!openTo(p.email)) return sayError(res, 403, '该邮箱不在白名单内')
    const r = redeemCode(p.email, p.code)
    if (!r.ok) {
      const say = {
        invalid_email: '邮箱格式不对',
        no_code: '还没发验证码，或这码已经作废',
        expired: '这码过期了，重新发一封',
        bad_code: '验证码不对',
        too_many: '错过太多次，重新发一封',
      }[r.reason] || '验证码不对'
      return sayError(res, 401, say, { reason: r.reason, resendIn: resendWaitSec(p.email) })
    }
    const user = await findOrCreateByEmail(p.email)
    
    if (p.source && typeof p.source === 'object') markSignupSource(user.id, p.source)
    const inviteCode = inviteCodeFromLogin(p)
    if (inviteCode) bindInvite(user.id, inviteCode)
    else {
      const channel = String(p.inviteOrChannel || p.invite || '').trim()
      if (channel) markClientSource(user.id, channel)
    }
    logger.info(`[auth] 邮箱码登录 ${maskEmail(user.email)}`)
    authJson(res, 200, { ok: true, user: signMeIn(req, res, user) })
  }

  const GH_STATE_COOKIE = 'mh_gh_state'
  const GG_STATE_COOKIE = 'mh_gg_state'
  const WX_STATE_COOKIE = 'mh_wx_state'

  const oauthCallbackUrl = (req, path) => {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (req.socket?.encrypted ? 'https' : 'http')
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
    return `${proto}://${host}/${path}`
  }

  const oauthStateCookie = (req, name, value, maxAgeSec) =>
    [
      `${name}=${value || ''}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${Math.max(0, maxAgeSec)}`,
      isSecureReq(req) ? 'Secure' : '',
    ].filter(Boolean).join('; ')

  const backToWorkbench = (req, res, reason) => {
    res.setHeader('Set-Cookie', [
      oauthStateCookie(req, GH_STATE_COOKIE, '', 0),
      oauthStateCookie(req, GG_STATE_COOKIE, '', 0),
      oauthStateCookie(req, WX_STATE_COOKIE, '', 0),
    ])
    res.writeHead(302, { Location: reason ? `/?login_failed=${reason}` : '/' })
    res.end()
  }

  const ghCallbackUrl = (req) => oauthCallbackUrl(req, '__auth/github/callback')
  const ghStateCookie = (req, state, maxAgeSec) => oauthStateCookie(req, GH_STATE_COOKIE, state, maxAgeSec)

  function githubStart(req, res) {
    if (!githubConfigured()) return sayError(res, 503, '这台机器没配 GitHub 登录')
    const state = randomBytes(16).toString('hex')
    res.setHeader('Set-Cookie', ghStateCookie(req, state, 600))
    res.writeHead(302, {
      Location: authorizeUrl({
        clientId: process.env.GITHUB_CLIENT_ID,
        redirectUri: ghCallbackUrl(req),
        state,
      }),
    })
    res.end()
  }

  async function githubCallback(req, res, url) {
    const cookies = parseCookies(req.headers.cookie)
    const state = String(url.searchParams.get('state') || '')
    const want = String(cookies[GH_STATE_COOKIE] || '')
    const same = state.length > 0 && want.length === state.length &&
      timingSafeEqual(Buffer.from(want), Buffer.from(state))
    res.setHeader('Set-Cookie', ghStateCookie(req, '', 0))
    if (!same) return backToWorkbench(req, res, 'state')
    if (url.searchParams.get('error')) return backToWorkbench(req, res, 'denied')
    const code = String(url.searchParams.get('code') || '')
    if (!code) return backToWorkbench(req, res, 'nocode')
    try {
      const token = await exchangeCode({
        code,
        redirectUri: ghCallbackUrl(req),
        clientId: process.env.GITHUB_CLIENT_ID,
        clientSecret: process.env.GITHUB_CLIENT_SECRET,
      })
      const who = await githubIdentity(token)
      if (!who.id) return backToWorkbench(req, res, 'noid')
      if (!openTo(who.email)) return backToWorkbench(req, res, 'notallowed')
      const user = await findOrCreateByGithub(who)
      res.setHeader('Set-Cookie', freshSessionCookie(req, user.id))
      logger.info(`[auth] GitHub 登录 ${user.name || user.email || user.id}`)
      res.writeHead(302, { Location: '/' })
      res.end()
    } catch (e) {
      logger.info(`[auth] GitHub 登录失败：${errText(e)}`)
      backToWorkbench(req, res, 'github')
    }
  }

  const ggCallbackUrl = (req) => oauthCallbackUrl(req, '__auth/google/callback')
  const ggStateCookie = (req, value, maxAgeSec) => oauthStateCookie(req, GG_STATE_COOKIE, value, maxAgeSec)

  function googleStart(req, res) {
    if (!googleConfigured()) return sayError(res, 503, '这台机器没配 Google 登录')
    const state = randomBytes(16).toString('hex')
    const { verifier, challenge } = pkcePair()
    res.setHeader('Set-Cookie', ggStateCookie(req, `${state}.${verifier}`, 600))
    res.writeHead(302, {
      Location: googleAuthorizeUrl({
        clientId: process.env.GOOGLE_CLIENT_ID,
        redirectUri: ggCallbackUrl(req),
        state,
        codeChallenge: challenge,
      }),
    })
    res.end()
  }

  async function googleCallback(req, res, url) {
    const cookies = parseCookies(req.headers.cookie)
    const state = String(url.searchParams.get('state') || '')
    const [want, verifier = ''] = String(cookies[GG_STATE_COOKIE] || '').split('.')
    const same = state.length > 0 && want.length === state.length &&
      timingSafeEqual(Buffer.from(want), Buffer.from(state))
    if (!same) return backToWorkbench(req, res, 'g_state')
    if (url.searchParams.get('error')) return backToWorkbench(req, res, 'g_denied')
    const code = String(url.searchParams.get('code') || '')
    if (!code) return backToWorkbench(req, res, 'g_nocode')
    try {
      const token = await googleExchangeCode({
        code,
        redirectUri: ggCallbackUrl(req),
        clientId: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        codeVerifier: verifier,
      })
      const who = await googleIdentity(token)
      if (!who.id) return backToWorkbench(req, res, 'g_noid')
      if (!openTo(who.email)) return backToWorkbench(req, res, 'notallowed')
      const user = await findOrCreateByGoogle(who)
      res.setHeader('Set-Cookie', freshSessionCookie(req, user.id))
      logger.info(`[auth] Google 登录 ${user.name || user.email || user.id}`)
      res.writeHead(302, { Location: '/' })
      res.end()
    } catch (e) {
      logger.info(`[auth] Google 登录失败：${errText(e)}`)
      const net = /timeout|aborted|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ERR_NETWORK|fetch failed|socket hang up/i.test(errText(e))
      backToWorkbench(req, res, net ? 'gg_net' : 'google')
    }
  }

  const wxCallbackUrl = (req) =>
    process.env.WECHAT_CALLBACK_URL || oauthCallbackUrl(req, '__auth/wechat/callback')
  const wxStateCookie = (req, state, maxAgeSec) => oauthStateCookie(req, WX_STATE_COOKIE, state, maxAgeSec)

  function wxBindCookie(req, userId, maxAgeSec) {
    return [
      `${WX_BIND_COOKIE}=${userId ? encodeURIComponent(userId) : ''}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
      isSecureReq(req) ? 'Secure' : '',
    ].filter(Boolean).join('; ')
  }

  function startWechatOAuth(req, res, { bindUserId = '' } = {}) {
    if (!wechatConfigured()) return sayError(res, 503, '这台机器没配微信登录')
    const state = randomBytes(16).toString('hex')
    res.setHeader('Set-Cookie', [
      wxStateCookie(req, state, 600),
      wxBindCookie(req, bindUserId, bindUserId ? 600 : 0),
    ])
    res.writeHead(302, {
      Location: wechatAuthorizeUrl({
        appId: process.env.WECHAT_APP_ID,
        redirectUri: wxCallbackUrl(req),
        state,
      }),
    })
    res.end()
  }

  function wechatStart(req, res) {
    startWechatOAuth(req, res)
  }

  
  function bindWechatStart(req, res) {
    const u = currentUser(req)
    if (!u) return sayError(res, 401, '请先登录')
    if (u.wechatId) return sayError(res, 409, '已经绑过微信')
    startWechatOAuth(req, res, { bindUserId: u.id })
  }

  async function wechatCallback(req, res, url) {
    const cookies = parseCookies(req.headers.cookie)
    const state = String(url.searchParams.get('state') || '')
    const want = String(cookies[WX_STATE_COOKIE] || '')
    const same = state.length > 0 && want.length === state.length &&
      timingSafeEqual(Buffer.from(want), Buffer.from(state))
    if (!same) return backToWorkbench(req, res, 'w_state')
    if (url.searchParams.get('error')) return backToWorkbench(req, res, 'w_denied')
    const code = String(url.searchParams.get('code') || '')
    if (!code) return backToWorkbench(req, res, 'w_nocode')
    const bindTo = String(cookies[WX_BIND_COOKIE] || '').trim()
    const clearBind = wxBindCookie(req, '', 0)
    try {
      const tok = await wechatExchangeCode({
        code,
        appId: process.env.WECHAT_APP_ID,
        appSecret: process.env.WECHAT_APP_SECRET,
      })
      const who = await wechatIdentity({ accessToken: tok.access_token, openid: tok.openid, unionid: tok.unionid })
      if (!who.id) return backToWorkbench(req, res, 'w_noid')
      if (!openToWechat(who.id)) {
        logger.info(`[auth] 微信登录被拒：${who.id}（要放行就把它加进 WORKBENCH_ALLOW_WECHAT）`)
        return backToWorkbench(req, res, 'w_notallowed')
      }
      if (bindTo) {
        const r = await bindWechatToUser(bindTo, who)
        res.setHeader('Set-Cookie', [freshSessionCookie(req, bindTo), clearBind])
        if (!r.ok) {
          logger.info(`[auth] 绑定微信失败：${r.error}`)
          return backToWorkbench(req, res, 'w_bind')
        }
        logger.info(`[auth] 绑定微信 ${r.user.name || r.user.id}`)
        res.writeHead(302, { Location: '/' })
        res.end()
        return
      }
      const user = await findOrCreateByWechat(who)
      res.setHeader('Set-Cookie', [freshSessionCookie(req, user.id), clearBind])
      logger.info(`[auth] 微信登录 ${user.name || user.id}`)
      res.writeHead(302, { Location: '/' })
      res.end()
    } catch (e) {
      logger.info(`[auth] 微信登录失败：${errText(e)}`)
      backToWorkbench(req, res, 'wechat')
    }
  }

  async function proxyDesktopBindEmail(req, res, path, syncLocal) {
    const base = typeof cloudBaseUrl === 'function' ? cloudBaseUrl() : ''
    const session = typeof readCloudSession === 'function' ? readCloudSession() : null
    if (!base || !session?.token) return sayError(res, 401, '请先登录 Loop 账号')
    const raw = (await readBody(req)) || '{}'
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 15_000)
    try {
      const resp = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `mh_session=${session.token}`,
        },
        body: raw,
        signal: ctrl.signal,
      })
      const data = await resp.json().catch(() => ({ ok: false, error: `云端响应异常（${resp.status}）` }))
      if (resp.ok && data?.ok && syncLocal && data.user?.email) {
        if (typeof updateCloudSession === 'function') {
          updateCloudSession({ email: data.user.email, hasEmail: true })
        }
        const u = currentUser(req)
        if (u && !u.email) {
          try { await bindEmailToUser(u.id, data.user.email) } catch {}
        }
      }
      return authJson(res, resp.status || 502, data)
    } catch (e) {
      return sayError(res, 502, `无法连接云端：${errText(e)}`)
    } finally {
      clearTimeout(timer)
    }
  }

  async function bindEmailCode(req, res) {
    if (req.method !== 'POST') return sayError(res, 405, 'POST only')
    if (!remote && req.headers?.['x-desktop-client'] === '1' && typeof readCloudSession === 'function' && readCloudSession()?.token) {
      return proxyDesktopBindEmail(req, res, '/__auth/bind/email/code', false)
    }
    const u = currentUser(req)
    if (!u) return sayError(res, 401, '请先登录')
    if (u.email) return sayError(res, 409, '已经绑过邮箱')
    let p
    try {
      p = JSON.parse((await readBody(req)) || '{}')
    } catch {
      return sayError(res, 400, '邮箱格式不对')
    }
    const bad = emailProblem(p.email)
    if (bad) return sayError(res, 400, bad)
    if (!openTo(p.email)) return sayError(res, 403, '该邮箱不在白名单内')
    const issued = issueCode(p.email)
    if (issued.error === 'too_fast') {
      return sayError(res, 429, `验证码已发送，请 ${issued.waitSec} 秒后重试`, { resendIn: issued.waitSec })
    }
    if (issued.error) return sayError(res, 400, '邮箱格式不正确')
    if (!mailConfigured()) {
      if (remote) return sayError(res, 503, '该服务器未配置邮件服务')
      logger.info(`[auth] 本机未配发件箱，绑定码 ${maskEmail(p.email)}：${issued.code}`)
      return authJson(res, 200, { ok: true, mailSent: false, ttlSec: CODE_TTL_SEC, resendSec: RESEND_SEC })
    }
    try {
      const sent = await sendLoginCode(normalizeEmail(p.email), issued.code)
      if (!sent.ok) return sayError(res, 502, '验证码发不出去，稍后再试')
    } catch (e) {
      logger.info(`[auth] 绑定邮箱发信失败 ${errText(e)}`)
      return sayError(res, 502, '验证码发不出去，稍后再试')
    }
    authJson(res, 200, { ok: true, mailSent: true, ttlSec: CODE_TTL_SEC, resendSec: RESEND_SEC })
  }

  async function bindEmailVerify(req, res) {
    if (req.method !== 'POST') return sayError(res, 405, 'POST only')
    if (!remote && req.headers?.['x-desktop-client'] === '1' && typeof readCloudSession === 'function' && readCloudSession()?.token) {
      return proxyDesktopBindEmail(req, res, '/__auth/bind/email/verify', true)
    }
    const u = currentUser(req)
    if (!u) return sayError(res, 401, '请先登录')
    let p
    try {
      p = JSON.parse((await readBody(req)) || '{}')
    } catch {
      return sayError(res, 400, '邮箱格式不对')
    }
    const r = redeemCode(p.email, p.code)
    if (!r.ok) {
      const say = {
        invalid_email: '邮箱格式不对',
        no_code: '还没发验证码，或这码已经作废',
        expired: '这码过期了，重新发一封',
        bad_code: '验证码不对',
        too_many: '错过太多次，重新发一封',
      }[r.reason] || '验证码不对'
      return sayError(res, 401, say, { reason: r.reason })
    }
    const bound = await bindEmailToUser(u.id, p.email)
    if (!bound.ok) return sayError(res, 409, bound.error)
    logger.info(`[auth] 绑定邮箱 ${maskEmail(bound.user.email)} → ${bound.user.id}`)
    authJson(res, 200, { ok: true, user: publicUser(bound.user) })
  }

  async function updateProfile(req, res) {
    if (req.method !== 'POST') return sayError(res, 405, 'POST only')
    const u = currentUser(req)
    if (!u) return sayError(res, 401, '请先登录')
    let p = {}
    try { p = JSON.parse((await readBody(req)) || '{}') } catch { return sayError(res, 400, '参数格式不对') }
    const name = String(p.name || '').trim().slice(0, 30)
    if (!name) return sayError(res, 400, '昵称不能为空')
    const r = await updateUserName(u.id, name)
    if (!remote && typeof updateCloudSession === 'function') {
      updateCloudSession({ name })
    }
    const nextUser = r.ok ? publicUser(r.user) : { ...publicUser(u), name }
    logger.info(`[auth] 修改昵称 ${u.id} → ${name}`)
    authJson(res, 200, { ok: true, user: nextUser })
  }

  function authLogout(req, res) {
    if (req.method !== 'POST') return sayError(res, 405, 'POST only')
    res.setHeader('Set-Cookie', authCookie(req, '', 0))
    if (!remote && typeof clearCloudSession === 'function') clearCloudSession()
    authJson(res, 200, { ok: true })
  }

  function authMe(req, res) {
    const u = currentUser(req)
    const desktop = !remote && req.headers['x-desktop-client'] === '1'
    if (u && remote) dailyLoginGrant(u.id)
    const access = u && remote ? hasPlatformAccess(u.id) : null
    const cloudMember = !remote && u && typeof getCloudMember === 'function' ? getCloudMember() : null
    const member = u && remote ? memberStatus(u.id) : cloudMember
    authJson(res, 200, {
      ok: true,
      desktop,
      user: publicUser(u),
      credits: u && remote ? peekBalance(u.id) : null,
      access: access ? { ok: access.ok, via: access.via } : null,
      member: member ? { planId: member.planId, planName: member.planName, cycle: member.cycle, active: member.active, expiresAt: member.expiresAt, lifetime: !!member.lifetime } : null,
      invite: u ? { code: inviteCodeOf(u.id), url: inviteUrlOf(u.id) } : null,
      pay: { wechat: wechatPayConfigured() },
    })
  }

  return {
    touchSession,
    authCode,
    authVerify,
    githubStart,
    githubCallback,
    googleStart,
    googleCallback,
    wechatStart,
    wechatCallback,
    bindWechatStart,
    bindEmailCode,
    bindEmailVerify,
    updateProfile,
    authLogout,
    authMe,
  }
}
