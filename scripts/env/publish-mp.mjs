
import { existsSync, readFileSync } from 'node:fs'
import { withEnvPage, migrateVaultIntoContext } from './account-context.mjs'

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

const log = (...a) => console.log('[mp-env]', ...a)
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


async function safeEval(page, fn, arg) {
  const call = () => (arg === undefined ? page.evaluate(fn) : page.evaluate(fn, arg))
  try { return await call() } catch { await sleep(800); return await call() }
}


async function readDrafts(page, title) {
  const token = await safeEval(page, () => (location.href.match(/token=(\d+)/) || [])[1] || '')
  if (!token) return null
  try {
    const res = await page.evaluate(async (u) => {
      const r = await fetch(u, { credentials: 'include' })
      return { ok: r.ok, body: await r.text() }
    }, `https://mp.weixin.qq.com/cgi-bin/appmsg?action=list_card&begin=0&count=10&type=77&item_show_type=8&token=${token}&lang=zh_CN&f=json&ajax=1`)
    const items = JSON.parse(res.body)?.app_msg_info?.item
    if (!res.ok || !Array.isArray(items)) return null
    return new Map(items
      .filter((item) => item.title?.trim() === title && item.app_id)
      .map((item) => [String(item.app_id), Number(item.update_time || item.create_time)]))
  } catch {
    return null
  }
}

function fail(out) {
  console.log(JSON.stringify(out))
  process.exit(1)
}

