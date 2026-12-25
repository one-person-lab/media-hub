import { existsSync } from 'node:fs'
import { openAccountPublishPage } from '../ego-space.mjs'

const CREATOR_ORIGIN = 'https://creator.douyin.com'
const UPLOAD = `${CREATOR_ORIGIN}/creator-micro/content/upload`
const EDITOR = '/creator-micro/content/post/video'
const TITLE = 'input[placeholder*="填写作品标题"]'
const DESCRIPTION = '[contenteditable="true"][data-placeholder="添加作品简介"]'
const VIDEO = 'input[type="file"][accept*="video/"]'

async function pageState(page) {
  return page.evaluate(() => {
    const text = document.body?.innerText || ''
    return {
      login: /扫码登录|登录抖音|请先登录/.test(text),
      verify: /滑动完成拼图|访问验证|安全验证/.test(text),
      existing: /上次未发布的(?:视频|作品)|继续编辑上次/.test(text),
    }
  })
}

async function selectCover(page, path) {
  const choice = await page.evaluate(() => {
    const candidates = [...document.querySelectorAll('button,[role="button"],div,span')]
      .filter((e) => e.children.length === 0 && e.getBoundingClientRect().width > 0 && e.textContent.trim() === '选择封面')
    for (const el of candidates) {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (/横封面/.test(p.innerText || '')) break
        if (/竖封面/.test(p.innerText || '')) {
          el.setAttribute('data-loop-portrait-cover', 'true')
          return true
        }
      }
    }
    if (candidates.length === 2 && /竖封面[\s\S]*横封面/.test(document.body.innerText)) {
      candidates[0].setAttribute('data-loop-portrait-cover', 'true')
      return true
    }
    return false
  })
  if (!choice) throw new Error('找不到抖音竖封面入口')
  await page.click('[data-loop-portrait-cover]', { label: '打开竖封面编辑' })
  const findCover = () => {
    const dialog = [...document.querySelectorAll('[role="dialog"],.semi-modal-content,[class*="cover-modal"],[class*="coverModal"]')]
      .find((el) => el.getBoundingClientRect().width > 0)
    const scope = dialog || document
    const exact = [...scope.querySelectorAll('button,[role="tab"],[role="button"],span,label')]
      .find((el) => el.getBoundingClientRect().width > 0 && /^(本地上传|上传封面|上传图片)$/.test(el.textContent.trim()))
    if (exact) {
      exact.setAttribute('data-loop-cover-upload', 'true')
      return 'upload'
    }
    if (!dialog) return false
    const file = dialog.querySelector('input[type="file"][accept*="image/"]')
    if (!file) return false
    file.setAttribute('data-loop-cover-file', 'true')
    return 'file'
  }
  await page.waitForFunction(findCover, undefined, { timeout: 10000 })
  const mode = await page.evaluate(findCover)
  if (mode === 'upload') {
    const chooser = page.waitForFileChooser({ timeout: 7000 }).catch(() => null)
    await page.click('[data-loop-cover-upload]', { label: '选择本地封面' })
    const selected = await chooser
    if (selected) await selected.setFiles([path])
    else {
      const file = await page.evaluate(() => {
        const dialogs = [...document.querySelectorAll('[role="dialog"],.semi-modal-content,[class*="cover-modal"],[class*="coverModal"]')]
          .filter(e => e.getBoundingClientRect().width > 0)
        const matches = [...new Set(dialogs.flatMap(d => [...d.querySelectorAll('input[type="file"][accept*="image/"]')]))]
        if (matches.length !== 1) return false
        matches[0].setAttribute('data-loop-cover-file', 'true')
        return true
      })
      if (!file) throw new Error('找不到抖音封面图片上传入口')
      await page.setInputFiles('[data-loop-cover-file]', [path])
    }
  } else {
    await page.setInputFiles('[data-loop-cover-file]', [path])
  }

  const findConfirm = () => {
    const dialogs = [...document.querySelectorAll('[role="dialog"],.semi-modal-content,[class*="cover-modal"],[class*="coverModal"]')]
      .filter((el) => el.getBoundingClientRect().width > 0)
    const candidates = [...new Set(dialogs.flatMap(d => [...d.querySelectorAll('button,[role="button"]')]))]
      .filter((el) => el.getBoundingClientRect().width > 0 && !el.disabled && el.getAttribute('aria-disabled') !== 'true' &&
        /^(确认|确定|完成|保存封面|应用)$/.test(el.textContent.trim()))
    if (candidates.length !== 1) return false
    const hasCover = dialogs.some(d => d.querySelector('img[src^="blob:"],img[src^="data:"],canvas'))
    if (!hasCover) return false
    candidates[0].setAttribute('data-loop-cover-confirm', 'true')
    return true
  }
  await page.waitForFunction(findConfirm, undefined, { timeout: 15000 })
  await page.click('[data-loop-cover-confirm]', { label: '应用视频竖封面' })
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-loop-cover-confirm]')
    return !el || el.getBoundingClientRect().width === 0
  }, undefined, { timeout: 10000 })
}

