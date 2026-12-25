#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readVaultFull } from './cookie-vault.mjs'
import { egoProfileBinding } from './ego-profiles.mjs'
import { saveAvatar } from './account-avatar.mjs'
import { plan, step, stopRequested } from './sync-step.mjs'
import { isDirect, headersFor, probeAccount, mergeLoginDoc } from './login-probe-core.mjs'

const ROOT = join(import.meta.dirname, '..')
const DATA_ROOT = process.env.MEDIA_HUB_USER_WORKSPACE || ROOT
const onlyAt = process.argv.indexOf('--only')
const only = onlyAt < 0 ? [] : String(process.argv[onlyAt + 1] || '').split(',').map((s) => s.trim()).filter(Boolean)

const ACCTS = JSON.parse(readFileSync(join(DATA_ROOT, 'config/accounts.json'), 'utf8'))
const targets = ACCTS.filter((a) => !only.length || only.includes(a.key) || only.includes(a.id))

const EMBEDDED_URL = String(process.env.MEDIA_HUB_EMBEDDED_BROWSER_URL || '').replace(/\/+$/, '')
const EMBEDDED_TOKEN = String(process.env.MEDIA_HUB_EMBEDDED_BROWSER_TOKEN || '')
const USE_EMBEDDED = Boolean(EMBEDDED_URL) && process.env.MEDIA_HUB_FORCE_EGO !== '1'

async function readEmbeddedJar(accountKey) {
  const profileId = egoProfileBinding(accountKey, DATA_ROOT)?.profileId
  if (!profileId) return { cookies: [] }
  try {
    const res = await fetch(`${EMBEDDED_URL}/profileCookies`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-embedded-browser-token': EMBEDDED_TOKEN,
      },
      body: JSON.stringify({ profileId }),
    })
    const data = await res.json()
    return { cookies: Array.isArray(data?.data?.cookies) ? data.data.cookies : [] }
  } catch {
    return { cookies: [] }
  }
}

const hasVaultMirror = (a) => !!a?.key && !!readVaultFull(a.key, DATA_ROOT)?.cookies?.length
const profileOnlySkipped = (a) => !USE_EMBEDDED && !!a?.key && !!egoProfileBinding(a.key, DATA_ROOT)?.profileId && !hasVaultMirror(a)
const profileSkipped = targets.filter((a) => isDirect(a.platform) && profileOnlySkipped(a))
const skipped = targets.filter((a) => !isDirect(a.platform))
const runnable = targets.filter((a) => isDirect(a.platform) && !profileOnlySkipped(a))


async function get(url, { headers = {}, redirect = 'manual' } = {}) {
  try {
    const res = await fetch(url, { headers, redirect })
    const body = res.body ? await res.text() : ''
    return {
      status: res.status,
      body,
      location: res.headers.get('location') || '',
      headers: Object.fromEntries(res.headers.entries()),
    }
  } catch (e) {
    throw new Error(`请求没发出去：${String(e?.message ?? e).slice(0, 120)}`)
  }
}

const loginPath = join(DATA_ROOT, 'metrics/login-state.json')
let doc = { checkedAt: null, platforms: {} }
try {
  const prev = JSON.parse(readFileSync(loginPath, 'utf8'))
  if (prev?.platforms) doc = prev
} catch {  }

plan(runnable.map((a) => a.key))

const rows = await Promise.all(
  runnable.map(async (a) => {
    const jar = USE_EMBEDDED ? await readEmbeddedJar(a.key) : readVaultFull(a.key, DATA_ROOT)
    const row = await probeAccount(a, {
      get,
      jar,
      rivals: ACCTS.filter((x) => x.platform === a.platform),
    })
    
    if (row.state === 'ok' && row.avatarUrl && !doc.platforms[a.id]?.avatar) {
      const saved = await saveAvatar(row.avatarUrl, a.key, DATA_ROOT)
      if (saved) row.avatar = saved
    }
    return { acct: a, row }
  })
)

const checkedAt = new Date().toISOString()
for (const { acct, row } of rows) {
  step(acct.key, row.state === 'ok' ? 'ok' : row.state === 'skip' ? 'skip' : 'error', {
    ...(row.count == null ? {} : { count: row.count }),
    note: row.state === 'ok' ? row.evidence || row.account || '登着' : row.error || '',
  })
}

const next = mergeLoginDoc(doc, rows, checkedAt)
writeFileSync(`${loginPath}.tmp`, JSON.stringify(next, null, 2) + '\n')
renameSync(`${loginPath}.tmp`, loginPath)

const summary = Object.fromEntries(rows.map(({ acct, row }) => [acct.id, row.state]))
const toFix = rows.filter(({ row }) => row.state !== 'ok').map(({ acct, row }) => `${acct.id}：${row.error || row.state}`)
console.log(JSON.stringify({
  checkedAt,
  结果: summary,
  ...(skipped.length ? { 仍要走浏览器: skipped.map((a) => a.id) } : {}),
  ...(profileSkipped.length ? { Profile号待浏览器核对: profileSkipped.map((a) => a.id) } : {}),
  ...(toFix.length ? { 要处理: toFix } : {}),
}, null, 1))

if (stopRequested()) process.exitCode = 3
else if (rows.some(({ row }) => row.state !== 'ok')) process.exitCode = 2
