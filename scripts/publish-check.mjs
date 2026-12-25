
const fs = await import('node:fs/promises')

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const DATA_ROOT = process.env.MEDIA_HUB_USER_WORKSPACE || ROOT

const { step, progress, plan, stopRequested } = await import(`file://${ROOT}/scripts/sync-step.mjs`)
const { classify, nextOf, labelOf } = await import(`file://${ROOT}/scripts/error-catalog.mjs`)
const { localDay } = await import(`file://${ROOT}/scripts/day-core.mjs`)
const { mergeSnapshot } = await import(`file://${ROOT}/scripts/raw-snapshot-core.mjs`)

const DATE = localDay()


const ACCTS = JSON.parse(await fs.readFile(`${DATA_ROOT}/config/accounts.json`, 'utf8'))
  .map((a) => ({ ...a, id: a.id || a.platform }))
const BACKEND = Object.fromEntries(ACCTS.map((a) => [a.key, a.backend]))


function fmt(ms) {
  if (!ms) return null
  const d = new Date(ms > 1e12 ? ms : ms * 1000)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString('sv-SE', { hour12: false }).slice(0, 16)
}


const HOOK = `(() => {
  window.__apiLog = []
  const push = (u, resp) => {
    try {
      if (typeof resp !== 'string' || resp.charCodeAt(0) !== 123) return
      window.__apiLog.push({ url: String(u).slice(0, 400), body: resp.slice(0, 600000) })
    } catch (e) {}
  }
  const oF = window.fetch
  window.fetch = async function (input, init) {
    const u = typeof input === 'string' ? input : input && input.url
    const res = await oF.apply(this, arguments)
    try { const c = res.clone(); c.text().then((t) => push(u, t)) } catch (e) {}
    return res
  }
  const oX = XMLHttpRequest.prototype.open
  const oS = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (m, u) { this.__u = u; return oX.apply(this, arguments) }
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', () => { try { push(this.__u, this.responseText) } catch (e) {} })
    return oS.apply(this, arguments)
  }
})()`


const { openAccountSpace, ensureAccountPage, prepareAccountPage } = await import(`${ROOT}/scripts/ego-space.mjs`)
const ident = await import(`${ROOT}/scripts/account-identity-core.mjs`)
const { saveAvatar } = await import(`${ROOT}/scripts/account-avatar.mjs`)

let task = null
let page = null

const result = { date: DATE, collectedAt: new Date().toISOString(), platforms: {}, notes: {}, errors: {} }

const stats = {}
const fail = (p, e) => { result.errors[p] = String(e?.message ?? e).slice(0, 200) }

const authed = new Set()

async function gotoTolerant(url) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' })
  } catch {
    const here = String(await page.url().catch(() => ''))
    if (!here.startsWith(new URL(url).origin)) {
      try { await page.goto(url) } catch {  }
    }
  }
}


async function waitApi(urlPat, waitMs = 25000) {
  const deadline = Date.now() + waitMs
  for (;;) {
    const hit = await page.evaluate(
      (pat) => (window.__apiLog || []).filter((c) => new RegExp(pat).test(c.url)).pop()?.body ?? null,
      urlPat,
    ).catch(() => null)
    if (hit) return JSON.parse(hit)
    if (Date.now() > deadline) return null
    const wall = await loginWall()
    if (wall) {
      logout.add(KEY)
      return { bounced: wall }
    }
    await page.waitForTimeout(2000)
  }
}


async function sniffResponse(urlPat, waitMs = 30000, onTick) {
  const re = new RegExp(urlPat)
  const seen = new Map() 
  const deadline = Date.now() + waitMs
  for (;;) {
    for (const e of await page.events()) {
      if (e.method === 'Network.responseReceived' && re.test(e.params.response.url)) {
        seen.set(e.params.requestId, e.params.response.url)
      }
      if (e.method === 'Network.loadingFinished' && seen.has(e.params.requestId)) {
        const url = seen.get(e.params.requestId)
        seen.delete(e.params.requestId)
        try {
          const b = await page.cdp('Network.getResponseBody', { requestId: e.params.requestId })
          return { url, body: b.base64Encoded ? Buffer.from(b.body, 'base64').toString('utf8') : b.body }
        } catch {  }
      }
    }
    if (Date.now() > deadline) return null
    if (onTick) {
      const bounced = await onTick()
      if (bounced) return { bounced }
    }
    await page.waitForTimeout(500)
  }
}

