
const fs = await import('node:fs')
const cp = await import('node:child_process')

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const DATA_ROOT = String(process.env.MEDIA_HUB_USER_WORKSPACE || '').trim() || ROOT

const at = process.argv.indexOf('--platform')
const argPlatform = at < 0 ? '' : String(process.argv[at + 1] || '')
if (!argPlatform) {
  console.error('用法: node scripts/run-ego.mjs scripts/open-login.mjs --args --platform <账号 key> [--new|--open]')
  process.exit(1)
}

const isNew = process.argv.includes('--new')

const openOnly = process.argv.includes('--open')

const {
  openAccountSpace,
  ensureAccountPage,
  prepareAccountPage,
  openStagingSpace,
  cleanupStagingProfile,
} = await import(`${ROOT}/scripts/ego-space.mjs`)
const { egoProfileBinding, writeEgoProfileBinding } = await import(`${ROOT}/scripts/ego-profiles.mjs`)
const vault = await import(`${ROOT}/scripts/cookie-vault.mjs`)
const ident = await import(`${ROOT}/scripts/account-identity-core.mjs`)
const acc = await import(`${ROOT}/scripts/accounts-core.mjs`)
const sync = await import(`${ROOT}/scripts/sync-step.mjs`)


const say = (phase, note, done) => sync.progress('', phase, done, undefined, note)


function resolveAccount() {
  if (!isNew) {
    return JSON.parse(fs.readFileSync(`${DATA_ROOT}/config/accounts.json`, 'utf8'))
      .find((a) => a.key === argPlatform || a.id === argPlatform)
  }
  let tpl
  try {
    tpl = acc.platformTemplates(ROOT).find((t) => t.platform === argPlatform || t.key === argPlatform)
  } catch {
    return null 
  }
  return tpl && { platform: tpl.platform, key: '', nickname: '', backend: tpl.backend, quickLogin: tpl.quickLogin || '' }
}
const acct = resolveAccount()
if (!acct?.backend) {
  console.error(`[open-login] ${isNew ? `config/platforms.json 里没有平台「${argPlatform}」` : `config/accounts.json 里没有 key=${argPlatform} 或它没填 backend 地址`}`)
  process.exit(1)
}

const profileLabelWanted = acct.nickname ? `${acct.platform}·${acct.nickname}` : (acct.key ? `media-hub ${acct.key}` : '')
let task
let staging = null
let activeProfileId = ''
try {
  say('开浏览器', '正在打开浏览器窗口')
  if (isNew) {
    staging = await openStagingSpace(acct.platform, { root: ROOT })
    task = staging.task
    activeProfileId = staging.profileId
  } else {
    task = await openAccountSpace('account', acct.key, { root: DATA_ROOT, profileName: profileLabelWanted })
    activeProfileId = egoProfileBinding(acct.key, DATA_ROOT)?.profileId || ''
  }
} catch (e) {
  
  
  console.log(JSON.stringify({ ok: false, error: `开不出浏览器：${String(e?.message || e)}` }))
  process.exit(1)
}

const egoPaused = (e) => {
  const s = String(e?.message || e)
  return /Control of this task space is with the user/i.test(s)
    ? '浏览器把这个标签空间交到人手里了，脚本一动就停：在 Ego Lite 里把这个空间交还给脚本，再点一次「去授权」'
    : s.split('\n')[0]
}
let page
try {
  page = await ensureAccountPage(task)
} catch (e) {
  
  if (staging) await cleanupStagingProfile(staging.profileId)
  console.log(JSON.stringify({
    ok: false, platform: acct.platform, account: acct.key, error: egoPaused(e),
    why: String(e?.message || e).split('\n')[0], space: task.spaceId, ownership: String(task.ownership || ''),
  }))
  process.exit(1)
}
say('开页面', '已打开账号专属浏览器窗口')


let dialogNote = ''

