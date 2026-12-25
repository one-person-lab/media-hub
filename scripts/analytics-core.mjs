
import { randomBytes } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { findById } from './auth-core.mjs'
import { storeDir } from './data-root.mjs'
import { grantProDays } from './credits-core.mjs'


export const INVITE_REWARD_CAP_DAYS = 360

export const INVITE_REWARD_DAYS = 30

export const EARLYBIRD_DAYS = 90

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10)



const META_FILE = () => join(storeDir(), 'user-meta.json')
let metaCache = null

function loadMeta() {
  if (metaCache) return metaCache
  try {
    const o = JSON.parse(readFileSync(META_FILE(), 'utf8'))
    metaCache = o && typeof o === 'object' ? o : {}
  } catch {
    metaCache = {}
  }
  return metaCache
}

function saveMeta() {
  const file = META_FILE()
  mkdirSync(storeDir(), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(loadMeta(), null, 1), { mode: 0o600 })
  renameSync(tmp, file)
}


export function userMetaOf(userId) {
  if (!userId) return {}
  return loadMeta()[userId] || {}
}

function metaRow(userId, create = false) {
  const meta = loadMeta()
  if (!meta[userId] && create) meta[userId] = {}
  return meta[userId] || null
}


function patchMeta(userId, patch) {
  const row = metaRow(userId, true)
  if (!row) return null
  const out = typeof patch === 'function' ? patch(row) : patch
  if (out && typeof out === 'object') Object.assign(row, out)
  saveMeta()
  return row
}




export function touchUser(userId, now = Date.now()) {
  if (!userId || !findById(userId)) return
  const m = userMetaOf(userId)
  const patch = {}
  if (!m.firstSeenAt) patch.firstSeenAt = new Date(now).toISOString()
  if (!m.lastSeenAt || dayKey(new Date(m.lastSeenAt).getTime()) !== dayKey(now)) {
    patch.lastSeenAt = new Date(now).toISOString()
  }
  if (Object.keys(patch).length) patchMeta(userId, patch)
}


export function markSignupSource(userId, source, now = Date.now()) {
  if (!userId || !findById(userId) || !source || typeof source !== 'object') return
  const pick = (k) => String(source[k] || '').trim().slice(0, 120)
  const row = {
    source: pick('source') || pick('utm_source'),
    medium: pick('medium') || pick('utm_medium'),
    campaign: pick('campaign') || pick('utm_campaign'),
    content: pick('content') || pick('utm_content'),
    ref: pick('ref'),
    landingPath: pick('landingPath') || pick('landing'),
    at: new Date(now).toISOString(),
  }
  if (!Object.values(row).some((v, i) => i < 6 && v)) return
  const m = userMetaOf(userId)
  if (m.signupSource) return
  patchMeta(userId, { signupSource: row })
}


export function markClientSource(userId, source) {
  if (!userId || !findById(userId) || !source) return
  const v = String(source).trim().slice(0, 40)
  if (!v) return
  const m = userMetaOf(userId)
  if (m.clientSource) return
  patchMeta(userId, { clientSource: v })
}



const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

export function newInviteCode() {
  const bytes = randomBytes(8)
  let s = ''
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length]
  return `INV-${s.toUpperCase()}`
}


export function inviteCodeOf(userId) {
  if (!userId || !findById(userId)) return ''
  const m = userMetaOf(userId)
  if (m.inviteCode) return m.inviteCode
  const code = newInviteCode()
  patchMeta(userId, { inviteCode: code })
  return code
}

export function inviteUrlOf(userId, { cloud = 'https://media.buildhub.cn' } = {}) {
  const code = inviteCodeOf(userId)
  if (!code) return ''
  const u = new URL(`${cloud}/`)
  u.searchParams.set('ref', code)
  u.searchParams.set('utm_source', 'invite')
  u.searchParams.set('utm_medium', 'share')
  u.searchParams.set('utm_campaign', 'member-invite')
  return u.toString()
}


export function inviterOfCode(code) {
  const want = String(code || '').trim().toUpperCase()
  if (!want) return null
  for (const [uid, m] of Object.entries(loadMeta())) {
    if (String(m.inviteCode || '').toUpperCase() === want) return uid
  }
  return null
}


export function bindInvite(userId, code) {
  if (!userId || !code || !findById(userId)) return { ok: false }
  const inviterId = inviterOfCode(code)
  if (!inviterId) return { ok: false, error: '邀请码无效' }
  if (inviterId === userId) return { ok: false, error: '不能邀请自己' }
  const m = userMetaOf(userId)
  if (m.invitedBy) return { ok: true, inviterId: m.invitedBy, already: true }
  patchMeta(userId, { invitedBy: inviterId })
  return { ok: true, inviterId }
}


export function inviteCodeFromLogin(p) {
  const explicit = String(p?.inviteOrChannel || p?.invite || '').trim()
  if (explicit && inviterOfCode(explicit)) return explicit
  const ref = String(p?.source?.ref || '').trim()
  return ref && inviterOfCode(ref) ? ref : ''
}