const clearLog = () => page.evaluate(() => { window.__apiLog = [] })
const sleep = (ms) => page.waitForTimeout(ms)


async function poll(waitMs, everyMs, fn) {
  const deadline = Date.now() + waitMs
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > deadline) return null
    await sleep(Math.min(everyMs, Math.max(50, deadline - Date.now())))
  }
}


const num = (s) => {
  const m = String(s ?? '').replace(/,/g, '').match(/^([\d.]+)\s*([万wW])?/)
  if (!m) return null
  const v = Number(m[1]) * (m[2] ? 10000 : 1)
  return Number.isFinite(v) ? Math.round(v) : null
}


async function readNum(re, waitMs = 10000) {
  const deadline = Date.now() + waitMs
  for (;;) {
    try {
      const txt = await page.evaluate(() => {
        const chunks = [document.body ? `${document.body.innerText} ${document.body.textContent}` : '']
        const walk = (root) => {
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) { chunks.push(el.shadowRoot.textContent || ''); walk(el.shadowRoot) }
          }
        }
        walk(document)
        return chunks.join(' ').replace(/\s+/g, ' ')
      })
      const m = String(txt).match(re)
      if (m) return num(m[1])
    } catch {  }
    if (Date.now() > deadline) return null
    await sleep(2000)
  }
}


let KEY = null
let ACCT = null

const readAs = {}

const avatars = {}


async function assertIdentity() {
  if (!ident.hasIdentityReader(ACCT.platform)) {
    
    
    
    if (!ident.hasDomNameReader(ACCT.platform)) return
    try {
      const texts = await page.evaluate((sels) => sels.map((s) => document.querySelector(s)?.textContent || ''), ident.IDENTITY_DOM[ACCT.platform])
      const n = ident.readDomName(ACCT.platform, texts)
      if (n) readAs[KEY] = n
    } catch {  }
    return
  }
  let who = null
  try {
    who = ident.readIdentity(ACCT.platform, JSON.parse((await page.fetch(ident.IDENTITY_URL[ACCT.platform])).body))
  } catch {  }
  if (who) readAs[KEY] = ident.identityLabel(who)
  if (ident.identityVerdict(ACCT, who) === 'mismatch') {
    
    delete result.platforms[KEY]
    delete result.notes[KEY]
    
    authed.delete(KEY)
    const rivals = ACCTS.filter((x) => x.platform === ACCT.platform && x.key !== ACCT.key)
    throw new Error(ident.identityMismatchError(ACCT, who, rivals))
  }
  
  if (who?.avatar && ident.identityVerdict(ACCT, who) === 'match') {
    const hit = await saveAvatar(who.avatar, ACCT.key, ROOT)
    if (hit) avatars[ACCT.key] = hit
  }
}


const LOGIN_PAGE_URL = /login|passport|signin|qrcode|qrconnect|sso/i
const LOGIN_WALL_TEXT = /扫码登录|请使用微信扫码|手机号登录|APP扫码|请登录|立即登录|微信扫一扫|登录后管理/

const logout = new Set()


async function loginWall() {
  const url = String(await page.url().catch(() => ''))
  if (LOGIN_PAGE_URL.test(url)) return '未登录：页面已跳转回登录页，请重新扫码'
  const txt = String(await page.evaluate(() => document.body?.innerText || '').catch(() => '')).slice(0, 3000)
  const m = txt.match(LOGIN_WALL_TEXT)
  return m ? '未登录：当前是扫码登录页，请重新扫码' : ''
}


async function notRead(what) {
  const wall = await loginWall()
  if (wall) {
    logout.add(KEY)
    return wall
  }
  return `${what}未出现（本次未检测到，不代表登录已失效）`
}

