#!/usr/bin/env node

import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_GROUP_ID, moveGroupAccounts, readAccounts } from './accounts-core.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()

const FILE = 'config/account-groups.json'


export const DEFAULT_GROUP = { id: DEFAULT_GROUP_ID, name: '默认分组' }

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

function writeGroups(root, list) {
  const abs = join(root, FILE)
  
  writeFileSync(`${abs}.tmp`, `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 })
  renameSync(`${abs}.tmp`, abs)
}


function cleanGroupName(raw, taken) {
  const n = String(raw ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!n) throw new Error('分组名不能为空')
  if (n.length > 24) throw new Error('分组名最长 24 字')
  if (taken.includes(n)) throw new Error(`已经有叫「${n}」的分组了`)
  return n
}


function readAllGroups(root) {
  const j = readJson(join(root, FILE))
  const list = (Array.isArray(j) ? j : Array.isArray(j?.groups) ? j.groups : [])
    .filter((g) => g && g.id)
    .map((g) => ({ ...g, id: String(g.id), name: String(g.name || g.id) }))
  if (!list.some((g) => g.id === DEFAULT_GROUP_ID)) return [{ ...DEFAULT_GROUP }, ...list]
  return list
}

export function readGroups(root = ROOT) {
  return readAllGroups(root).filter((group) => !group.archivedAt)
}

export function groupOf(list, id) {
  return list.find((g) => g.id === id) || null
}


export function accountCountByGroup(root = ROOT) {
  const counts = {}
  for (const a of readAccounts(root)) {
    const g = a.group || DEFAULT_GROUP_ID
    counts[g] = (counts[g] || 0) + 1
  }
  return counts
}

function uniqueGroupId(list) {
  const taken = new Set(list.map((g) => g.id))
  for (let i = 1; ; i += 1) {
    const next = `g${i}`
    if (!taken.has(next)) return next
  }
}

export function addGroup({ name: raw }, root = ROOT) {
  const list = readAllGroups(root)
  const name = cleanGroupName(raw, list.filter((g) => !g.archivedAt).map((g) => g.name))
  const entry = { id: uniqueGroupId(list), name }
  writeGroups(root, [...list, entry])
  return entry
}


export function renameGroup({ id, name: raw }, root = ROOT) {
  const list = readAllGroups(root)
  const at = list.findIndex((g) => g.id === id && !g.archivedAt)
  if (at < 0) throw new Error(`未知分组「${id}」`)
  const name = cleanGroupName(raw, list.filter((g) => g.id !== id && !g.archivedAt).map((g) => g.name))
  list[at] = { ...list[at], name }
  writeGroups(root, list)
  return list[at]
}


export function updateGroupCreation(id, update, root = ROOT) {
  const list = readAllGroups(root)
  const group = list.find((g) => g.id === id && !g.archivedAt)
  if (!group) throw new Error('分组已移除，请刷新后重试')
  group.creation = update(group.creation || {})
  writeGroups(root, list)
  return group.creation
}

export function deleteGroup({ id }, root = ROOT) {
  if (id === DEFAULT_GROUP_ID) throw new Error('默认分组不能删除：未分组的账号都归在它下面')
  const list = readAllGroups(root)
  const at = list.findIndex((g) => g.id === id && !g.archivedAt)
  if (at < 0) throw new Error(`未知分组「${id}」`)
  const moved = moveGroupAccounts({ from: id, to: DEFAULT_GROUP_ID }, root)
  list[at] = { ...list[at], archivedAt: new Date().toISOString() }
  writeGroups(root, list)
  return { id, moved }
}
