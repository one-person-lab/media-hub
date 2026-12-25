
const fs = await import('node:fs')
const cp = await import('node:child_process')

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const argv = process.argv
const getArg = (f) => { const i = argv.indexOf(f); return i < 0 ? '' : String(argv[i + 1] || '') }
const key = getArg('--platform')

const mode = argv.includes('--confirm') ? 'confirm' : 'probe'
if (!key) {
  console.error('用法: node scripts/run-ego.mjs scripts/press-publish.mjs --args --platform <账号 key> [--probe|--confirm]')
  process.exit(1)
}

const PARAM = `/tmp/media-hub-press-${key}.json`
const PREVIEW = '/tmp/media-hub-publish-preview.png'
const SIGNAL = '/tmp/media-hub-publish-signal'
const die = (code, error, extra = {}) => {
  console.log('[press-publish] ' + JSON.stringify({ ok: false, mode, code, error, ...extra }))
  process.exit(1)
}

const acct = JSON.parse(fs.readFileSync(`${ROOT}/config/accounts.json`, 'utf8')).find((a) => a.key === key)
if (!acct) die('no_account', `账号「${key}」未添加，请先到「账号」页添加`)
if (!['小红书', '抖音', '快手'].includes(acct.platform)) die('no_adapter', `「${acct.platform}」暂不支持直接发布，请到平台后台手动发布`)

let want
try {
  want = JSON.parse(fs.readFileSync(PARAM, 'utf8'))
} catch {
  die('param_missing', '发布参数未读取到，请回界面重新点「发布」')
}
if (!want.title) die('param_bad', '发布内容里没有标题，请回创作台补上标题')

const how = want.mode === 'schedule' ? 'schedule' : 'publish'
const { canSubmitPublish, readAccounts } = await import(`${ROOT}/scripts/accounts-core.mjs`)
function assertPublishAuthorized() {
  const current = readAccounts(ROOT).find(a => a.key === key && a.id === want.account && a.platform === acct.platform)
  if (!canSubmitPublish(current, how, ROOT)) throw new Error('账号未授权此发布方式，请在授权页修改发布方式或保存草稿')
}
if (mode === 'confirm') {
  try { assertPublishAuthorized() } catch (error) {
    die('publish_not_authorized', error.message)
  }
}

const at = String(want.at || '').replace('T', ' ')
if (how === 'schedule' && !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(at)) {
  die('param_bad', `定时发布的时间要按「年-月-日 时:分」填写，当前是「${at}」`)
}

if (mode === 'confirm' && acct.platform === '抖音') {
  die('adapter_unprobed', `「${acct.id}」暂不支持直接发布，请到平台后台手动发布`)
}

const { openAccountSpace, ensureAccountPage, prepareAccountPage } = await import(`${ROOT}/scripts/ego-space.mjs`)
const sync = await import(`${ROOT}/scripts/sync-step.mjs`)

if (acct.platform === '快手') {
  if (how !== 'publish' || !want.video || want.account !== (acct.id || acct.platform) || want.key !== acct.key) {
    die('no_adapter', '快手当前只支持直接发布视频')
  }
  const { pathToFileURL } = await import('node:url')
  const { runKuaishouVideoPress } = await import(pathToFileURL(`${ROOT}/scripts/publish/kuaishou-video.mjs`).href)
  const result = await runKuaishouVideoPress({
    want, mode, account: acct, root: ROOT, previewPath: PREVIEW, takeSignal, raise, assertPublishAuthorized,
    stopRequested: sync.stopRequested, progress: phase => sync.progress(acct.platform, phase),
  }).catch(error => ({ ok: false, outcome: 'crashed', error: String(error.message).split('\n')[0] }))
  console.log('[press-publish] ' + JSON.stringify(result))
  process.exit(result.ok ? 0 : 1)
}


