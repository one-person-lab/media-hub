
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()


export const COOKIE_DOMAINS = {
  抖音: ['douyin.com', 'iesdouyin.com'],
  小红书: ['xiaohongshu.com'],
  公众号: ['mp.weixin.qq.com', 'weixin.qq.com'],
  快手: ['kuaishou.com', 'gifshow.com'],
  视频号: ['channels.weixin.qq.com', 'weixin.qq.com'],
}


export const SWAP_DOMAINS = {
  公众号: ['mp.weixin.qq.com'],
  视频号: ['channels.weixin.qq.com'],
}

export const vaultPath = (key, root = ROOT) => join(root, 'metrics', 'account-cookies', `${key}.json`)


export function readVaultFull(key, root = ROOT) {
  const p = vaultPath(key, root)
  if (!existsSync(p)) return null
  try {
    const v = JSON.parse(readFileSync(p, 'utf8'))
    return Array.isArray(v?.cookies) ? { cookies: v.cookies, storage: v.storage && typeof v.storage === 'object' ? v.storage : {} } : null
  } catch {
    return null 
  }
}

export function readVault(key, root = ROOT) {
  return readVaultFull(key, root)?.cookies ?? null
}


export function hasStorage(key, root = ROOT) {
  return Object.keys(readVaultFull(key, root)?.storage || {}).length > 0
}


export function writeVault(key, cookies, root = ROOT, storage = undefined) {
  const p = vaultPath(key, root)
  mkdirSync(dirname(p), { recursive: true })
  const body = JSON.stringify(
    { savedAt: new Date().toISOString(), cookies, storage: storage ?? readVaultFull(key, root)?.storage ?? {} },
    null, 1,
  )
  writeFileSync(`${p}.tmp`, body, { mode: 0o600 })
  renameSync(`${p}.tmp`, p) 
  return cookies.length
}

const inDomains = (c, list) => {
  const d = String(c?.domain || '').replace(/^\./, '').toLowerCase()
  return !!d && list.some((x) => d === x || d.endsWith(`.${x}`))
}


export function forSetCookie(c) {
  const o = { name: c.name, value: c.value, domain: c.domain, path: c.path || '/' }
  if (c.secure) o.secure = true
  if (c.httpOnly) o.httpOnly = true
  const same = { Strict: 'Strict', Lax: 'Lax', None: 'None' }[c.sameSite]
  if (same) o.sameSite = same
  if (typeof c.expires === 'number' && c.expires > 0) o.expires = c.expires
  return o
}


export const sameCookies = (a, b) => {
  const set = (l) => new Map((l || []).map((c) => [`${c.domain}|${c.path || '/'}|${c.name}`, String(c.value)]))
  const x = set(a)
  const y = set(b)
  return x.size === y.size && [...x].every(([k, v]) => y.get(k) === v)
}


export const jarHas = (live, want) => {
  const at = new Set((live || []).map((c) => `${c.domain}|${c.path || '/'}|${c.name}`))
  return (want || []).every((c) => at.has(`${c.domain}|${c.path || '/'}|${c.name}`))
}

const liveCookies = async (page, domains) => {
  
  
  await page.cdp('Network.enable').catch(() => {})
  const { cookies = [] } = await page.cdp('Network.getAllCookies')
  return cookies.filter((c) => inDomains(c, domains))
}
const drop = async (page, cookies) => {
  for (const c of cookies) {
    await page.cdp('Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path || '/' }).catch(() => {})
  }
}
const put = async (page, cookies) => {
  for (const c of cookies) await page.cdp('Network.setCookie', forSetCookie(c))
}



export const originOf = (url) => {
  try {
    return new URL(String(url || '')).origin
  } catch {
    return ''
  }
}


async function onOrigin(page, origin) {
  if (!origin || typeof page?.evaluate !== 'function') return false
  const here = async () => {
    try {
      return originOf(await (typeof page.url === 'function' ? page.url() : page.url))
    } catch {
      return ''
    }
  }
  if ((await here()) === origin) return true
  try {
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout: 12000 })
  } catch {
    
  }
  return (await here()) === origin
}

async function readLocal(page, origin) {
  if (!await onOrigin(page, origin)) return null
  try {
    return await page.evaluate(() => {
      const out = {}
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        out[k] = localStorage.getItem(k)
      }
      return out
    })
  } catch {
    return null 
  }
}


