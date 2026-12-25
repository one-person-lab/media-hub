

const fs = await import('node:fs')




const argv = process.argv
const pi = argv.indexOf('--payload')
const PAYLOAD_PATH = (pi >= 0 && argv[pi + 1]) || process.env.MEDIA_HUB_PUBLISH_JSON || '/tmp/media-hub-publish.json'
const payload = JSON.parse(fs.readFileSync(PAYLOAD_PATH, 'utf8'))



const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const { openAccountPublishPage } = await import(`${ROOT}/scripts/ego-space.mjs`)

const { task, page } = await openAccountPublishPage('publish', payload, {
  root: ROOT,
  fallbackSpace: payload.spaceName || 'mp-publish',
})
const log = (...a) => console.log('[mp-publish]', ...a)
const stage = (text) => console.log('[stage]', text)
log('参数文件:', PAYLOAD_PATH, '→', payload.title, `(${payload.imagesAbs?.length || 0} 图)`)
stage('打开公众号后台')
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


async function readDrafts(title) {
  const token = await safeEval(() => (location.href.match(/token=(\d+)/) || [])[1] || '')
  if (!token) return null
  try {
    const res = await page.fetch(`https://mp.weixin.qq.com/cgi-bin/appmsg?action=list_card&begin=0&count=10&type=77&item_show_type=8&token=${token}&lang=zh_CN&f=json&ajax=1`)
    const items = JSON.parse(res.body)?.app_msg_info?.item
    if (!res.ok || !Array.isArray(items)) return null
    return new Map(items
      .filter((item) => item.title?.trim() === title && item.app_id)
      .map((item) => [String(item.app_id), Number(item.update_time || item.create_time)]))
  } catch {
    return null
  }
}


await page.goto('https://mp.weixin.qq.com/')

const landed = await waitReady(() => safeEval(() =>
  /token=\d+/.test(location.href) || /扫码登录|请使用微信扫码/.test(document.body?.innerText || '')), 20000, 700)
log('首页到位:', landed)
const token = await safeEval(() => (location.href.match(/token=(\d+)/) || [])[1] || '')
if (!token) {
  console.log(JSON.stringify({ ok: false, error: '公众号未登录或未获取到 token：请在 Ego Lite 里扫码登录 mp.weixin.qq.com 后重试。' }))
  await task.handOff()
  process.exit(1)
}


await page.goto(`https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=10&createType=8&token=${token}&lang=zh_CN`)
const editorOk = await waitReady(() => safeEval(() =>
  !!document.querySelector('.title-editor__input .ProseMirror') &&
  !!document.querySelector('.share-text__input .ProseMirror')), 25000, 1200)