let task
try {
  task = await openAccountSpace('publish', acct.key, {
    root: ROOT,
    profileName: acct.nickname ? `${acct.platform}·${acct.nickname}` : '',
  })
} catch (e) {
  
  die('browser', `无法打开浏览器窗口：${String(e?.message || e).split('\n')[0]}`)
}
const page = await ensureAccountPage(task)
try {
  await prepareAccountPage(task, page, { accountKey: acct.key, platform: acct.platform, backend: acct.backend || '', root: ROOT })
} catch (e) {
  die('browser', String(e?.message || e))
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log('[press-publish]', ...a)


async function waitReady(cond, budget, stepMs = 1000) {
  const deadline = Date.now() + budget
  for (;;) {
    let hit = false
    try { hit = await cond() } catch { hit = false }
    if (hit) return true
    if (Date.now() >= deadline) return false
    await sleep(stepMs)
  }
}
async function clearDialog() {
  try { await page.acceptDialog(); return true } catch { return false }
}
async function safeEval(fn) {
  try {
    return await page.evaluate(fn)
  } catch (e) {
    if (await clearDialog()) return await page.evaluate(fn)
    throw e
  }
}


const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function titleHits(rowText) {
  const r = norm(rowText)
  if (r.length < 6) return false
  const cands = [want.title, want.firstLine].filter((t) => norm(t).length >= 6).map(norm)
  return cands.some((c) => r.includes(c) || c.includes(r))
}

const toMs = (s) => {
  const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!m) return NaN
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime()
}
const wantMs = toMs(want.pushedAt)

const nearTime = (savedAt) => !Number.isFinite(wantMs) || Math.abs(toMs(savedAt) - wantMs) <= 10 * 60_000

function takeSignal() {
  try {
    const v = fs.readFileSync(SIGNAL, 'utf8').trim()
    fs.unlinkSync(SIGNAL)
    return v
  } catch {
    return ''
  }
}
const dropPreview = () => { try { fs.unlinkSync(PREVIEW) } catch {  } }
function writePreview(dataUrl) {
  try {
    fs.writeFileSync(`${PREVIEW}.tmp`, Buffer.from(String(dataUrl).replace(/^data:image\/\w+;base64,/, ''), 'base64'))
    fs.renameSync(`${PREVIEW}.tmp`, PREVIEW) 
    return true
  } catch {
    return false
  }
}
function raise() {
  try { cp.execFileSync('/usr/bin/open', ['-a', 'ego lite']); return true } catch { return false }
}


async function pierceClick(re, label) {
  const doc = await page.cdp('DOM.getDocument', { depth: -1, pierce: true })
  const parent = new Map()
  const hits = []
  ;(function walk(node, par) {
    parent.set(node.nodeId, par)
    if (node.nodeName === '#text' && re.test(node.nodeValue || '')) hits.push(node)
    for (const c of [...(node.children || []), ...(node.shadowRoots || []), ...(node.pseudoElements || [])]) walk(c, node)
    if (node.contentDocument) walk(node.contentDocument, node)
  })(doc.root, null)
  log(`pierce 找「${label}」命中 ${hits.length} 个文本节点`)
  if (hits.length !== 1) return hits.length ? 'ambiguous' : 'not_found'
  let el = parent.get(hits[0].nodeId)
  let hop = 0
  while (el && el.nodeName !== '#document') {
    try {
      await page.cdp('DOM.scrollIntoViewIfNeeded', { backendNodeId: el.backendNodeId }).catch(() => {})
      await sleep(500)
      const rn = await page.cdp('DOM.resolveNode', { backendNodeId: el.backendNodeId })
      const cf = await page.cdp('Runtime.callFunctionOn', {
        objectId: rn.object.objectId,
        returnByValue: true,
        functionDeclaration: 'function(){ const r = this.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }',
      })
      const v = cf.result?.value
      if (v && v.w > 10 && v.h > 5) {
        await page.mouse.click(v.x + v.w / 2, v.y + v.h / 2, { label: `点「${label}」` })
        log(`已按坐标点「${label}」（祖先#${hop} <${el.nodeName}> ${Math.round(v.w)}×${Math.round(v.h)}）`)
        return true
      }
    } catch (e) {
      log(`祖先#${hop} 取框异常:`, String(e?.message || e).split('\n')[0].slice(0, 140))
    }
    el = parent.get(el.nodeId)
    hop++
  }
  return 'no_box'
}


async function pierceTexts(re) {
  const doc = await page.cdp('DOM.getDocument', { depth: -1, pierce: true })
  const hits = []
  ;(function walk(node) {
    if (node.nodeName === '#text' && re.test((node.nodeValue || '').trim())) hits.push((node.nodeValue || '').trim())
    for (const c of [...(node.children || []), ...(node.shadowRoots || []), ...(node.pseudoElements || [])]) walk(c)
    if (node.contentDocument) walk(node.contentDocument)
  })(doc.root)
  return hits
}