async function writeLocal(page, origin, kv) {
  if (!kv || !await onOrigin(page, origin)) return false
  try {
    await page.evaluate((items) => {
      localStorage.clear()
      for (const [k, v] of items) localStorage.setItem(k, v == null ? '' : String(v))
    }, Object.entries(kv))
    return true
  } catch {
    return false
  }
}

async function clearLocal(page, origin) {
  if (!await onOrigin(page, origin)) return false
  try {
    await page.evaluate(() => localStorage.clear())
    return true
  } catch {
    return false
  }
}


async function snapLocal(page, backend) {
  const origin = originOf(backend)
  const kv = origin ? await readLocal(page, origin) : null
  return { origin, storage: kv ? { [origin]: kv } : null }
}


export const currentPath = (platform, root = ROOT) => join(root, 'metrics', 'account-cookies', `_current-${platform}.json`)
export function readCurrent(platform, root = ROOT) {
  try {
    return String(JSON.parse(readFileSync(currentPath(platform, root), 'utf8')).key || '') || null
  } catch {
    return null
  }
}
function writeCurrent(platform, key, root = ROOT) {
  const p = currentPath(platform, root)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(`${p}.tmp`, JSON.stringify({ key, at: new Date().toISOString() }), { mode: 0o600 })
  renameSync(`${p}.tmp`, p)
}

function clearCurrent(platform, root = ROOT) {
  try {
    writeFileSync(`${currentPath(platform, root)}.tmp`, JSON.stringify({ key: '', at: new Date().toISOString() }), { mode: 0o600 })
    renameSync(`${currentPath(platform, root)}.tmp`, currentPath(platform, root))
  } catch {  }
}


export function ownerOfCookies(platform, cookies, keys, root = ROOT) {
  const hits = (keys || []).filter((k) => sameCookies(readVault(k, root), cookies))
  return hits.length === 1 ? hits[0] : null
}


export async function seedCurrent(page, { platform, keys, backend, root = ROOT }) {
  const domains = COOKIE_DOMAINS[platform]
  if (!domains) return { seeded: null }
  const live = await liveCookies(page, domains)
  if (!live.length) return { seeded: null }
  const cur = readCurrent(platform, root)
  
  const snap = await snapLocal(page, backend)
  const stash = (key, cookies) => writeVault(key, cookies, root, snap.storage || readVaultFull(key, root)?.storage || {})
  if (cur && !readVault(cur, root)) {
    stash(cur, live)
    return { seeded: cur, why: '会话里主人未入库，先落一份' }
  }
  const byValue = ownerOfCookies(platform, live, keys, root)
  if (byValue && byValue !== cur) {
    writeCurrent(platform, byValue, root)
    return { seeded: byValue, why: '会话里这套和库里那位对上了' }
  }
  const missing = keys.filter((k) => !readVault(k, root))
  if (!cur && missing.length === 1) {
    stash(missing[0], live)
    writeCurrent(platform, missing[0], root)
    return { seeded: missing[0], why: '这个平台只有一个账号未入库，会话里这位就是他' }
  }
  return {
    seeded: null,
    why: cur ? '会话里有主人且有库' : (keys.length ? `有 ${missing.length} 个账号未入库，无法识别会话身份` : '这个平台没别的号，会话里不用认别人'),
  }
}


export async function claimJarForFirstAccount(page, { key, platform, keys, backend, root = ROOT }) {
  if (!COOKIE_DOMAINS[platform]) return false
  if (readCurrent(platform, root)) return false
  if ((keys || []).some((k) => readVault(k, root))) return false
  try {
    await adoptLogin(page, { key, platform, backend, root })
    return true
  } catch {
    return false 
  }
}


export async function adoptLogin(page, { key, platform, backend, root = ROOT }) {
  const domains = COOKIE_DOMAINS[platform]
  if (!domains) throw new Error(`「${platform}」暂不支持保存登录信息`)
  const live = await liveCookies(page, domains)
  if (!live.length) throw new Error('未读取到该平台的登录信息，本次登录未保存')
  const same = sameCookies(readVault(key, root), live)
  const snap = await snapLocal(page, backend)
  const count = writeVault(key, live, root, snap.storage || readVaultFull(key, root)?.storage || {})
  writeCurrent(platform, key, root)
  return { changed: !same, count, storage: snap.storage ? 'stored' : 'skipped' }
}