const CHECKS = {
  
  小红书: async () => {
    await gotoTolerant(BACKEND[KEY])
    const j = await waitApi('creator/note/user/posted')
    if (j?.bounced) throw new Error(j.bounced)
    if (!j) throw new Error(await notRead('笔记列表接口'))
    const notes = j?.data?.notes || []
    result.platforms[KEY] = notes
      .filter((n) => n.display_title)
      .map((n) => ({
        title: n.display_title,
        postId: n.id == null ? '' : String(n.id),
        publishedAt: n.time || fmt(n.visible_time),
        url: n.id ? `https://www.xiaohongshu.com/explore/${n.id}` : '',
        private: n.permission_code !== 0 || !!n.permission_msg,
      }))
    authed.add(KEY)
    if (!result.platforms[KEY].length) throw new Error('列表接口返回 0 条')
  },

  
  抖音: async () => {
    await gotoTolerant(BACKEND[KEY])
    await sleep(6000)
    const res = await page.fetch('https://creator.douyin.com/janus/douyin/creator/pc/work_list?status=0&count=50&max_cursor=0&scene=star_atlas&device_platform=android&aid=1128')
    const list = JSON.parse(res.body)?.aweme_list || []
    result.platforms[KEY] = list.flatMap((it) => {
      const t = fmt(it.create_time)
      const url = it.share_url || (it.aweme_id ? `https://www.douyin.com/video/${it.aweme_id}` : '')
      
      return [it.item_title, it.desc, it.caption]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .map((title) => ({ title, postId: it.aweme_id == null ? '' : String(it.aweme_id), publishedAt: t, url }))
    })
    
    
    result.notes[KEY] = list.map((it) => {
      const s = it.statistics || {}
      return {
        title: [it.item_title, it.desc, it.caption].map((v) => String(v || '').trim()).find(Boolean),
        postId: it.aweme_id == null ? '' : String(it.aweme_id),
        url: it.share_url || (it.aweme_id ? `https://www.douyin.com/video/${it.aweme_id}` : ''),
        published: fmt(it.create_time),
        views: s.play_count ?? null,
        likes: s.digg_count ?? null,
        comments: s.comment_count ?? null,
        collects: s.collect_count ?? null,
        shares: s.share_count ?? null,
      }
    }).filter((n) => n.title)
    if (!list.length) throw new Error(await notRead('作品列表读数'))
    authed.add(KEY)
  },

  
  公众号: async () => {
    await gotoTolerant(BACKEND[KEY])
    
    
    
    let wallSeen = 0
    const here = await poll(20000, 700, async () => {
      const v = await page
        .evaluate(() => ({ token: (location.href.match(/token=(\d+)/) || [])[1] || '', path: location.pathname }))
        .catch(() => ({ token: '', path: '' }))
      if (v.token || /^\/wxamp/.test(v.path)) return v
      const wall = await loginWall()
      if (!wall) {
        wallSeen = 0
        return null
      }
      
      wallSeen++
      return wallSeen >= 2 ? { token: '', path: '', wall } : null
    })
    if (!here) throw new Error(await notRead('后台首页的 token'))
    if (/^\/wxamp/.test(here.path)) throw new Error(`后台现在登的是小程序，不是公众号「${ACCT?.nickname || KEY}」：在 Ego Lite 里把身份切回公众号再扫一次码`)
    if (here.wall) {
      logout.add(KEY)
      throw new Error(`公众号${here.wall}`)
    }
    const token = here.token
    const res = await page.fetch(`https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&begin=0&count=20&token=${token}&lang=zh_CN&f=json&ajax=1`)
    const pageData = JSON.parse(JSON.parse(res.body).publish_page || '{}')
    const items = (pageData.publish_list || []).flatMap((p) => {
      const info = JSON.parse(p.publish_info || '{}')
      const t = fmt(info.sent_info?.time)
      return (info.appmsg_info || [])
        .filter((m) => m.title && !m.is_deleted)
        .map((m) => ({ m, title: m.title, publishedAt: t, url: m.content_url || '' }))
    })
    result.platforms[KEY] = items.map(({ title, publishedAt, url }) => ({ title, publishedAt, url }))
    
    result.notes[KEY] = items.map(({ m, title, publishedAt, url }) => ({
      title,
      url,
      published: publishedAt,
      views: m.read_num ?? null,
      likes: m.like_num ?? null,
      comments: m.comment_num ?? null,
      shares: m.share_num ?? null,
    }))
    authed.add(KEY)
    const fans = await readNum(/总用户数\s*([\d.,]+\s*[万w]?)/)
    if (fans != null) stats[KEY] = { followers: fans }
    if (!result.platforms[KEY].length) throw new Error('发表记录返回 0 条')
  },

  
  快手: async () => {
    await clearLog()
    await gotoTolerant(BACKEND[KEY])
    const j = await waitApi('works/v2/video/pc/home/photo/list')
    if (j?.bounced) throw new Error(j.bounced)
    if (!j) throw new Error(await notRead('首页作品列表接口'))
    const list = (j?.data?.list || []).filter((w) => w.title && w.publishStatus === 4) 
    result.platforms[KEY] = list.map((w) => ({
      title: String(w.title).split('\n')[0].trim(),
      postId: w.workId == null ? '' : String(w.workId),
      publishedAt: fmt(w.uploadTime),
      url: w.workId ? `https://www.kuaishou.com/short-video/${w.workId}` : '',
    }))
    
    result.notes[KEY] = list.map((w) => ({
      title: String(w.title).split('\n')[0].trim(),
      postId: w.workId == null ? '' : String(w.workId),
      url: w.workId ? `https://www.kuaishou.com/short-video/${w.workId}` : '',
      published: fmt(w.uploadTime),
      views: w.playCount ?? null,
      likes: w.likeCount ?? null,
      comments: w.commentCount ?? null,
    }))
    authed.add(KEY)
    const fans = await readNum(/([\d.,]+\s*[万w]?)\s*粉丝\s*[\d.,]+\s*关注/)
    if (fans != null) stats[KEY] = { followers: fans }
    if (!result.platforms[KEY].length) throw new Error('已发布图文 0 条')
  },

  
  视频号: async () => {
    await page.cdp('Network.enable')
    await gotoTolerant(BACKEND[KEY])
    
    
    const hit = await sniffResponse('mmfinderassistant-bin/post/post_list', 30000, async () => {
      const url = String(await page.url().catch(() => ''))
      return LOGIN_PAGE_URL.test(url) ? '未登录：页面已跳转回登录页，请重新扫码' : ''
    })
    if (hit?.bounced) {
      logout.add(KEY)
      throw new Error(`视频号${hit.bounced}`)
    }
    if (!hit) throw new Error(await notRead('动态列表接口'))
    let j
    try { j = JSON.parse(hit.body) } catch { throw new Error('动态列表接口返回非 JSON（改版）') }
    if (j.errCode !== 0) throw new Error(`动态列表接口 errCode=${j.errCode}：${j.errMsg || '未知错误'}`)

    
    const url = new URL('/micro/content/cgi-bin/mmfinderassistant-bin/post/post_list', hit.url).href
    try {
      const text = await page.evaluate(async (u) => {
        const r = await fetch(u, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            pageSize: 100, currentPage: 1, userpageType: 0, stickyOrder: true,
            timestamp: String(Date.now()), scene: 7, reqScene: 7,
          }),
        })
        return await r.text()
      }, url)
      const fresh = JSON.parse(text)
      
      if (fresh?.errCode === 0 && (fresh.data?.list?.length ?? 0) > (j.data?.list?.length ?? 0)) j = fresh
    } catch {  }

    const list = j.data?.list || []
    if (list.length) console.log('视频号 post_list 首条字段：', Object.keys(list[0]).join(','))
    
    
    const titleOf = (it) => [
      String(it.desc?.description || '').split('\n')[0],
      it.desc?.finderNewlifeDesc?.richTextTitle,
      it.title, it.description,
    ].map((s) => String(s || '').trim()).find(Boolean) || ''
    const atOf = (it) => fmt(Number(it.createTime || it.publishTime || 0))
    result.platforms[KEY] = list.map((it) => ({
      title: titleOf(it),
      publishedAt: atOf(it),
      url: '', 
    })).filter((x) => x.title)
    
    result.notes[KEY] = list.map((it) => ({
      title: titleOf(it),
      published: atOf(it),
      views: it.readCount ?? null,
      likes: it.likeCount ?? null,
      comments: it.commentCount ?? null,
      shares: it.forwardCount ?? null,
      collects: it.favCount ?? null,
      follows: it.followCount ?? null,
    })).filter((n) => n.title)
    authed.add(KEY)
  },
}


