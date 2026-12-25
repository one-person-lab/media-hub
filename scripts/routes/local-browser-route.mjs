import { randomBytes } from 'node:crypto'
import { humanize } from '../error-catalog.mjs'

const OPEN_PATH = '/__local-browser/open'
const COOKIE = 'loop_local_browser'
const LINK_TTL_MS = 60_000
const makeToken = () => randomBytes(24).toString('base64url')

function browserCookie(req) {
  return String(req.headers.cookie || '').match(/(?:^|;\s*)loop_local_browser=([\w-]+)(?:;|$)/)?.[1] || ''
}

function loopbackHost(req) {
  const host = String(req.headers.host || '')
  return /^127\.0\.0\.1:\d+$/.test(host) && req.socket.remoteAddress === '127.0.0.1' ? host : ''
}

export function createLocalBrowserRoutes({ json, desktopSession, cloudToken }) {
  let pending = null
  let browser = null

  function revoke() {
    pending = null
    browser = null
  }

  function user(req) {
    if (!browser || !loopbackHost(req) || browserCookie(req) !== browser.token) return null
    if (browser.cloudToken !== cloudToken()) {
      revoke()
      return null
    }
    return browser.user
  }

  function open(req, res, url) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const host = loopbackHost(req)
    const error = humanize({ ok: false, error: '无法在浏览器打开本机工作区' })
    if (req.method === 'POST') {
      const session = host && req.headers.origin === `http://${host}` && desktopSession(req)
      if (!session) return json(res, 403, error)
      pending = { ...session, token: makeToken(), expiresAt: Date.now() + LINK_TTL_MS }
      return json(res, 200, { ok: true, path: `${OPEN_PATH}?ticket=${pending.token}` })
    }
    if (req.method !== 'GET') return json(res, 405, error)

    if (!host || !pending || url.searchParams.get('ticket') !== pending.token
      || pending.expiresAt < Date.now() || pending.cloudToken !== cloudToken()) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end(`${error.error}，${error.action}。`)
    }
    browser = { user: pending.user, cloudToken: pending.cloudToken, token: makeToken() }
    pending = null
    res.writeHead(303, {
      'Set-Cookie': `${COOKIE}=${browser.token}; Path=/; HttpOnly; SameSite=Strict`,
      Location: '/',
    })
    res.end()
  }

  function logout(req, res) {
    if (user(req)) revoke()
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`)
    return json(res, 200, { ok: true })
  }

  return { openPath: OPEN_PATH, open, hasCookie: (req) => !!browserCookie(req), user, logout, revoke }
}