if (!editorOk) {
  console.log(JSON.stringify({ ok: false, error: '未进入贴图编辑器（页面可能已改版），请在 Ego Lite 里人工新建「贴图」后重试。', url: await page.url() }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}




const images = (payload.imagesAbs?.length ? payload.imagesAbs : [payload.coverAbs]).filter((p) => p && fs.existsSync(p))
if (!images.length) {
  console.log(JSON.stringify({ ok: false, error: '缺少配图（imagesAbs/coverAbs），贴图必须有图' }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}

const title = (payload.title || '').slice(0, 20)
async function focusEditor(sel) {
  return safeEval((s) => {
    const ed = document.querySelector(s)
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
  }, sel)
}

async function writeLine(sel, text) {
  if (!text) return true
  const landed = async () => {
    const t = await safeEval((s) => (document.querySelector(s)?.innerText || ''), sel)
    return t.includes(text.slice(0, 12))
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await page.keyboard.insertText(text)
    } catch (e) {
      log(`第 ${attempt + 1} 次写入「${text.slice(0, 10)}…」抛错：${String(e.message || e).slice(0, 60)}`)
      await sleep(1500)
    }
    await sleep(600)
    if (await landed()) return true
  }
  return false
}

// 先填标题与描述，避免传图异常时页面标题和正文全空
stage('填写标题与正文')
const DESC_SEL = '.share-text__input .ProseMirror'
log('标题聚焦:', await focusEditor('.title-editor__input .ProseMirror'))
await writeLine('.title-editor__input .ProseMirror', title)
for (let i = 0; i < payload.lines.length; i++) {
  if (i === 0) {
    log('描述聚焦:', await focusEditor(DESC_SEL))
  } else {
    await page.keyboard.press('Enter').catch(() => {})
    await sleep(200)
  }
  await writeLine(DESC_SEL, payload.lines[i])
}
await sleep(500)

const readImgState = () => safeEval(() => {
  const el = document.querySelector('.image-selector__preview-center-tips-area__num') || document.querySelector('.image-selector__tags-wrap')
  const raw = (el?.innerText || '').replace(/\s+/g, ' ').trim()
  const m = raw.match(/(\d+)\s*\/?\s*(\d+)/)
  const domCount = document.querySelectorAll('.image-selector__bottom-list-item').length
  const total = m ? Math.max(Number(m[1]), Number(m[2]), domCount) : domCount
  return { raw, n: total }
})
const readImgCount = async () => (await readImgState()).n
await sleep(1500)
let uploaded = await readImgCount()

async function uploadOneViaChooser(img) {
  const box = await safeEval(() => {
    const selectors = [
      '.image-selector__bottom-list-add',
      '.image-selector__add-btn',
      '.image-selector [class*="add"]',
    ]
    for (const sel of selectors) {
      const el = document.querySelector(sel)
      if (!el) continue
      el.scrollIntoView({ block: 'center', inline: 'center' })
      const r = el.getBoundingClientRect()
      if (r.width > 10 && r.height > 10) {
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
      }
    }
    return null
  })
  if (!box) return false
  const chooserPromise = page.waitForFileChooser({ timeout: 8000 }).catch(() => null)
  await sleep(150)
  await page.mouse.click(box.x, box.y, { label: '点公众号添加图片按钮' })
  const chooser = await chooserPromise
  if (!chooser) return false
  await chooser.setFiles([img]).catch((e) => log('FileChooser 传图抛错：', String(e.message || e).slice(0, 80)))
  return true
}

async function tagMpUploadInput() {
  return safeEval(() => {
    const scoped = [...document.querySelectorAll('.image-selector input[type="file"]')]
    const scopedBmp = scoped.filter((x) => /bmp|image/i.test(x.getAttribute('accept') || ''))
    const globalBmp = [...document.querySelectorAll('input[type="file"]')].filter((x) => /bmp/.test(x.getAttribute('accept') || ''))
    const list = scopedBmp.length ? scopedBmp : (scoped.length ? scoped : globalBmp)
    const t = list[list.length - 1]
    if (!t) return false
    t.id = 'mh-upload-input'
    return true
  })
}

// 公众号贴图支持一次多选上传，先按 8 张分批直传，漏掉的再逐张补传
const MP_BATCH = 8
for (let offset = 0; offset < images.length; offset += MP_BATCH) {
  const batch = images.slice(offset, offset + MP_BATCH)
  const targetCount = Math.min(images.length, uploaded + batch.length)
  stage(`上传图片 ${offset + 1}-${Math.min(images.length, offset + batch.length)}/${images.length}`)
  const tagged = await tagMpUploadInput()
  if (tagged) {
    await page.setInputFiles('#mh-upload-input', batch).catch((e) => log(`批次 ${offset + 1} 注入抛错：`, String(e.message || e).slice(0, 80)))
    await safeEval(() => { document.querySelector('#mh-upload-input')?.removeAttribute('id'); return true })
    await waitReady(async () => { uploaded = await readImgCount(); return uploaded >= targetCount }, 22000, 800)
  }
  await sleep(400)
}
// 逐张补传未到位的图片
for (let i = uploaded; i < images.length; i++) {
  const img = images[i]
  stage(`补传图片 ${i + 1}/${images.length}`)
  const expect = uploaded + 1
  const tagged = await tagMpUploadInput()
  if (tagged) {
    await page.setInputFiles('#mh-upload-input', [img]).catch((e) => log(`第 ${i + 1} 张注入抛错：`, String(e.message || e).slice(0, 80)))
    await safeEval(() => { document.querySelector('#mh-upload-input')?.removeAttribute('id'); return true })
  }
  let ok = await waitReady(async () => { uploaded = await readImgCount(); return uploaded >= expect }, 12000, 600)
  if (!ok) {
    log(`第 ${i + 1} 张直传未生效（当前 ${uploaded}），改点「+」按钮补传`)
    const picked = await uploadOneViaChooser(img)
    if (picked) {
      ok = await waitReady(async () => { uploaded = await readImgCount(); return uploaded >= expect }, 12000, 600)
    }
  }
  if (!ok) {
    const st = await readImgState()
    log(`第 ${i + 1} 张没上来（计数 ${uploaded}，原文「${st.raw}」）`)
    break
  }
  await sleep(250)
}
log(`图片上传: ${uploaded}/${images.length}`)




let coverState = { want: !!(payload.coverAbs && fs.existsSync(payload.coverAbs)), applied: false, note: '' }
if (coverState.want) {
  try {
    const hit = await safeEval(() => {
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
      
      const err = [...document.querySelectorAll('div,span,a,p')].find((e) => vis(e) && /重新裁剪|封面规格/.test(e.innerText || ''))
      if (err) {
        const r = err.getBoundingClientRect()
        return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2), via: 'error' }
      }
      const cover = document.querySelector('.cover-image, .js_cover, .share_page_cover, [class*="cover"] img, [class*="Cover"] img')
      if (cover && vis(cover)) {
        const r = cover.getBoundingClientRect()
        return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2), via: 'img' }
      }
      return null
    })
    if (!hit) {
      coverState.note = '未找到封面位／重新裁剪入口'
    } else {
      await page.mouse.click(hit.cx, hit.cy, { label: '打开封面裁剪' })
      await sleep(2000)
      
      const swapped = await safeEval(() => {
        const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
        const btn = [...document.querySelectorAll('a,button,span,div')].find((e) => vis(e) && /更换图片|修改图片|重新上传|本地上传|选择图片/.test((e.innerText || '').trim()))
        if (btn) { btn.click(); return 'btn' }
        return ''
      })
      await sleep(800)
      const tagged = await safeEval(() => {
        const all = [...document.querySelectorAll('input[type="file"]')].filter((x) => {
          const a = (x.getAttribute('accept') || '').toLowerCase()
          return /image|png|jpg|jpeg|bmp|webp/.test(a) || !a
        })
        const t = all[all.length - 1]
        if (!t) return false
        t.id = 'mh-cover-input'
        return true
      })
      if (!tagged) {
        coverState.note = `点开了封面（${hit.via}${swapped ? '+' + swapped : ''}）但没有换图控件`
      } else {
        await page.setInputFiles('#mh-cover-input', [payload.coverAbs]).catch((e) => {
          coverState.note = `喂封面抛错：${String(e.message || e).slice(0, 80)}`
        })
        await safeEval(() => { document.querySelector('#mh-cover-input')?.removeAttribute('id'); return true })
        await sleep(2500)
        const confirmed = await safeEval(() => {
          const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
          const btn = [...document.querySelectorAll('a,button,span,div')].find((e) => {
            const t = (e.innerText || '').trim()
            return vis(e) && e.childElementCount <= 2 && /^(完成|确定|确认|下一步)$/.test(t)
          })
          if (!btn) return false
          btn.click()
          return true
        })
        await sleep(1500)
        const stillBad = await safeEval(() => /封面规格异常|重新裁剪/.test(document.body?.innerText || ''))
        coverState.applied = confirmed && !stillBad
        coverState.note = coverState.applied
          ? '已换 1:1 封面'
          : (stillBad ? '换图后仍有规格异常' : (confirmed ? '点了确认但未核到清除' : '未找到完成/确定'))
      }
    }
  } catch (e) {
    coverState.note = `设封面抛错：${String(e.message || e).slice(0, 80)}`
  }
  log('封面:', JSON.stringify(coverState))
}