let dialogHit = false
const dialogOf = (e) => (String(e?.message || e).match(/JavaScript \w+ dialog \("([^"]*)"\)/) || [])[1] || ''
const isDialogErr = (e) =>
  /Dialog/i.test(String(e?.name || '')) || /while a JavaScript|dialog (?:.* )?is open/i.test(String(e?.message || e))


async function closeDialog() {
  for (const m of ['dismissDialog', 'acceptDialog']) {
    try {
      await page[m]()
      return true
    } catch {  }
  }
  return false
}


async function evalPage(fn, ...args) {
  try {
    return await page.evaluate(fn, ...args)
  } catch (e) {
    if (!isDialogErr(e)) throw e
    dialogHit = true
    const said = dialogOf(e)
    if (said) dialogNote = said
    if (!(await closeDialog())) throw e
    return page.evaluate(fn, ...args)
  }
}


async function cdpUrl() {
  try {
    const h = await page.cdp('Page.getNavigationHistory')
    const e = h?.entries?.[h?.currentIndex ?? -1]
    if (e?.url) return String(e.url)
  } catch {  }
  try {
    const t = await page.cdp('Target.getTargetInfo', { targetId: page.targetId })
    return String(t?.targetInfo?.url || '')
  } catch {
    return ''
  }
}


const samePlatformAccts = JSON.parse(fs.readFileSync(`${DATA_ROOT}/config/accounts.json`, 'utf8'))
  .filter((a) => a.platform === acct.platform && a.key !== acct.key)

async function focusEgoSpace() {
  try { await globalThis.ego?.useTaskSpace?.(task.spaceId) } catch {  }
  try { await page.cdp('Page.bringToFront') } catch {  }
  raise()
}


async function readWho() {
  if (!ident.hasIdentityReader(acct.platform)) return null
  const here = String(await page.url().catch(() => ''))
  if (!here.startsWith(new URL(acct.backend).origin)) {
    try {
      await page.goto(acct.backend, { waitUntil: 'domcontentloaded', timeout: 15000 })
    } catch {  }
  }
  try {
    const res = await page.fetch(ident.IDENTITY_URL[acct.platform])
    return ident.readIdentity(acct.platform, JSON.parse(res.body))
  } catch {
    return null
  }
}


async function readName() {
  const deadline = Date.now() + 25_000
  let domGotos = 0
  for (;;) {
    const who = await readWho()
    if (who?.nickname) return who
    if (ident.hasDomNameReader(acct.platform)) {
      const here = String(await page.url().catch(() => ''))
      if (!here.startsWith(new URL(acct.backend).origin) && domGotos < 2) {
        
        domGotos += 1
        try {
          await page.goto(acct.backend, { waitUntil: 'domcontentloaded', timeout: 15000 })
        } catch {  }
        await sleep(400)
        continue
      }
      try {
        const texts = await evalPage(
          (selectors) => selectors.map((s) => {
            const el = document.querySelector(s)
            return el ? el.textContent || '' : ''
          }),
          ident.IDENTITY_DOM[acct.platform],
        )
        const name = ident.readDomName(acct.platform, texts)
        if (name) return { nickname: name, id: '' }
      } catch {  }
    }
    if (Date.now() >= deadline) return null
    await sleep(600)
  }
}

if (!openOnly) {
  try {
    await page.goto(acct.backend, { waitUntil: 'domcontentloaded', timeout: 20000 })
  } catch {
    
  }
  
  if (!isNew) {
    const preWho = await readWho().catch(() => null)
    if (ident.identityVerdict(acct, preWho) === 'mismatch') {
      say('清理登录信息', `检测到当前窗口登录的是其他${acct.platform}账号，正在清空重登`)
      await vault.clearJar(page, { platform: acct.platform, backend: acct.backend, root: ROOT }).catch(() => {})
      await vault.clearSiteData(page, new URL(acct.backend).origin).catch(() => {})
      try {
        await page.goto(acct.backend, { waitUntil: 'domcontentloaded', timeout: 20000 })
      } catch {  }
    }
  }
  if (!globalThis.ego?.isEmbedded) {
    await focusEgoSpace()
  }
}


const LOGIN_URL = /login|passport|signin|qrcode|qrconnect|sso/i
const LOGIN_TEXT = /扫码登录|手机号登录|APP扫码|请登录|立即登录|使用微信里扫一扫|微信扫一扫|登录后管理|绑定手机号|我是创作者|验证码登录|密码登录|登录视频号助手|获取验证码|扫描成功|扫码成功|请在[^。]{0,8}确认|确认登录/


const SCAN_DONE_TEXT = /扫描成功|扫码成功|需在手机上进行确认|请在[^。]{0,12}确认|确认登录/

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))


