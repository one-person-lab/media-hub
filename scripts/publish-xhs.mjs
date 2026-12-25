

const fs = await import('node:fs')
const PAYLOAD_PATH = process.env.MEDIA_HUB_PUBLISH_JSON || '/tmp/media-hub-publish.json'
const payload = JSON.parse(fs.readFileSync(PAYLOAD_PATH, 'utf8'))



const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const { openAccountPublishPage } = await import(`${ROOT}/scripts/ego-space.mjs`)

const { task, page } = await openAccountPublishPage('publish', payload, {
  root: ROOT,
  fallbackSpace: payload.spaceName || 'xhs-publish',
})
const log = (...a) => console.log('[xhs-publish]', ...a)


async function waitReady(cond, budget, step = 1000) {
  const deadline = Date.now() + budget
  for (;;) {
    
    let hit = false
    try { hit = await cond() } catch { hit = false }
    if (hit) return true
    if (Date.now() >= deadline) return false
    await page.waitForTimeout(step)
  }
}


async function clearDialog() {
  try {
    await page.acceptDialog()
    log('已关闭一个 JS 对话框')
    return true
  } catch {
    return false
  }
}


async function safeEval(fn) {
  try {
    return await page.evaluate(fn)
  } catch (e) {
    if (await clearDialog()) return await page.evaluate(fn)
    throw e
  }
}


async function detectBlocker() {
  return safeEval(() => {
    if (document.querySelector('.r-captcha-modal')) return true
    if (/限制访问|浏览器异常|请完成验证|安全验证/.test(document.body.innerText || '')) {
      const m = [...document.querySelectorAll('div')].find((d) => {
        const s = getComputedStyle(d)
        const r = d.getBoundingClientRect()
        return (s.position === 'fixed' || s.position === 'absolute') && +s.zIndex > 100 &&
          r.width > innerWidth * 0.4 && r.height > innerHeight * 0.3
      })
      if (m) return true
    }
    return false
  })
}


async function editorReady() {
  if (await detectBlocker()) return false
  return safeEval(() => {
    const ed = document.querySelector('.ProseMirror')
    if (!ed) return false
    const r = ed.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, Math.max(80, Math.min(r.y + r.height / 2, innerHeight - 80)))
    return !!hit && (hit === ed || ed.contains(hit))
  })
}


async function dismissBlockerDom() {
  return safeEval(() => {
    document.querySelectorAll('.r-captcha-modal').forEach((e) => e.remove())
    ;[...document.querySelectorAll('div')].forEach((d) => {
      const s = getComputedStyle(d)
      const r = d.getBoundingClientRect()
      if ((s.position === 'fixed' || s.position === 'absolute') && +s.zIndex > 9000 &&
        r.width > innerWidth * 0.5 && r.height > innerHeight * 0.5 &&
        !d.querySelector('input,textarea,.ProseMirror')) d.remove()
    })
    return !document.querySelector('.r-captcha-modal') &&
      !/限制访问|浏览器异常/.test((document.querySelector('div[style*="z-index"]')?.innerText) || '')
  })
}


async function waitCaptcha(label) {
  if (!(await detectBlocker())) return false
  if (await dismissBlockerDom().catch(() => false) && !(await detectBlocker())) {
    log(`${label}：风控遮罩已自动移除（纯前端 DOM），继续`)
    return true
  }
  log(`${label}：检测到风控遮罩/验证码——请在 Ego Lite 里完成验证（关弹窗或旋转图），最多等 240 秒…`)
  const deadline = Date.now() + 240000
  while (Date.now() < deadline) {
    await page.waitForTimeout(5000)
    if (!(await detectBlocker())) break
  }
  if (await detectBlocker()) {
    console.log(JSON.stringify({ ok: false, error: '等待风控解除超时。发布页已在 Ego Lite 打开，请手动关闭弹窗/完成验证后重试。', captchaWaited: true }))
    await task.handOff()
    process.exit(1)
  }
  log('风控已解除，继续')
  return true
}


