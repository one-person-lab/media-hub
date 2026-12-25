#!/usr/bin/env node

import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
export const BENCH_CONFIG_REL = 'config/benchmarks.json'


export const SUPPORTED_PLATFORMS = ['xiaohongshu', 'douyin']


const EDITABLE = ['keywords', 'platforms', 'minFollowers', 'maxInactiveDays', 'dailyLimitPerPlatform']

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}


export function readBenchConfig(root = ROOT) {
  const j = readJson(join(root, BENCH_CONFIG_REL))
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
  if (!out.length) throw new Error('关键词至少要留一个：没有定位词，无法确定对标账号')
  return out
}

function cleanPlatforms(raw) {
  const list = Array.isArray(raw) ? raw : []
  const out = list.map((p) => String(p ?? '').trim()).filter((p) => SUPPORTED_PLATFORMS.includes(p))
  const bad = list.map((p) => String(p ?? '').trim()).filter((p) => p && !SUPPORTED_PLATFORMS.includes(p))
  if (bad.length) throw new Error(`还不支持找号：${[...new Set(bad)].join('、')}（这个平台还没接入主页数据）`)
  if (!out.length) throw new Error('平台至少要留一个')
  return [...new Set(out)]
}


export function planBenchConfig(patch, root = ROOT) {
  const cur = readBenchConfig(root)
  if (!cur) throw new Error('采集条件读取失败，请稍后重试')
  const next = { ...cur }
  if (patch.keywords !== undefined) next.keywords = cleanKeywords(patch.keywords)
  if (patch.platforms !== undefined) next.platforms = cleanPlatforms(patch.platforms)
  if (patch.minFollowers !== undefined) next.minFollowers = intOf(patch.minFollowers, { min: 0, label: '粉丝下限' })
  if (patch.maxInactiveDays !== undefined) next.maxInactiveDays = intOf(patch.maxInactiveDays, { min: 1, label: '停更上限（天）' })
  if (patch.dailyLimitPerPlatform !== undefined) next.dailyLimitPerPlatform = intOf(patch.dailyLimitPerPlatform, { min: 1, label: '每平台每天采集条数' })
  return Object.fromEntries(EDITABLE.map((k) => [k, next[k]]))
}


export function writeBenchConfig(patch, root = ROOT) {
  const next = planBenchConfig(patch, root)
  const cur = readBenchConfig(root)
  const abs = join(root, BENCH_CONFIG_REL)
  
  writeFileSync(`${abs}.tmp`, `${JSON.stringify({ ...cur, ...next }, null, 2)}\n`)
  renameSync(`${abs}.tmp`, abs)
  return next
}
