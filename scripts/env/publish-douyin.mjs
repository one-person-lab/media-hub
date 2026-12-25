
import { existsSync, readFileSync } from 'node:fs'
import { withEnvPage } from './account-context.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const paramFile = process.env.MEDIA_HUB_PUBLISH_JSON || '/tmp/media-hub-publish.json'
if (!existsSync(paramFile)) {
  console.log(JSON.stringify({ ok: false, error: `发布参数读取失败（${paramFile}）` }))
  process.exit(1)
}
const payload = JSON.parse(readFileSync(paramFile, 'utf8'))
if (!payload.accountKey) {
  console.log(JSON.stringify({ ok: false, error: '缺 accountKey，无法打开账号环境' }))
  process.exit(1)
}

const log = (...a) => console.log('[dy-env]', ...a)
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

async function detectBlocker(page) {
  return page.evaluate(() => {
    if (/验证码|安全验证|滑动完成拼图|访问验证/.test(document.body.innerText || '')) {
      const m = [...document.querySelectorAll('div')].find((d) => {
        const s = getComputedStyle(d)
        const r = d.getBoundingClientRect()
        return (s.position === 'fixed' || s.position === 'absolute') && +s.zIndex > 100 &&
          r.width > innerWidth * 0.3 && r.height > innerHeight * 0.25
      })
      if (m) return true
    }
    return false
  })
}

async function waitCaptcha(page, label) {
  if (!(await detectBlocker(page).catch(() => false))) return false
  log(`${label}：检测到验证/风控——请在该账号窗口里人工完成，最多等 240 秒…`)
  const deadline = Date.now() + 240000
  while (Date.now() < deadline) {
    await sleep(5000)
    if (!(await detectBlocker(page).catch(() => false))) break
  }
  if (await detectBlocker(page).catch(() => true)) {
    console.log(JSON.stringify({
      ok: false,
      code: 'risk_verify',
      error: '需要人工过验证',
      next: '在该账号浏览器窗口完成验证后再存草稿',
      captchaWaited: true,
    }))
    process.exit(1)
  }
  log('验证已解除，继续')
  return true
}

