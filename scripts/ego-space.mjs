
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { claimJarForFirstAccount, useAccount, COOKIE_DOMAINS, forSetCookie, originOf, readVaultFull } from './cookie-vault.mjs'
import { egoProfileBinding, writeEgoProfileBinding } from './ego-profiles.mjs'

export async function openSpace(name) {
  const hit = (await listTaskSpaces()).find((s) => s.name === name)
  if (hit) {
    console.log(`[ego-space] 认领已存在的空间「${name}」(id ${hit.id}, ownership ${hit.ownership})`)
    
    
    try {
      const t = await claimTaskSpace(hit.id)
      console.log(`[ego-space] 认领成功，ownership=${t.ownership}`)
      return await liveOrTakeover(t, hit)
    } catch (e) {
      try {
        const t = await takeOverTaskSpace(hit.id)
        console.log(`[ego-space] 接管成功，ownership=${t.ownership}`)
        return t
      } catch (e2) {
        
        
        const one = (x) => String(x?.message || x).split('\n')[0].slice(0, 90)
        throw new Error(`浏览器里这个空间（id ${hit.id}）还挂在「${hit.ownership}」名下，脚本接不过来：认领说「${one(e)}」，接管说「${one(e2)}」`)
      }
    }
  }
  return await taskSpace(name)
}


async function liveOrTakeover(t, hit) {
  try {
    await t.pages()
    return t
  } catch (e) {
    if (!/Control of this task space is with the user/i.test(String(e?.message || e))) return t
    try {
      const t2 = await takeOverTaskSpace(hit.id)
      await t2.pages()
      console.log(`[ego-space] 认领下来发现控制权还在人手里，改接管成功，ownership=${t2.ownership}`)
      return t2
    } catch (e2) {
      throw new Error(`浏览器里这个空间（id ${hit.id}）正让人握着：脚本一动它就让交还，接管也没成（${String(e2?.message || e2).split('\n')[0].slice(0, 90)}）`)
    }
  }
}


function rivals(platform, root) {
  const dataRoot = process.env.MEDIA_HUB_USER_WORKSPACE || root
  try {
    const list = JSON.parse(readFileSync(`${dataRoot}/config/accounts.json`, 'utf8'))
    const rows = list.filter((a) => a.platform === platform)
    return { keys: rows.map((a) => a.key), backend: rows.find((a) => a.backend)?.backend || '', rows }
  } catch {
    return { keys: [], backend: '', rows: [] }
  }
}


export async function guardJar(task, page, { accountKey, platform, root = process.cwd() }) {
  if (!accountKey || !platform) return { applied: 'noop' }
  const { keys, backend, rows } = rivals(platform, root)
  if (keys.length < 2) {
    const solo = await useAccount(page, { key: accountKey, platform, backend, root })
    
    if (solo.applied === 'swapped') wrapFinish(task, () => solo.save())
    
    
    if (solo.applied === 'unstored' && accountKey === keys[0]
      && await claimJarForFirstAccount(page, { key: accountKey, platform, keys, backend, root })) {
      return { applied: 'claimed' }
    }
    return solo
  }
  const hit = await useAccount(page, { key: accountKey, platform, backend, root })
  if (hit.applied === 'unstored') {
    if (accountKey === keys[0] && await claimJarForFirstAccount(page, { key: accountKey, platform, keys, backend, root })) {
      return { applied: 'claimed' }
    }
    const row = rows.find((a) => a.key === accountKey)
    
    throw new Error(`「${row?.nickname ? `${platform}·${row.nickname}` : (row?.id || accountKey)}」还没扫过码：到「账号」页给它扫一次码`)
  }
  if (hit.applied !== 'swapped') return hit
  wrapFinish(task, () => hit.restore(), '浏览器登录信息没换回去')
  return hit
}


function wrapFinish(task, off, what = '登录信息未保存回本机') {
  for (const method of ['finish', 'handOff']) {
    const orig = task[method]
    if (typeof orig !== 'function') continue
    task[method] = async (...args) => {
      await off().catch((e) => console.log(`[ego-space] ${what}（${String(e?.message || e)}），下次会按库里的重换`))
      return orig.apply(task, args)
    }
  }
}



const inDomains = (c, list) => {
  const d = String(c?.domain || '').replace(/^\./, '').toLowerCase()
  return !!d && list.some((x) => d === x || d.endsWith(`.${x}`))
}

const egoApi = () => globalThis.ego || {}

async function listEgoProfiles() {
  try {
    if (typeof globalThis.profiles === 'function') {
      const list = await globalThis.profiles()
      return Array.isArray(list) ? list : (Array.isArray(list?.profiles) ? list.profiles : [])
    }
    const api = egoApi()
    if (typeof api.listProfiles === 'function') {
      const list = await api.listProfiles()
      return Array.isArray(list) ? list : (Array.isArray(list?.profiles) ? list.profiles : [])
    }
  } catch {  }
  return []
}

