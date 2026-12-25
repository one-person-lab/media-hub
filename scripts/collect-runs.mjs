
import { readFileSync, writeFileSync, readdirSync, existsSync, renameSync, mkdirSync, statSync } from 'node:fs'
import { join, basename } from 'node:path'
import { localDay } from './day-core.mjs'
import { stepHint } from './error-catalog.mjs'

export const RUNS_REL = 'metrics/collect-runs.json'

const MAX_RUNS = 200

const COLLECTION_TASKS = ['collect', 'viral', 'favorites', 'benchmark', 'publish-check']
export const isCollectionTask = (t) => COLLECTION_TASKS.includes(t)

function readJson(p, fallback) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return fallback
  }
}

const PLATFORM_BY_LABEL = { 小红书: 'xiaohongshu', 抖音: 'douyin' }

const dayOf = (ms) => localDay(ms)


function accountRows(root) {
  try {
    const list = JSON.parse(readFileSync(join(root, 'config/accounts.json'), 'utf8'))
    return (Array.isArray(list) ? list : []).map((a) => ({
      ...a,
      id: a.id || a.platform,
      key: a.key || a.id || a.platform,
    })).filter((a) => a.key)
  } catch {
    return null
  }
}

function targetKeys(root, task, arg) {
  if (task !== 'collect' && task !== 'publish-check') return null
  const rows = accountRows(root)
  if (!rows?.length) return null
  const tokens = String(arg || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!tokens.length) return rows.map((a) => a.key)
  const hit = rows.filter((a) => tokens.includes(a.key) || tokens.includes(a.id))
  return (hit.length ? hit : rows).map((a) => a.key)
}


