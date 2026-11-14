#!/usr/bin/env node
/**
 * 账号分组的读写：config/account-groups.json 是分组的唯一事实源。
 *
 * 为什么单独存一张表，而不是把组名直接写在每个账号上：
 *   组名要能改名不散弹（写在号上，改名得挨个重写），也要能先建组再往里放号
 *   （写在号上，一个空位都留不住）。号上只留 group = 组 id。
 *   代价是两份文件要对得上，所以删组时先把组里的号挪回默认分组，
 *   绝不留一个账号指向已经不存在的组。
 *
 * 分组是「以什么为单位干活」的答案：创作台存草稿与发布都按组交排，
 * 不再一个账号一个账号点。默认分组删不掉——它是所有老添加和没归组的号的落脚点。
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_GROUP_ID, moveGroupAccounts, readAccounts } from './accounts-core.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()

const FILE = 'config/account-groups.json'

/** 默认分组：没归组的号都算它，改名可以、删不行 */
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
  // tmp + rename：半截 JSON 会被 gen:data 读成「没有分组」，左栏整列分组当场消失
  writeFileSync(`${abs}.tmp`, `${JSON.stringify(list, null, 2)}\n`)
  renameSync(`${abs}.tmp`, abs)
}

/** 组名：必填、不许带换行、最长 24 字、不许和已有的组重名。
 *  重名会让「推母婴组」这种读数在两个组之间说不清到底推了哪一批。 */
function cleanGroupName(raw, taken) {
  const n = String(raw ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!n) throw new Error('分组名不能空着')
  if (n.length > 24) throw new Error('分组名最长 24 字')
  if (taken.includes(n)) throw new Error(`已经有叫「${n}」的分组了`)
  return n
}

/** 读分组表：文件不在 = 还没建过组，回默认分组一条，界面照样有左栏。
 *  表里缺默认那条（手删过）也补回来——默认分组删不掉，这条规矩不靠人守。 */
export function readGroups(root = ROOT) {
  const j = readJson(join(root, FILE))
  const list = (Array.isArray(j) ? j : [])
    .filter((g) => g && g.id)
    .map((g) => ({ id: String(g.id), name: String(g.name || g.id) }))
  if (!list.some((g) => g.id === DEFAULT_GROUP_ID)) return [DEFAULT_GROUP, ...list]
  return list
}

export function groupOf(list, id) {
  return list.find((g) => g.id === id) || null
}

/** 一个组里挂了几个账号：界面拿它决定「这个组能不能删」和左栏那串数 */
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
  const list = readGroups(root)
  const name = cleanGroupName(raw, list.map((g) => g.name))
  const entry = { id: uniqueGroupId(list), name }
  writeGroups(root, [...list, entry])
  return entry
}

/** 改名只动 name：id 是每个账号上那个 group 字段引用的键，动了就整组失联 */
export function renameGroup({ id, name: raw }, root = ROOT) {
  const list = readGroups(root)
  const at = list.findIndex((g) => g.id === id)
  if (at < 0) throw new Error(`未知分组「${id}」`)
  const name = cleanGroupName(raw, list.filter((g) => g.id !== id).map((g) => g.name))
  list[at] = { ...list[at], name }
  writeGroups(root, list)
  return list[at]
}

/** 删组：组里的号先挪回默认分组，再把这一条从表里去掉。默认分组本身不许删。 */
export function deleteGroup({ id }, root = ROOT) {
  if (id === DEFAULT_GROUP_ID) throw new Error('默认分组不能删除：未分组的账号都归在它下面')
  const list = readGroups(root)
  const at = list.findIndex((g) => g.id === id)
  if (at < 0) throw new Error(`未知分组「${id}」`)
  const moved = moveGroupAccounts({ from: id, to: DEFAULT_GROUP_ID }, root)
  writeGroups(root, list.filter((g) => g.id !== id))
  return { id, moved }
}
