

const fs = await import('node:fs')
const PAYLOAD_PATH = process.env.MEDIA_HUB_PUBLISH_JSON || '/tmp/media-hub-publish.json'
const payload = JSON.parse(fs.readFileSync(PAYLOAD_PATH, 'utf8'))



const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const { openAccountPublishPage } = await import(`${ROOT}/scripts/ego-space.mjs`)

const { task, page } = await openAccountPublishPage('publish', payload, {
  root: ROOT,
  fallbackSpace: payload.spaceName || 'ks-publish',
})
const log = (...a) => console.log('[ks-publish]', ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))


async function waitReady(cond, budget, step = 1000) {
  const deadline = Date.now() + budget
  for (;;) {
    
    let hit = false
    try { hit = await cond() } catch { hit = false }
    if (hit) return true
    if (Date.now() >= deadline) return false
    await sleep(step)
  }
}


async function safeEval(fn, arg) {
  const call = () => (arg === undefined ? page.evaluate(fn) : page.evaluate(fn, arg))
  try { return await call() } catch { await sleep(800); return await call() }
}


async function detectBlocker() {
  return safeEval(() => {
    if (!/验证码|安全验证|滑动完成|访问验证|异常行为/.test(document.body.innerText || '')) return false
    return !![...document.querySelectorAll('div')].find((d) => {
      const s = getComputedStyle(d)
      const r = d.getBoundingClientRect()
      return (s.position === 'fixed' || s.position === 'absolute') && +s.zIndex > 100 &&
        r.width > innerWidth * 0.3 && r.height > innerHeight * 0.25
    })
  }).catch(() => false)
}

async function waitCaptcha(label) {
  if (!(await detectBlocker())) return false
  log(`${label}：检测到验证/风控——请在 Ego Lite 里人工完成，最多等 240 秒…`)
  const deadline = Date.now() + 240000
  while (Date.now() < deadline) {
    await sleep(5000)
    if (!(await detectBlocker())) break
  }
  if (await detectBlocker()) {
    console.log(JSON.stringify({ ok: false, error: '等待验证超时。发布页已在 Ego Lite 打开，请人工完成后重试。', captchaWaited: true }))
    await task.handOff()
    process.exit(1)
  }
  log('验证已解除，继续')
  return true
}



const PUBLISH = 'https://cp.kuaishou.com/article/publish/video?publishType=video'
for (let i = 0; i < 2; i++) {
  try {
    await page.goto(PUBLISH, { waitUntil: 'domcontentloaded' })
    break
  } catch (e) {
    const msg = String(e?.message || e)
    const here = await page.url().catch(() => '')
    if (/cp\.kuaishou\.com/.test(here) && /timed?\s*out|Timeout/i.test(msg)) {
      log('导航超时但已进发布页，继续')
      break
    }
    if (i === 0 && /ERR_CONNECTION|timed?\s*out|Timeout/i.test(msg)) {
      log('打开发布页失败，重试一次:', msg.slice(0, 100))
      await sleep(2000)
      continue
    }
    throw e
  }
}

const rendered = await waitReady(() => safeEval(() =>
  /上传图文|发布作品|扫码登录|手机号登录|立即登录/.test(document.body?.innerText || '')), 25000, 800)