const SIGNAL = process.env.MEDIA_HUB_LOGIN_SIGNAL || '/tmp/media-hub-login-signal'

const QR_FILE = process.env.MEDIA_HUB_LOGIN_QR || '/tmp/media-hub-login-qr.png'
const dropQr = () => { try { fs.unlinkSync(QR_FILE) } catch {  } }
function writeQr(dataUrl) {
  try {
    fs.writeFileSync(`${QR_FILE}.tmp`, Buffer.from(String(dataUrl).replace(/^data:image\/\w+;base64,/, ''), 'base64'))
    fs.renameSync(`${QR_FILE}.tmp`, QR_FILE)
  } catch {  }
}
dropQr() 


async function grabQr() {
  const top = await grabTopDocQr()
  if (top) return top
  
  
  
  return await cropFrame()
}


async function pageDiag() {
  const raw = String(await page.url().catch(() => ''))
  let at = raw
  try {
    const u = new URL(raw)
    at = `${u.host}${u.pathname}`.split('/').slice(0, 3).join('/').slice(0, 26)
  } catch {  }
  const n = await evalPage(() => {
    const sq = (el) => {
      const r = el.getBoundingClientRect()
      return r.width >= 90 && r.width <= 400 && r.height >= 90 && r.height <= 400
    }
    return {
      canvas: [...document.querySelectorAll('canvas')].filter(sq).length,
      img: [...document.querySelectorAll('img')].filter(sq).length,
      frame: document.querySelectorAll('iframe').length,
      chars: (document.body?.innerText || '').trim().length,
    }
  }).catch(() => null)
  return n ? `${at}｜页面已打开，未找到二维码` : `${at}｜页面读不到`
}


