
import { existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { COOKIE_DOMAINS, forSetCookie, originOf, readVaultFull } from '../cookie-vault.mjs'
import { readAccounts } from '../accounts-core.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()


const live = new Map()

export function envRoot(root = ROOT) {
  return join(root, 'metrics', 'account-envs')
}

export function envDir(key, root = ROOT) {
  if (!key || /[/\\]/.test(key)) throw new Error('账号环境键无效')
  return join(envRoot(root), key)
}

export function envReadyPath(key, root = ROOT) {
  return join(envDir(key, root), '.ready')
}


export function envReady(key, root = ROOT) {
  return !!key && existsSync(envReadyPath(key, root))
}

export function markEnvReady(key, root = ROOT) {
  const dir = envDir(key, root)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try { chmodSync(dir, 0o700) } catch {  }
  writeFileSync(envReadyPath(key, root), new Date().toISOString() + '\n', { mode: 0o600 })
}


export function chromeExecutable() {
  const list = [
    process.env.MEDIA_HUB_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean)
  return list.find((p) => existsSync(p)) || ''
}

function accountOfKey(key, root = ROOT) {
  return readAccounts(root).find((a) => a.key === key) || null
}


export async function migrateVaultIntoContext(context, key, root = ROOT) {
  const vault = readVaultFull(key, root)
  if (!vault?.cookies?.length) return { migrated: false, reason: 'no-vault' }
  const acct = accountOfKey(key, root)
  const platform = acct?.platform || ''
  const domains = COOKIE_DOMAINS[platform]
  if (!domains) return { migrated: false, reason: 'no-domains' }
  const cookies = vault.cookies.map(forSetCookie).filter((c) => c.name && c.value != null)
  if (cookies.length) await context.addCookies(cookies)
  const backend = acct?.backend || ''
  const origin = originOf(backend)
  const kv = origin && vault.storage?.[origin]
  if (origin && kv && typeof kv === 'object') {
    const page = context.pages()[0] || await context.newPage()
    try {
      await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {})
      await page.evaluate((items) => {
        localStorage.clear()
        for (const [k, v] of items) localStorage.setItem(k, v == null ? '' : String(v))
      }, Object.entries(kv))
    } catch {
      
    }
  }
  return { migrated: true, cookies: cookies.length }
}


export async function openEnv(key, { root = ROOT, headless = false } = {}) {
  if (!key) throw new Error('缺 accountKey')
  const hit = live.get(key)
  if (hit) return { ...hit, reused: true }

  const exe = chromeExecutable()
  if (!exe) throw new Error('找不到 Chrome，请安装 Google Chrome 或设置 MEDIA_HUB_CHROME')

  const userDataDir = envDir(key, root)
  mkdirSync(userDataDir, { recursive: true, mode: 0o700 })
  try { chmodSync(userDataDir, 0o700) } catch {  }

  const first = !envReady(key, root)
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: exe,
    headless: !!headless,
    viewport: { width: 1280, height: 860 },
    locale: 'zh-CN',
    args: ['--disable-blink-features=AutomationControlled'],
  })

  if (first) {
    await migrateVaultIntoContext(context, key, root)
    markEnvReady(key, root)
  }

  const entry = { key, context, openedAt: new Date().toISOString() }
  live.set(key, entry)
  return { ...entry, reused: false }
}


export async function withEnvPage(key, fn, opts = {}) {
  const env = await openEnv(key, opts)
  const page = env.context.pages().find((p) => !p.isClosed()) || await env.context.newPage()
  return fn(page, env)
}

export async function closeEnv(key) {
  const hit = live.get(key)
  if (!hit) return false
  live.delete(key)
  await hit.context.close().catch(() => {})
  return true
}

export async function closeAllEnvs() {
  const keys = [...live.keys()]
  for (const k of keys) await closeEnv(k)
}

export function liveEnvKeys() {
  return [...live.keys()]
}


export function envLive(key) {
  return live.has(key)
}


export function envStatus(key, root = ROOT) {
  return {
    key,
    ready: envReady(key, root),
    live: envLive(key),
    dir: envDir(key, root),
  }
}

export function listEnvStatuses(root = ROOT) {
  return readAccounts(root).map((a) => ({
    id: a.id,
    platform: a.platform,
    ...envStatus(a.key, root),
  }))
}
