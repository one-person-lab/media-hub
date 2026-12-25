

const fs = await import('node:fs')
const PAYLOAD_PATH = process.env.MEDIA_HUB_PUBLISH_JSON || '/tmp/media-hub-publish.json'
const payload = JSON.parse(fs.readFileSync(PAYLOAD_PATH, 'utf8'))



const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const { openAccountPublishPage } = await import(`${ROOT}/scripts/ego-space.mjs`)

const { task, page } = await openAccountPublishPage('publish', payload, {
  root: ROOT,
  fallbackSpace: payload.spaceName || 'douyin-publish',
})
const log = (...a) => console.log('[dy-publish]', ...a)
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


async function detectBlocker() {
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

async function waitCaptcha(label) {
  if (!(await detectBlocker().catch(() => false))) return false
  log(`${label}：检测到验证/风控——请在 Ego Lite 里人工完成，最多等 240 秒…`)
  const deadline = Date.now() + 240000
  while (Date.now() < deadline) {
    await sleep(5000)
    if (!(await detectBlocker().catch(() => false))) break
  }
  if (await detectBlocker().catch(() => true)) {
    console.log(JSON.stringify({ ok: false, error: '等待验证超时。页面已在 Ego Lite 打开，请人工完成后重试。', captchaWaited: true }))
    await task.handOff()
    process.exit(1)
  }
  log('验证已解除，继续')
  return true
}



const UPLOAD = 'https://creator.douyin.com/creator-micro/content/upload'
for (let i = 0; i < 2; i++) {
  try {
    await page.goto(UPLOAD, { waitUntil: 'domcontentloaded' })
    break
  } catch (e) {
    const msg = String(e?.message || e)
    const here = await page.url().catch(() => '')
    
    if (/creator\.douyin\.com\/creator-micro/.test(here) && /timed?\s*out|Timeout/i.test(msg)) {
      log('导航超时但已进创作页，继续')
      break
    }
    if (i === 0 && /ERR_CONNECTION|timed?\s*out|Timeout/i.test(msg)) {
      log('打开创作页失败，重试一次:', msg.slice(0, 100))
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
  console.log(JSON.stringify({ ok: false, error: '抖音创作者中心未登录，请先在 Ego Lite 登录 creator.douyin.com' }))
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
if (!images.length || !images.every((p) => fs.existsSync(p))) {
  console.log(JSON.stringify({ ok: false, error: '缺少配图（imagesAbs/coverAbs），抖音图文必须有图' }))
  process.exit(1)
}
let captchaWaited = await waitCaptcha('传图前')
await page.setInputFiles('input[type="file"][accept*="image"]', images)


const editorOk = await waitReady(() => page.evaluate(() =>
  !!document.querySelector('input[placeholder="添加作品标题"]') &&
  !!document.querySelector('.zone-container.editor-kit-container'),
), 120000, 2000)
if (!editorOk) {
  console.log(JSON.stringify({ ok: false, error: '传图后编辑器（标题/正文）未出现，页面可能改版' }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}
captchaWaited = (await waitCaptcha('传图后')) || captchaWaited


const focused = await page.evaluate(() => {
  const ed = document.querySelector('.zone-container.editor-kit-container')
  ed.scrollIntoView({ block: 'center' })
  ed.focus()
  const sel = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(ed)
  range.collapse(false)
  sel.removeAllRanges()
  sel.addRange(range)
  return ed.contains(document.activeElement) || document.activeElement === ed
})
log('编辑器聚焦:', focused)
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
const titleState = await page.evaluate((t) => {
  const el = [...document.querySelectorAll('input')].find((i) => (i.placeholder || '').includes('标题'))
  if (!el) return 'no-title-input'
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(el, t)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  return 'ok:' + el.value
}, title)
log('标题:', titleState)
await sleep(600)


const final = await page.evaluate(() => {
  const t = [...document.querySelectorAll('input')].find((i) => (i.placeholder || '').includes('标题'))?.value || ''
  const body = document.querySelector('.zone-container.editor-kit-container')?.innerText || ''
  return { title: t, bodyLen: body.length, coverOk: !!document.querySelector('img[src*="byteimg"], img[src*="pic"], img[src*="obj"]') }
})
if (!(final.title === title && final.bodyLen > 0 && final.coverOk)) {
  console.log(JSON.stringify({ ok: false, error: '填写不完整（标题、正文或图片缺失一项），未保存草稿', final, captchaWaited }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}







let music = { want: payload.music?.title || '', applied: false, note: '' }
if (payload.music) {
  const nm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
  const wantQ = nm(payload.music.query || payload.music.title)
  const wantA = nm(payload.music.author)
  try {
    const entry = await page.evaluate(() => {
      const ok = (el) => {
        const r = el.getBoundingClientRect(), s = getComputedStyle(el)
        return r.width > 4 && r.height > 4 && s.display !== 'none' && s.visibility !== 'hidden'
      }
      const ph = [...document.querySelectorAll('*')].find((e) => e.childElementCount === 0 && ok(e)
        && (e.innerText || '').trim() === '点击添加合适作品风格音乐')
      const action = [...document.querySelectorAll('*')].find((e) => e.childElementCount === 0 && ok(e)
        && (e.innerText || '').trim() === '选择音乐' && /action-/.test(String(e.className || '')))
      const target = action || ph
      if (!target) return null
      target.scrollIntoView({ block: 'center' })
      return true
    })
    if (!entry) {
      music.note = '未找到「选择音乐」入口'
    } else {
      await sleep(900)
      const box = await page.evaluate(() => {
        const ok = (el) => {
          const r = el.getBoundingClientRect(), s = getComputedStyle(el)
          return r.width > 4 && r.height > 4 && s.display !== 'none' && s.visibility !== 'hidden'
            && r.y >= 0 && r.y < window.innerHeight
        }
        const action = [...document.querySelectorAll('*')].find((e) => e.childElementCount === 0 && ok(e)
          && (e.innerText || '').trim() === '选择音乐' && /action-/.test(String(e.className || '')))
        if (action) {
          const r = action.getBoundingClientRect()
          return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
        }
        const ph = [...document.querySelectorAll('*')].find((e) => e.childElementCount === 0 && ok(e)
          && (e.innerText || '').trim() === '点击添加合适作品风格音乐')
        if (!ph) return null
        let row = ph
        for (let i = 0; i < 6 && row.parentElement; i++) {
          row = row.parentElement
          const r = row.getBoundingClientRect()
          if (r.width > 250 && r.height > 28 && r.height < 90) break
        }
        const r = row.getBoundingClientRect()
        return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
      })
      if (!box) {
        music.note = '「选择音乐」滚进视口后量不到坐标'
      } else {
        await page.mouse.click(box.cx, box.cy, { label: '打开选曲抽屉' })
        await sleep(3500)
        const searchBox = await page.evaluate(() => {
          const i = [...document.querySelectorAll('input')].find((x) => /搜索音乐/.test(x.placeholder || '') && x.getBoundingClientRect().width > 0)
          if (!i) return null
          const r = i.getBoundingClientRect()
          return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
        })
        if (!searchBox) {
          music.note = '未找到搜索音乐输入框'
        } else {
          await page.mouse.click(searchBox.cx, searchBox.cy, { label: '聚焦音乐搜索框' })
          await sleep(400)
          await page.keyboard.type(payload.music.query || payload.music.title, { delay: 150 })
          await page.keyboard.press('Enter')
          await sleep(5000)
          const row = await page.evaluate(({ wantQ, wantA }) => {
            const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
            const cards = [...document.querySelectorAll('[class*="card-wrapper"], [class*="card-container"]')]
              .map((e) => {
                const t = (e.innerText || '').replace(/\s+/g, ' ').trim()
                const n = norm(t)
                const r = e.getBoundingClientRect()
                return {
                  text: t.slice(0, 80),
                  cx: Math.round(r.x + r.width / 2),
                  cy: Math.round(r.y + r.height / 2),
                  y: r.y,
                  h: r.height,
                  ok: r.x > 900 && r.height > 40 && r.height < 100 && n.includes(wantQ) && (!wantA || n.includes(wantA)),
                }
              })
              .filter((c) => c.ok)
              .sort((a, b) => a.y - b.y)
            return cards[0] || null
          }, { wantQ, wantA })
          if (!row) {
            music.note = `曲库搜索结果里没有「${payload.music.title}」${wantA ? `（${payload.music.author}）` : ''}`
          } else {
            
            await page.mouse.move(row.cx, row.cy)
            await sleep(1200)
            const use = await page.evaluate(() => {
              const b = [...document.querySelectorAll('button')].filter((e) => /apply-btn/.test((e.className || '').toString()) && e.offsetHeight > 0)
              if (!b.length) return null
              b[0].click()
              return true
            })
            if (!use) {
              music.note = `悬停「${row.text}」没浮出「使用」按钮`
            } else {
              await sleep(3500)
              const landed = await page.evaluate((wantQ) => {
                const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
                const label = [...document.querySelectorAll('[class*="title-content"], span, div')]
                  .find((e) => (e.innerText || '').trim() === '选择音乐' && e.offsetHeight > 0 && e.getBoundingClientRect().x < 500)
                let box = label
                for (let i = 0; i < 3 && box && box.parentElement; i++) box = box.parentElement
                const raw = box ? (box.innerText || '').replace(/\s+/g, ' ').slice(0, 80) : ''
                const text = norm(raw)
                
                return {
                  applied: text.includes(wantQ) && !/点击添加合适/.test(raw) && /修改音乐/.test(raw),
                  row: raw,
                }
              }, wantQ)
              music.applied = landed.applied
              music.note = landed.applied ? landed.row : `点完「使用」音乐栏没换成目标曲：${landed.row}`
            }
          }
        }
      }
    }
  } catch (e) {
    music.note = `选曲抛错：${String(e.message || e).slice(0, 80)}`
  }
  log('配乐:', JSON.stringify(music))
  await page.keyboard.press('Escape').catch(() => {})
  await sleep(500)
}


console.log(JSON.stringify({
  ok: true,
  filled: true,
  captchaWaited,
  music,
  final,
  next: '抖音图文发布页已填好，窗口停在编辑页；人工核对后点「发布」。',
}, null, 2))

log('截图:', await page.screenshot({ path: '/tmp/dy-autopublish-draft.png' }))
await task.finish({ keep: ['p1'] })