async function pierceInputs() {
  const doc = await page.cdp('DOM.getDocument', { depth: -1, pierce: true })
  const out = []
  ;(function walk(node) {
    if (/^(INPUT|TEXTAREA)$/.test(node.nodeName)) {
      const a = node.attributes || []
      const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : '' }
      out.push({
        tag: node.nodeName, type: get('type'), placeholder: get('placeholder'), value: get('value'),
        readOnly: !!get('readonly'), disabled: !!get('disabled'), id: get('id'), cls: get('class').slice(0, 60),
      })
    }
    for (const c of [...(node.children || []), ...(node.shadowRoots || []), ...(node.pseudoElements || [])]) walk(c)
    if (node.contentDocument) walk(node.contentDocument)
  })(doc.root)
  return out
}


async function pierceByText(re) {
  const doc = await page.cdp('DOM.getDocument', { depth: -1, pierce: true })
  const parent = new Map()
  const hits = []
  ;(function walk(node, par) {
    parent.set(node.nodeId, par)
    if (node.nodeName === '#text' && re.test((node.nodeValue || '').trim())) hits.push(node)
    for (const c of [...(node.children || []), ...(node.shadowRoots || []), ...(node.pseudoElements || [])]) walk(c, node)
    if (node.contentDocument) walk(node.contentDocument, node)
  })(doc.root, null)
  return { hits, parent }
}


async function boxOfNode(el) {
  try {
    await page.cdp('DOM.scrollIntoViewIfNeeded', { backendNodeId: el.backendNodeId }).catch(() => {})
    await sleep(400)
    const rn = await page.cdp('DOM.resolveNode', { backendNodeId: el.backendNodeId })
    const cf = await page.cdp('Runtime.callFunctionOn', {
      objectId: rn.object.objectId,
      returnByValue: true,
      functionDeclaration: 'function(){ const r = this.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }',
    })
    return cf.result?.value || null
  } catch {
    return null
  }
}


async function pierceRowBox(re, label) {
  const { hits, parent } = await pierceByText(re)
  log(`pierce 找「${label}」所在行，命中 ${hits.length} 个文本节点`)
  if (!hits.length) return { error: 'not_found' }
  let best = null
  for (const h of hits) {
    let el = parent.get(h.nodeId)
    for (let hop = 0; el && el.nodeName !== '#document' && hop < 12; hop++) {
      const v = await boxOfNode(el)
      if (v && v.w >= 300 && v.h >= 28 && v.h <= 90) {
        if (!best || v.y < best.y) best = v
        break
      }
      el = parent.get(el.nodeId)
    }
  }
  return best ? { box: best } : { error: 'no_row' }
}


async function clickRowTail(box, cond, label, offsets = [56, 30, 82, 14]) {
  for (const d of offsets) {
    await page.mouse.click(box.x + box.w - d, box.y + box.h / 2, { label: `点「${label}」行尾 -${d}` })
    await sleep(1600)
    if (await cond()) return d
  }
  return false
}


async function pierceTimeInput() {
  const doc = await page.cdp('DOM.getDocument', { depth: -1, pierce: true })
  const attr = (node, k) => { const i = (node.attributes || []).indexOf(k); return i >= 0 ? node.attributes[i + 1] : '' }
  let hit = null
  ;(function walk(node) {
    if (hit) return
    if (node.nodeName === 'INPUT' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(attr(node, 'value'))) hit = node
    for (const c of [...(node.children || []), ...(node.shadowRoots || [])]) walk(c)
    if (node.contentDocument && !hit) walk(node.contentDocument)
  })(doc.root)
  return hit
}


async function readTimeInput() {
  const n = await pierceTimeInput()
  if (!n) return ''
  const i = (n.attributes || []).indexOf('value')
  return i >= 0 ? n.attributes[i + 1] : ''
}


async function setPierceValue(node, v) {
  try {
    const rn = await page.cdp('DOM.resolveNode', { backendNodeId: node.backendNodeId })
    const cf = await page.cdp('Runtime.callFunctionOn', {
      objectId: rn.object.objectId,
      returnByValue: true,
      functionDeclaration: `function(v){
        const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        s.call(this, v)
        this.dispatchEvent(new Event('input', { bubbles: true }))
        this.dispatchEvent(new Event('change', { bubbles: true }))
        return this.value
      }`,
      arguments: [{ value: v }],
    })
    return cf.result?.value || ''
  } catch {
    return ''
  }
}