async function fillVideo(page, payload) {
  await page.waitForSelector(TITLE, { state: 'visible', timeout: 25000 })
  await page.fill(TITLE, payload.title)
  const description = [...payload.lines, payload.tags.join(' ')].filter(Boolean).join('\n')
  await page.fill(DESCRIPTION, description)
  await page.keyboard.press('Escape')
  const readback = await page.evaluate(({ title, description, titleSel, descSel }) => {
    const normalize = (s) => String(s || '').replace(/\s+/g, '')
    const posted = document.querySelector(descSel)
    return document.querySelector(titleSel)?.value === title &&
      normalize(posted?.innerText || posted?.textContent) === normalize(description)
  }, { title: payload.title, description, titleSel: TITLE, descSel: DESCRIPTION })
  if (!readback) throw new Error('视频标题或描述未填写完整')
  if (payload.coverAbs) await selectCover(page, payload.coverAbs)
}

export function draftReplacementControl(stage) {
  const visible = (el) => el.getClientRects().length > 0
  const oldDraft = /上次未发布的(?:视频|作品)|继续编辑上次/
  const discard = /^(放弃|放弃编辑|放弃草稿|放弃上次草稿|删除草稿|舍弃草稿|不保留|不继续|不继续编辑|重新上传)$/
  const confirmation = /(?:放弃|删除|舍弃|替换|清空)[\s\S]{0,20}(?:草稿|上次|未发布)|(?:草稿|上次|未发布)[\s\S]{0,20}(?:放弃|删除|舍弃|替换|清空)/
  const controls = 'button,[role="button"],a,span,div'
  const isActionControl = (el) => visible(el) && (el.matches('button,[role="button"],a') || el.children.length === 0)
  const visibleDialogs = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"],.semi-modal-content')]
    .filter(visible)
  if (stage === 'confirm' && !oldDraft.test(document.body?.innerText || '') &&
    [...document.querySelectorAll('input[type="file"][accept*="video/"]')].some((input) => !input.disabled)) {
    if (!visibleDialogs.length) return 'ready'
  }

  const dialogs = visibleDialogs.filter((dialog) =>
    (stage === 'discard' ? oldDraft : confirmation).test(dialog.innerText || ''))
  let candidates = dialogs.flatMap((dialog) => [...dialog.querySelectorAll(controls)].filter(isActionControl))
  if (!dialogs.length && stage === 'discard') {
    const prompts = [...document.querySelectorAll('p,span,div')]
      .filter((element) => visible(element) && oldDraft.test(element.innerText || element.textContent || '') &&
        ![...element.children].some((child) => visible(child) && oldDraft.test(child.innerText || child.textContent || '')))
    for (const prompt of prompts) {
      for (let parent = prompt.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const buttons = [...parent.querySelectorAll(controls)].filter(isActionControl)
        if (!buttons.some((button) => /^(继续编辑|立即编辑|去编辑)$/.test(button.textContent.trim()))) continue
        candidates = candidates.concat(buttons)
        break
      }
    }
  }
  const names = stage === 'discard' ? discard : /^(确定|确认|确认放弃|放弃|放弃草稿|确认删除|删除|确认替换|替换)$/
  const rawMatches = [...new Set(candidates)].filter((element) =>
    visible(element) && !element.matches(':disabled,[aria-disabled="true"]') && names.test(element.textContent.trim()))
  const matches = rawMatches.filter((element) => !rawMatches.some((other) => other !== element && other.contains(element)))
  if (matches.length !== 1) return false
  matches[0].setAttribute('data-loop-draft-replacement', stage)
  return 'button'
}

