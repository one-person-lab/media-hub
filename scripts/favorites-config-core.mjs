#!/usr/bin/env node

import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
export const FAVORITES_CONFIG_REL = 'config/favorites.json'


export const SUPPORTED_PLATFORMS = ['xiaohongshu', 'douyin']


const EDITABLE = ['albums', 'platforms']

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}


export function readFavoritesConfig(root = ROOT) {
  const j = readJson(join(root, FAVORITES_CONFIG_REL))
  if (!j || typeof j !== 'object') return null
  return j
}


export function cleanAlbums(raw) {
  const list = Array.isArray(raw) ? raw : []
  const out = []
  for (const a of list) {
    const t = String(a ?? '').trim()
    if (!t) continue
    if (!out.includes(t)) out.push(t)
    if (out.length > 20) throw new Error('专辑最多 20 个，翻得过来才搬得过来')
  }
  if (!out.length) throw new Error('专辑至少要留一个：没有名单，无法确定从哪个收藏夹取材')
  return out
}


export function cleanPlatforms(raw) {
  const list = Array.isArray(raw) ? raw : []
  const out = list.map((p) => String(p ?? '').trim()).filter((p) => SUPPORTED_PLATFORMS.includes(p))
  const bad = list.map((p) => String(p ?? '').trim()).filter((p) => p && !SUPPORTED_PLATFORMS.includes(p))
  if (bad.length) throw new Error(`还不支持搬运：${[...new Set(bad)].join('、')}（这个平台还没接入收藏夹搬运）`)
  if (!out.length) throw new Error('采集平台至少要留一个')
  return [...new Set(out)]
}


export function planFavoritesConfig(patch, root = ROOT) {
  const cur = readFavoritesConfig(root)
  if (!cur) throw new Error(`${FAVORITES_CONFIG_REL} 读不到，先确认文件在`)
  const next = { ...cur }
  if (patch.albums !== undefined) next.albums = cleanAlbums(patch.albums)
  if (patch.platforms !== undefined) next.platforms = cleanPlatforms(patch.platforms)
  return Object.fromEntries(EDITABLE.map((k) => [k, next[k]]))
}


export function writeFavoritesConfig(patch, root = ROOT) {
  const next = planFavoritesConfig(patch, root)
  const cur = readFavoritesConfig(root)
  const abs = join(root, FAVORITES_CONFIG_REL)
  
  writeFileSync(`${abs}.tmp`, `${JSON.stringify({ ...cur, ...next }, null, 2)}\n`)
  renameSync(`${abs}.tmp`, abs)
  return next
}
