import { existsSync } from 'node:fs'

const UPLOAD_URL = 'https://cp.kuaishou.com/article/publish/video?publishType=video'
const VIDEO_INPUT = 'input[type="file"][accept*="video/"]'
const DESCRIPTION = 'div[class*="_description"][contenteditable="true"]'
const COVER = '[class*="_default-cover"] img'
const PUBLISH = '[data-loop-publish-video]'
const DRAFT = '[data-loop-save-video-draft]'

function existingDraft() {
  return /还有上次未发布的视频，是否继续编辑/.test(document.body?.innerText || '')
}

async function prepareCover(page, path) {
  if (!existsSync(path)) throw new Error('封面文件已移除，请重新添加封面')
  const previous = await page.evaluate(sel => document.querySelector(sel)?.src || '', COVER)
  await page.click('[class*="_cover-full-editor"]', { label: '打开视频封面编辑' })
  const input = '[role="dialog"] input[type="file"][accept*="image/"]'
  const uploadTab = 'css=[role="dialog"] [class*="_header-title-item"]:text-is("上传封面")'
  await page.waitForSelector(uploadTab, { state: 'visible', timeout: 10000 })
  await page.click(uploadTab, { label: '选择上传封面' })
  if (!await page.waitForSelector(input, { state: 'attached', timeout: 3500 }).then(() => true, () => false)) {
    await page.click(uploadTab, { label: '切换到封面上传页' })
    await page.waitForSelector(input, { state: 'attached', timeout: 10000 })
  }
  await page.setInputFiles(input, [path])
  await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"]')].some(dialog =>
    dialog.getBoundingClientRect().width > 0 && dialog.innerText.includes('清空上传') && !!dialog.querySelector('canvas')),
  undefined, { timeout: 15000 })
  await page.click('loc=role:button[name="确认"]', { label: '应用已上传封面' })
  await page.waitForFunction(({ selector, before }) => [...document.querySelectorAll(selector)]
    .some(img => img.src && img.src !== before && img.complete && img.naturalWidth > 0), {
    selector: COVER, before: previous,
  }, { timeout: 16000 })
}

export async function prepareKuaishouVideo(page, payload, progress = () => {}) {
  if (!payload?.videoAbs || !existsSync(payload.videoAbs)) throw new Error('作品缺少成片')
  await page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(sel => !!document.querySelector(sel) ||
    /扫码登录|手机号登录|立即登录|还有上次未发布的视频/.test(document.body?.innerText || ''), VIDEO_INPUT, { timeout: 24000 })
  if (await page.evaluate(existingDraft)) throw new Error('快手已有未发布的视频草稿')
  const loggedIn = await page.evaluate(sel => !!document.querySelector(sel), VIDEO_INPUT)
  if (!loggedIn) throw new Error('快手未登录，请到账号页重新授权')
  progress('正在上传视频')
  await page.setInputFiles(VIDEO_INPUT, [payload.videoAbs])
  await page.waitForSelector(DESCRIPTION, { state: 'visible', timeout: 155000 })
  const tour = await page.evaluate(() => [...document.querySelectorAll('[role="alertdialog"] button')]
    .some(b => b.getAttribute('aria-label') === 'Skip' || b.textContent.trim() === 'Skip'))
  if (tour) await page.click('loc=role:button[name="Skip"]', { label: '关闭平台操作引导' })
  const description = [...payload.lines, payload.tags.join(' ')].filter(Boolean).join('\n')
  await page.fill(DESCRIPTION, description)
  await page.keyboard.press('Escape')
  if (payload.coverAbs) {
    progress('正在上传封面')
    await prepareCover(page, payload.coverAbs)
  }
  await page.waitForFunction(() => [...document.querySelectorAll('video')]
    .some(v => v.currentSrc && Number.isFinite(v.duration) && v.duration > 0), undefined, { timeout: 90000 })
  await verifyKuaishouVideo(page, description)
  return description
}

export async function confirmKuaishouDraft(page, description) {
  await verifyKuaishouVideo(page, description)
  const found = await page.evaluate(() => {
    const candidates = [...document.querySelectorAll('[class*="_button"]')].filter(el =>
      el.innerText.trim() === '取消' && el.getBoundingClientRect().width > 0)
    if (candidates.length !== 1) return false
    candidates[0].setAttribute('data-loop-save-video-draft', '')
    return true
  })
  if (!found) throw new Error('平台未确认视频草稿已保存')
  await page.click(DRAFT, { label: '保存快手视频草稿' })
  const saved = await page.waitForFunction(existingDraft, undefined, { timeout: 15000 }).catch(() => false)
  if (!saved) throw new Error('平台未确认视频草稿已保存')
  return { ok: true, savedToDraft: true }
}

export async function saveKuaishouVideoDraft(payload, root) {
  const { openAccountPublishPage } = await import('../ego-space.mjs')
  const { task, page } = await openAccountPublishPage('publish', { ...payload, platform: '快手' }, {
    root,
    fallbackSpace: 'kuaishou-video-draft',
  })
  let saved = false
  try {
    const description = await prepareKuaishouVideo(page, payload)
    const result = await confirmKuaishouDraft(page, description)
    saved = true
    return result
  } finally {
    await task.finish({ keep: saved ? [page.label] : [] }).catch(() => {})
  }
}