export async function replaceDouyinDraft(page) {
  if (!await page.waitForFunction(draftReplacementControl, 'discard', { timeout: 5000 }).then(() => true, () => false)) {
    throw new Error('找不到抖音的草稿替换按钮')
  }
  await page.click('[data-loop-draft-replacement="discard"]', { label: '放弃原视频草稿' })
  await page.waitForFunction(draftReplacementControl, 'confirm', { timeout: 10000 })
  if (await page.evaluate(draftReplacementControl, 'confirm') === 'ready') return
  await page.click('[data-loop-draft-replacement="confirm"]', { label: '确认替换视频草稿' })
  await page.waitForFunction((selector) =>
    !/上次未发布的(?:视频|作品)|继续编辑上次/.test(document.body?.innerText || '') &&
    ![...document.querySelectorAll('[data-loop-draft-replacement="confirm"]')].some((button) => button.getClientRects().length) &&
    !!document.querySelector(`${selector}:not(:disabled)`), VIDEO, { timeout: 12000 })
}

export async function saveDouyinVideoDraft(payload, { replaceExistingDraft = false } = {}) {
  if (!payload.videoAbs || !existsSync(payload.videoAbs)) throw new Error('作品缺少成片')
  const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
  const { task, page } = await openAccountPublishPage('publish', payload, {
    root: ROOT,
    fallbackSpace: 'douyin-video-draft',
    blockLocationFor: CREATOR_ORIGIN,
  })
  let handedOff = false
  try {
    await page.goto(UPLOAD, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction((input) => !!document.querySelector(input) ||
      /扫码登录|登录抖音|安全验证|上次未发布/.test(document.body?.innerText || ''),
    VIDEO, { timeout: 25000 })
    const state = await pageState(page)
    if (state.login) throw new Error('抖音未登录')
    if (state.verify) {
      handedOff = true
      await task.handOff()
      throw new Error('抖音需要安全验证')
    }
    if (state.existing) {
      if (!replaceExistingDraft) throw new Error('抖音已有未发布的视频草稿')
      await replaceDouyinDraft(page)
    }
    await page.setInputFiles(VIDEO, [payload.videoAbs])
    await page.waitForFunction((path) => location.pathname === path &&
      /上传成功/.test(document.body?.innerText || ''), EDITOR, { timeout: 160000 })
    await fillVideo(page, payload)
    await page.click('loc=role:button[name="暂存离开"]', { label: '保存抖音视频草稿' })
    const confirmed = await page.waitForFunction(() => {
      const text = document.body?.innerText || ''
      if (/暂存成功|草稿已保存|保存草稿成功|已保存至草稿箱/.test(text)) return true
      return location.pathname === '/creator-micro/content/upload' &&
        /上次未发布的(?:视频|作品)|继续编辑上次/.test(text) && /继续编辑|立即编辑|去编辑/.test(text)
    }, undefined, { timeout: 18000 }).catch(() => false)
    if (!confirmed) throw new Error('平台未确认视频草稿已保存')
    return { ok: true, savedToDraft: true }
  } catch (error) {
    if (/control of this task space|user now controls/i.test(error.message)) handedOff = true
    throw error
  } finally {
    if (!handedOff) await task.finish({ keep: [page.label] }).catch(() => {})
  }
}
