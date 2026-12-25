
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, cpSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { readAccounts, platformTemplates, addAccount, decodeNicknameSignal } from '../accounts-core.mjs'
import { alreadyAuthorized, hasIdentityReader, hasDomNameReader, IDENTITY_URL, IDENTITY_DOM, readIdentity, readDomName } from '../account-identity-core.mjs'
import { progress } from '../sync-step.mjs'
import { withEnvPage, markEnvReady, openEnv, closeEnv, envDir } from './account-context.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const argv = process.argv
const getArg = (f) => { const i = argv.indexOf(f); return i < 0 ? '' : String(argv[i + 1] || '') }
const isNew = argv.includes('--new')
const isOpen = argv.includes('--open')
const arg = getArg('--platform')
if (!arg) {
  console.error('用法: node scripts/env/open-login.mjs --platform <key> [--new|--open]')
  process.exit(1)
}

const log = (...a) => console.log('[login-env]', ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SIGNAL_FILE = process.env.MEDIA_HUB_LOGIN_SIGNAL || '/tmp/media-hub-login-signal'

function takeSignal() {
  try {
    const sig = readFileSync(SIGNAL_FILE, 'utf8').trim()
    unlinkSync(SIGNAL_FILE)
    return sig
  } catch {
    return ''
  }
}

function fail(body) {
  console.log(JSON.stringify({ ok: false, env: true, ...body }))
  process.exit(1)
}

function writeLoginState(accountId, entry) {
  const p = join(ROOT, 'metrics/login-state.json')
  mkdirSync(join(ROOT, 'metrics'), { recursive: true })
  let doc = { checkedAt: null, platforms: {} }
  try {
    if (existsSync(p)) doc = JSON.parse(readFileSync(p, 'utf8'))
  } catch {  }
  if (!doc.platforms || typeof doc.platforms !== 'object') doc.platforms = {}
  const at = new Date().toISOString()
  doc.platforms[accountId] = { ...entry, checkedAt: at }
  doc.checkedAt = at
  writeFileSync(`${p}.tmp`, JSON.stringify(doc, null, 2) + '\n')
  renameSync(`${p}.tmp`, p)
}

async function readDouyinIdentity(page) {
  return page.evaluate(async () => {
    try {
      const r = await fetch('/aweme/v1/creator/user/info/', { credentials: 'include' })
      const j = await r.json()
      const name = j?.user?.nickname || j?.data?.user?.nickname || ''
      const uid = j?.user?.uid || j?.data?.user?.uid || ''
      return { nickname: String(name || '').trim(), id: String(uid || '').trim() }
    } catch {
      return { nickname: '', id: '' }
    }
  }).catch(() => ({ nickname: '', id: '' }))
}


async function waitDouyinAuthed(page, budgetMs = 5 * 60_000) {
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    if (takeSignal() === 'cancel') return { cancelled: true }
    const wall = await page.evaluate(() => /扫码登录|登录抖音/.test((document.body?.innerText || '').slice(0, 2000))).catch(() => true)
    if (!wall) {
      const who = await readDouyinIdentity(page)
      if (who.nickname) return who
      log('页面不像登录墙，但还未读取到昵称，继续等…')
    }
    await sleep(2000)
  }
  return null
}


async function waitNameAuthed(page, platform, backend, budgetMs = 5 * 60_000) {
  const deadline = Date.now() + budgetMs
  const origin = new URL(backend).origin
  let gotos = 0
  while (Date.now() < deadline) {
    if (takeSignal() === 'cancel') return { cancelled: true }
    await page.evaluate(() => {
      const labels = ['立即登录', '扫码登录']
      for (const label of labels) {
        const el = [...document.querySelectorAll('a,button,span,div')].reverse()
          .find((e) => (e.textContent || '').trim() === label && e.getBoundingClientRect().width > 0)
        if (el) { el.click(); break }
      }
    }).catch(() => {})
    if (hasIdentityReader(platform)) {
      const here = String(page.url() || '')
      if (here.startsWith(origin)) {
        const json = await page.evaluate(async (url) => {
          try {
            const r = await fetch(url, { credentials: 'include' })
            return await r.json()
          } catch { return null }
        }, IDENTITY_URL[platform]).catch(() => null)
        const who = json && readIdentity(platform, json)
        if (who?.nickname) return who
      } else if (gotos < 3) {
        gotos += 1
        await page.goto(backend, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {})
      }
    } else if (hasDomNameReader(platform)) {
      const texts = await page.evaluate(
        (sels) => sels.map((s) => document.querySelector(s)?.textContent || ''),
        IDENTITY_DOM[platform],
      ).catch(() => null)
      const name = texts && readDomName(platform, texts)
      if (name) return { nickname: name, id: '' }
    }
    await sleep(2000)
  }
  return null
}


