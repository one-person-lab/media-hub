

const fs = await import('node:fs')
const PAYLOAD_PATH = process.env.MEDIA_HUB_PUBLISH_JSON || '/tmp/media-hub-publish.json'
const payload = JSON.parse(fs.readFileSync(PAYLOAD_PATH, 'utf8'))



const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const { openAccountPublishPage } = await import(`${ROOT}/scripts/ego-space.mjs`)

const { task, page } = await openAccountPublishPage('publish', payload, {
  root: ROOT,
  fallbackSpace: payload.spaceName || 'sph-publish',
})
const log = (...a) => console.log('[sph-publish]', ...a)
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


async function boxOfText(re) {
  const marked = await safeEval(new Function('re', `
    const rx = new RegExp(re); const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 };
    let hit = 0; const walk = (root) => { for (const el of root.querySelectorAll('*')) {
      if (!hit && el.children.length === 0 && vis(el) && rx.test((el.textContent || '').trim())) { el.setAttribute('data-ego-box', '1'); hit = 1 }
      if (el.shadowRoot) walk(el.shadowRoot) } };
    walk(document);
    if (!hit) return false;
    document.querySelector('[data-ego-box]')?.scrollIntoView({ block: 'center' }); return true`), re.source)
  if (!marked) return null
  await sleep(500)
  return safeEval(() => {
    let box = null
    const walk = (root) => {
      for (const el of root.querySelectorAll('*')) {
        if (!box && el.hasAttribute?.('data-ego-box')) {
          const r = el.getBoundingClientRect()
          box = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
          el.removeAttribute('data-ego-box')
        }
        if (el.shadowRoot) walk(el.shadowRoot)
      }
    }
    walk(document)
    return box
  })
}


const readForm = () => safeEval(() => {
  const res = { title: '', desc: '', blobs: 0 }
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.tagName === 'INPUT' && (el.placeholder || '').includes('22个字符')) res.title = el.value || ''
      if (el.classList?.contains('input-editor') && el.getBoundingClientRect().width > 0) res.desc = (el.innerText || '').trim()
      if (el.tagName === 'IMG' && /^blob:/.test(el.src || '')) res.blobs++
      if (el.shadowRoot) walk(el.shadowRoot)
    }
  }
  walk(document)
  return res
})


const detectBlocker = () => safeEval(() => {
  let txt = ''
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (el.children.length === 0) txt += ' ' + (el.textContent || ''); if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  return (txt.match(/验证码|安全验证|滑动完成|访问验证|操作频繁|请稍后再试/) || [])[0] || ''
})
async function reportBlocker(where) {
  const hit = await detectBlocker()
  if (!hit) return false
  console.log(JSON.stringify({ ok: false, error: `${where}遇到「${hit}」——按铁律不破解，页面交给你人工处理，处理完重跑本脚本`, captchaWaited: true }))
  await task.handOff()
  process.exit(1)
}


const readDraftCount = () => safeEval(() => {
  let txt = ''
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (el.children.length === 0) txt += ' ' + (el.textContent || ''); if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  return +((txt.match(/草稿箱\s*\((\d+)\)/) || [])[1] ?? -1)
})

async function waitDraftCount(where, limit = 12) {
  for (let i = 0; i < limit; i++) {
    const n = await readDraftCount()
    if (n >= 0) return n
    await sleep(3000)
  }
  log(`${where}：草稿箱条数未能读取（页面可能改版）`)
  return -1
}

const draftDates = () => safeEval(() => {
  let txt = ''
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (el.children.length === 0) txt += ' ' + (el.textContent || ''); if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  return (txt.match(/\d{4}年\d{2}月\d{2}日 \d{2}:\d{2}/g) || []).slice(0, 10)
})


const leafTexts = () => safeEval(() => {
  const skip = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TITLE'])
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const out = []
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (!skip.has(el.tagName) && !el.children.length && vis(el)) { const t = (el.textContent || '').trim(); if (t && t.length < 40) out.push(t) } if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  return out
})


await page.goto('https://channels.weixin.qq.com/platform/post/draftListManager')
await sleep(1500)
const draftsBefore = await waitDraftCount('基线')
log('草稿箱基线条数:', draftsBefore)


const createReady = () => safeEval(() => {
  if (/login/i.test(location.href)) return true
  let hit = false
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (!hit && el.tagName === 'INPUT' && (el.placeholder || '').includes('22个字符')) hit = true
      if (!hit && el.shadowRoot) walk(el.shadowRoot)
    }
  }
  walk(document)
  return hit
})