await page.goto('https://creator.xiaohongshu.com/publish/publish?source=official')

const rendered = await waitReady(() => safeEval(() =>
  /扫码登录|请登录|上传图文|草稿箱|图片|文字/.test(document.body?.innerText || '')), 25000, 800)
log('页面到位:', rendered)


const loggedIn = await safeEval(() => !/扫码登录|请登录/.test(document.body.innerText || ''))
if (!loggedIn) {
  console.log(JSON.stringify({ ok: false, error: '小红书未登录，请先在 Ego Lite 登录 creator.xiaohongshu.com' }))
  process.exit(1)
}


await safeEval(() => {
  const els = [...document.querySelectorAll('div,span,li,button')].filter((e) => {
    const t = (e.innerText || '').trim()
    if (!t.startsWith('上传图文')) return false
    const r = e.getBoundingClientRect()
    return r.width > 20 && r.height > 10 && getComputedStyle(e).visibility !== 'hidden'
  })
  els.find((e) => !els.some((o) => o !== e && e.contains(o)))?.click()
})
await page.waitForTimeout(1200)

const hasFileInput = () => safeEval(() =>
  [...document.querySelectorAll('input[type="file"]')].some((i) => /image|jpg|png|webp/i.test(i.accept)))
let tabOk = await waitReady(hasFileInput, 12000, 800)
if (!tabOk) {
  await clearDialog()
  await page.waitForTimeout(1500)
  await safeEval(() => {
    const els = [...document.querySelectorAll('div,span,li,button')].filter((e) => {
      const t = (e.innerText || '').trim()
      if (!t.startsWith('上传图文')) return false
      const r = e.getBoundingClientRect()
      return r.width > 20 && r.height > 10
    })
    els.find((e) => !els.some((o) => o !== e && e.contains(o)))?.click()
  })
  tabOk = await waitReady(hasFileInput, 12000, 800)
  if (!tabOk) {
    console.log(JSON.stringify({ ok: false, error: '未能切换到「上传图文」tab，页面可能改版' }))
    process.exit(1)
  }
}


let captchaWaited = await waitCaptcha('传图前')




const images = (payload.imagesAbs?.length ? payload.imagesAbs : [payload.coverAbs]).filter(Boolean)
if (!images.length || !images.every((p) => fs.existsSync(p))) {
  console.log(JSON.stringify({ ok: false, error: '这篇没有配图，小红书图文必须有图。先给内容配图。' }))
  process.exit(1)
}
try {
  await page.setInputFiles('input[type="file"]', images)
} catch (e) {
  await clearDialog()
  await page.setInputFiles('input[type="file"]', images)
}
const uploadedAt = Date.now()