let music = { want: payload.music?.title || '', applied: false, note: '' }
if (payload.music) {
  const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
  const wantT = norm(payload.music.title)
  const wantA = norm(payload.music.author)
  try {
    await safeEval(() => document.querySelector('.edui-for-music')?.click())
    await sleep(3000)
    const searchBox = await safeEval(() => {
      const i = [...document.querySelectorAll('input')].find((x) => /输入歌手、歌名搜索/.test(x.placeholder || ''))
      if (!i) return null
      const r = i.getBoundingClientRect()
      return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
    })
    if (!searchBox) {
      music.note = '没打开「插入音乐」弹窗'
    } else {
      await page.mouse.click(searchBox.cx, searchBox.cy, { label: '聚焦音乐搜索框' })
      await sleep(400)
      await page.keyboard.type(payload.music.query, { delay: 150 })
      await page.keyboard.press('Enter')
      await sleep(5000)
      const card = await safeEval(({ wantT, wantA }) => {
        const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
        for (const el of document.querySelectorAll('.channel-music-item')) {
          const r = el.getBoundingClientRect()
          if (r.width < 10) continue
          const t = norm(el.innerText || '')
          if (!t.includes(wantT) || (wantA && !t.includes(wantA))) continue
          return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
        }
        return null
      }, { wantT, wantA })
      if (!card) {
        music.note = `曲库搜索结果里没有「${payload.music.title}」`
      } else {
        
        await page.mouse.click(card.cx, card.cy, { label: '勾选曲目' })
        await sleep(2000)
        const insertBtn = await safeEval(() => {
          const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
          const b = [...document.querySelectorAll('a,button,span,div')].filter((e) => (e.innerText || '').trim() === '插入' && vis(e) && e.childElementCount === 0)
          if (!b.length) return null
          const r = b[b.length - 1].getBoundingClientRect()
          return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
        })
        if (!insertBtn) {
          music.note = '勾选后未找到「插入」按钮'
        } else {
          await page.mouse.click(insertBtn.cx, insertBtn.cy, { label: '点「插入」' })
          await sleep(4000)
          const landed = await safeEval((wantT) => {
            const a = document.querySelector('a.wx_plain-music_link, a.js_plain-music_entry')
            const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
            return { applied: !!a && norm(a.innerText || '').includes(wantT), text: (a?.innerText || '').trim() }
          }, wantT)
          music.applied = landed.applied
          music.note = landed.applied ? landed.text : `点完「插入」正文里没有目标音乐条：${landed.text || '（无音乐条）'}`
        }
      }
    }
  } catch (e) {
    music.note = `选曲抛错：${String(e.message || e).slice(0, 80)}`
  }
  log('配乐:', JSON.stringify(music))
}