async function createProfileFor(accountKey, spaceName, { root, profileName, reuseByName = true }) {
  const want = profileName || `media-hub ${accountKey}`
  if (reuseByName) {
    const existing = (await listEgoProfiles()).find((p) => p?.name === want && p?.id)
    if (existing) {
      const profileId = String(existing.id)
      writeEgoProfileBinding(accountKey, { profileId, profileName: existing.name || want, spaceName }, root)
      return profileId
    }
  }
  const api = egoApi()
  if (typeof api.createProfile !== 'function') throw new Error('当前 ego(lite) 不支持账号 Profile，请升级 ego-browser')
  const p = await api.createProfile(want)
  const profileId = String(p?.id ?? p)
  writeEgoProfileBinding(accountKey, { profileId, profileName: p?.name || want, spaceName }, root)
  return profileId
}


export async function openAccountSpace(task, accountKey, { root = process.cwd(), profileName = '' } = {}) {
  if (!accountKey) throw new Error('缺 accountKey')
  const dataRoot = process.env.MEDIA_HUB_USER_WORKSPACE || root
  // 授权页与发布页复用同一账号标签页，避免顶部标签栏出现重复平台页签
  const spaceTask = task === 'publish' ? 'account' : task
  const spaceName = `loop-${spaceTask}-${accountKey}`
  let binding = egoProfileBinding(accountKey, dataRoot)
  const existingProfiles = await listEgoProfiles()
  if (binding?.profileId && existingProfiles.length && !existingProfiles.some((p) => String(p?.id) === String(binding.profileId))) {
    binding = null
  }

  const hit = (await listTaskSpaces()).find((s) => s.name === spaceName)
  if (hit) {
    const sameProfile = !binding?.profileId || !hit.profileId || String(hit.profileId) === String(binding.profileId)
    if (sameProfile) {
      const t = await openSpace(spaceName)
      if (hit.profileId && !binding?.profileId) {
        writeEgoProfileBinding(accountKey, {
          profileId: String(hit.profileId),
          profileName: hit.profileName || profileName || `media-hub ${accountKey}`,
          spaceName,
        }, dataRoot)
      }
      return t
    }
    const api = egoApi()
    if (typeof api.deleteSpaces === 'function') {
      await api.deleteSpaces([hit.id]).catch(() => {})
    } else if (typeof api.closeTaskSpace === 'function') {
      await api.closeTaskSpace(hit.id).catch(() => {})
    }
  }

  let profileId = binding?.profileId || await createProfileFor(accountKey, spaceName, { root: dataRoot, profileName })
  const remember = (pid) => writeEgoProfileBinding(accountKey, {
    profileId: pid,
    profileName: binding?.profileName || profileName || `media-hub ${accountKey}`,
    spaceName,
  }, dataRoot)
  try {
    const t = await taskSpace(spaceName, { profileId })
    remember(profileId)
    return t
  } catch (e) {
    const msg = String(e?.message || e)
    if (/in use|NAME_IN_USE/i.test(msg)) return await openSpace(spaceName)
    if (!/profile/i.test(msg)) throw e
    
    profileId = await createProfileFor(accountKey, spaceName, { root, profileName, reuseByName: false })
    const t = await taskSpace(spaceName, { profileId })
    remember(profileId)
    return t
  }
}


export async function ensureAccountPage(task) {
  const pages = typeof task?.pages === 'function' ? await task.pages().catch(() => []) : []
  if (Array.isArray(pages) && pages.length) {
    return pages.find((p) => p.label === 'p1') || pages[0]
  }
  const tabs = typeof task?.tabs === 'function' ? await task.tabs().catch(() => []) : []
  if (Array.isArray(tabs) && tabs.length) {
    const active = tabs.find((t) => t.active) || tabs[0]
    if (active?.label && typeof task.page === 'function') return task.page(active.label)
    if (active?.page && typeof task.adopt === 'function') return await task.adopt(active.page)
  }
  return await task.newPage()
}


export async function openStagingSpace(platform, { root = process.cwd() } = {}) {
  void root
  const api = egoApi()
  if (typeof api.createProfile !== 'function') throw new Error('当前 ego(lite) 不支持账号 Profile，请升级 ego-browser')
  const stamp = Date.now().toString(36)
  const profileName = `media-hub ${platform || 'account'} ${stamp}`
  const p = await api.createProfile(profileName)
  const profileId = String(p?.id ?? p)
  const spaceName = `loop-login-new-${stamp}`
  const task = await taskSpace(spaceName, { profileId })
  return { task, profileId, profileName: p?.name || profileName, spaceName }
}


export async function cleanupStagingProfile(profileId) {
  if (!profileId) return false
  const api = egoApi()
  if (typeof api.deleteProfile !== 'function') return false
  try {
    await api.deleteProfile(profileId)
    return true
  } catch {
    return false
  }
}