async function pierceLowestBox(re, label) {
  const { hits, parent } = await pierceByText(re)
  log(`pierce 找「${label}」命中 ${hits.length} 个文本节点（取最靠下的）`)
  if (!hits.length) return { error: 'not_found' }
  let best = null
  for (const h of hits) {
    let el = parent.get(h.nodeId)
    for (let hop = 0; el && el.nodeName !== '#document' && hop < 8; hop++) {
      const v = await boxOfNode(el)
      if (v && v.w > 40 && v.h > 18 && v.h <= 90) {
        if (!best || v.y > best.y) best = v
        break
      }
      el = parent.get(el.nodeId)
    }
  }
  return best ? { box: best } : { error: 'no_box' }
}

async function pierceClickLowest(re, label) {
  const { box, error } = await pierceLowestBox(re, label)
  if (!box) return error
  await page.mouse.click(box.x + box.w / 2, box.y + box.h / 2, { label: `点「${label}」` })
  log(`已点「${label}」${Math.round(box.w)}×${Math.round(box.h)} @y=${Math.round(box.y)}`)
  return true
}


async function shotViewport() {
  try {
    const shot = await page.cdp('Page.captureScreenshot', { format: 'png' }, { timeout: 5000 })
    return shot?.data ? writePreview(`data:image/png;base64,${shot.data}`) : false
  } catch {
    return false 
  }
}



const XHS_PUBLISH = 'https://creator.xiaohongshu.com/publish/publish?source=official'


async function xhsBlocker() {
  return await safeEval(() => {
    const t = document.body?.innerText || ''
    if (!/限制访问|浏览器异常|请完成验证|安全验证/.test(t)) return false
    const modal = document.querySelector('.r-captcha-modal')
    if (modal) return true
    return [...document.querySelectorAll('div,section')].some((e) => {
      const s = getComputedStyle(e)
      const r = e.getBoundingClientRect()
      return (s.position === 'fixed' || s.position === 'absolute') && +s.zIndex > 100
        && r.width > innerWidth * 0.3 && r.height > innerHeight * 0.25
    })
  })
}
async function xhsDismiss() {
  await safeEval(() => {
    
    for (const e of [...document.querySelectorAll('div,section')]) {
      const s = getComputedStyle(e)
      const r = e.getBoundingClientRect()
      if ((s.position === 'fixed' || s.position === 'absolute') && +s.zIndex > 100
        && r.width > innerWidth * 0.3 && r.height > innerHeight * 0.25) e.remove()
    }
  })
  await sleep(800)
}


async function xhsLiveEditor() {
  return await safeEval(() => {
    if (!/creator\.xiaohongshu\.com\/publish/.test(location.href)) {
      return { onEditor: false, title: '', bodyLen: 0, coverOk: false }
    }
    const t = document.querySelector('input[placeholder*="标题"]')?.value || ''
    const body = document.querySelector('.ProseMirror')?.innerText || ''
    const coverOk = !!document.querySelector('img[src*="xhscdn"], .cover-img, [class*="cover"] img')
    return { onEditor: t.length > 0 && body.length > 0 && coverOk, title: t, bodyLen: body.length, coverOk }
  }).catch(() => ({ onEditor: false, title: '', bodyLen: 0, coverOk: false }))
}


async function xhsOpenDrawer() {
  await page.goto(XHS_PUBLISH, { waitUntil: 'domcontentloaded' })
  if (!(await waitReady(() => safeEval(() => /草稿箱\(\d+\)|扫码登录|请登录|上传图文/.test(document.body?.innerText || '')), 25000))) {
    return 'page_not_ready'
  }
  if (await safeEval(() => /扫码登录|请登录/.test(document.body?.innerText || ''))) return 'logged_out'
  const opened = await safeEval(() => {
    const els = [...document.querySelectorAll('div,span,a,button')]
      .filter((e) => /^草稿箱\s*[（(]\d+[)）]$/.test((e.innerText || '').trim()) && e.getBoundingClientRect().width > 0)
    els.find((e) => !els.some((o) => o !== e && e.contains(o)))?.click()
    return els.length > 0
  })
  if (!opened) return 'no_drawer'
  await sleep(2000)
  await safeEval(() => {
    const els = [...document.querySelectorAll('div,span,li,button')]
      .filter((e) => /^图文笔记[（(]\d+[)）]$/.test((e.innerText || '').trim()))
    els.find((e) => !els.some((o) => o !== e && e.contains(o)))?.click()
  })
  await sleep(2500)
  return 'ok'
}