const onlyAt = process.argv.indexOf('--only')
const only = onlyAt < 0 ? [] : String(process.argv[onlyAt + 1] || '').split(',').map((s) => s.trim()).filter(Boolean)
const targets = ACCTS.filter((a) => !only.length || only.includes(a.key) || only.includes(a.id))
plan(targets.map((a) => a.key))
for (const [ti, a] of targets.entries()) {
  if (!CHECKS[a.platform]) {
    fail(a.key, `accounts.json 里「${a.id}」的平台「${a.platform}」没有对应采集器（现有：${Object.keys(CHECKS).join('、')}）`)
    step(a.key, 'error', { note: result.errors[a.key] || '' })
    continue
  }
  KEY = a.key
  ACCT = a
  progress(a.key, '检测', ti + 1, targets.length, a.id)
  let acctTask = null
  try {
    if (stopRequested()) throw new Error('人工停止，该平台本轮未执行')
    acctTask = await openAccountSpace('publish-check', a.key, { root: ROOT, profileName: a.nickname ? `${a.platform}·${a.nickname}` : '' })
    task = acctTask
    page = await ensureAccountPage(task)
    await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: HOOK })
    const seed = await prepareAccountPage(task, page, { accountKey: a.key, platform: a.platform, backend: a.backend, root: ROOT })
    console.log(`[publish-check] ${a.key} Profile：${seed.seeded ? `已播种 ${seed.source} ${seed.count} 条` : seed.reason}`)
    await CHECKS[a.platform]()
    
    await assertIdentity()
  } catch (e) {
    fail(a.key, e)
  } finally {
    if (acctTask) await acctTask.finish({ keep: [] }).catch(() => {})
    task = null
    page = null
  }
  step(a.key, result.errors[a.key] ? 'error' : 'ok', {
    note: result.errors[a.key] || '', count: (result.platforms[a.key] || []).length,
  })
}


