
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  deleteUserByIdAsync as dbDeleteUserByIdAsync,
  findUserByEmail as dbFindUserByEmail,
  findUserById as dbFindUserById,
  readUsersMap,
  writeUsersMapAsync,
} from './users-db.mjs'


export const SESSION_COOKIE = 'mh_session'


export const SESSION_TTL_SEC = 30 * 24 * 3600


export const SESSION_RENEW_BELOW_SEC = SESSION_TTL_SEC - 24 * 3600


export const normalizeEmail = (email) => String(email || '').trim().toLowerCase()

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/


export function emailProblem(rawEmail) {
  const e = normalizeEmail(rawEmail)
  if (!e) return '邮箱没填'
  if (e.length > 254) return '这个邮箱太长了'
  if (!EMAIL_RE.test(e)) return '邮箱格式不对'
  return null
}


export function parseAllowEmails(raw) {
  return String(raw || '')
    .split(/[,\s]+/)
    .map(normalizeEmail)
    .filter((e) => e && !emailProblem(e))
}


export function emailAllowed(rawEmail, allow) {
  return allow.includes(normalizeEmail(rawEmail))
}


export const CODE_TTL_SEC = 600
export const RESEND_SEC = 60
export const MAX_CODE_ATTEMPTS = 5


export const newCode = () => String(randomInt(100000, 1000000))

export const hashCode = (code) => createHash('sha256').update(String(code)).digest('hex')

export const CODE_RE = /^\d{6}$/

function sameHash(a, b) {
  const x = Buffer.from(String(a), 'hex')
  const y = Buffer.from(String(b), 'hex')
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}


export function issueCode(rawEmail, now = Date.now()) {
  const email = normalizeEmail(rawEmail)
  if (emailProblem(email)) return { error: 'invalid_email' }
  const codes = readCodes()
  const prev = codes[email]
  const lastSent = Number(prev?.lastSentAt) || 0
  if (lastSent && now - lastSent < RESEND_SEC * 1000) {
    return { error: 'too_fast', waitSec: Math.ceil((RESEND_SEC * 1000 - (now - lastSent)) / 1000) }
  }
  const code = newCode()
  codes[email] = { codeHash: hashCode(code), expiresAt: now + CODE_TTL_SEC * 1000, attempts: 0, lastSentAt: now }
  writeCodes(codes)
  return { code, resendIn: RESEND_SEC }
}


export function redeemCode(rawEmail, input, now = Date.now()) {
  const email = normalizeEmail(rawEmail)
  if (emailProblem(email)) return { ok: false, reason: 'invalid_email' }
  if (!CODE_RE.test(String(input || ''))) return { ok: false, reason: 'no_code' }
  const codes = readCodes()
  const row = codes[email]
  if (!row) return { ok: false, reason: 'no_code' }
  if (Number(row.expiresAt) <= now) {
    delete codes[email]
    writeCodes(codes)
    return { ok: false, reason: 'expired' }
  }
  if (Number(row.attempts) >= MAX_CODE_ATTEMPTS) {
    delete codes[email]
    writeCodes(codes)
    return { ok: false, reason: 'too_many' }
  }
  if (!sameHash(row.codeHash, hashCode(input))) {
    row.attempts = Number(row.attempts) + 1
    if (row.attempts >= MAX_CODE_ATTEMPTS) delete codes[email]
    writeCodes(codes)
    return { ok: false, reason: 'bad_code' }
  }
  delete codes[email]
  writeCodes(codes)
  return { ok: true }
}


export function resendWaitSec(rawEmail, now = Date.now()) {
  const row = readCodes()[normalizeEmail(rawEmail)]
  const lastSent = Number(row?.lastSentAt) || 0
  if (!lastSent) return 0
  return Math.max(0, Math.ceil((RESEND_SEC * 1000 - (now - lastSent)) / 1000))
}

const b64url = (buf) => Buffer.from(buf).toString('base64url')


export function signSession(secret, userId, ttlSec = SESSION_TTL_SEC) {
  const payload = b64url(`${userId}.${Math.floor(Date.now() / 1000) + ttlSec}`)
  return `${payload}.${b64url(hmac(secret, payload))}`
}