async function waitManualName() {
  progress('', '填名字', undefined, undefined, '未能自动识别账号名，请在弹窗里填一个显示名')
  const until = Date.now() + 120_000
  while (Date.now() < until) {
    await sleep(1000)
    const sig = takeSignal()
    if (sig === 'cancel') return { cancelled: true }
    const name = decodeNicknameSignal(sig)
    if (name) return { name }
  }
  return null
}

function adoptEnvDir(fromKey, toKey) {
  if (fromKey === toKey) {
    markEnvReady(toKey, ROOT)
    return
  }
  const from = envDir(fromKey, ROOT)
  const to = envDir(toKey, ROOT)
  if (existsSync(to)) rmSync(to, { recursive: true, force: true })
  if (existsSync(from)) cpSync(from, to, { recursive: true })
  markEnvReady(toKey, ROOT)
}

function wipeStaging(stagingKey) {
  if (!stagingKey) return
  try { closeEnv(stagingKey) } catch {  }
  try { rmSync(envDir(stagingKey, ROOT), { recursive: true, force: true }) } catch {  }
}

let key = arg
let accountId = ''
let backend = ''
let platform = ''
let stagingKey = ''

if (isNew) {
  const tpl = platformTemplates(ROOT).find((t) => t.key === arg || t.platform === arg)
  if (!tpl) {
    console.error(`[login-env] 没有平台模板「${arg}」`)
    process.exit(1)
  }
  platform = tpl.platform
  backend = tpl.backend
  stagingKey = `_pending-${tpl.key}-${Date.now()}`
  key = stagingKey
  log(`新号临时环境 ${stagingKey}（扫成并读到昵称前不写账号表）`)
} else {
  const acct = readAccounts(ROOT).find((a) => a.key === arg || a.id === arg)
  if (!acct?.backend) {
    console.error(`[login-env] 账号表里没有 key/id=${arg}`)
    process.exit(1)
  }
  key = acct.key
  accountId = acct.id
  backend = acct.backend
  platform = acct.platform
}

if (isOpen) {
  await withEnvPage(key, async (page) => {
    await page.goto(backend, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {})
    log('已打开后台，窗口保持')
    console.log(JSON.stringify({ ok: true, open: true, key, account: accountId, env: true }))
    await sleep(50_000)
  }, { root: ROOT, headless: false })
  process.exit(0)
}

const loginUrl = platform === '抖音' ? 'https://creator.douyin.com/' : backend