async function verifyKuaishouVideo(page, description) {
  const valid = await page.evaluate(({ selector, description }) => {
    const normalize = s => String(s || '').replace(/\s+/g, '')
    if (location.hostname !== 'cp.kuaishou.com' || location.pathname !== '/article/publish/video') return false
    const text = document.body.innerText || ''
    if (/安全验证|滑动完成拼图|上传失败|上传中\s*\d/.test(text)) return false
    const immediate = [...document.querySelectorAll('label')].some(l =>
      l.innerText.trim() === '立即发布' && l.querySelector('input[type="radio"]')?.checked)
    if (!immediate || normalize(document.querySelector(selector)?.innerText) !== normalize(description)) return false
    if (![...document.querySelectorAll('video')].some(v => v.currentSrc && Number.isFinite(v.duration) && v.duration > 0)) return false
    const candidates = [...document.querySelectorAll('[class*="_button-primary"]')]
      .filter(el => el.innerText.trim() === '发布' && el.getBoundingClientRect().width > 0 &&
        !el.matches('[aria-disabled="true"],[disabled],[class*="disabled"],[class*="loading"]'))
    document.querySelectorAll('[data-loop-publish-video]').forEach(el => el.removeAttribute('data-loop-publish-video'))
    if (candidates.length !== 1) return false
    candidates[0].setAttribute('data-loop-publish-video', '')
    return true
  }, { selector: DESCRIPTION, description })
  if (!valid) throw new Error('快手后台未能核对视频、描述或发布按钮')
}

export async function confirmKuaishouVideo(page, description, onSubmit) {
  await verifyKuaishouVideo(page, description)
  const watchReceipt = () => {
    const pattern = /^(作品|视频)?(发布成功|已提交审核|已发布)([！。!])?$/
    window.__loopVideoReceipt = ''
    const find = () => [...document.querySelectorAll('[role="alert"],[role="status"],[class*="message-notice"],[class*="Toast"],[class*="toast"],[class*="message-content"]')]
      .filter(e => e.getBoundingClientRect().width > 0)
      .map(e => e.innerText.trim()).find(text => pattern.test(text))
    const baseline = find()
    new MutationObserver(() => {
      const result = find()
      if (result && result !== baseline) window.__loopVideoReceipt = result
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] })
  }
  await page.evaluate(watchReceipt)
  onSubmit()
  await page.click(PUBLISH, { label: '发布已确认的快手视频' })
  const ok = await page.waitForFunction(() => !!window.__loopVideoReceipt, undefined, { timeout: 25000 }).catch(() => false)
  return ok ? await page.evaluate(() => window.__loopVideoReceipt) : ''
}

export async function runKuaishouVideoPress({ want, mode, account, root, previewPath, takeSignal, stopRequested, progress, raise, assertPublishAuthorized }) {
  const { openAccountSpace, ensureAccountPage, prepareAccountPage } = await import('../ego-space.mjs')
  const { renameSync, rmSync } = await import('node:fs')
  const { markPublished } = await import('../collect-note-core.mjs')
  const result = { ok: true, mode, how: 'publish', account: want.account, platform: '快手', title: want.title }
  const clearPreview = () => {
    rmSync(previewPath, { force: true })
    rmSync(previewPath + '.tmp.png', { force: true })
  }
  takeSignal()
  clearPreview()
  const task = await openAccountSpace('publish', account.key, {
    root,
    profileName: account.nickname ? `快手·${account.nickname}` : '',
  })
  const page = await ensureAccountPage(task)
  let handedOff = false
  let issued = false
  try {
    await prepareAccountPage(task, page, { accountKey: account.key, platform: '快手', backend: account.backend || '', root })
    const description = await prepareKuaishouVideo(page, want.video, progress)
    if (mode !== 'confirm') return { ...result, outcome: 'probed' }
    if (takeSignal() === 'cancel' || stopRequested()) return { ...result, outcome: 'cancelled' }
    await page.screenshot({ path: previewPath + '.tmp.png' })
    renameSync(previewPath + '.tmp.png', previewPath)
    progress('等待确认')
    const until = Date.now() + 210000
    while (Date.now() < until) {
      const signal = takeSignal()
      if (signal === 'cancel' || stopRequested()) return { ...result, outcome: 'cancelled' }
      if (signal === 'raise') raise()
      if (signal === 'publish') {
        const receipt = await confirmKuaishouVideo(page, description, () => {
          assertPublishAuthorized()
          issued = true
        })
        if (!receipt) return { ...result, ok: false, outcome: 'unverified', error: '快手未返回发布确认，请到作品管理核对后再重试' }
        try {
          if (!markPublished(want.rel, want.account, root).ok) throw new Error('本地状态未更新')
        } catch {
          return { ...result, ok: true, outcome: 'published', warning: '快手已确认发布，本地状态未更新，请到作品管理核对' }
        }
        return { ...result, outcome: 'published', evidence: receipt }
      }
      await new Promise(resolve => setTimeout(resolve, 450))
    }
    return { ...result, ok: false, outcome: 'timeout' }
  } catch (error) {
    handedOff = /control of this task space|user now controls/i.test(error.message)
    return {
      ...result, ok: false, outcome: issued ? 'unverified' : handedOff ? 'blocked' : 'crashed',
      error: issued ? '快手未返回发布确认，请到作品管理核对后再重试' : String(error.message).split('\n')[0],
    }
  } finally {
    clearPreview()
    if (!handedOff) await task.finish({ keep: issued ? [page.label] : [] }).catch(() => {})
  }
}
