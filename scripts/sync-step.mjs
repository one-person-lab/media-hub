import { readFileSync, writeFileSync, renameSync } from 'node:fs'



const STOP_FILE = '/tmp/media-hub-sync-stop'
export const PROGRESS_FILE = '/tmp/media-hub-run-progress.json'
const progressFile = () => process.env.MEDIA_HUB_PROGRESS_FILE || PROGRESS_FILE


const taskKey = () => process.env.EGO_TASK || process.env.MEDIA_HUB_TASK || ''


const readProg = () => {
  try {
    const p = JSON.parse(readFileSync(progressFile(), 'utf8'))
    return p && p.task === taskKey() ? p : null
  } catch {
    return null
  }
}

const emptyProg = () => ({ task: taskKey(), platforms: [], steps: {}, current: null, updatedAt: 0 })


function writeProg(p) {
  if (!taskKey()) return
  p.updatedAt = Date.now()
  const target = progressFile()
  const tmp = `${target}.${process.pid}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(p))
    renameSync(tmp, target)
  } catch {  }
}

const upsert = (p, platform) => {
  if (platform && !p.platforms.includes(platform)) p.platforms.push(platform)
  return p
}


export function plan(platforms) {
  const p = emptyProg()
  p.platforms = [...platforms]
  writeProg(p)
}


export function progress(platform, phase, done, total, note = '', counts = null) {
  const p = upsert(readProg() || emptyProg(), platform)
  p.current = { platform: platform || null, phase, ...(Number.isFinite(done) ? { done } : {}), ...(Number.isFinite(total) ? { total } : {}), note: String(note || '').slice(0, 60) }
  if (counts) p.counts = { ...(p.counts || {}), ...counts }
  writeProg(p)
}


export function step(platform, state, extra = {}) {
  process.stdout.write(`[sync:step] ${JSON.stringify({ task: taskKey(), platform, state, ...extra })}\n`)
  const p = upsert(readProg() || emptyProg(), platform)
  const count = Number.isFinite(Number(extra.count)) && extra.count != null ? Number(extra.count) : undefined
  p.steps[platform] = {
    state: state === 'skip' ? 'skip' : state === 'error' ? 'error' : 'ok',
    note: String(extra.note || '').slice(0, 160),
    ...(count == null ? {} : { count }),
  }
  if (p.current && p.current.platform === platform) p.current = null
  writeProg(p)
}

const readStopSignal = () => {
  try {
    return readFileSync(STOP_FILE, 'utf8').trim()
  } catch {
    return ''
  }
}


export function stopRequested() {
  const key = taskKey()
  return !!key && readStopSignal() === key
}


const onlyAt = process.argv.indexOf('--only')
const ONLY = onlyAt < 0 ? null : new Set(String(process.argv[onlyAt + 1] || '').split(',').map((s) => s.trim()).filter(Boolean))
export const wanted = (platform) => !ONLY || ONLY.has(platform)


export function skipUnlessWanted(platform) {
  if (wanted(platform)) return false
  step(platform, 'skip', { note: '本轮只重采失败平台' })
  return true
}


export const SEARCH_FILE = '/tmp/media-hub-viral-search.json'
export const BENCH_SEARCH_FILE = '/tmp/media-hub-benchmark-search.json'

export function writeSearchJson(obj, file = SEARCH_FILE) {
  const tmp = `${file}.${process.pid}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(obj))
    renameSync(tmp, file)
  } catch {  }
}

export function readSearchJson(file = SEARCH_FILE) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