function cardsByPlatform(dir, day, field, sinceMs = 0) {
  const out = {}
  if (!existsSync(dir)) return out
  for (const top of readdirSync(dir, { withFileTypes: true })) {
    const sub = top.isDirectory() ? join(dir, top.name) : ''
    const files = top.isDirectory()
      ? readdirSync(sub).filter((f) => f.endsWith('.md') && f !== 'README.md')
      : [top.name]
    for (const f of files) {
      const abs = join(sub || dir, f)
      let md = ''
      try {
        md = readFileSync(abs, 'utf8')
      } catch {
        continue
      }
      const dayMatch = md.match(new RegExp(`^${field}:\\s*"?(\\d{4}-\\d{2}-\\d{2})`, 'm'))
      if (!dayMatch || dayMatch[1] !== day) continue
      try {
        if (statSync(abs).mtimeMs < sinceMs) continue
      } catch { continue }
      const plat = (md.match(/^platform:\s*"?([a-z-]+)/m) || [])[1]
        || PLATFORM_BY_LABEL[(sub ? basename(sub) : '')] || 'unknown'
      out[plat] = (out[plat] || 0) + 1
    }
  }
  return out
}


function snapshotPlatforms(root, day, task, sinceMs = 0, wantedKeys = null) {
  const doc = readJson(join(root, 'metrics/raw', `${day}.json`), null)
  const plats = doc?.platforms || {}
  const errors = doc?.errors || {}
  const landedAt = Date.parse(task === 'collect' ? (doc?.collectedAt || '') : (doc?.publishedListAt || '')) || 0
  const fresh = landedAt >= sinceMs
  const out = {}
  const keys = wantedKeys || (task === 'collect'
    ? ['xiaohongshu', 'douyin']
    : Object.keys(plats).length
      ? Object.keys(plats)
      : ['xiaohongshu', 'douyin', 'mp', 'kuaishou', 'sph'])
  for (const k of keys) {
    const p = plats[k] || {}
    const note = errors[k] ? String(errors[k]).slice(0, 160) : ''
    if (task === 'collect') {
      const got = fresh && (Object.keys(p.metrics || {}).length > 0 || (p.daily || []).length > 0 || p.followers != null)
      out[k] = { state: got ? 'ok' : 'error', count: (p.daily || []).length, note }
    } else {
      const list = p.publishedList
      const got = fresh && Array.isArray(list)
      out[k] = { state: got ? 'ok' : 'error', count: got ? list.length : 0, note }
    }
  }
  return out
}


const countToPlatforms = (counts) =>
  Object.fromEntries(Object.entries(counts).map(([k, count]) => [k, { state: 'ok', count, note: '' }]))


function benchmarksSince(root, sinceMs) {
  const dir = join(root, 'content/Resources/对标账号')
  const out = {}
  if (!existsSync(dir)) return out
  for (const plat of readdirSync(dir)) {
    const sub = join(dir, plat)
    if (!statSync(sub).isDirectory()) continue
    const files = readdirSync(sub).filter((f) => f.endsWith('.md') && statSync(join(sub, f)).mtimeMs >= sinceMs)
    if (files.length) out[PLATFORM_BY_LABEL[plat] || plat] = files.length
  }
  return out
}


export function buildRun({ root, task, startedAt, finishedAt, exitCode, stopped, steps = {}, tail = '', arg = '' }) {
  const day = dayOf(finishedAt)
  let platforms = {}
  if (task === 'collect' || task === 'publish-check') platforms = snapshotPlatforms(root, day, task, startedAt, targetKeys(root, task, arg))
  else if (task === 'viral') platforms = countToPlatforms(cardsByPlatform(join(root, 'content/Inbox/爆款采集'), day, 'capturedAt', startedAt))
  else if (task === 'favorites') platforms = countToPlatforms(cardsByPlatform(join(root, 'content/Inbox/采集笔记/收藏'), day, 'collected', startedAt))
  else if (task === 'benchmark') platforms = countToPlatforms(benchmarksSince(root, startedAt))

  
  
  for (const [k, s] of Object.entries(steps)) {
    
    if (s.state === 'skip') { delete platforms[k]; continue }
    const prev = platforms[k]
    if (s.state === 'error') {
      if (prev && prev.state === 'ok') {
        if (s.note && !prev.note) prev.note = s.note
      } else platforms[k] = { state: 'error', count: prev?.count ?? 0, note: s.note || prev?.note || '' }
    } else if (!prev) platforms[k] = { state: 'ok', count: 0, note: s.note || '' }
    else if (s.note && !prev.note) prev.note = s.note
  }
  const counts = Object.fromEntries(Object.entries(platforms).map(([k, v]) => [k, v.count]))
  const failed = Object.entries(platforms).filter(([, v]) => v.state === 'error').map(([k]) => k)
  const gotAny = Object.values(platforms).some((v) => v.state === 'ok')
  return {
    task,
    day,
    startedAt,
    finishedAt,
    exitCode,
    stopped: !!stopped,
    ok: exitCode === 0 && !stopped,
    
    
    partial: exitCode === 2 || (!stopped && exitCode !== 0 && gotAny && failed.length > 0),
    failedPlatforms: failed,
    platforms,
    counts,
    
    
    tail: String(tail).split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('[sync:step]')).slice(-3).join(' ').slice(0, 300),
  }
}


export function lastArtifactDay(root, task) {
  if (task === 'collect' || task === 'publish-check') {
    const dir = join(root, 'metrics/raw')
    if (!existsSync(dir)) return null
    const days = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort().reverse()
    for (const day of days) {
      const got = Object.values(snapshotPlatforms(root, day, task)).some((v) => v.state === 'ok')
      if (got) return day
    }
    return null
  }
  if (task === 'viral' || task === 'favorites') {
    const dir = join(root, task === 'viral' ? 'content/Inbox/爆款采集' : 'content/Inbox/采集笔记/收藏')
    const field = task === 'viral' ? 'capturedAt' : 'collected'
    if (!existsSync(dir)) return null
    let max = ''
    for (const top of readdirSync(dir, { withFileTypes: true })) {
      const sub = top.isDirectory() ? join(dir, top.name) : ''
      const files = top.isDirectory() ? readdirSync(sub).filter((f) => f.endsWith('.md')) : [top.name]
      for (const f of files) {
        const md = (() => { try { return readFileSync(sub ? join(sub, f) : join(dir, f), 'utf8') } catch { return '' } })()
        const d = (md.match(new RegExp(`^${field}:\\s*"?(\\d{4}-\\d{2}-\\d{2})`, 'm')) || [])[1]
        if (d && d > max) max = d
      }
    }
    return max || null
  }
  if (task === 'benchmark') {
    const dir = join(root, 'content/Resources/对标账号')
    if (!existsSync(dir)) return null
    let max = 0
    for (const plat of readdirSync(dir)) {
      const sub = join(dir, plat)
      if (!statSync(sub).isDirectory()) continue
      for (const f of readdirSync(sub).filter((x) => x.endsWith('.md'))) max = Math.max(max, statSync(join(sub, f)).mtimeMs)
    }
    return max ? dayOf(max) : null
  }
  return null
}

export function readRuns(root) {
  const arr = readJson(join(root, RUNS_REL), [])
  return Array.isArray(arr) ? arr : []
}


export function humanizeRun(rec) {
  const platforms = {}
  for (const [k, s] of Object.entries(rec.platforms || {})) {
    if (s.code !== undefined || !s.note) { platforms[k] = s; continue }
    const hint = stepHint(s.note, rec.task)
    platforms[k] = { ...s, note: hint.note, code: hint.code, action: hint.action }
  }
  return { ...rec, platforms }
}


export function appendRun(root, rec) {
  const all = [...readRuns(root), rec].slice(-MAX_RUNS)
  const dir = join(root, 'metrics')
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, '.collect-runs.tmp')
  writeFileSync(tmp, JSON.stringify(all, null, 1) + '\n')
  renameSync(tmp, join(root, RUNS_REL))
  return all
}