// 标题与正文已在传图前填写，此处复查是否被上传重绘清空，若空则补填
const preCheck = await safeEval((s) => ({
  title: (document.querySelector('.title-editor__input .ProseMirror')?.innerText || '').trim(),
  desc: (document.querySelector(s)?.innerText || '').trim(),
}), DESC_SEL)
if (!preCheck.title) {
  log('标题复查为空，补填:', await focusEditor('.title-editor__input .ProseMirror'))
  await writeLine('.title-editor__input .ProseMirror', title)
}
if (!preCheck.desc) {
  for (let i = 0; i < payload.lines.length; i++) {
    if (i === 0) {
      log('描述复查为空，补填:', await focusEditor(DESC_SEL))
    } else {
      await page.keyboard.press('Enter').catch(() => {})
      await sleep(200)
    }
    await writeLine(DESC_SEL, payload.lines[i])
  }
}
await sleep(500)
stage('保存草稿中')


let linkState = 'skip'
if (payload.weapp) {
  stage('挂载小程序链接')
  const rowOk = await safeEval(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    const candidates = [...document.querySelectorAll('div.wording, div, span, a')]
      .filter((e) => vis(e) && /支持添加内容链接|小程序、小店商品/.test(e.innerText || ''))
      .sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)
    const el = candidates[0]
    if (!el) return false
    el.scrollIntoView({ block: 'center' })
    el.click()
    return true
  })
  linkState = rowOk ? 'row' : 'row-not-found'
  if (rowOk) {
    await sleep(1200)
    const menuOk = await safeEval(() => {
      const els = [...document.querySelectorAll('li,div,span,a,button')].filter((e) => (e.innerText || '').trim() === '小程序' && e.getBoundingClientRect().width > 0)
      const el = els.sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0]
      if (!el) return false
      el.click()
      return true
    })
    linkState = menuOk ? 'dialog' : 'menu-not-found'
    if (menuOk) {
      await sleep(2000)
      const findWeappInput = () => safeEval(() => {
        const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
        const exact = [...document.querySelectorAll('input[placeholder*="粘贴到此处"]')].find(vis)
        const fallback = [...document.querySelectorAll('input[placeholder*="小程序"][placeholder*="链接"], input[placeholder*="小程序"]')].find(vis)
        const inp = exact || fallback
        if (!inp) return false
        inp.scrollIntoView({ block: 'center' })
        inp.focus()
        return true
      })
      const focused = await findWeappInput()
      linkState = focused ? 'pasting' : 'dialog-not-found'
      if (focused) {
        await page.keyboard.insertText(payload.weapp).catch(() => {})
        await sleep(1200)
        const readLen = () => safeEval(() => {
          const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
          const inp = [...document.querySelectorAll('input[placeholder*="粘贴到此处"]')].find(vis)
            || [...document.querySelectorAll('input[placeholder*="小程序"][placeholder*="链接"], input[placeholder*="小程序"]')].find(vis)
          return inp ? inp.value.length : -1
        })
        let filled = await readLen()
        if (filled <= 0) {
          await page.keyboard.paste(payload.weapp).catch(() => {})
          await sleep(1200)
          filled = await readLen()
        }
        if (filled <= 0) {
          await safeEval((val) => {
            const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
            const inp = [...document.querySelectorAll('input[placeholder*="粘贴到此处"]')].find(vis)
              || [...document.querySelectorAll('input[placeholder*="小程序"][placeholder*="链接"], input[placeholder*="小程序"]')].find(vis)
            if (!inp) return false
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
            setter ? setter.call(inp, val) : (inp.value = val)
            inp.dispatchEvent(new Event('input', { bubbles: true }))
            inp.dispatchEvent(new Event('change', { bubbles: true }))
            return true
          }, payload.weapp)
          await sleep(1200)
          filled = await readLen()
        }
        if (filled > 0) {
          // 等待「确定」按钮变为可用（平台解析小程序口令可能需要 1~2 秒）
          const confirmed = await waitReady(() => safeEval(() => {
            const btn = [...document.querySelectorAll('button, a')].find((b) => (b.innerText || '').trim() === '确定' && b.getBoundingClientRect().width > 0 && !b.disabled && !b.className.includes('disabled'))
            if (!btn) return false
            btn.click()
            return true
          }), 8000, 600)
          linkState = confirmed ? 'ok' : 'confirm-disabled'
          if (!confirmed) await page.keyboard.press('Escape').catch(() => {})
          await sleep(1500)
        } else {
          linkState = 'paste-failed'
          await page.keyboard.press('Escape').catch(() => {})
        }
      }
    }
  }
  log('链接栏挂小程序:', linkState, payload.weapp)
}