await page.goto('https://channels.weixin.qq.com/platform/post/finderNewLifeCreate')
const formReady = await waitReady(createReady, 25000, 1000)
log('编辑页到位:', formReady)
if (/login/i.test(await page.url())) {
  console.log(JSON.stringify({ ok: false, error: '视频号助手未登录，请先在 Ego Lite 扫码登录 channels.weixin.qq.com' }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}
await reportBlocker('打开页面后')

const prefilled = await readForm()
if (prefilled.title || prefilled.desc) {
  log('表单非空，重载取干净页面')
  await page.reload()
  await waitReady(createReady, 20000, 1000)
}


const rawImages = (payload.imagesAbs?.length ? payload.imagesAbs : [payload.coverAbs]).filter((p) => p && fs.existsSync(p))
const images = rawImages.slice(0, 20)
if (rawImages.length > 20) log(`视频号图文最多 20 张，已取前 20 张（共 ${rawImages.length} 张）`)
if (!images.length) {
  console.log(JSON.stringify({ ok: false, error: '缺少配图（imagesAbs/coverAbs），视频号图文必须有图' }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}
const BATCH_SIZE = 9
async function findAddPhotoBox(isFirst) {
  if (isFirst) {
    const zone = await boxOfText(/发布图片动态/)
    if (zone) return zone
  }
  const byText = await boxOfText(/继续添加|添加图片|上传图片/)
  if (byText) return byText
  return safeEval(() => {
    let best = null
    const walk = (root) => {
      for (const el of root.querySelectorAll('*')) {
        const cls = String(el.className || '')
        if (/(upload|add).*(btn|box|item|card|trigger)|image-upload/i.test(cls)) {
          const r = el.getBoundingClientRect()
          if (r.width >= 36 && r.height >= 36 && r.width <= 260 && r.height <= 260) {
            best = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
          }
        }
        if (el.shadowRoot) walk(el.shadowRoot)
      }
    }
    walk(document)
    return best
  })
}
async function waitBlobs(target, rounds = 10, stepMs = 2000) {
  let n = (await readForm()).blobs
  for (let i = 0; i < rounds && n < target; i++) {
    await sleep(stepMs)
    n = (await readForm()).blobs
  }
  return n
}
async function uploadBatch(batch, expected, isFirst) {
  const directOk = await page.setInputFiles('input[type="file"]', batch).then(() => true).catch((e) => {
    log('直传 setInputFiles 失败，改点上传区:', String(e.message || e).slice(0, 60))
    return false
  })
  let n = directOk ? await waitBlobs(expected, 8, 2000) : (await readForm()).blobs
  if (n >= expected) return n
  const zone = await findAddPhotoBox(isFirst)
  if (zone) {
    const chooserPromise = page.waitForFileChooser({ timeout: 12000 }).catch(() => null)
    await sleep(250)
    await page.mouse.click(zone.x, zone.y, { label: isFirst ? '点图片上传区' : '点继续添加图片' })
    const chooser = await chooserPromise
    if (chooser) {
      const res = await chooser.setFiles(batch).catch((e) => log('setFiles 抛错:', String(e.message || e).slice(0, 60)))
      if (res?.dialog) await page.acceptDialog().catch(() => {})
    } else {
      log('未等到 FileChooser，退回 setInputFiles')
      await sleep(1000)
      await page.setInputFiles('input[type="file"]', batch).catch((e) => log('setInputFiles 抛错:', String(e.message || e).slice(0, 60)))
    }
  }
  return waitBlobs(expected, 10, 2000)
}
let uploaded = (await readForm()).blobs
for (let offset = 0; offset < images.length; offset += BATCH_SIZE) {
  const batch = images.slice(offset, offset + BATCH_SIZE)
  const expected = Math.min(images.length, offset + batch.length)
  console.log('[stage]', `上传图片 ${offset + 1}-${expected}/${images.length}`)
  uploaded = await uploadBatch(batch, expected, offset === 0)
  log(`分批上传 ${offset + 1}-${expected}：当前 ${uploaded}/${images.length}`)
  if (uploaded < expected) {
    const remaining = images.slice(uploaded, expected)
    if (remaining.length) {
      log(`补传未到位图片（${remaining.length} 张）`)
      uploaded = await uploadBatch(remaining, expected, false)
    }
  }
  if (uploaded < expected) break
  if (offset + BATCH_SIZE < images.length) await sleep(800)
}
log(`图片上传: ${uploaded}/${images.length}`)
if (uploaded < images.length) {
  console.log(JSON.stringify({ ok: false, error: `图片未传齐（${uploaded}/${images.length}），未保存草稿` }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}


const title = (payload.title || '').slice(0, 22)
await page.fill('input[placeholder="填写标题, 22个字符内"]', title).catch((e) => log('标题 fill 抛错:', String(e.message).slice(0, 60)))
await sleep(800)




const descExists = await safeEval(() => {
  let ed = null
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.classList?.contains('input-editor') && el.getBoundingClientRect().width > 0) ed = el
      if (el.shadowRoot) walk(el.shadowRoot)
    }
  }
  walk(document)
  return !!ed
})
if (!descExists) {
  console.log(JSON.stringify({ ok: false, error: '找不到图文描述区（.input-editor），页面可能改版' }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}
await page.focus('div.input-editor').catch((e) => log('page.focus 抛错，靠 evaluate 兜底:', String(e.message).slice(0, 50)))
await safeEval(() => {
  let ed = null
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.classList?.contains('input-editor')) ed = el
      if (el.shadowRoot) walk(el.shadowRoot)
    }
  }
  walk(document)
  if (!ed) return
  ed.scrollIntoView({ block: 'center' })
  ed.focus()
  const sel = window.getSelection()
  const r = document.createRange()
  r.selectNodeContents(ed)
  r.collapse(false)
  sel?.removeAllRanges()
  sel?.addRange(r)
})
await sleep(500)


async function writeLine(text) {
  if (!text) return
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await page.keyboard.insertText(text)
    } catch (e) {
      log(`写入抛错：${String(e.message || e).slice(0, 50)}`)
      await sleep(1500)
    }
    await sleep(600)
    if ((await readForm()).desc.replace(/\s+/g, '').includes(text.slice(0, 10).replace(/\s+/g, ''))) return
  }
}
for (let i = 0; i < payload.lines.length; i++) {
  await writeLine(payload.lines[i])
  if (i < payload.lines.length - 1 || payload.tags?.length) {
    try { await page.keyboard.press('Enter') } catch { await sleep(400) }
    await sleep(250)
  }
}
if (payload.tags?.length) await writeLine(payload.tags.join(' '))
await page.keyboard.press('Escape').catch(() => {})  
await sleep(800)