function locationSetting(origin) {
  if (new URLSearchParams(location.search).get('site') !== origin) return null

  function find(root) {
    const row = root.querySelector('site-details-permission[icon="settings:location-on"]')
    const control = row?.shadowRoot?.querySelector('select')
    if (control?.getClientRects().length) {
      return { label: control.getAttribute('aria-label'), value: control.value }
    }
    for (const element of root.querySelectorAll('*')) {
      if (!element.shadowRoot) continue
      const setting = find(element.shadowRoot)
      if (setting) return setting
    }
    return null
  }

  return find(document)
}


export async function blockSiteLocation(page, origin) {
  await page.goto(`chrome://settings/content/siteDetails?site=${encodeURIComponent(origin)}`)
  await page.waitForFunction(locationSetting, origin, { timeout: 8000 })
  const setting = await page.evaluate(locationSetting, origin)
  if (setting.value === 'block') return
  await page.selectOption(`loc=css:select[aria-label=${JSON.stringify(setting.label)}]`, 'block')
  const current = await page.evaluate(locationSetting, origin)
  if (current?.value !== 'block') throw new Error('无法保存位置权限设置，请重试')
}


export async function openAccountPublishPage(taskTag, payload = {}, {
  root = process.cwd(), fallbackSpace = 'publish', blockLocationFor = '',
} = {}) {
  const accountKey = String(payload?.accountKey || '').trim()
  const profileName = payload.profileName || (payload.platform && payload.nickname ? `${payload.platform}·${payload.nickname}` : '')
  const task = accountKey
    ? await openAccountSpace(taskTag, accountKey, { root, profileName })
    : await openSpace(payload?.spaceName || fallbackSpace)
  const page = await ensureAccountPage(task)
  if (blockLocationFor) {
    try {
      await blockSiteLocation(page, blockLocationFor)
    } catch (error) {
      if (/control of this task space|user now controls/i.test(error.message)) throw error
      await task.finish({ keep: [page.label] }).catch(() => {})
      throw new Error('无法保存位置权限设置，请重试', { cause: error })
    }
  }
  const dataRoot = process.env.MEDIA_HUB_USER_WORKSPACE || root
  const seed = accountKey ? await prepareAccountPage(task, page, {
    accountKey,
    platform: payload.platform,
    backend: payload.backend || '',
    root: dataRoot,
  }) : { seeded: false, reason: 'legacy-space' }
  return { task, page, seed, isolated: !!accountKey }
}

const pageCookies = async (page, domains) => {
  await page.cdp('Network.enable').catch(() => {})
  const { cookies = [] } = await page.cdp('Network.getAllCookies').catch(() => ({ cookies: [] }))
  return cookies.filter((c) => inDomains(c, domains))
}

function hostExportSession(accountKey, out, root) {
  return new Promise((resolve, reject) => {
    const node = process.env.MEDIA_HUB_NODE || 'node'
    const child = spawn(node, [`${root}/scripts/env/session-export.mjs`, '--key', accountKey, '--out', out], {
      cwd: root,
      env: { ...process.env, MEDIA_HUB_ROOT: root },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let err = ''
    child.stderr.on('data', (c) => { err += c })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || `exit ${code}`))))
  })
}

async function envSession(accountKey, root) {
  const out = `/tmp/media-hub-ego-seed-${accountKey}.json`
  try {
    await hostExportSession(accountKey, out, root)
    const jar = JSON.parse(readFileSync(out, 'utf8'))
    return Array.isArray(jar?.cookies) && jar.cookies.length ? jar : null
  } catch {
    return null
  } finally {
    rmSync(out, { force: true })
  }
}


export async function prepareAccountPage(task, page, { accountKey, platform, backend, root = process.cwd() }) {
  void task
  const domains = COOKIE_DOMAINS[platform]
  if (!domains) return { seeded: false, reason: 'no-domains' }
  const live = await pageCookies(page, domains)
  if (live.length) return { seeded: false, reason: 'profile-session', count: live.length }

  let jar = null
  let source = ''
  if (existsSync(`${root}/metrics/account-envs/${accountKey}/.ready`)) {
    jar = await envSession(accountKey, root)
    if (jar) source = 'env'
  }
  if (!jar) {
    const vault = readVaultFull(accountKey, root)
    if (vault?.cookies?.length) { jar = vault; source = 'vault' }
  }
  if (!jar) return { seeded: false, reason: 'no-session-source' }

  const cookies = (jar.cookies || []).filter((c) => inDomains(c, domains)).map(forSetCookie).filter((c) => c.name && c.value != null)
  for (const c of cookies) await page.cdp('Network.setCookie', c).catch(() => {})
  const origin = originOf(backend)
  const kv = origin && jar.storage?.[origin]
  let storage = false
  if (origin && kv && typeof kv === 'object') {
    try {
      await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {})
      await page.evaluate((items) => {
        for (const [k, v] of items) localStorage.setItem(k, v == null ? '' : String(v))
      }, Object.entries(kv))
      storage = true
    } catch {  }
  }
  return { seeded: true, source, count: cookies.length, storage }
}