try {
  let nickname = ''
  let identity = ''

  await withEnvPage(key, async (page) => {
    await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {})
    log('等待扫码登录…')

    if (platform === '抖音') {
      const who = await waitDouyinAuthed(page)
      if (who?.cancelled) {
        wipeStaging(stagingKey)
        await closeEnv(key)
        console.log(JSON.stringify({ ok: true, env: true, outcome: 'cancelled', key }))
        process.exit(0)
      }
      if (!who?.nickname) {
        wipeStaging(stagingKey)
        fail({ code: 'login_expired', error: '未扫码或后台未返回账号名，未添加账号', key })
      }
      nickname = who.nickname
      identity = who.id
      log('读到身份:', nickname, identity)
    } else if (isNew) {
      
      const who = await waitNameAuthed(page, platform, backend)
      if (who?.cancelled) {
        wipeStaging(stagingKey)
        await closeEnv(key)
        console.log(JSON.stringify({ ok: true, env: true, outcome: 'cancelled', key }))
        process.exit(0)
      }
      if (who?.nickname) {
        nickname = who.nickname
        identity = who.id
        log('读到身份:', nickname, identity)
      } else {
        const got = await waitManualName()
        if (got?.name) {
          nickname = got.name
          log('界面递来名字:', nickname)
        } else if (got?.cancelled) {
          wipeStaging(stagingKey)
          await closeEnv(key)
          console.log(JSON.stringify({ ok: true, env: true, outcome: 'cancelled', key }))
          process.exit(0)
        } else {
          wipeStaging(stagingKey)
          fail({ code: 'identity-unknown', error: '后台未返回账号名，且未填写显示名，未添加账号', key })
        }
      }
      
      
      const deadline = Date.now() + 60_000
      let authed = false
      while (Date.now() < deadline) {
        if (takeSignal() === 'cancel') {
          wipeStaging(stagingKey)
          await closeEnv(key)
          console.log(JSON.stringify({ ok: true, env: true, outcome: 'cancelled', key }))
          process.exit(0)
        }
        const text = await page.evaluate(() => (document.body?.innerText || '').slice(0, 3000)).catch(() => '')
        if (text && !/扫码登录|请登录|Log in/i.test(text.slice(0, 500))) { authed = true; break }
        await sleep(2000)
      }
      if (!authed) {
        wipeStaging(stagingKey)
        fail({ code: 'login_expired', error: '名称已获取但页面仍停在登录页（可能未扫码成功），未添加账号', key })
      }
    } else {
      
      const deadline = Date.now() + 5 * 60_000
      let ok = false
      while (Date.now() < deadline) {
        if (takeSignal() === 'cancel') {
          wipeStaging(stagingKey)
          await closeEnv(key)
          console.log(JSON.stringify({ ok: true, env: true, outcome: 'cancelled', key }))
          process.exit(0)
        }
        const text = await page.evaluate(() => (document.body?.innerText || '').slice(0, 3000)).catch(() => '')
        if (text && !/扫码登录|请登录|Log in/i.test(text.slice(0, 500))) { ok = true; break }
        await sleep(2000)
      }
      if (!ok) {
        wipeStaging(stagingKey)
        fail({ code: 'login_expired', error: '等待扫码超时，未添加账号', key })
      }
    }
  }, { root: ROOT, headless: false })

  if (isNew) {
    progress('', '确认登录', undefined, undefined, '正在保存登录信息')
    if (!nickname || nickname === '未命名') {
      wipeStaging(stagingKey)
      fail({ code: 'identity-unknown', error: '未读取到真实昵称，未添加账号', key })
    }
    const dup = alreadyAuthorized(readAccounts(ROOT), { nickname, id: identity }, platform)
    if (dup) {
      wipeStaging(stagingKey)
      fail({
        code: 'already-authorized',
        error: `这个账号已经授权过了：${dup.platform}·${dup.nickname}，不用再扫一遍`,
        key,
      })
    }
    await closeEnv(stagingKey)
    const entry = addAccount({ platform, nickname }, ROOT)
    accountId = entry.id
    adoptEnvDir(stagingKey, entry.key)
    try { rmSync(envDir(stagingKey, ROOT), { recursive: true, force: true }) } catch {  }
    key = entry.key
    await openEnv(key, { root: ROOT, headless: false })
  } else {
    if (platform === '抖音' && !nickname) {
      fail({ code: 'identity-unknown', error: '后台未返回账号名，登录信息未保存', key })
    }
    markEnvReady(key, ROOT)
  }

  writeLoginState(accountId, {
    state: 'ok',
    account: nickname ? `${nickname}${identity ? ` · ${identity}` : ''}` : '',
    evidence: '账号环境已登录',
    error: '',
    code: '',
    label: '',
    action: '',
  })
  console.log(JSON.stringify({
    ok: true,
    env: true,
    key,
    account: accountId,
    nickname,
    next: '登录态已留在该账号独立环境，同平台其它号不受影响',
  }))
  await sleep(8000)
} catch (e) {
  wipeStaging(stagingKey)
  fail({ error: String(e?.message || e), key })
}