async function run(page, env) {
  log('参数文件:', paramFile, '→', payload.title, `(${payload.imagesAbs?.length || 0} 图)`)

  
  const gotoHome = () => page.goto('https://mp.weixin.qq.com/', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {})
  await gotoHome()
  const landed = await waitReady(() => safeEval(page, () =>
    /token=\d+/.test(location.href) || /扫码登录|请使用微信扫码/.test(document.body?.innerText || '')), 20000, 700)
  log('首页到位:', landed)
  let token = await safeEval(page, () => (location.href.match(/token=(\d+)/) || [])[1] || '')
  if (!token && env?.context) {
    
    const mig = await migrateVaultIntoContext(env.context, payload.accountKey, ROOT).catch(() => null)
    if (mig?.migrated) {
      log('环境未登录，已把登录信息罐注回，重试')
      await gotoHome()
      await waitReady(() => safeEval(page, () =>
        /token=\d+/.test(location.href) || /扫码登录|请使用微信扫码/.test(document.body?.innerText || '')), 20000, 700)
      token = await safeEval(page, () => (location.href.match(/token=(\d+)/) || [])[1] || '')
    }
  }
  if (!token) {
    fail({ ok: false, code: 'login_expired', error: '公众号环境未登录：请到「账号」页给这个号重新扫码' })
  }

  
  await page.goto(`https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=10&createType=8&token=${token}&lang=zh_CN`, { waitUntil: 'domcontentloaded', timeout: 45000 })
  const editorOk = await waitReady(() => safeEval(page, () =>
    !!document.querySelector('.title-editor__input .ProseMirror') &&
    !!document.querySelector('.share-text__input .ProseMirror')), 25000, 1200)
  if (!editorOk) {
    fail({ ok: false, error: '未进入贴图编辑器（页面可能已改版），请人工新建「贴图」后重试。', url: page.url() })
  }

  
  
  
  const images = (payload.imagesAbs?.length ? payload.imagesAbs : [payload.coverAbs]).filter((p) => p && existsSync(p))
  if (!images.length) {
    fail({ ok: false, error: '缺少配图（imagesAbs/coverAbs），贴图必须有图' })
  }
  const readImgState = () => safeEval(page, () => {
    const el = document.querySelector('.image-selector__preview-center-tips-area__num') || document.querySelector('.image-selector__tags-wrap')
    const raw = (el?.innerText || '').replace(/\s+/g, ' ').trim()
    const m = raw.match(/(\d+)\s*\/\s*(\d+)/)
    return { raw, n: m ? Number(m[1]) : document.querySelectorAll('.image-selector__bottom-list-item').length }
  })
  const readImgCount = async () => (await readImgState()).n
  await sleep(4000)
  let uploaded = await readImgCount()
  
  
  for (const [i, img] of images.entries()) {
    const expect = uploaded + 1
    const tagged = await safeEval(page, () => {
      const all = [...document.querySelectorAll('input[type="file"]')].filter((x) => /bmp/.test(x.getAttribute('accept') || ''))
      const t = all[all.length - 1]
      if (!t) return false
      t.id = 'mh-upload-input'
      return true
    })
    if (!tagged) {
      log(`第 ${i + 1} 张：找不到贴图上传控件`)
      break
    }
    await page.setInputFiles('#mh-upload-input', [img]).catch((e) => log(`第 ${i + 1} 张注入抛错：`, String(e.message || e).slice(0, 80)))
    await safeEval(page, () => { document.querySelector('#mh-upload-input')?.removeAttribute('id'); return true })
    const ok = await waitReady(async () => { uploaded = await readImgCount(); return uploaded >= expect }, 30000, 800)
    if (!ok) {
      const st = await readImgState()
      log(`第 ${i + 1} 张没上来（计数 ${uploaded}，原文「${st.raw}」）`)
      break
    }
  }
  log(`图片上传: ${uploaded}/${images.length}`)
  if (uploaded < images.length) {
    fail({ ok: false, error: `图片未传齐（${uploaded}/${images.length}），未保存草稿` })
  }

  
  
  let coverState = { want: !!(payload.coverAbs && existsSync(payload.coverAbs)), applied: false, note: '' }
  if (coverState.want) {
    try {
      const hit = await safeEval(page, () => {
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
        await page.mouse.click(hit.cx, hit.cy)
        await sleep(2000)
        const swapped = await safeEval(page, () => {
          const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
          const btn = [...document.querySelectorAll('a,button,span,div')].find((e) => vis(e) && /更换图片|修改图片|重新上传|本地上传|选择图片/.test((e.innerText || '').trim()))
          if (btn) { btn.click(); return 'btn' }
          return ''
        })
        await sleep(800)
        const tagged = await safeEval(page, () => {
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
          await safeEval(page, () => { document.querySelector('#mh-cover-input')?.removeAttribute('id'); return true })
          await sleep(2500)
          const confirmed = await safeEval(page, () => {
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
          const stillBad = await safeEval(page, () => /封面规格异常|重新裁剪/.test(document.body?.innerText || ''))
          coverState.applied = confirmed && !stillBad
          coverState.note = coverState.applied
            ? '已换 1:1 封面'
            : (stillBad ? '换图后仍有规格异常' : (confirmed ? '点了确认但未核到清除' : '未找到完成/确定'))
        }
      }
    } catch (e) {
      coverState.note = `设封面抛错：${String(e.message || e).slice(0, 80)}`
    }
  }
  log('封面:', JSON.stringify(coverState))

  
  
  
  let music = { want: payload.music?.title || '', applied: false, note: '' }
  if (payload.music) {
    const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9一-龥]/g, '')
    const wantT = norm(payload.music.title)
    const wantA = norm(payload.music.author)
    try {
      await safeEval(page, () => document.querySelector('.edui-for-music')?.click())
      await sleep(3000)
      const searchBox = await safeEval(page, () => {
        const i = [...document.querySelectorAll('input')].find((x) => /输入歌手、歌名搜索/.test(x.placeholder || ''))
        if (!i) return null
        const r = i.getBoundingClientRect()
        return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
      })
      if (!searchBox) {
        music.note = '没打开「插入音乐」弹窗'
      } else {
        await page.mouse.click(searchBox.cx, searchBox.cy)
        await sleep(400)
        await page.keyboard.type(payload.music.query, { delay: 150 })
        await page.keyboard.press('Enter')
        await sleep(5000)
        const card = await safeEval(page, ({ wantT, wantA }) => {
          const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9一-龥]/g, '')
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
          
          await page.mouse.click(card.cx, card.cy)
          await sleep(2000)
          const insertBtn = await safeEval(page, () => {
            const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
            const b = [...document.querySelectorAll('a,button,span,div')].filter((e) => (e.innerText || '').trim() === '插入' && vis(e) && e.childElementCount === 0)
            if (!b.length) return null
            const r = b[b.length - 1].getBoundingClientRect()
            return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) }
          })
          if (!insertBtn) {
            music.note = '勾选后未找到「插入」按钮'
          } else {
            await page.mouse.click(insertBtn.cx, insertBtn.cy)
            await sleep(4000)
            const landed = await safeEval(page, (wantT) => {
              const a = document.querySelector('a.wx_plain-music_link, a.js_plain-music_entry')
              const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9一-龥]/g, '')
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
  }
  log('配乐:', JSON.stringify(music))

  
  const title = (payload.title || '').slice(0, 20)
  async function focusEditor(sel) {
    return safeEval(page, (s) => {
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
      const t = await safeEval(page, (s) => (document.querySelector(s)?.innerText || ''), sel)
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
  await sleep(800)

  
  let linkState = 'skip'
  if (payload.weapp) {
    const rowOk = await safeEval(page, () => {
      const el = [...document.querySelectorAll('div.wording')].find((e) => (e.innerText || '').includes('支持添加内容链接') && e.getBoundingClientRect().width > 0)
      if (!el) return false
      el.scrollIntoView({ block: 'center' })
      el.click()
      return true
    })
    linkState = rowOk ? 'row' : 'row-not-found'
    if (rowOk) {
      await sleep(1200)
      const menuOk = await safeEval(page, () => {
        const els = [...document.querySelectorAll('li,div,span,a')].filter((e) => (e.innerText || '').trim() === '小程序' && e.getBoundingClientRect().width > 0)
        const el = els.sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0]
        if (!el) return false
        el.click()
        return true
      })
      linkState = menuOk ? 'dialog' : 'menu-not-found'
      if (menuOk) {
        await sleep(2500)
        const focused = await safeEval(page, () => {
          const inp = document.querySelector('input[placeholder*="粘贴到此处"]')
          if (!inp) return false
          inp.scrollIntoView({ block: 'center' })
          inp.focus()
          return true
        })
        linkState = focused ? 'pasting' : 'dialog-not-found'
        if (focused) {
          
          
          for (let t = 0; t < 2; t++) {
            await page.keyboard.insertText(payload.weapp).catch(() => {})
            await sleep(1200)
            const filled = await safeEval(page, () => {
              const inp = document.querySelector('input[placeholder*="粘贴到此处"]')
              return inp ? inp.value.length : -1
            })
            if (filled > 0) break
            if (t === 1) {
              
              await safeEval(page, () => {
                const inp = document.querySelector('input[placeholder*="粘贴到此处"]')
                if (inp) { inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true })) }
                return true
              })
              await page.keyboard.insertText(payload.weapp).catch(() => {})
              await sleep(1200)
            }
          }
          const filled = await safeEval(page, () => {
            const inp = document.querySelector('input[placeholder*="粘贴到此处"]')
            return inp ? inp.value.length : -1
          })
          if (filled > 0) {
            const confirmed = await safeEval(page, () => {
              const btn = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').trim() === '确定' && b.getBoundingClientRect().width > 0 && !b.disabled)
              if (!btn) return false
              btn.click()
              return true
            })
            linkState = confirmed ? 'ok' : 'confirm-disabled'
            await sleep(1500)
          } else {
            linkState = 'paste-failed'
          }
        }
      }
    }
    log('链接栏挂小程序:', linkState)
  }

  
  const final = await safeEval(page, (s) => ({
    title: (document.querySelector('.title-editor__input .ProseMirror')?.innerText || '').trim(),
    descText: (document.querySelector(s)?.innerText || '').trim(),
  }), DESC_SEL)
  const missing = payload.lines.filter(Boolean).filter((l) => !final.descText.replace(/\s+/g, '').includes(l.replace(/\s+/g, '')))
  const descLen = final.descText.length
  const strayWeapp = final.descText.includes('#小程序://')
  const linkBad = !!payload.weapp && linkState !== 'ok'
  
  
  if (!(final.title === title && descLen > 0 && uploaded >= images.length) || missing.length || strayWeapp || linkBad) {
    fail({
      ok: false,
      error: '填写不完整（标题/描述逐行核对有缺项，或小程序未挂上链接栏），不保存草稿',
      final: { title: final.title, descLen, linkState, strayWeapp },
      missing,
      wantTitle: title,
    })
  }

  
  const before = await readDrafts(page, final.title)
  const saveStartedAt = Math.floor(Date.now() / 1000)
  const saved = await safeEval(page, () => {
    const btn = [...document.querySelectorAll('button,a,span')].find(
      (e) => (e.innerText || '').trim() === '保存为草稿' && e.getBoundingClientRect().width > 0 && !e.closest(':disabled, [aria-disabled="true"]'))
    if (!btn) return false
    btn.click()
    return true
  })
  const okSave = saved && await waitReady(async () => {
    const drafts = await readDrafts(page, final.title)
    return !!drafts && [...drafts].some(([id, updatedAt]) =>
      updatedAt >= saveStartedAt && (before?.get(id) ?? 0) < updatedAt)
  }, 20_000, 1500)

  console.log(JSON.stringify({
    ok: okSave,
    savedToDraft: okSave,
    env: true,
    images: { want: images.length, got: uploaded },
    cover: coverState,
    title: final.title,
    descLen: final.descLen,
    weappLink: { want: !!payload.weapp, state: linkState },
    music,
    draftCount: before ? { before: before.size, after: (await readDrafts(page, final.title))?.size ?? before.size } : undefined,
    ...(!okSave && { error: saved ? '平台未确认草稿已保存' : '未找到公众号的保存草稿按钮' }),
  }))
  await page.screenshot({ path: '/tmp/mp-env-draft.png' }).catch(() => {})
  log('截图: /tmp/mp-env-draft.png')
}

try {
  await withEnvPage(payload.accountKey, run, { root: ROOT, headless: false })
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: String(e?.message || e) }))
  process.exit(1)
}