const outPath = `${DATA_ROOT}/metrics/raw/${DATE}.json`
let doc = { collectedAt: result.collectedAt, date: DATE, platforms: {}, errors: {} }
try {
  doc = JSON.parse(await fs.readFile(outPath, 'utf8'))
  doc.platforms ||= {}
} catch {  }
const platforms = {}
for (const [key, list] of Object.entries(result.platforms)) {
  platforms[key] = { publishedList: list }
}

for (const [key, notes] of Object.entries(result.notes)) {
  if (!notes.length) continue
  platforms[key] = { ...(platforms[key] || {}), notes }
}
for (const [key, s] of Object.entries(stats)) {
  platforms[key] = { ...(platforms[key] || {}), ...s }
}


doc = mergeSnapshot(doc, { publishedListAt: result.collectedAt, platforms })
await fs.mkdir(`${DATA_ROOT}/metrics/raw`, { recursive: true })
await fs.writeFile(outPath, JSON.stringify(doc, null, 2) + '\n')


const loginPath = `${DATA_ROOT}/metrics/login-state.json`
let loginDoc = { checkedAt: null, platforms: {} }
try {
  const prev = JSON.parse(await fs.readFile(loginPath, 'utf8'))
  if (prev?.platforms) loginDoc = prev
} catch {  }
const checkedAt = new Date().toISOString()
for (const a of targets) {
  const err = result.errors[a.key]
  const entry = authed.has(a.key)
    ? { state: 'ok', evidence: `${(result.platforms[a.key] || []).length} 条已发布` }
    : logout.has(a.key)
      ? { state: 'out', error: err }
      : { state: 'error', error: err || '未读取到后台列表' }
  
  
  
  
  
  const code = err ? classify(err) : ''
  const action = code ? nextOf(code) : ''
  
  
  const label = code ? labelOf(code) : ''
  
  const prev = loginDoc.platforms[a.id]
  const seen = {}
  if (readAs[a.key]) seen.account = readAs[a.key]
  const avatar = avatars[a.key] || prev?.avatar
  if (avatar) seen.avatar = avatar
  loginDoc.platforms[a.id] = {
    ...seen, ...entry,
    ...(code ? { code } : {}), ...(label ? { label } : {}), ...(action ? { action } : {}),
    checkedAt,
  }
}
loginDoc.checkedAt = checkedAt
await fs.mkdir(`${ROOT}/metrics`, { recursive: true })
await fs.writeFile(`${loginPath}.tmp`, JSON.stringify(loginDoc, null, 2) + '\n')
await fs.rename(`${loginPath}.tmp`, loginPath)


console.log(JSON.stringify({
  date: DATE,
  file: `metrics/raw/${DATE}.json`,
  counts: Object.fromEntries(Object.entries(result.platforms).map(([k, v]) => [k, v.length])),
  ...(Object.keys(stats).length ? { 粉丝数: Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, v.followers])) } : {}),
  ...(Object.keys(result.errors).length ? { errors: result.errors } : {}),
}, null, 1))
if (Object.keys(result.errors).length) process.exitCode = 2

if (stopRequested()) process.exitCode = 3