async function run(page) {
  const UPLOAD = 'https://creator.douyin.com/creator-micro/content/upload'
  for (let i = 0; i < 2; i++) {
    try {
      await page.goto(UPLOAD, { waitUntil: 'domcontentloaded', timeout: 45000 })
      break
    } catch (e) {
      const msg = String(e?.message || e)
      const here = page.url()
      if (/creator\.douyin\.com\/creator-micro/.test(here) && /timed?\s*out|Timeout/i.test(msg)) {
        log('导航超时但已进创作页，继续')
        break
      }
      if (i === 0 && /ERR_CONNECTION|timed?\s*out|Timeout/i.test(msg)) {
        log('打开创作页失败，重试一次')
        await sleep(2000)
        continue
      }
      throw e
    }
  }

  const rendered = await waitReady(() => page.evaluate(() =>
    /扫码登录|登录抖音|发布图文|上传视频|上传图文|内容管理/.test(document.body?.innerText || '')), 25000, 800)
  log('页面到位:', rendered)
  const loggedIn = await page.evaluate(() => !/扫码登录|登录抖音/.test((document.body.innerText || '').slice(0, 2000)))
  if (!loggedIn) {
    console.log(JSON.stringify({ ok: false, code: 'login_expired', error: '抖音创作者中心未登录，请先在授权页扫码' }))
    process.exit(1)
  }

  const findImageTab = () => page.evaluate(() => {
    const norm = (s) => (s || '').replace(/\s+/g, '')
    const els = [...document.querySelectorAll('div,span,li')].filter((e) => {
      if (norm(e.innerText) !== '发布图文') return false
      const r = e.getBoundingClientRect()
      return r.width > 20 && r.height > 10
    })
    if (!els.length) return false
    els[els.length - 1].click()
    return true
  })
  let hasImageInput = false
  for (let attempt = 1; attempt <= 3 && !hasImageInput; attempt++) {
    const tabFound = await waitReady(findImageTab, attempt === 1 ? 20000 : 8000, 800)
    if (!tabFound) break
    await sleep(1200)
    hasImageInput = await waitReady(() => page.evaluate(() =>
      [...document.querySelectorAll('input[type="file"]')].some((i) => /image|jpg|png|webp/i.test(i.accept)),
    ), 12000, 800)
    if (!hasImageInput) log(`第 ${attempt} 次点「发布图文」没出传图入口，重试`)
  }
  if (!hasImageInput) {
    console.log(JSON.stringify({ ok: false, error: '未能切换到「发布图文」，页面可能改版' }))
    process.exit(1)
  }

  const images = (payload.imagesAbs?.length ? payload.imagesAbs : [payload.coverAbs]).filter(Boolean)
  if (!images.length || !images.every((p) => existsSync(p))) {
    console.log(JSON.stringify({ ok: false, error: '缺少配图（imagesAbs/coverAbs），抖音图文必须有图' }))
    process.exit(1)
  }
  let captchaWaited = await waitCaptcha(page, '传图前')
  await page.locator('input[type="file"][accept*="image"]').first().setInputFiles(images)
  const editorOk = await waitReady(() => page.evaluate(() =>
    !!document.querySelector('input[placeholder="添加作品标题"]') &&
    !!document.querySelector('.zone-container.editor-kit-container'),
  ), 120000, 2000)
  if (!editorOk) {
    console.log(JSON.stringify({ ok: false, error: '传图后编辑器（标题/正文）未出现，页面可能改版' }))
    process.exit(1)
  }
  captchaWaited = (await waitCaptcha(page, '传图后')) || captchaWaited

  await page.evaluate(() => {
    const ed = document.querySelector('.zone-container.editor-kit-container')
    ed.scrollIntoView({ block: 'center' })
    ed.focus()
    const sel = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(ed)
    range.collapse(false)
    sel.removeAllRanges()
    sel.addRange(range)
  })
  await sleep(400)
  for (let i = 0; i < payload.lines.length; i++) {
    await page.keyboard.insertText(payload.lines[i])
    if (i < payload.lines.length - 1) await page.keyboard.press('Enter')
  }
  if (payload.tags?.length) {
    await page.keyboard.press('Enter')
    await page.keyboard.insertText(payload.tags.join(' '))
  }
  await sleep(600)
  await page.keyboard.press('Escape')
  await sleep(300)

  const title = (payload.title || '').slice(0, 20)
  await page.evaluate((t) => {
    const el = [...document.querySelectorAll('input')].find((i) => (i.placeholder || '').includes('标题'))
    if (!el) return
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(el, t)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, title)
  await sleep(600)

  const final = await page.evaluate(() => {
    const t = [...document.querySelectorAll('input')].find((i) => (i.placeholder || '').includes('标题'))?.value || ''
    const body = document.querySelector('.zone-container.editor-kit-container')?.innerText || ''
    return { title: t, bodyLen: body.length, coverOk: !!document.querySelector('img[src*="byteimg"], img[src*="pic"], img[src*="obj"]') }
  })
  if (!(final.title === title && final.bodyLen > 0 && final.coverOk)) {
    console.log(JSON.stringify({ ok: false, error: '填写不完整（标题、正文或图片缺失一项），未保存草稿', final, captchaWaited }))
    process.exit(1)
  }

  await page.screenshot({ path: '/tmp/dy-env-draft.png' }).catch(() => {})
  console.log(JSON.stringify({
    ok: true,
    filled: true,
    captchaWaited,
    final,
    env: true,
    next: '抖音图文发布页已填好；人工核对后点「发布」。',
  }))
}

try {
  await withEnvPage(payload.accountKey, run, { root: ROOT, headless: false })
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: String(e?.message || e) }))
  process.exit(1)
}