async function cropFrame() {
  const box = await evalPage(() => {
    let best = null
    for (const f of document.querySelectorAll('iframe')) {
      const r = f.getBoundingClientRect()
      if (r.width < 90 || r.height < 90) continue
      if (Math.abs(r.width - r.height) > r.width * 0.35) continue
      if (best && r.width * r.height <= best.area) continue
      best = { el: f, area: r.width * r.height }
    }
    if (!best) return null
    const pre = best.el.getBoundingClientRect()
    const inView = pre.top >= 0 && pre.bottom <= window.innerHeight && pre.left >= 0 && pre.right <= window.innerWidth
    if (!inView) best.el.scrollIntoView({ block: 'center' })
    const q = best.el.getBoundingClientRect()
    return {
      x: Math.round(q.x + window.scrollX),
      y: Math.round(q.y + window.scrollY),
      width: Math.round(q.width),
      height: Math.round(q.height),
    }
  })
  if (!box) return null
  try {
    const shot = await page.cdp('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 2 }, captureBeyondViewport: true }, { timeout: 5000 })
    if (!shot?.data) return null
    const raw = Buffer.from(shot.data, 'base64')
    // 纯色未渲染 iframe（如深色底未绘制完）压缩体积极小，避免把纯灰方块当二维码展示
    if (box.width * box.height >= 20000 && raw.length < 5500) return null
    return `data:image/png;base64,${shot.data}`
  } catch {
    return null 
  }
}

async function grabTopDocQr() {
  try {
    return await evalPage(async () => {
      const square = (el) => {
        const r = el.getBoundingClientRect()
        return r.width >= 90 && r.width <= 400 && r.height >= 90 && r.height <= 400
      }
      const scan = async () => {
        for (const c of document.querySelectorAll('canvas')) {
          if (!square(c) || c.width < 90) continue
          try { const d = c.toDataURL('image/png'); if (d.length > 2000) return d } catch {  }
        }
        const imgs = [...document.querySelectorAll('img')].filter(square)
        for (const im of imgs) if (im.src.startsWith('data:image')) return im.src
        for (const im of imgs) {
          if (!/^https?:/.test(im.src) || !/qr|code|scan/i.test(im.src)) continue
          try {
            const blob = await (await fetch(im.src, { credentials: 'include' })).blob()
            if (!/^image\//.test(blob.type)) continue
            const d = await new Promise((res, rej) => {
              const r = new FileReader()
              r.onload = () => res(r.result)
              r.onerror = rej
              r.readAsDataURL(blob)
            })
            if (String(d).length > 2000) return d
          } catch {  }
        }
        return null
      }
      const clickText = (label) => {
        const el = [...document.querySelectorAll('a,button,span,div')].reverse()
          .find((e) => (e.textContent || '').trim() === label && e.getBoundingClientRect().width > 0)
        if (!el) return false
        el.click()
        return true
      }
      const hit = await scan()
      if (hit) return hit
      
      if (clickText('扫码登录')) {
        await new Promise((r) => setTimeout(r, 600))
        return await scan()
      }
      
      if (clickText('立即登录')) return null
      if (document.readyState === 'complete' && /短信登录|手机号登录|密码登录/.test(document.body?.innerText || '') && !/扫一扫|扫码登录/.test(document.body?.innerText || '')) {
        const badge = [...document.querySelectorAll('img,svg,i,use')]
          .find((e) => {
            const b = e.getBoundingClientRect()
            return b.top > 90 && b.width >= 24 && b.width <= 90 && b.height >= 24 && b.height <= 90 && getComputedStyle(e).cursor === 'pointer'
          })
        if (badge) { badge.click(); badge.parentElement?.click?.() }
      }
      return await scan()
    })
  } catch {
    return null 
  }
}
function takeSignal() {
  try {
    const v = fs.readFileSync(SIGNAL, 'utf8').trim()
    fs.unlinkSync(SIGNAL)
    return v
  } catch {
    return ''
  }
}

const stopPressed = () => sync.stopRequested()

function raise() {
  if (globalThis.ego?.isEmbedded) return true
  try {
    cp.execFileSync('/usr/bin/open', ['-a', 'ego lite'])
    return true
  } catch {
    return false 
  }
}

async function stillAtLogin() {
  if (LOGIN_URL.test(String(await page.url().catch(() => '')))) return true
  try {
    return await evalPage(
      (src) => {
        const t = (document.body?.innerText || '').trim()
        if (t.length < 50) return true
        return new RegExp(src).test(t)
      },
      LOGIN_TEXT.source,
    )
  } catch {
    return true 
  }
}

async function postScan() {
  try {
    return await evalPage((src) => new RegExp(src).test(document.body?.innerText || ''), SCAN_DONE_TEXT.source)
  } catch {
    return false
  }
}

async function loginPageState() {
  if (LOGIN_URL.test(String(await page.url().catch(() => '')))) return 'login'
  try {
    return await evalPage(
      (src) => {
        const t = (document.body?.innerText || '').trim()
        if (t.length < 50) return 'blank'
        return new RegExp(src).test(t) ? 'login' : 'ok'
      },
      LOGIN_TEXT.source,
    )
  } catch {
    return 'blank' 
  }
}


const TARGET = page.targetId
let unreadable = 0
async function pageAlive() {
  try {
    const ok = (await task.tabs()).some((t) => t.targetId === TARGET)
    unreadable = 0
    return ok
  } catch {
    
    return ++unreadable < 3
  }
}


if (openOnly) {
  const t0 = Date.now()
  
  const seed = await prepareAccountPage(task, page, {
    accountKey: acct.key,
    platform: acct.platform,
    backend: acct.backend,
    root: ROOT,
  })
  try {
    await page.goto(acct.backend, { waitUntil: 'domcontentloaded', timeout: 15000 })
  } catch {  }
  await focusEgoSpace()
  let outcome = 'slow'
  for (let i = 0; i < 5 && outcome === 'slow'; i++) {
    await sleep(600)
    const s = await loginPageState()
    if (s === 'login') outcome = 'need-scan'
    else if (s === 'ok') outcome = 'open'
  }
  let reason = ''
  if (outcome === 'open') {
    const who = await readWho()
    if (ident.identityVerdict(acct, who) === 'mismatch') {
      outcome = 'wrong-account'
      reason = ident.identityMismatchError(acct, who, samePlatformAccts)
    } else {
      
      await vault.adoptLogin(page, { key: acct.key, platform: acct.platform, backend: acct.backend, root: ROOT }).catch(() => {})
    }
  }
  await focusEgoSpace()
  try {
    await task.finish({ keep: [page.label] })
  } catch {
    try { await task.finish({ keep: [] }) } catch {  }
  }
  console.log(JSON.stringify({
    ok: true, mode: 'open', platform: acct.platform, account: acct.key,
    profileId: activeProfileId || egoProfileBinding(acct.key, DATA_ROOT)?.profileId || '',
    spaceId: task.spaceId, url: acct.backend,
    outcome, seed: seed?.reason || (seed?.seeded ? `seeded:${seed.source}` : ''),
    ...(reason ? { reason } : {}), seconds: Math.round((Date.now() - t0) / 1000),
  }))
  process.exit(0)
}



try { await page.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }) } catch {  }