if (uploaded < images.length) {
  console.log(JSON.stringify({ ok: false, error: `图片未传齐（${uploaded}/${images.length}），未保存草稿`, weappLink: { want: !!payload.weapp, state: linkState } }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}


const final = await safeEval((s) => ({
  title: (document.querySelector('.title-editor__input .ProseMirror')?.innerText || '').trim(),
  descText: (document.querySelector(s)?.innerText || '').trim(),
  imgs: document.querySelectorAll('.image-selector__bottom-list-item').length,
}), DESC_SEL)
const missing = payload.lines.filter(Boolean).filter((l) => !final.descText.replace(/\s+/g, '').includes(l.replace(/\s+/g, '')))
const descLen = final.descText.length

const strayWeapp = final.descText.includes('#小程序://')
const linkBad = !!payload.weapp && linkState !== 'ok'
if (linkBad) log(`小程序链接未挂上（${linkState}），继续保存草稿以便人工核对`)

if (!(final.title === title && descLen > 0 && uploaded >= images.length) || missing.length || strayWeapp) {
  console.log(JSON.stringify({ ok: false, error: '填写不完整（标题/描述逐行核对有缺项），不保存草稿', final: { title: final.title, descLen, linkState, strayWeapp, imgs: final.imgs }, missing, wantTitle: title, captchaWaited: false }))
  await task.finish({ keep: ['p1'] })
  process.exit(1)
}


const before = await readDrafts(final.title)
const saveStartedAt = Math.floor(Date.now() / 1000)
const saved = await safeEval(() => {
  const btn = [...document.querySelectorAll('button,a,span')].find(
    (e) => (e.innerText || '').trim() === '保存为草稿' && e.getBoundingClientRect().width > 0 && !e.closest(':disabled, [aria-disabled="true"]'))
  if (!btn) return false
  btn.click()
  return true
})
const okSave = saved && await waitReady(async () => {
  const drafts = await readDrafts(final.title)
  return !!drafts && [...drafts].some(([id, updatedAt]) =>
    updatedAt >= saveStartedAt && (before?.get(id) ?? 0) < updatedAt)
}, 20_000, 1500)

console.log(JSON.stringify({
  ok: okSave,
  savedToDraft: okSave,
  images: { want: images.length, got: final.imgs },
  cover: coverState,
  title: final.title,
  descLen: final.descLen,
  weappLink: { want: !!payload.weapp, state: linkState },
  music,
  ...(!okSave && { error: saved ? '平台未确认草稿已保存' : '未找到公众号的保存草稿按钮' }),
}, null, 2))
log('截图:', await page.screenshot({ path: '/tmp/mp-autopublish-draft.png' }).catch(() => '截图超时'))
await task.finish({ keep: ['p1'] })