const editorOk = await waitReady(() => safeEval(() => !!document.querySelector('.ProseMirror')), 120000, 2000)
log(`传图 → 编辑器就位：${Date.now() - uploadedAt}ms`)
await page.waitForTimeout(2000)
if (!editorOk) {
  console.log(JSON.stringify({ ok: false, error: '传完图后编辑器仍未出现，页面可能改版' }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}

captchaWaited = (await waitCaptcha('传图后')) || captchaWaited


const title = (payload.title || '').slice(0, 20)
try {
  await page.fill('input[placeholder*="标题"]', title)
} catch (e) {
  await clearDialog()
  await page.fill('input[placeholder*="标题"]', title)
}
await page.waitForTimeout(600)


const editorText = () => safeEval(() => document.querySelector('.ProseMirror')?.innerText || '')

async function insertOrPaste(text) {
  if (!text) return
  try {
    await page.keyboard.insertText(text)
  } catch (e) {
    log(`insertText 超时（${String(e.message).split('\n')[0]}），核对编辑器内容`)
  }
  await page.waitForTimeout(500)
  const tail = text.slice(-14)
  if ((await editorText()).includes(tail)) return
  log('内容未落进编辑器，改用剪贴板粘贴')
  await page.keyboard.paste(text)
  await page.waitForTimeout(800)
}

async function pressEnter() {
  try {
    await page.keyboard.press('Enter')
  } catch {
    await page.keyboard.paste('\n').catch(() => {})
  }
}

const focusBodyEditor = () => safeEval(() => {
  const titleEl = document.querySelector('input[placeholder*="标题"]')
  if (titleEl && document.activeElement === titleEl) titleEl.blur()
  const ed = document.querySelector('.ProseMirror')
  if (!ed) return false
  ed.scrollIntoView({ block: 'center' })
  ed.focus()
  const sel = window.getSelection()
  sel?.removeAllRanges()
  const r = document.createRange()
  r.selectNodeContents(ed)
  r.collapse(false)
  sel?.addRange(r)
  return document.activeElement === ed || ed.contains(document.activeElement)
})

let bodyFocused = await focusBodyEditor()
if (!bodyFocused) {
  try {
    await page.click('.ProseMirror')
  } catch {
    await clearDialog()
    await page.click('.ProseMirror').catch(() => {})
  }
  bodyFocused = await focusBodyEditor()
}
log('正文区聚焦:', bodyFocused)
await page.waitForTimeout(400)
for (let i = 0; i < payload.lines.length; i++) {
  await focusBodyEditor()
  await insertOrPaste(payload.lines[i])
  if (i < payload.lines.length - 1) await pressEnter()
}

if (payload.tags?.length) {
  await pressEnter()
  await insertOrPaste(payload.tags.join(' '))
}
await page.waitForTimeout(1200)

await page.keyboard.press('Escape').catch(() => {})
await page.waitForTimeout(400)


await page.mouse.wheel(0, 2000).catch((e) => log('滚动核验区失败（不影响停页）：', e.message))
await page.waitForTimeout(1200)
const final = await safeEval(() => {
  const t = (document.querySelector('input[placeholder*="标题"]')?.value || '').trim()
  const body = (document.querySelector('.ProseMirror')?.innerText || '').trim()
  const pub = [...document.querySelectorAll('button')].find(
    (b) => /^发布$/.test((b.innerText || '').trim()) && b.getBoundingClientRect().width > 0,
  )
  
  const coverOk = !!document.querySelector('img[src*="xhscdn"], .cover-img, [class*="cover"] img')
  return { title: t, bodyLen: body.length, publishVisible: !!pub, publishDisabled: pub?.disabled ?? null, coverOk }
}) || { title: '', bodyLen: 0, coverOk: false }

if (!(final.title.length > 0 && final.title.length <= 20 && final.bodyLen > 0 && final.coverOk)) {
  console.log(JSON.stringify({ ok: false, error: '填写不完整（标题/正文/封面异常）', final, captchaWaited }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}


let savedToDraft = false
const draftClicked = await safeEval(() => {
  const btn = [...document.querySelectorAll('button')].find(
    (b) => /暂存离开|存草稿/.test((b.innerText || '').trim()) && b.getBoundingClientRect().width > 0 && !b.disabled,
  )
  if (!btn) return false
  btn.scrollIntoView({ block: 'center' })
  btn.click()
  return true
})
if (draftClicked) {
  await page.waitForTimeout(2500)
  const after = await safeEval(() => ({
    url: location.href,
    hasEditor: !!document.querySelector('.ProseMirror'),
    toast: (document.body?.innerText || '').match(/暂存成功|已保存|草稿/)?.[0] || '',
  }))
  if (after && (!after.hasEditor || !!after.toast)) savedToDraft = true
  log('小红书暂存离开:', JSON.stringify({ draftClicked, savedToDraft, after }))
}

console.log(JSON.stringify({
  ok: true,
  savedToDraft,
  filled: true,
  captchaWaited,
  final,
  next: savedToDraft ? '已暂存到小红书草稿箱，可随时去平台发布。' : '小红书图文发布页已填好，窗口停在编辑页；人工核对后点「发布」。',
}, null, 2))

console.log('截图:', await page.screenshot({ path: '/tmp/xhs-autopublish-draft.png' }).catch((e) => `截图超时：${e.message}`))
await task.finish({ keep: ['p1'] })