async function clickLoginButton(text, timeout = 2000) {
  for (const sel of [`text=${text}`, `loc=role:button[name='${text}']`]) {
    try {
      await page.click(sel, { timeout, label: `点「${text}」` })
      return true
    } catch {  }
  }
  try {
    const box = await evalPage(() => {
      let best = null
      for (const f of document.querySelectorAll('iframe')) {
        const r = f.getBoundingClientRect()
        if (r.width < 90 || r.height < 90) continue
        if (Math.abs(r.width - r.height) > r.width * 0.35) continue
        if (best && r.width * r.height <= best.area) continue
        best = { area: r.width * r.height, x: r.x, y: r.y, width: r.width, height: r.height }
      }
      return best && { x: best.x, y: best.y, width: best.width, height: best.height }
    })
    if (!box) return false
    
    const yRatio = /其他|扫码|头像/.test(text) ? 0.82 : 0.58
    await page.mouse.click(
      Math.round(box.x + box.width * 0.5),
      Math.round(box.y + box.height * yRatio),
      { label: `点「${text}」` },
    )
    return true
  } catch {
    return false
  }
}


async function onQuickScreen() {
  if (!acct.quickLogin) return false
  try {
    if (await evalPage((t) => (document.body?.innerText || '').includes(t), acct.quickLogin)) return false
    await page.waitForSelector(`text=${acct.quickLogin}`, { timeout: 600 })
    return true
  } catch {
    return false
  }
}



let DEADLINE = Date.now() + 135_000
let outcome = 'timeout'
let qrMissed = 0

let scanDone = false

let qrShown = false

let dialogRounds = 0

let loggedRounds = 0

let lastHref = (await cdpUrl()) || ''


async function watchLoginJump(budgetMs) {
  const until = Date.now() + budgetMs
  for (;;) {
    await sleep(120)
    if (fs.existsSync(SIGNAL) || stopPressed()) return false
    const href = (await cdpUrl()) || String(await page.url().catch(() => ''))
    if (href) {
      if (LOGIN_URL.test(lastHref) && !LOGIN_URL.test(href)) {
        lastHref = href
        return true
      }
      lastHref = href
    }
    if (Date.now() >= until) return false
  }
}
say('获取二维码', '正在获取二维码')

let loopErr = ''
let jumped = false

let autoQuick = !!acct.quickLogin
let autoQuickDone = false

