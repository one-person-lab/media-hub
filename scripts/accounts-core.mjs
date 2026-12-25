#!/usr/bin/env node

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}


const UNSAFE_IN_ID = /[/\\:*?"<>|.\s]+/g


export const DEFAULT_GROUP_ID = 'default'


export const PUBLISH_MODES = ['draft', 'publish', 'schedule']
export const DEFAULT_PUBLISH_MODE = 'draft'


export const PUBLISH_MODE_LABEL = { draft: '存草稿', publish: '直接发布', schedule: '定时发布' }

export function readAccounts(root = ROOT) {
  const list = readJson(join(root, 'config/accounts.json'))
  if (!Array.isArray(list)) throw new Error('config/accounts.json 读不到或不是数组，先从 config/accounts.example.json 复制一份')
  return list.map((a) => ({ ...a, id: a.id || a.platform, group: a.group || DEFAULT_GROUP_ID, publishMode: a.publishMode || DEFAULT_PUBLISH_MODE }))
}


export function publishModesOf(platform, root = ROOT) {
  const tpl = platformTemplates(root).find((t) => t.platform === platform)
  const raw = Array.isArray(tpl?.publishModes) ? tpl.publishModes : []
  const modes = PUBLISH_MODES.filter((m) => m === DEFAULT_PUBLISH_MODE || raw.includes(m))
  return modes.length ? modes : [DEFAULT_PUBLISH_MODE]
}

export function canSubmitPublish(account, mode, root = ROOT) {
  return (mode === 'publish' || mode === 'schedule') && account?.publishMode === mode &&
    publishModesOf(account.platform, root).includes(mode)
}

export function platformTemplates(root = ROOT) {
  const j = readJson(join(root, 'config/platforms.json'))
  const list = Array.isArray(j?.platforms) ? j.platforms : []
  if (!list.length) throw new Error('config/platforms.json 里没有平台模板')
  return list
}

export function writeAccounts(root, list) {
  const abs = join(root, 'config/accounts.json')
  
  writeFileSync(`${abs}.tmp`, `${JSON.stringify(list, null, 2)}\n`)
  renameSync(`${abs}.tmp`, abs)
}


function cleanNickname(raw) {
  const n = String(raw ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!n) throw new Error('昵称要填：这是这一行显示的名字，也是账号 id 的一部分')
  if (n.length > 24) throw new Error('昵称最长 24 字')
  return n
}


export function encodeNicknameSignal(value) {
  return `nickname:${cleanNickname(value)}`
}
export function decodeNicknameSignal(signal) {
  const s = String(signal || '')
  if (!s.startsWith('nickname:')) return null
  return s.slice('nickname:'.length).trim() || null
}

function uniqueId(want, list) {
  const taken = new Set(list.map((a) => a.id))
  if (!taken.has(want)) return want
  const base = want.replace(/-\d+$/, '')
  for (let i = 2; ; i += 1) {
    const next = `${base}-${i}`
    if (!taken.has(next)) return next
  }
}

function uniqueKey(want, list) {
  const taken = new Set(list.map((a) => a.key))
  if (!taken.has(want)) return want
  const base = want.replace(/-\d+$/, '')
  for (let i = 2; ; i += 1) {
    const next = `${base}-${i}`
    if (!taken.has(next)) return next
  }
}


export function planAccount({ templates, list, platform, nickname: raw, group = DEFAULT_GROUP_ID }) {
  const tpl = templates.find((t) => t.platform === platform)
  if (!tpl) throw new Error(`「${platform}」的账号配置未就绪，暂时无法添加`)
  const nickname = cleanNickname(raw)
  const rivals = list.filter((a) => a.platform === platform)
  const first = rivals.length === 0

  const entry = {
    id: uniqueId(first ? platform : `${platform}-${nickname.replace(UNSAFE_IN_ID, '')}`, list),
    platform,
    key: uniqueKey(first ? tpl.key : `${tpl.key}-${rivals.length + 1}`, list),
    group: group || DEFAULT_GROUP_ID,
    script: tpl.script,
    backend: tpl.backend,
  }
  if (tpl.quickLogin) entry.quickLogin = tpl.quickLogin
  entry.nickname = nickname
  if (tpl.note) entry.note = tpl.note
  return entry
}

export function addAccount({ platform, nickname, group = DEFAULT_GROUP_ID }, root = ROOT, accountsRoot = root) {
  const list = readAccounts(accountsRoot)
  const entry = planAccount({ templates: platformTemplates(root), list, platform, nickname, group })
  writeAccounts(accountsRoot, [...list, entry])
  return entry
}


export function renameAccount({ id, nickname: raw }, root = ROOT) {
  const list = readAccounts(root)
  const at = list.findIndex((a) => a.id === id)
  if (at < 0) throw new Error(`未知账号「${id}」`)
  const nickname = cleanNickname(raw)
  list[at] = { ...list[at], nickname }
  writeAccounts(root, list)
  return list[at]
}


export function setAccountGroup({ id, group }, root = ROOT) {
  const list = readAccounts(root)
  const at = list.findIndex((a) => a.id === id)
  if (at < 0) throw new Error(`未知账号「${id}」`)
  const to = String(group || '').trim() || DEFAULT_GROUP_ID
  list[at] = { ...list[at], group: to }
  writeAccounts(root, list)
  return list[at]
}


export function setAccountPublishMode({ id, mode }, root = ROOT) {
  const list = readAccounts(root)
  const at = list.findIndex((a) => a.id === id)
  if (at < 0) throw new Error(`未知账号「${id}」`)
  const want = String(mode || '').trim() || DEFAULT_PUBLISH_MODE
  if (!PUBLISH_MODES.includes(want)) throw new Error('发布方式不对：只能存草稿、直接发布或定时发布')
  const allowed = publishModesOf(list[at].platform, root)
  if (!allowed.includes(want)) throw new Error(`「${list[at].platform}」暂不支持「${PUBLISH_MODE_LABEL[want]}」，只能存草稿`)
  list[at] = { ...list[at], publishMode: want }
  writeAccounts(root, list)
  return list[at]
}


export function moveGroupAccounts({ from, to = DEFAULT_GROUP_ID }, root = ROOT) {
  const list = readAccounts(root)
  let moved = 0
  const next = list.map((a) => {
    if ((a.group || DEFAULT_GROUP_ID) !== from) return a
    moved += 1
    return { ...a, group: to }
  })
  if (moved) writeAccounts(root, next)
  return moved
}


export function accountCatalog(root = ROOT, accountsRoot = root) {
  const list = existsSync(join(accountsRoot, 'config/accounts.json')) ? readAccounts(accountsRoot) : []
  return platformTemplates(root).map((t) => ({
    platform: t.platform,
    quickLogin: t.quickLogin || '',
    hasScript: existsSync(join(root, t.script || '')),
    publishModes: publishModesOf(t.platform, root),
    accounts: list.filter((a) => a.platform === t.platform).length,
  }))
}