async function xhsRows() {
  return await safeEval(() => {
    const out = []
    const seen = new Set()
    for (const node of [...document.querySelectorAll('div,span,p,time')]) {
      const t = (node.innerText || '').trim()
      const m = t.match(/^保存于\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})$/)
      if (!m) continue
      let row = node
      let ok = false
      for (let hop = 0; hop < 6 && row; hop++) {
        const txt = (row.innerText || '').replace(/\s+/g, ' ').trim()
        if (/编辑/.test(txt) && txt.length < 200) { ok = true; break }
        row = row.parentElement
      }
      
      if (!ok || !row) continue
      const r = row.getBoundingClientRect()
      const k = `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)}`
      if (seen.has(k) || r.width < 60) continue
      seen.add(k)
      const im = row.querySelector('img')
      const lines = (row.innerText || '').replace(/\s+/g, ' ').trim()
      out.push({
        title: lines.replace(/保存于.*$/, '').replace(/(编辑|删除)\s*$/, '').trim() || '暂无笔记标题',
        savedAt: m[1],
        cover: im ? (im.currentSrc || im.src || '') : '',
        box: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
      })
    }
    const tab = ((document.body?.innerText || '').match(/图文笔记[（(](\d+)[)）]/) || [])[1]
    return { rows: out, total: tab ? +tab : out.length }
  })
}