log('页面到位:', rendered)
const loggedIn = await safeEval(() => {
  const txt = document.body.innerText || ''
  return /上传图文|发布作品/.test(txt) && !/扫码登录|手机号登录|立即登录/.test(txt)
})
if (!loggedIn) {
  console.log(JSON.stringify({ ok: false, error: '快手创作者服务平台未登录，请先在 Ego Lite 登录 cp.kuaishou.com' }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}



const clickImageTab = () => safeEval(() => {
  const els = [...document.querySelectorAll('div,span,li,button,a')].filter((e) => {
    const t = (e.innerText || '').trim()
    return t === '上传图文' && e.getBoundingClientRect().width > 0
  })
  if (!els.length) return false
  els[els.length - 1].click()
  return true
})
let hasImageInput = false
for (let i = 0; i < 8 && !hasImageInput; i++) {
  const tabClicked = await clickImageTab()
  if (i === 0) log('切「上传图文」:', tabClicked)
  await sleep(2500)
  hasImageInput = await safeEval(() =>
    [...document.querySelectorAll('input[type="file"]')].some((x) => /image|png|jpg|webp/i.test(x.accept) && x.multiple))
}
if (!hasImageInput) {
  console.log(JSON.stringify({ ok: false, error: '未能切换到「上传图文」（页面可能改版）' }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}


const images = (payload.imagesAbs?.length ? payload.imagesAbs : [payload.coverAbs]).filter((p) => p && fs.existsSync(p))
if (!images.length) {
  console.log(JSON.stringify({ ok: false, error: '缺少配图（imagesAbs/coverAbs），快手图文必须有图' }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}
let captchaWaited = await waitCaptcha('传图前')
const readCounter = () => safeEval(() => +((document.body.innerText || '').match(/(\d+)\s*\/\s*31/) || [])[1] || 0)

async function tryUpload() {
  await safeEval(() => {
    const vis = (e) => e.getBoundingClientRect().width > 0
    const b = [...document.querySelectorAll('button,div,span,a')].filter((e) => (e.innerText || '').trim() === '上传图片' && vis(e) && e.childElementCount === 0)
    ;(b[b.length - 1] || b[0])?.click()
  })
  await sleep(2500)
  await page.setInputFiles('input[type="file"][accept*="image"]', images)
  for (let i = 0; i < 8; i++) {
    await sleep(4000)
    const n = await readCounter()
    if (n >= images.length) return n
  }
  return readCounter()
}
let uploaded = await tryUpload()
if (uploaded < images.length) {
  log(`第 1 次只传进 ${uploaded}/${images.length}，重点「上传图片」重试`)
  uploaded = await tryUpload()
}
log(`图片上传: ${uploaded}/${images.length}`)
if (uploaded < images.length) {
  console.log(JSON.stringify({ ok: false, error: `图片未传齐（${uploaded}/${images.length}），未交接`, captchaWaited }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}
captchaWaited = (await waitCaptcha('传图后')) || captchaWaited


const descSel = 'div[class*="_description"][contenteditable="true"]'
const focused = await safeEval(() => {
  const ed = document.querySelector('div[class*="_description"][contenteditable="true"]')
  if (!ed) return false
  ed.scrollIntoView({ block: 'center' })
  ed.focus()
  const sel = window.getSelection()
  const r = document.createRange()
  r.selectNodeContents(ed)
  r.collapse(false)
  sel?.removeAllRanges()
  sel?.addRange(r)
  return document.activeElement === ed || ed.contains(document.activeElement)
})
log('描述区聚焦:', focused)
if (!focused) {
  console.log(JSON.stringify({ ok: false, error: `找不到图文描述区（${descSel}），页面可能改版`, captchaWaited }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}
const descText = () => safeEval(() => document.querySelector('div[class*="_description"][contenteditable="true"]')?.innerText || '')

async function insertOrPaste(text) {
  if (!text) return
  try {
    await page.keyboard.insertText(text)
  } catch (e) {
    log(`insertText 超时（${String(e.message).split('\n')[0]}），核对描述区`)
  }
  await sleep(500)
  if ((await descText()).includes(text.slice(-14))) return
  log('内容未落进描述区，改用剪贴板粘贴')
  await page.keyboard.paste(text)
  await sleep(800)
}
async function pressEnter() {
  try { await page.keyboard.press('Enter') } catch { await page.keyboard.paste('\n').catch(() => {}) }
}
for (let i = 0; i < payload.lines.length; i++) {
  await insertOrPaste(payload.lines[i])
  if (i < payload.lines.length - 1) await pressEnter()
}
if (payload.tags?.length) {
  await pressEnter()
  await insertOrPaste(payload.tags.join(' '))
}
await sleep(600)
await page.keyboard.press('Escape').catch(() => {})  


const final = await safeEval(() => ({
  counter: +((document.body.innerText || '').match(/(\d+)\s*\/\s*31/) || [])[1] || 0,
  descLen: (document.querySelector('div[class*="_description"][contenteditable="true"]')?.innerText || '').length,
}))
const filled = final.counter >= images.length && final.descLen > 0
if (!filled) {
  console.log(JSON.stringify({ ok: false, error: '填写未完成（图片或文案未就绪），未交接', final, captchaWaited }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}



let music = { want: payload.music?.title || '', applied: false, note: '' }
if (payload.music) {
  const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9一-龥]/g, '')
  const wantT = norm(payload.music.title)
  const wantA = norm(payload.music.author)
  
  const findRow = (scroll) => safeEval(({ wantT, wantA, scroll }) => {
    const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9一-龥]/g, '')
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    for (const e of document.querySelectorAll('[class*="_info-title"]')) {
      if (!vis(e) || !norm(e.innerText || '').includes(wantT)) continue
      const item = e.closest('[class*="_item_"]')
      if (!item || (wantA && !norm(item.innerText || '').includes(wantA))) continue
      if (scroll) item.scrollIntoView({ block: 'center' })
      const r = item.getBoundingClientRect()
      return { rowText: (item.innerText || '').replace(/\s+/g, ' ').slice(0, 60), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
    }
    return null
  }, { wantT, wantA, scroll })
  try {
    const readEntry = (scroll) => safeEval(({ scroll }) => {
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
      const b = [...document.querySelectorAll('*')].filter((e) => e.childElementCount === 0 && vis(e)
        && (e.innerText || '').trim() === '添加音乐' && getComputedStyle(e).cursor === 'pointer')
      if (!b.length) return null
      
      const el = b.map((e) => ({ e, r: e.getBoundingClientRect() })).sort((p, q) => q.r.x - p.r.x)[0]
      if (scroll) el.e.scrollIntoView({ block: 'center' })
      const r = el.e.getBoundingClientRect()
      return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
    }, { scroll })
    let entry = await readEntry(true)
    if (entry) { await sleep(900); entry = await readEntry(false) }   
    if (!entry) {
      music.note = '页面上没有可点的「添加音乐」按钮（图没传上就没有这一行）'
    } else {
      await page.mouse.click(entry.cx, entry.cy, { label: '打开选曲抽屉' })
      await sleep(4000)
      const search = await safeEval(() => {
        const i = [...document.querySelectorAll('input')].find((x) => /^搜索音乐/.test(x.placeholder || '') && x.getBoundingClientRect().width > 0)
        return i ? Math.round(i.getBoundingClientRect().x) : 0
      })
      if (!search) {
        music.note = '没打开选曲抽屉（找不到「搜索音乐」输入框）'
      } else {
        await page.fill('input[placeholder="搜索音乐"]', payload.music.query)
        await sleep(800)
        await page.keyboard.press('Enter')
        await sleep(5000)
        let row = await findRow(true)
        if (row) { await sleep(900); row = await findRow(false) }   
        if (!row) {
          music.note = `曲库搜索结果里没有「${payload.music.title}」`
        } else {
          await page.mouse.move(row.x + Math.round(row.w / 2), row.y + Math.round(row.h / 2))
          await sleep(1200)
          const add = await safeEval(({ x, y, w, h }) => {
            const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
            const b = [...document.querySelectorAll('button,div,span,a')].find((e) => e.childElementCount === 0 && vis(e) && (e.innerText || '').trim() === '添加'
              && (() => { const r = e.getBoundingClientRect(); return r.x >= x && r.x <= x + w && r.y >= y && r.y <= y + h })())
            if (!b) return null
            const r = b.getBoundingClientRect()
            return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
          }, row)
          if (!add) {
            music.note = `悬停到「${row.rowText}」这一行，没浮出行内「添加」按钮`
          } else {
            await page.mouse.click(add.cx, add.cy, { label: '点行内「添加」配乐' })
            await sleep(4000)
            
            
            const landed = await safeEval(({ wantT, drawerX }) => {
              const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9一-龥]/g, '')
              const vis = (e) => e.getBoundingClientRect().width > 0
              const leaf = [...document.querySelectorAll('*')].find((e) => e.childElementCount === 0 && vis(e)
                && norm(e.innerText || '').includes(wantT) && e.getBoundingClientRect().x < drawerX)
              return { applied: !!leaf && /更换音乐/.test(document.body.innerText || ''), row: leaf ? (leaf.innerText || '').trim().slice(0, 40) : '' }
            }, { wantT, drawerX: search })
            music.applied = landed.applied
            music.note = landed.applied ? landed.row : `点完「添加」配乐栏没换成目标曲：${landed.row}`
          }
        }
      }
    }
  } catch (e) {
    music.note = `选曲抛错：${String(e.message || e).slice(0, 80)}`
  }
  log('配乐:', JSON.stringify(music))
  
  await page.keyboard.press('Escape').catch(() => {})
  await sleep(600)
}

console.log(JSON.stringify({
  ok: filled,
  filled,
  images: { want: images.length, got: final.counter },
  descLen: final.descLen,
  captchaWaited,
  music,
  next: '快手图文没有网页草稿箱：内容已全部填在发布页上，页面已交给你。请人工核对后点「发布」——脚本按铁律不会替你点。',
}, null, 2))
log('截图:', await page.screenshot({ path: '/tmp/ks-autopublish-draft.png' }).catch(() => '截图超时'))
await task.handOff()