export async function useAccount(page, { key, platform, backend, root = ROOT, force = false }) {
  const domains = COOKIE_DOMAINS[platform]
  if (!domains) return { restore: async () => {}, save: async () => {}, applied: 'noop' } 
  const vault = readVaultFull(key, root)
  if (!vault) return { restore: async () => {}, save: async () => {}, applied: 'unstored' }
  const origin = originOf(backend)
  
  const own = SWAP_DOMAINS[platform] || domains
  const inOwn = (list) => (list || []).filter((c) => inDomains(c, own))
  const before = await liveCookies(page, domains)
  const ownLive = inOwn(before)
  const ownVault = inOwn(vault.cookies)
  const beforeLocal = origin ? await readLocal(page, origin) : null
  const cur = readCurrent(platform, root)
  
  const stash = (k, cookies, kv) => writeVault(k, cookies, root, kv && origin ? { ...readVaultFull(k, root)?.storage, [origin]: kv } : undefined)

  if (!force && cur === key && jarHas(ownLive, ownVault)) {
    
    if (!sameCookies(vault.cookies, before) && before.length) stash(key, before, beforeLocal)
    return { restore: async () => {}, save: async () => {}, applied: 'already', count: vault.cookies.length }
  }

  
  if (cur && cur !== key && before.length) stash(cur, before, beforeLocal)
  await drop(page, ownLive)
  await put(page, ownVault)
  const mine = vault.storage?.[origin]
  
  
  
  const wrote = mine ? await writeLocal(page, origin, mine) : false
  if (origin && !wrote) await clearLocal(page, origin)
  writeCurrent(platform, key, root)
  return {
    applied: 'swapped',
    count: vault.cookies.length,
    
    storage: !origin ? 'none' : !mine ? 'missing' : wrote ? 'swapped' : 'skipped',
    
    save: async () => {
      try {
        const now = await liveCookies(page, domains)
        if (now.length) stash(key, now, origin ? await readLocal(page, origin) : null)
      } catch {  }
    },
    restore: async ({ stashJar = true } = {}) => {
      const now = await liveCookies(page, domains)
      const nowLocal = origin ? await readLocal(page, origin) : null
      
      
      
      if (stashJar && now.length) stash(key, now, nowLocal)
      await drop(page, inOwn(now))
      await put(page, inOwn(before))
      if (beforeLocal && origin) await writeLocal(page, origin, beforeLocal)
      if (cur) writeCurrent(platform, cur, root)
      else clearCurrent(platform, root) 
    },
  }
}


export async function stashLive(page, { key, platform, backend, root = ROOT }) {
  const domains = COOKIE_DOMAINS[platform]
  if (!domains) return 0
  const live = await liveCookies(page, domains)
  if (!live.length) return 0 
  const origin = originOf(backend)
  const kv = origin ? await readLocal(page, origin) : null
  return writeVault(key, live, root, kv && origin ? { ...readVaultFull(key, root)?.storage, [origin]: kv } : undefined)
}


export async function snapshotJar(page, { platform, backend, root = ROOT }) {
  const domains = COOKIE_DOMAINS[platform]
  if (!domains) return { cookies: [], storage: null, was: null }
  const snap = await snapLocal(page, backend)
  return { cookies: await liveCookies(page, domains), storage: snap.storage, was: readCurrent(platform, root) }
}


export async function restoreJar(page, { platform, cookies, storage, key, backend, root = ROOT }) {
  const domains = COOKIE_DOMAINS[platform]
  if (!domains || !cookies?.length) return { restored: false }
  await drop(page, await liveCookies(page, domains))
  await put(page, cookies)
  const origin = originOf(backend)
  const kv = storage?.[origin]
  const wrote = await writeLocal(page, origin, kv)
  if (key) writeCurrent(platform, key, root)
  else clearCurrent(platform, root)
  return { restored: true, count: cookies.length, storage: !origin ? 'none' : !kv ? 'missing' : wrote ? 'restored' : 'skipped' }
}


export async function clearJar(page, { platform, backend, root = ROOT }) {
  const domains = COOKIE_DOMAINS[platform]
  if (!domains) return { dropped: 0 }
  const live = await liveCookies(page, domains)
  await drop(page, live)
  const origin = originOf(backend)
  const cleared = origin ? await clearLocal(page, origin) : false
  clearCurrent(platform, root)
  return { dropped: live.length, storage: !origin ? 'none' : cleared ? 'cleared' : 'skipped' }
}


export async function clearSiteData(page, origin) {
  if (!origin) return false
  try {
    await page.cdp('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage,indexeddb' })
    return true
  } catch {
    return false 
  }
}
