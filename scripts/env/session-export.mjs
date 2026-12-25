#!/usr/bin/env node

import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openEnv, closeEnv } from './account-context.mjs'
import { readAccounts } from '../accounts-core.mjs'
import { originOf } from '../cookie-vault.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? '' : String(process.argv[i + 1] || '')
}
const key = arg('--key')
const out = arg('--out')
if (!key || !out) {
  console.error('用法: node scripts/env/session-export.mjs --key <accountKey> --out <file>')
  process.exit(1)
}

const acct = readAccounts(ROOT).find((a) => a.key === key || a.id === key)
if (!acct?.key) {
  console.log(JSON.stringify({ ok: false, error: '账号不存在' }))
  process.exit(2)
}

let env
try {
  env = await openEnv(acct.key, { root: ROOT, headless: true })
  const cookies = await env.context.cookies()
  const origin = originOf(acct.backend)
  const storage = {}
  if (origin) {
    const page = env.context.pages().find((p) => !p.isClosed()) || await env.context.newPage()
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {})
    const kv = await page.evaluate(() => {
      const o = {}
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i)
        o[k] = localStorage.getItem(k)
      }
      return o
    }).catch(() => null)
    if (kv && Object.keys(kv).length) storage[origin] = kv
  }
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify({ cookies, storage }), { mode: 0o600 })
  console.log(JSON.stringify({ ok: true, key: acct.key, cookies: cookies.length, storage: Object.keys(storage).length }))
} catch (e) {
  console.log(JSON.stringify({ ok: false, key: acct.key, error: String(e?.message || e).slice(0, 160) }))
  process.exitCode = 2
} finally {
  if (env) await closeEnv(acct.key).catch(() => {})
}
