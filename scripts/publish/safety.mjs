import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { classify, labelOf, nextOf } from '../error-catalog.mjs'
import { readEgoProfiles } from '../ego-profiles.mjs'
import { accountFromRel, buildPublishPayload, buildVideoPublishPayload, draftVideoOf, listAccounts, videoDraftTarget } from '../collect-note-core.mjs'

const knownError = Symbol('publishError')

export function publishError(code) {
  return Object.assign(new Error(labelOf(code) || '操作未完成，请核对平台状态后重试'), { code, [knownError]: true })
}

export function publishFailure(reason, fallback = 'publish_failed') {
  const code = reason?.[knownError] || labelOf(reason?.code) ? reason.code : classify(reason?.error || reason?.message) || fallback
  return {
    ok: false,
    code,
    error: labelOf(code) || '操作未完成',
    action: nextOf(code) || '请核对平台状态后重试',
  }
}

export function accountFor(rows, ref) {
  const matches = rows.filter((a) => a.id === ref || a.key === ref)
  if (matches.length !== 1) throw publishError('account_unregistered')
  const account = matches[0]
  if (!/^[a-zA-Z0-9_-]+$/.test(account.key)) throw publishError('account_unregistered')
  return account
}

export function sameAccount(a, b) {
  if (!a || !b || a.key !== b.key || a.id !== b.id || a.platform !== b.platform) return false
  if (a.platformUid || b.platformUid) return a.platformUid === b.platformUid
  return Boolean(a.nickname || a.key) && a.nickname === b.nickname
}

export function checkAccount(account, root, { desktopPublish, video = false, mode = 'draft' } = {}) {
  const p = join(root, 'metrics', 'login-state.json')
  if (existsSync(p)) {
    let entry
    try {
      entry = JSON.parse(readFileSync(p, 'utf8')).platforms?.[account.id]
    } catch {
      throw publishError('identity_unknown')
    }
    if (entry?.state === 'out' || (entry?.state === 'error' &&
        ['login_expired', 'account_unauthorized', 'wrong_account', 'login_device_limit', 'account_unregistered'].includes(entry.code))) {
      throw publishError(entry.code && labelOf(entry.code) ? entry.code : 'login_expired')
    }
  }
  const hasUid = typeof account.platformUid === 'string' && account.platformUid.trim().length > 0
  const hasName = typeof account.nickname === 'string' && account.nickname.trim().length > 0
  if (!hasUid && !hasName) throw publishError('identity_unknown')
  if (desktopPublish) {
    if (typeof desktopPublish.preflight !== 'function') throw publishError('account_unauthorized')
    const failure = desktopPublish.preflight(account, { video, mode })
    if (failure) throw publishError(failure.code || 'account_unauthorized')
    return
  }
  const profiles = readEgoProfiles(root)
  const id = profiles[account.key]?.profileId
  if (!id) throw publishError('account_unauthorized')
  const sameProfile = Object.values(profiles).filter((row) => String(row?.profileId) === String(id))
  if (sameProfile.length !== 1) throw publishError('wrong_account')
}

// 账号信息和素材路径来自可编辑的本机文件。拒绝目录跳转和符号链接，避免把其他文件发到平台。
function localFile(root, path, directory) {
  const rel = relative(resolve(root), path)
  if (rel.split(sep)[0] !== directory) throw publishError('content_incomplete')
  let current = resolve(root)
  for (const part of rel.split(sep)) {
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat || stat.isSymbolicLink()) throw publishError('content_incomplete')
  }
  if (!statSync(current).isFile()) throw publishError('content_incomplete')
  return current
}

export function checkedArticle(root, rel) {
  if (typeof rel !== 'string' ||
      !/^content\/Projects\/发布排期\/[^/\\]+\/(?:待发布|已排期(?:\/\d{4}-\d{2})?)\/[^/\\]+\.md$/.test(rel) ||
      rel.split('/').some((part) => part === '.' || part === '..') || rel.includes('\0')) {
    throw publishError('draft_account_mismatch')
  }
  return localFile(root, resolve(root, rel), 'content')
}

export function alreadyPublished(md, account) {
  const keys = ['发布链接', `发布链接-${account}`, `就地已发-${account}`]
  return md.split(/\r?\n/).some((line) => {
    const match = line.match(/^\s*-\s*([^：:]+)[：:]\s*(.+)$/)
    return match && keys.includes(match[1].trim()) && !!match[2].trim()
  })
}

function checkAssets(payload, workspace) {
  const images = [...(payload.imagesAbs || []), payload.coverAbs].filter(Boolean)
  for (const path of images) {
    if (typeof path !== 'string' || !/\.(?:png|jpe?g|webp|gif|bmp|avif|heic)$/i.test(path)) throw publishError('content_incomplete')
    localFile(workspace, path, 'public')
  }
  if (payload.videoAbs) {
    if (!/\.(?:mp4|mov|webm|m4v)$/i.test(payload.videoAbs)) throw publishError('video_missing')
    localFile(workspace, payload.videoAbs, 'public')
  }
}

export function draftTarget(workspace, rel, ref, { allowSharedVideo = true } = {}) {
  const file = checkedArticle(workspace, rel)
  const rows = listAccounts(workspace)
  const account = accountFor(rows, ref)
  const video = draftVideoOf(rel, workspace)
  if (video && !video.videoAbs) throw publishError('video_missing')
  if (accountFromRel(rel) !== account.id) {
    if (!video || !allowSharedVideo) throw publishError('draft_account_mismatch')
    try { videoDraftTarget(rel, account.id, rows) } catch { throw publishError('draft_account_mismatch') }
  }
  const body = readFileSync(file, 'utf8')
  if (alreadyPublished(body, account.id)) throw publishError('publish_already_submitted')
  return { account, video: !!video, body }
}

export function publishPayload(workspace, rel, target) {
  const { account, video } = target
  const { payload } = video
    ? buildVideoPublishPayload(rel, workspace, account.id, { allowSharedVideo: true })
    : buildPublishPayload(rel, workspace, account.id)
  if (payload.accountKey !== account.key || payload.platform !== account.platform || payload.account !== account.id) {
    throw publishError('wrong_account')
  }
  checkAssets(payload, workspace)
  return { ...payload, rel, platformUid: account.platformUid || '' }
}

export function payloadDigest(payload) {
  const material = [payload.videoAbs, payload.coverAbs, ...(payload.imagesAbs || [])].filter(Boolean).map((file) => {
    const stat = statSync(file)
    return [file, stat.size, stat.mtimeMs]
  })
  // 排期会移动源稿，改昵称也不代表更换了平台账号。
  return createHash('sha256').update(JSON.stringify([
    payload.platform, payload.platformUid, payload.title, payload.lines, payload.tags,
    payload.author, payload.digest, payload.weapp, payload.music, material,
  ])).digest('hex')
}