export async function markActivation(userId, kind, now = Date.now()) {
  if (!userId || (kind !== 'draft' && kind !== 'publish')) return { ok: false }
  if (!findById(userId)) return { ok: false }
  const field = kind === 'draft' ? 'firstDraftAt' : 'firstPublishAt'
  const m = userMetaOf(userId)
  const already = !!m[field]
  
  const firstEver = !m.firstDraftAt && !m.firstPublishAt
  patchMeta(userId, (row) => {
    const next = {}
    if (!row[field]) next[field] = new Date(now).toISOString()
    if (firstEver) next.activatedAt = new Date(now).toISOString()
    return next
  })
  if (!already && firstEver) await rewardInvitees(userId, now)
  return { ok: true, first: firstEver && !already, kind, field }
}


async function rewardInvitees(inviteeId, now) {
  const inviterId = userMetaOf(inviteeId).invitedBy
  if (!inviterId || !findById(inviterId)) return
  const cap = Number(userMetaOf(inviterId).inviteRewardDays) || 0
  const grant = Math.min(INVITE_REWARD_DAYS, Math.max(0, INVITE_REWARD_CAP_DAYS - cap))
  
  await grantProDays(inviteeId, INVITE_REWARD_DAYS, { cycle: 'invite', label: '邀请奖励' }, now)
  if (grant <= 0) return
  await grantProDays(inviterId, grant, { cycle: 'invite', label: '邀请奖励' }, now)
  patchMeta(inviterId, { inviteRewardDays: cap + grant })
}



const EARLYBIRD_FILE = () => join(storeDir(), 'earlybird-codes.json')

function readEarlybird() {
  try {
    const o = JSON.parse(readFileSync(EARLYBIRD_FILE(), 'utf8'))
    return o && typeof o === 'object' ? o : {}
  } catch {
    return {}
  }
}

function writeEarlybird(codes) {
  const file = EARLYBIRD_FILE()
  mkdirSync(storeDir(), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(codes, null, 1), { mode: 0o600 })
  renameSync(tmp, file)
}


export function generateEarlybirdCodes(n = 100, { days = EARLYBIRD_DAYS } = {}) {
  const codes = readEarlybird()
  let made = 0
  while (made < n) {
    const code = `EB-${randomBytes(5).toString('hex').toUpperCase()}`
    if (codes[code]) continue
    codes[code] = { days, createdAt: new Date().toISOString(), redeemedBy: '', redeemedAt: '' }
    made += 1
  }
  writeEarlybird(codes)
  return { ok: true, made, total: Object.keys(codes).length }
}

export function earlybirdStats() {
  const codes = readEarlybird()
  const list = Object.entries(codes)
  return {
    total: list.length,
    redeemed: list.filter(([, c]) => c.redeemedBy).length,
    codes: list.map(([code, c]) => ({ code, days: c.days, redeemedBy: c.redeemedBy || '', redeemedAt: c.redeemedAt || '' })),
  }
}


export function lookupEarlybirdCode(rawCode) {
  const want = String(rawCode || '').trim().toUpperCase()
  if (!want) return null
  const codes = readEarlybird()
  let matchedCode = Object.prototype.hasOwnProperty.call(codes, want) ? want : ''
  if (!matchedCode) {
    matchedCode = Object.keys(codes).find((k) => k.toUpperCase() === want) || ''
  }
  if (!matchedCode) return null
  const row = codes[matchedCode] || {}
  return {
    code: matchedCode,
    batch: String(row.batch || ''),
    createdAt: String(row.createdAt || ''),
    redeemedAt: String(row.redeemedAt || ''),
    redeemedBy: String(row.redeemedBy || ''),
    status: row.redeemedBy ? 'redeemed' : 'unused',
  }
}


export async function redeemEarlybird(userId, rawCode, now = Date.now()) {
  if (!userId || !findById(userId)) return { ok: false, error: '请先登录' }
  const code = String(rawCode || '').trim().toUpperCase()
  const codes = readEarlybird()
  const row = codes[code]
  if (!row) return { ok: false, error: '兑换码无效' }
  if (row.redeemedBy) return { ok: false, error: '这个兑换码已经被使用过了' }
  const m = userMetaOf(userId)
  if (m.earlybirdRedeemed || Object.values(codes).some((c) => c.redeemedBy === userId)) {
    return { ok: false, error: '每个账号只能兑换一次早鸟码，已兑换过的不再叠加' }
  }
  const days = Number(row.days) || EARLYBIRD_DAYS
  const r = await grantProDays(userId, days, { cycle: 'earlybird', label: '早鸟共创' }, now)
  if (!r.ok) return r
  row.redeemedBy = userId
  row.redeemedAt = new Date(now).toISOString()
  writeEarlybird(codes)
  patchMeta(userId, { earlybirdRedeemed: { code, days, at: row.redeemedAt } })
  return { ok: true, days }
}