let quickOn = false
try {
  for (;;) {
    const sig = takeSignal()
    if (sig === 'cancel' || stopPressed()) { outcome = 'cancelled'; break }
    if (sig === 'raise') {
      await focusEgoSpace()
    }
    
    if (sig === 'quick') {
      autoQuickDone = true
      say('快捷登录', '正在触发微信快捷登录')
      await clickLoginButton(acct.quickLogin || '微信快捷登录')
      await sleep(300)
    }
    if (sig === 'swap') {
      autoQuick = false
      dropQr()
      qrShown = false
      say('获取二维码', '正在切换二维码')
      if (!(await clickLoginButton('使用其他头像、昵称或账号', 800))) await clickLoginButton('扫码登录', 800)
      await sleep(300)
    }
    dialogHit = false
    
    if (!jumped) {
      
      
      const quick = await onQuickScreen()
      if (quick) {
        if (!quickOn) { quickOn = true; say('快捷登录', '正在用微信快捷登录') }
        
        if (autoQuick && !autoQuickDone) {
          if (await clickLoginButton(acct.quickLogin, 800)) autoQuickDone = true
          else autoQuick = false
        }
      } else {
        if (quickOn) { quickOn = false; say('获取二维码', '正在获取二维码') }
        const qr = await grabQr()
        if (qr) {
          writeQr(qr); qrShown = true 
          
          if (scanDone) { scanDone = false; qrMissed = 0; say('获取二维码', '二维码已刷新') }
        } else if (await postScan()) {
          
          
          if (!scanDone) { scanDone = true; dropQr(); qrMissed = 0; DEADLINE = Math.max(DEADLINE, Date.now() + 60_000) }
          say('等你确认', '已扫码 · 请在手机上点「确认登录」')
        } else if (scanDone) {
          
          say('等你确认', '等待手机确认')
        } else {
          ++qrMissed
          
          
          const why = dialogHit ? `平台弹了提示框「${dialogNote}」，已自动关闭` : `第 ${qrMissed} 次没获取到二维码 · ${await pageDiag()}`
          say(qrMissed >= 8 ? '浏览器登录' : '获取二维码', why, qrMissed)
        }
      }
    }
    if (!dialogHit) dialogRounds = 0
    else if (++dialogRounds === 6) {
      
      
      outcome = 'blocked-by-dialog'
      break
    }
    if (!(await pageAlive())) { outcome = 'closed'; break }
    
    const blockedHref = dialogHit ? ((await cdpUrl()) || String(await page.url().catch(() => ''))) : ''
    const atLogin = dialogHit && blockedHref ? LOGIN_URL.test(blockedHref) : await stillAtLogin()
    if (atLogin) loggedRounds = 0
    else if (jumped || ++loggedRounds >= 2) {
      if (qrShown || !ident.hasIdentityReader(acct.platform)) {
        if (jumped) say('确认登录', '已进入后台，登录完成')
        outcome = 'logged'
        break
      }
      const whoNow = await readWho().catch(() => null)
      if (whoNow) {
        say('确认登录', `已确认登录账号：${whoNow.nickname}`)
        outcome = 'logged'
        break
      }
      loggedRounds = 0
      say('获取二维码', '尚未检测到登录，继续等待扫码')
    }
    if (Date.now() > DEADLINE) break
    
    jumped = await watchLoginJump(qrShown ? 1000 : 400)
  }
} catch (e) {
  loopErr = egoPaused(e)
  outcome = 'crashed'
}


if (outcome === 'blocked-by-dialog') {
  const until = Date.now() + 150_000
  say('浏览器登录', `${dialogNote ? `平台弹了提示框「${dialogNote}」 · ` : ''}等待浏览器登录`)
  raise()
  try { await page.cdp('Page.bringToFront') } catch {  }
  while (Date.now() < until) {
    await sleep(3000)
    const sig = takeSignal()
    if (sig === 'cancel' || stopPressed()) { outcome = 'cancelled'; break }
    if (sig === 'raise' || sig === 'quick' || sig === 'swap') {
      await focusEgoSpace()
    }
    if (!(await pageAlive())) { outcome = 'closed'; break }
    const href = (await cdpUrl()) || String(await page.url().catch(() => ''))
    if (!href || LOGIN_URL.test(href)) { loggedRounds = 0; continue }
    if (++loggedRounds >= 2) { outcome = 'logged'; break }
    say('浏览器登录', '等待浏览器登录', loggedRounds)
  }
}
dropQr() 

let logged = outcome === 'logged'
let reason = ''

if (outcome === 'blocked-by-dialog') {
  reason = `${acct.platform}登录页反复弹出「${dialogNote || '提示框'}」，无法继续。请在 Ego Lite 窗口里手动关闭这个提示，或换个网络后重新点「去授权」`
}



async function waitForNickname() {
  say('填名字', '未能自动识别账号名，请在弹窗里填一个显示名')
  dropQr()
  const until = Date.now() + 120_000
  while (Date.now() < until) {
    await sleep(1000)
    const sig = takeSignal()
    if (sig === 'cancel' || stopPressed()) return { cancelled: true }
    const name = acc.decodeNicknameSignal(sig)
    if (name) return { name }
    if (!(await pageAlive())) return { closed: true }
  }
  return null
}