async function xhsEditRow(row) {
  const marked = await page.evaluate((b) => {
    const inRow = (e) => { const r = e.getBoundingClientRect(); return r.x >= b.x - 4 && r.y >= b.y - 4 && r.right <= b.x + b.width + 4 && r.bottom <= b.y + b.height + 4 }
    const els = [...document.querySelectorAll('a,button,span,div,i')].filter((e) => (e.innerText || '').trim() === '编辑' && inRow(e) && e.getBoundingClientRect().width > 0)
    const inner = els.find((e) => !els.some((o) => o !== e && e.contains(o)))
    if (!inner) return false
    inner.setAttribute('data-ego-edit', '1')
    inner.scrollIntoView({ block: 'center' })
    return true
  }, row.box)
  if (!marked) return false
  await sleep(600)
  const pos = await page.evaluate(() => {
    const el = document.querySelector('[data-ego-edit]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })
  if (!pos) return false
  await page.mouse.click(pos.x, pos.y, { label: '点「编辑」' })
  await sleep(4000)
  return true
}


const HYDRATED = () => {
  const t = document.querySelector('input[placeholder*="标题"]')?.value || ''
  const imgs = [...document.querySelectorAll('img')].filter((i) => /xhscdn/.test(i.currentSrc || i.src)).length
  return t.length > 0 || (!!document.querySelector('.ProseMirror') && imgs >= 4)
}
async function xhsEditor() {
  const hydrated = await waitReady(() => safeEval(HYDRATED), 40000, 1500)
  const ed = await safeEval(() => {
    const t = document.querySelector('input[placeholder*="标题"]')?.value || ''
    const body = [...document.querySelectorAll('.ProseMirror,.ql-editor,[contenteditable="true"]')]
      .map((e) => (e.innerText || '').trim()).sort((a, b) => b.length - a.length)[0] || ''
    const imgs = new Set([...document.querySelectorAll('img')].map((i) => i.currentSrc || i.src).filter((s) => /xhscdn/.test(s)))
    return { url: location.href, title: t, bodyLen: body.length, bodyHead: body.slice(0, 60), images: imgs.size }
  })
  return { ...ed, hydrated }
}


async function xhsArmSchedule(at) {
  
  const wasOn = Boolean(await readTimeInput())
  let now = await readTimeInput()
  if (!now) {
    const row = await pierceRowBox(/^定时发布$/, '定时发布')
    if (!row.box) return { ok: false, step: 'switch', error: '找不到「定时发布」开关，页面可能改版了' }
    const off = await clickRowTail(row.box, async () => !!(await readTimeInput()), '定时发布')
    if (!off) return { ok: false, step: 'switch', error: '未能打开「定时发布」开关，请到平台后台手动设置' }
    await sleep(1200)
    now = await readTimeInput()
  }
  const n = await pierceTimeInput()
  if (now !== at && n) now = await setPierceValue(n, at)
  if (now !== at) {
    
    const box = n ? await boxOfNode(n) : null
    if (box) {
      await page.mouse.click(box.x + box.w / 2, box.y + box.h / 2, { label: '点时间框' })
      await sleep(800)
      await page.keyboard.press('Meta+a').catch(() => {})
      await page.keyboard.insertText(at).catch(() => {})
      await page.keyboard.press('Enter').catch(() => {})
      await sleep(1500)
      now = await readTimeInput()
    }
  }
  if (now !== at) return { ok: false, step: 'time', error: `定时设置未成功（当前「${now || '空'}」，需要「${at}」），请到平台后台手动设置`, want: at }
  return { ok: true, at, wasOn }
}



const DY_UPLOAD = 'https://creator.douyin.com/creator-micro/content/upload'


async function dyBanner() {
  await page.goto(DY_UPLOAD, { waitUntil: 'domcontentloaded' })
  if (!(await waitReady(() => safeEval(() => /上次未发布|发布图文|扫码登录|请登录/.test(document.body?.innerText || '')), 25000))) {
    return { state: 'page_not_ready' }
  }
  if (await safeEval(() => /扫码登录|请登录/.test(document.body?.innerText || ''))) return { state: 'logged_out' }
  const hit = await safeEval(() => {
    const els = [...document.querySelectorAll('div,span,a,button,p')].filter((e) => {
      const t = (e.innerText || '').replace(/\s+/g, ' ').trim()
      return /上次未发布/.test(t) && t.length < 120 && e.getBoundingClientRect().width > 0
    })
    const inner = els.find((e) => !els.some((o) => o !== e && e.contains(o)))
    if (!inner) return null
    const r = inner.getBoundingClientRect()
    return { text: (inner.innerText || '').replace(/\s+/g, ' ').trim(), box: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } }
  })
  return hit ? { state: 'ok', ...hit } : { state: 'no_banner' }
}


async function dyEnterDraft() {
  const marked = await page.evaluate(() => {
    const els = [...document.querySelectorAll('a,button,span,div')].filter((e) => {
      const t = (e.innerText || '').trim()
      return /^(继续编辑|立即编辑|去编辑)$/.test(t) && e.getBoundingClientRect().width > 0
    })
    const inner = els.find((e) => !els.some((o) => o !== e && e.contains(o)))
    if (!inner) return false
    inner.setAttribute('data-ego-edit', '1')
    inner.scrollIntoView({ block: 'center' })
    return true
  })
  if (!marked) return false
  await sleep(600)
  const pos = await page.evaluate(() => {
    const el = document.querySelector('[data-ego-edit]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })
  if (!pos) return false
  await page.mouse.click(pos.x, pos.y, { label: '点「继续编辑」' })
  await sleep(5000)
  return true
}


async function dyEditor() {
  await waitReady(() => safeEval(() => [...document.querySelectorAll('input,textarea')]
    .some((e) => (e.value || '').trim().length > 2)), 20000, 1200)
  return await safeEval(() => {
    const inp = [...document.querySelectorAll('input,textarea')].map((e) => e.value || '').filter((v) => v.trim().length > 0)
    const ed = [...document.querySelectorAll('[contenteditable="true"]')].map((e) => (e.innerText || '').trim())
      .sort((a, b) => b.length - a.length)[0] || ''
    return { url: location.href, title: inp[0] || '', inputs: inp.slice(0, 3), bodyLen: ed.length, bodyHead: ed.slice(0, 60) }
  })
}



const out = { ok: true, mode, how, account: acct.id, platform: acct.platform, title: want.title, pushedAt: want.pushedAt || '', at }
let keepPage = true
try {
  try { await page.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }) } catch {  }
  dropPreview()
  takeSignal() 

  const isXhs = acct.platform === '小红书'
  let rows = []
  let hit = null
  let drawerTotal = null

  if (isXhs) {
    if (await xhsBlocker()) { await xhsDismiss(); if (await xhsBlocker()) { out.outcome = 'blocked'; out.error = '小红书弹出了安全验证，已暂停，没有点任何按钮' } }
    if (!out.outcome) {
      
      const live = await xhsLiveEditor()
      if (live.onEditor && titleHits(live.title)) {
        hit = { title: live.title, savedAt: '', box: null, alreadyOpen: true }
        out.matched = { title: hit.title, savedAt: '当前编辑页' }
        sync.progress(acct.platform, '正在打开草稿', undefined, undefined, `${hit.title} · 当前编辑页`)
      } else {
        const opened = await xhsOpenDrawer()
        if (opened !== 'ok') { out.outcome = opened }
        else {
          const r = await xhsRows()
          rows = r.rows || []
          drawerTotal = r.total ?? rows.length
          sync.progress(acct.platform, '正在查找草稿', undefined, undefined, `草稿箱 ${drawerTotal} 条，按标题和时间筛选`)
        }
      }
    }
  } else {
    if (await safeEval(() => /限制访问|验证码|安全验证|滑动完成拼图/.test(document.body?.innerText || '')).catch(() => false)) {
      out.outcome = 'blocked'
      out.error = '抖音弹出了安全验证，已暂停，没有点任何按钮'
    }
    if (!out.outcome) {
      const b = await dyBanner()
      if (b.state !== 'ok') out.outcome = b.state
      else {
        
        out.banner = b.text
        hit = { title: b.text, savedAt: '', box: b.box, single: true }
      }
    }
  }

  
  if (!out.outcome && isXhs && !hit) {
    const byTitle = rows.filter((r) => titleHits(r.title))
    
    
    const cands = byTitle.length === 1 ? byTitle : byTitle.filter((r) => nearTime(r.savedAt))
    out.candidates = rows.length
    if (cands.length !== 1) {
      out.outcome = cands.length > 1 ? 'ambiguous' : 'not_found'
      
      out.lookedFor = { title: want.title, pushedAt: want.pushedAt || '' }
      out.inBox = rows.slice(0, 12).map((r) => `${r.title} · 保存于 ${r.savedAt}`)
      out.similar = byTitle.slice(0, 5).map((r) => `${r.title} · 保存于 ${r.savedAt}`)
      if (cands.length > 1) out.error = `草稿箱里有 ${cands.length} 条标题相同的草稿，无法区分哪一条是这一版，没有点发布，请到平台后台确认`
      const full = await page.cdp('Page.captureScreenshot', { format: 'png' }, { timeout: 5000 }).catch(() => null)
      if (full?.data) writePreview(`data:image/png;base64,${full.data}`)
    } else {
      hit = cands[0]
      out.matched = { title: hit.title, savedAt: hit.savedAt }
    }
  }

  if (!out.outcome && hit) {
    
    
    if (!hit.alreadyOpen) {
      sync.progress(acct.platform, '正在打开草稿', undefined, undefined, `${hit.title} · ${hit.savedAt || '单条草稿'}`)
    }
    const entered = hit.alreadyOpen ? true : (isXhs ? await xhsEditRow(hit) : await dyEnterDraft())
    out.entered = entered
    if (!entered) {
      out.outcome = 'editor_not_open'
      out.error = isXhs ? '点了「编辑」但编辑器没打开，没有点发布' : '未找到「继续编辑」入口，没有点发布'
    } else {
      const ed = isXhs ? await xhsEditor() : await dyEditor()
      out.editor = ed
      
      
      const edT = norm(ed?.title)
      const wantT = norm(want.title)
      out.editorTitleMatches = edT.length >= 6 && (edT === wantT || wantT.startsWith(edT) || edT.startsWith(wantT))
      const emptyForm = !(ed?.bodyLen > 0 || ed?.images > 0)
      if (ed?.hydrated === false) {
        out.outcome = 'editor_not_ready'
        out.error = '等了 40 秒编辑器还是空的，内容没加载出来，没有点发布'
      } else if (!out.editorTitleMatches || emptyForm) {
        out.outcome = 'mismatch'
        out.error = `编辑器里的标题与这一版不一致（读到「${ed?.title || ''}」${emptyForm ? '，正文和图片也是空的' : ''}），没有点发布`
      } else {
        
        if (mode === 'confirm' && how === 'schedule') {
          if (!isXhs) {
            out.outcome = 'schedule_unprobed'
            out.error = `「${acct.platform}」的定时发布功能尚未验证，请到平台后台手动设置定时发布`
          } else {
            sync.progress(acct.platform, '正在设置定时', undefined, undefined, `定时 ${at}`)
            const armed = await xhsArmSchedule(at)
            out.armed = armed
            if (!armed.ok) {
              out.outcome = 'schedule_not_armed'
              out.error = `${armed.error}，没有点发布`
            }
          }
        }
        out.previewWritten = await shotViewport()
        if (mode === 'probe') {
          
          out.publishButtons = (await pierceTexts(/^发布$/)).length
          out.buttonTexts = [...new Set(await pierceTexts(/^(发布|定时发布|暂存离开|发布笔记|笔记预览|封面预览)$/))]
          out.scheduleTexts = [...new Set(await pierceTexts(/定时|预约|时间|草稿/))].slice(0, 20)
          out.inputs = (await pierceInputs()).slice(0, 30)
          
          out.timeInput = await readTimeInput()
          out.pressTarget = await pierceLowestBox(how === 'schedule' ? /^定时发布$/ : /^发布$/,
            how === 'schedule' ? '定时发布' : '发布')
          out.outcome = 'probed'
        } else if (!out.outcome) {
          const DEADLINE = Date.now() + 240_000 
          let sig = ''
          const t0 = Date.now()
          for (;;) {
            sig = takeSignal()
            
            if (sig === 'cancel' || sync.stopRequested()) break
            if (sig === 'raise') { raise(); try { await page.cdp('Page.bringToFront') } catch {  } }
            if (sig === 'publish') break
            if (await shotViewport()) out.previewWritten = true 
            sync.progress(acct.platform, '等待确认', undefined, undefined, `${ed.title} · 已等待 ${Math.round((Date.now() - t0) / 1000)} 秒`)
            if (Date.now() > DEADLINE) break
            await sleep(2500)
          }
          if (sig !== 'publish') {
            out.outcome = sig === 'cancel' || sync.stopRequested() ? 'cancelled' : 'timeout'
          } else {
            assertPublishAuthorized()
            
            const pressed = how === 'schedule'
              ? await pierceClickLowest(/^定时发布$/, '定时发布')
              : await pierceClick(/^发布$/, '发布')
            out.pressed = pressed
            if (pressed !== true) {
              out.outcome = 'no_publish_btn'
              out.error = pressed === 'ambiguous'
                ? `页面上有多个「${how === 'schedule' ? '定时发布' : '发布'}」，无法识别该点哪个，没点`
                : `未找到可点击的「${how === 'schedule' ? '定时发布' : '发布'}」按钮，没点`
            } else {
              await sleep(4000)
              
              out.confirmed = await pierceClick(/^(确认发布|确定发布|确认并发布|确定)$/, '二次确认')
              await sleep(6000)
              
              const done = how === 'schedule' ? 'scheduled' : 'published'
              if (isXhs && hit.alreadyOpen) {
                
                await sleep(2000)
                const afterLive = await xhsLiveEditor()
                const stillThere = afterLive.onEditor && titleHits(afterLive.title)
                out.outcome = stillThere ? 'unverified' : done
                if (stillThere) out.error = `点了${how === 'schedule' ? '定时发布' : '发布'}，编辑页还留着这一版，请到平台后台确认`
              } else if (isXhs) {
                const reopened = await xhsOpenDrawer()
                const after = reopened === 'ok' ? await xhsRows() : null
                out.drafts = { before: drawerTotal, after: after?.total ?? null }
                if (!after) {
                  out.outcome = 'unverified'
                  out.error = `点完${how === 'schedule' ? '定时发布' : '发布'}后未能确认结果，请到平台后台看这一条发出去了没`
                } else if (after.total < drawerTotal) {
                  out.outcome = done
                } else {
                  out.outcome = 'unverified'
                  out.error = `点了${how === 'schedule' ? '定时发布' : '发布'}，但草稿箱条数没变（${drawerTotal} → ${after.total}），请到平台后台确认`
                }
              } else {
                const b = await dyBanner()
                out.bannerAfter = b.state
                out.outcome = b.state === 'no_banner' ? done : 'unverified'
                if (out.outcome === 'unverified') out.error = '点完发布后草稿还在，可能没发出去，请到平台后台确认'
              }
            }
          }
        }
      }
    }
  }
  out.ok = ['published', 'scheduled', 'probed'].includes(out.outcome)
  
  
  if (['published', 'scheduled'].includes(out.outcome) && want.rel) {
    try {
      const { markPublished, markScheduled } = await import(`${ROOT}/scripts/collect-note-core.mjs`)
      const recorded = out.outcome === 'scheduled'
        ? markScheduled(want.rel, want.account, at)
        : markPublished(want.rel, want.account)
      if (!recorded.ok) throw new Error('未能保存发布状态，请到发布日历核对')
    } catch (e) {
      out.markError = String(e?.message || e).split('\n')[0]
    }
  }
} catch (e) {
  out.ok = false
  out.outcome = 'crashed'
  out.error = String(e?.message || e).split('\n')[0]
} finally {
  dropPreview() 
  if (out.outcome === 'cancelled') keepPage = false
}

console.log('[press-publish] ' + JSON.stringify(out))
try {
  await task.finish({ keep: keepPage ? [page.label] : [] })
} catch {
  try { await task.finish({ keep: [] }) } catch {  }
}