export function readSession(secret, token) {
  const parts = String(token || '').split('.')
  if (parts.length !== 2) return null
  const [payload, sig] = parts
  if (!payload || !sig) return null
  const want = b64url(hmac(secret, payload))
  const a = Buffer.from(sig, 'base64url')
  const b = Buffer.from(want, 'base64url')
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  let body
  try {
    body = Buffer.from(payload, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const [userId, exp] = body.split('.')
  if (!userId || !/^\d+$/.test(exp)) return null
  if (Number(exp) * 1000 <= Date.now()) return null
  return { userId, exp: Number(exp) }
}


export function verifySession(secret, token) {
  return readSession(secret, token)?.userId ?? null
}


export function shouldRenewSession(exp, now = Date.now()) {
  return exp - Math.floor(now / 1000) < SESSION_RENEW_BELOW_SEC
}

function hmac(secret, data) {
  return createHmac('sha256', String(secret || '')).update(data).digest()
}


export function sessionCookieValue(token, { maxAgeSec = 0, secure = false } = {}) {
  return [
    `${SESSION_COOKIE}=${token || ''}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
    secure ? 'Secure' : '',
  ].filter(Boolean).join('; ')
}


export function parseCookies(header) {
  const out = {}
  for (const pair of String(header || '').split(';')) {
    const i = pair.indexOf('=')
    if (i < 0) continue
    const k = pair.slice(0, i).trim()
    if (k) out[k] = decodeURIComponent(pair.slice(i + 1).trim())
  }
  return out
}


export function resolveSessionSecret(env = process.env, readKey, writeKey) {
  const fromEnv = String(env.WORKBENCH_SESSION_SECRET || '').trim()
  if (fromEnv.length >= 16) return fromEnv
  const existing = readKey()
  if (existing && existing.trim().length >= 32) return existing.trim()
  const fresh = randomBytes(32).toString('hex')
  writeKey(fresh)
  return fresh
}


const STORE_DIR = process.env.MEDIA_HUB_STORE_DIR || join(homedir(), '.config/media-hub')
const CODES_FILE = join(STORE_DIR, 'verify-codes.json')
const SECRET_FILE = join(STORE_DIR, 'session.key')

const readKeyFile = () => {
  try {
    return readFileSync(SECRET_FILE, 'utf8')
  } catch {
    return ''
  }
}


export const sessionSecret = (() => {
  let cached = ''
  return () => cached || (cached = resolveSessionSecret(
    process.env,
    readKeyFile,
    (k) => {
      mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 })
      writeFileSync(SECRET_FILE, k + '\n', { mode: 0o600 })
    },
  ))
})()

function writeJson(file, obj) {
  mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(obj, null, 1), { mode: 0o600 })
  renameSync(tmp, file)
}

function readJson(file) {
  try {
    const o = JSON.parse(readFileSync(file, 'utf8'))
    return o && typeof o === 'object' ? o : {}
  } catch {
    return {}
  }
}

export function readUsers() {
  return readUsersMap()
}

export async function writeUsers(users) {
  await writeUsersMapAsync(users)
}

export async function deleteUserById(id) {
  return dbDeleteUserByIdAsync(id)
}

function readCodes() {
  return readJson(CODES_FILE)
}

function writeCodes(codes) {
  writeJson(CODES_FILE, codes)
}


export const publicUser = (u) => (u ? {
  id: u.id,
  email: u.email || '',
  name: u.name || '',
  createdAt: u.createdAt,
  avatar: u.avatar || '',
  wechatBound: Boolean(u.wechatId),
  hasEmail: Boolean(u.email && String(u.email).includes('@')),
} : null)

const newUser = (key, fields) => ({
  id: `u_${randomBytes(8).toString('hex')}`,
  email: key.includes('@') ? key : '',
  name: '',
  createdAt: new Date().toISOString(),
  ...fields,
})


export async function findOrCreateByEmail(rawEmail) {
  const email = normalizeEmail(rawEmail)
  const users = readUsers()
  if (users[email]) return users[email]
  const user = newUser(email, {})
  users[email] = user
  await writeUsers(users)
  return user
}


export async function findOrCreateByGithub({ id, login, email, avatar }) {
  const users = readUsers()
  const ghId = String(id || '')
  const pic = String(avatar || '').trim()
  const byId = Object.values(users).find((u) => u.githubId && String(u.githubId) === ghId)
  if (byId) {
    let dirty = false
    if (login && byId.name !== login) { byId.name = login; dirty = true }
    if (pic && byId.avatar !== pic) { byId.avatar = pic; dirty = true }
    if (dirty) await writeUsers(users)
    return byId
  }
  const e = normalizeEmail(email)
  const key = e || `gh_${ghId}`
  const existing = users[key]
  if (existing) {
    existing.githubId = ghId
    if (login) existing.name = login
    if (pic) existing.avatar = pic
    await writeUsers(users)
    return existing
  }
  const user = newUser(key, { githubId: ghId, name: login || '', ...(pic ? { avatar: pic } : {}) })
  users[key] = user
  await writeUsers(users)
  return user
}


export async function findOrCreateByGoogle({ id, email, name, picture }) {
  const users = readUsers()
  const ggId = String(id || '')
  const pic = String(picture || '').trim()
  const byId = Object.values(users).find((u) => u.googleId && String(u.googleId) === ggId)
  if (byId) {
    let dirty = false
    if (name && byId.name !== name) { byId.name = name; dirty = true }
    if (pic && byId.avatar !== pic) { byId.avatar = pic; dirty = true }
    if (dirty) await writeUsers(users)
    return byId
  }
  const e = normalizeEmail(email)
  const key = e || `gg_${ggId}`
  const existing = users[key]
  if (existing) {
    existing.googleId = ggId
    if (name && !existing.name) existing.name = name
    if (pic) existing.avatar = pic
    await writeUsers(users)
    return existing
  }
  const user = newUser(key, { googleId: ggId, name: name || '', ...(pic ? { avatar: pic } : {}) })
  users[key] = user
  await writeUsers(users)
  return user
}


export async function findOrCreateByWechat({ id, openid, name, picture }) {
  const users = readUsers()
  const wxId = String(id || '')
  const pic = String(picture || '').trim()
  const byId = Object.values(users).find((u) => u.wechatId && String(u.wechatId) === wxId)
  if (byId) {
    let dirty = false
    if (name && byId.name !== name) { byId.name = name; dirty = true }
    if (pic && byId.avatar !== pic) { byId.avatar = pic; dirty = true }
    if (dirty) await writeUsers(users)
    return byId
  }
  const key = `wx_${wxId}`
  const existing = users[key]
  if (existing) {
    existing.wechatId = wxId
    if (openid) existing.wechatOpenId = String(openid)
    if (name && !existing.name) existing.name = name
    if (pic) existing.avatar = pic
    await writeUsers(users)
    return existing
  }
  const user = newUser(key, { wechatId: wxId, wechatOpenId: String(openid || ''), name: name || '', ...(pic ? { avatar: pic } : {}) })
  users[key] = user
  await writeUsers(users)
  return user
}

export function findByEmail(rawEmail) {
  const email = normalizeEmail(rawEmail)
  if (!email) return null
  return dbFindUserByEmail(email)
}
export function findById(id) {
  return dbFindUserById(id)
}

function findStoreKey(users, userId) {
  return Object.keys(users).find((k) => users[k]?.id === userId) || null
}

function findByWechatId(users, wxId) {
  return Object.values(users).find((u) => u.wechatId && String(u.wechatId) === String(wxId)) || null
}


export async function bindWechatToUser(userId, { id, openid, name, picture }) {
  const wxId = String(id || '')
  if (!wxId) return { ok: false, error: '未获取到微信身份' }
  const users = readUsers()
  const key = findStoreKey(users, userId)
  if (!key) return { ok: false, error: '请先登录' }
  const me = users[key]
  if (me.wechatId && String(me.wechatId) === wxId) {
    if (openid) me.wechatOpenId = String(openid)
    if (name && me.name !== name) me.name = name
    const pic = String(picture || '').trim()
    if (pic) me.avatar = pic
    await writeUsers(users)
    return { ok: true, user: me }
  }
  if (me.wechatId) return { ok: false, error: '这个账号已经绑过微信' }
  const other = findByWechatId(users, wxId)
  if (other && other.id !== me.id) {
    const shell = !other.email && !other.githubId && !other.googleId
    if (!shell) return { ok: false, error: '这个微信已经绑在别的账号上' }
    const otherKey = findStoreKey(users, other.id)
    if (otherKey) delete users[otherKey]
  }
  me.wechatId = wxId
  if (openid) me.wechatOpenId = String(openid)
  if (name && !me.name) me.name = name
  const pic = String(picture || '').trim()
  if (pic) me.avatar = pic
  await writeUsers(users)
  return { ok: true, user: me }
}


export async function bindEmailToUser(userId, rawEmail) {
  const email = normalizeEmail(rawEmail)
  if (emailProblem(email)) return { ok: false, error: emailProblem(email) }
  const users = readUsers()
  const key = findStoreKey(users, userId)
  if (!key) return { ok: false, error: '请先登录' }
  const me = users[key]
  if (me.email && normalizeEmail(me.email) === email) return { ok: true, user: me }
  if (me.email) return { ok: false, error: '这个账号已经绑过邮箱' }
  const taken = users[email]
  if (taken && taken.id !== me.id) return { ok: false, error: '这个邮箱已经注册过了' }
  
  delete users[key]
  me.email = email
  users[email] = me
  await writeUsers(users)
  return { ok: true, user: me }
}

export async function setUserAvatar(userId, avatar) {
  const url = String(avatar || '').trim().slice(0, 500)
  if (!url) return { ok: false, error: '头像为空' }
  const users = readUsers()
  const key = findStoreKey(users, userId)
  if (!key) return { ok: false, error: '请先登录' }
  users[key].avatar = url
  await writeUsers(users)
  return { ok: true, user: users[key] }
}


export async function updateUserName(userId, rawName) {
  const name = String(rawName || '').trim().slice(0, 30)
  if (!name) return { ok: false, error: '昵称不能为空' }
  const users = readUsers()
  const key = findStoreKey(users, userId)
  if (!key) return { ok: false, error: '请先登录' }
  const me = users[key]
  me.name = name
  await writeUsers(users)
  return { ok: true, user: me }
}