const final = await readForm()
const norm = (s) => s.replace(/\s+/g, '')
const missing = payload.lines.filter(Boolean).filter((l) => !norm(final.desc).includes(norm(l)))
if (!(final.title === title && final.desc && final.blobs >= images.length) || missing.length) {
  console.log(JSON.stringify({
    ok: false, error: '填写不完整（标题或描述逐行核对有缺项），未保存草稿',
    final: { title: final.title, descLen: final.desc.length, blobs: final.blobs }, missing, wantTitle: title,
  }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}










const markBgmField = () => safeEval(() => {
  let label = null
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (!label && el.children.length === 0 && (el.textContent || '').trim() === '音乐' && el.getBoundingClientRect().width > 0) label = el; if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  if (!label) return false
  let item = label
  for (let i = 0; i < 6 && item.parentElement; i++) { item = item.parentElement; if (/form-item/.test(String(item.className))) break }
  const box = item.querySelector('.link-display-wrap') || item
  box.setAttribute('data-ego-bgm', '1')
  box.scrollIntoView({ block: 'center' })
  return true
})

const bgmFieldBox = () => safeEval(() => {
  let box = null
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (!box && el.hasAttribute?.('data-ego-bgm')) { const r = el.getBoundingClientRect(); box = { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }; el.removeAttribute('data-ego-bgm') } if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  return box
})

const bgmText = () => safeEval(() => {
  let label = null
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (!label && el.children.length === 0 && (el.textContent || '').trim() === '音乐' && el.getBoundingClientRect().width > 0) label = el; if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  if (!label) return ''
  let item = label
  for (let i = 0; i < 6 && item.parentElement; i++) { item = item.parentElement; if (/form-item/.test(String(item.className))) break }
  const t = item.querySelector('.bgm-form-content-wrap .text') || item.querySelector('.link-placeholder')
  return t ? (t.textContent || '').trim() : ''
})


async function pickMusic(m) {
  const nm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
  const q = nm(m.query || m.title)
  const a = nm(m.author)
  const was = await bgmText()
  if (!await markBgmField()) return { applied: false, note: '未找到「音乐」栏（页面可能改版），这条不配乐' }
  await sleep(600)
  const field = await bgmFieldBox()
  if (!field) return { applied: false, note: `「音乐」栏量不到坐标，这条不配乐（原来挂着「${was || '(读不到)'}」）` }
  await page.mouse.click(field.cx, field.cy, { label: '打开背景音乐面板' })
  await sleep(1500)
  const search = await safeEval(() => {
    let box = null
    const walk = (root) => {
      for (const el of root.querySelectorAll('input')) {
        if (!box && /搜索歌名/.test(el.placeholder || '') && el.getBoundingClientRect().width > 0) {
          const r = el.getBoundingClientRect()
          box = { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
        }
      }
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot)
    }
    walk(document)
    return box
  })
  if (!search) return { applied: false, note: `未找到音乐搜索框，本条不配乐（原来挂着「${was || '(读不到)'}」）` }
  await page.mouse.click(search.cx, search.cy, { label: '聚焦音乐搜索框' })
  await sleep(400)
  await page.keyboard.type(m.query || m.title, { delay: 120 })
  await page.keyboard.press('Enter')
  await sleep(5000)
  
  
  const row = await safeEval(({ q, a }) => {
    const nm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
    const hits = []
    const walk = (root) => {
      for (const el of root.querySelectorAll('*')) {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim()
        const r = el.getBoundingClientRect()
        const n = nm(t)
        if (t && t.length < 80 && r.width > 80 && r.height > 24 && r.height < 120
          && n.includes(q) && (!a || n.includes(a))) {
          const titlePart = nm((t.split(/[-–—]/)[0] || '').trim())
          hits.push({
            text: t.slice(0, 60),
            cx: Math.round(r.x + r.width / 2),
            cy: Math.round(r.y + r.height / 2),
            y: r.y,
            h: r.height,
            exact: titlePart === q || titlePart.startsWith(q),
          })
        }
        if (el.shadowRoot) walk(el.shadowRoot)
      }
    }
    walk(document)
    
    return hits.sort((x, y) => (y.exact ? 1 : 0) - (x.exact ? 1 : 0) || x.h - y.h || x.y - y.y)[0] || null
  }, { q, a })
  if (!row) return { applied: false, note: `曲库搜索结果里没有「${m.title}」（${m.author}），这条不配乐（原来挂着「${was || '(读不到)'}」）` }
  await page.mouse.move(row.cx, row.cy)   
  await sleep(1000)
  const pick = await safeEval(({ y }) => {
    let box = null
    const walk = (root) => {
      for (const el of root.querySelectorAll('button')) {
        const t = (el.textContent || '').trim()
        const r = el.getBoundingClientRect()
        if (!box && t === '选择' && r.width > 0 && Math.abs(r.y + r.height / 2 - y) < 40) box = { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
      }
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot)
    }
    walk(document)
    return box
  }, { y: row.cy })
  if (!pick) return { applied: false, note: `悬停「${row.text}」没浮出「选择」按钮，这条不配乐` }
  await page.mouse.click(pick.cx, pick.cy, { label: '点「选择」挂上这首曲子' })
  await sleep(2500)
  const now = await bgmText()
  if (nm(now).includes(a) && nm(now).includes(q)) return { applied: true, note: `${was ? `换掉平台自动配的「${was}」→ ` : ''}${now}` }
  return { applied: false, note: `点完「选择」音乐栏还是「${now || '(空)'}」，没换成「${row.text}」` }
}

let music = { want: payload.music?.title || '', applied: false, note: '' }
if (payload.music) {
  const got = await pickMusic(payload.music).catch((e) => ({ applied: false, note: `选曲抛错：${String(e.message || e).slice(0, 80)}` }))
  music = { want: payload.music.title, applied: got.applied, note: got.note }
  log('配乐:', JSON.stringify(music))
  await page.keyboard.press('Escape').catch(() => {})   
  await sleep(600)
}


await reportBlocker('保存草稿前')

const saveBtn = await safeEval(() => {
  let leaf = null
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (!leaf && el.children.length === 0 && (el.textContent || '').trim() === '保存草稿') leaf = el; if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  if (!leaf) return null
  leaf.scrollIntoView({ block: 'center' })
  const r = leaf.getBoundingClientRect()
  return { disabled: /_disabled/.test(String(leaf.className)), tag: leaf.tagName, x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
})
if (!saveBtn) {
  console.log(JSON.stringify({ ok: false, error: '找不到「保存草稿」按钮，页面可能改版；表单已填好，交人工点', final: { title: final.title, blobs: final.blobs } }))
  await task.handOff()
  process.exit(1)
}
if (saveBtn.disabled) {
  console.log(JSON.stringify({ ok: false, error: '「保存草稿」仍为禁用状态（平台认为内容未就绪，多为图片仍在上传或审核），未执行操作，交由人工核对', final: { title: final.title, descLen: final.desc.length, blobs: final.blobs } }))
  await task.handOff()
  process.exit(1)
}
const textsBefore = await leafTexts()
const urlBefore = await page.url()
await sleep(600)

const jsClicked = await safeEval(() => {
  let leaf = null
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (!leaf && el.children.length === 0 && (el.textContent || '').trim() === '保存草稿') leaf = el; if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  if (!leaf) return false
  leaf.click()
  return true
})
await sleep(2500)
let toast = (await leafTexts()).filter((t) => !textsBefore.includes(t)).slice(0, 8)
const moved = (await page.url()) !== urlBefore
log('保存草稿：JS click =', jsClicked, 'toast =', JSON.stringify(toast), 'URL 变了 =', moved)
if (!toast.length && !moved) {
  log('JS click 没反应，按坐标补点一次', JSON.stringify(saveBtn))
  await page.mouse.click(saveBtn.x, saveBtn.y, { label: '坐标补点保存草稿' })
  await sleep(4000)
  toast = [...new Set([...toast, ...(await leafTexts()).filter((t) => !textsBefore.includes(t))])].slice(0, 8)
  log('补点后新增文案:', JSON.stringify(toast))
} else {
  await sleep(2500)
}


await page.goto('https://channels.weixin.qq.com/platform/post/draftListManager')
await sleep(1500)
const draftsAfter = await waitDraftCount('存证', 5)
const dates = await draftDates()
const d = new Date()
const today = `${d.getFullYear()}年${String(d.getMonth() + 1).padStart(2, '0')}月${String(d.getDate()).padStart(2, '0')}日`
const toastSaved = toast.some((t) => /已保存|保存成功/.test(t))
const added = draftsBefore >= 0 && draftsAfter >= 0
  ? draftsAfter > draftsBefore
  : (dates.some((s) => s.startsWith(today)) || toastSaved)
let readback = null
if (added) {
  
  const editClicked = await safeEval(() => {
    let done = false
    const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (!done && el.children.length === 0 && (el.textContent || '').trim() === '编辑') { (el.closest('button, a') || el).click(); done = true } if (el.shadowRoot) walk(el.shadowRoot) } }
    walk(document)
    return done
  })
  await sleep(14000)
  const rb = editClicked ? await safeEval(() => {
    const res = { title: '', desc: '', imgs: 0 }
    const walk = (root) => { for (const el of root.querySelectorAll('*')) {
      if (el.tagName === 'INPUT' && (el.placeholder || '').includes('22个字符')) res.title = el.value || ''
      if (el.classList?.contains('input-editor')) res.desc = (el.innerText || '').trim()
      if (el.tagName === 'IMG' && el.getBoundingClientRect().width > 40) res.imgs++
      if (el.shadowRoot) walk(el.shadowRoot) } }
    walk(document)
    return res
  }) : null
  if (rb) {
    readback = {
      title: rb.title,
      titleOk: rb.title === title,
      descOk: norm(rb.desc).startsWith(norm(payload.lines[0])) && norm(rb.desc).includes(norm(payload.lines[payload.lines.length - 1])),
      descLen: rb.desc.length,
      imgs: rb.imgs,
    }
    log('草稿回读:', JSON.stringify(readback))
  }
}
const savedToDraft = added && (!readback || (readback.titleOk && readback.descOk))
console.log(JSON.stringify({
  ok: savedToDraft,
  savedToDraft,
  drafts: { before: draftsBefore, after: draftsAfter },
  draftDates: dates.slice(0, 4),
  toast,
  readback,
  images: { want: images.length, got: final.blobs },
  title: final.title,
  descLen: final.desc.length,
  tags: payload.tags?.length || 0,
  music,
  next: savedToDraft
    ? '图文动态已存进视频号草稿箱。到 channels.weixin.qq.com → 草稿箱 人工预览后点「发表」——脚本按铁律不会替你点。'
    : '点了「保存草稿」但草稿箱没多出一条（或回读不一致），请人工到草稿箱核对——不要重复跑脚本，免得存进两条。',
}, null, 2))
log('截图:', await page.screenshot({ path: '/tmp/sph-autopublish-draft.png' }).catch(() => '截图超时'))
await task.finish({ keep: ['p1'] })
