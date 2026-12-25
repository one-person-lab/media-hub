#!/usr/bin/env node

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
export const VIRAL_CONFIG_REL = 'config/viral.json'


export const SUPPORTED_PLATFORMS = ['xiaohongshu', 'douyin']


const EDITABLE = ['keywords', 'platforms', 'minLikes', 'minComments', 'withinDays', 'dailyLimitPerPlatform', 'skipFaces']

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}


export function readViralConfig(root = ROOT) {
  const j = readJson(join(root, VIRAL_CONFIG_REL))
  if (!j || typeof j !== 'object') return null
  return j
}

function intOf(raw, { min, label }) {
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min) throw new Error(`${label} 得是 ≥ ${min} 的整数`)
  return n
}


function cleanKeywords(raw) {
  const list = Array.isArray(raw) ? raw : []
  const out = []
  for (const k of list) {
    const t = String(k ?? '').trim()
    if (!t) continue
    if (!out.includes(t)) out.push(t)
    if (out.length > 30) throw new Error('关键词最多 30 个，采得过来才拆得过来')
  }
  if (!out.length) throw new Error('关键词至少要留一个：没有定位词，无法确定搜索内容')
  return out
}


function cleanPlatforms(raw) {
  const list = Array.isArray(raw) ? raw : []
  const out = list.map((p) => String(p ?? '').trim()).filter((p) => SUPPORTED_PLATFORMS.includes(p))
  const bad = list.map((p) => String(p ?? '').trim()).filter((p) => p && !SUPPORTED_PLATFORMS.includes(p))
  if (bad.length) throw new Error(`还不支持采集：${[...new Set(bad)].join('、')}（这个平台还没接入采集）`)
  if (!out.length) throw new Error('搜索平台至少要留一个')
  return [...new Set(out)]
}


export function planViralConfig(patch, root = ROOT) {
  const cur = readViralConfig(root)
  if (!cur) throw new Error(`${VIRAL_CONFIG_REL} 读不到，先确认文件在`)
  const next = { ...cur }
  if (patch.keywords !== undefined) next.keywords = cleanKeywords(patch.keywords)
  if (patch.platforms !== undefined) next.platforms = cleanPlatforms(patch.platforms)
  if (patch.minLikes !== undefined) next.minLikes = intOf(patch.minLikes, { min: 0, label: '点赞门槛' })
  if (patch.minComments !== undefined) next.minComments = intOf(patch.minComments, { min: 0, label: '评论门槛' })
  if (patch.withinDays !== undefined) next.withinDays = intOf(patch.withinDays, { min: 1, label: '时间窗（天）' })
  if (patch.dailyLimitPerPlatform !== undefined) next.dailyLimitPerPlatform = intOf(patch.dailyLimitPerPlatform, { min: 1, label: '每平台条数' })
  
  if (patch.skipFaces !== undefined) next.skipFaces = !(patch.skipFaces === false || patch.skipFaces === 'false' || patch.skipFaces === 0)
  
  return Object.fromEntries(EDITABLE.map((k) => [k, next[k]]))
}

function writeViralConfigFile(root, cfg) {
  const abs = join(root, VIRAL_CONFIG_REL)
  
  writeFileSync(`${abs}.tmp`, `${JSON.stringify(cfg, null, 2)}\n`)
  renameSync(`${abs}.tmp`, abs)
}


export function writeViralConfig(patch, root = ROOT) {
  const next = planViralConfig(patch, root)
  const cur = readViralConfig(root)
  writeViralConfigFile(root, { ...cur, ...next })
  return next
}