let bound = null
let who = null
if (logged) {
  
  
  say('确认登录', '正在保存登录信息')
  await sleep(jumped ? 300 : 800)
  who = isNew ? await readName() : await readWho()
  if (isNew && !who) {
    const got = await waitForNickname()
    if (got?.name) who = { nickname: got.name, id: '' }
    else if (got?.cancelled) { logged = false; outcome = 'cancelled' }
    else if (got?.closed) { logged = false; outcome = 'closed' }
  }
  if (logged && isNew) {
    if (!who) {
      logged = false
      outcome = 'identity-unknown'
      reason = `${acct.platform}后台没读出账号名称，也没填写显示名，这次登录没有保存`
    } else {
      const dup = ident.alreadyAuthorized(samePlatformAccts, who, acct.platform)
      if (dup) {
        logged = false
        outcome = 'already-authorized'
        reason = `这个账号已经授权过了：${dup.platform}·${dup.nickname}，不用再扫一遍`
      } else {
        try {
          bound = acc.addAccount({ platform: acct.platform, nickname: who.nickname }, ROOT, DATA_ROOT)
        } catch (e) {
          logged = false
          outcome = 'register-failed'
          reason = `登录成功，但账号添加失败：${String(e?.message || e)}`
        }
      }
    }
  } else if (logged) {
    const verdict = ident.identityVerdict(acct, who)
    if (verdict === 'mismatch') {
      logged = false
      outcome = 'wrong-account'
      reason = ident.identityMismatchError(acct, who, samePlatformAccts)
    } else if (verdict === 'unknown' && ident.hasIdentityReader(acct.platform) && samePlatformAccts.length) {
      logged = false
      outcome = 'identity-unknown'
      reason = `后台没读出账号名称，这台电脑还添加了别的${acct.platform}账号，这次登录没有保存。请重新扫码，用「${acct.nickname}」自己的 App 扫`
    }
  }
}

let stored = null
let boundProfileId = activeProfileId || (acct.key ? egoProfileBinding(acct.key, DATA_ROOT)?.profileId || '' : '')
if (logged) {
  const targetKey = bound ? bound.key : acct.key
  if (staging && bound) {
    writeEgoProfileBinding(bound.key, {
      profileId: staging.profileId,
      profileName: `${bound.platform}·${bound.nickname}`,
      spaceName: staging.spaceName,
    }, DATA_ROOT)
    boundProfileId = staging.profileId
  }
  try {
    const got = await vault.adoptLogin(page, { key: targetKey, platform: acct.platform, backend: acct.backend, root: DATA_ROOT })
    stored = { adopted: true, profileId: boundProfileId, count: got.count, local: got.storage }
  } catch (e) {
    stored = { adopted: true, profileId: boundProfileId, mirrorError: String(e?.message || e) }
  }
} else {
  stored = { adopted: false, profileId: boundProfileId }
}

let loginState = ''
if (logged && (bound?.id || acct.id)) {
  const id = bound?.id || acct.id
  const p = `${DATA_ROOT}/metrics/login-state.json`
  try {
    let doc = { platforms: {} }
    try {
      const prevDoc = JSON.parse(fs.readFileSync(p, 'utf8'))
      if (prevDoc?.platforms) doc = prevDoc
    } catch {  }
    const prev = doc.platforms[id] || {}
    const checkedAt = new Date().toISOString()
    doc.platforms[id] = {
      ...(who ? { account: ident.identityLabel(who) } : {}),
      ...(prev.avatar ? { avatar: prev.avatar } : {}),
      ...(prev.evidence ? { evidence: prev.evidence } : {}),
      state: 'ok',
      checkedAt,
    }
    doc.checkedAt = checkedAt
    
    const tmp = `${p}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n')
    fs.renameSync(tmp, p)
    loginState = 'written'
  } catch (e) {
    loginState = `没落上：${String(e?.message || e)}`
  }
}

const dropStaging = !!staging && !(logged && bound)
const keep = dropStaging || outcome === 'cancelled' || outcome === 'closed' ? [] : [page.label]
try {
  await task.finish({ keep })
} catch {
  try { await task.finish({ keep: [] }) } catch {  }
}
if (dropStaging) await cleanupStagingProfile(staging.profileId)

console.log(JSON.stringify({
  ok: true, platform: acct.platform, account: bound?.key || acct.key,
  profileId: dropStaging ? '' : boundProfileId, spaceId: task.spaceId,
  url: acct.backend, logged, outcome, stored,
  ...(loginState ? { loginState } : {}),
  ...(bound ? { bound: { id: bound.id, key: bound.key, nickname: bound.nickname } } : {}),
  ...(reason ? { reason } : {}),
  ...(loopErr ? { error: loopErr } : {}),
}))
