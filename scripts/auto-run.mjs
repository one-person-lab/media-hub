
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { localDay } from './day-core.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))


export const dayKey = (ms) => localDay(ms)

const hash = (s) => {
  let h = 0
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return h
}


export function fireAtMs(job, day) {
  const [h, m] = String(job.at).split(':').map(Number)
  const jitterMin = Number(job.jitterMin ?? 20)
  const jitter = hash(`${day}|${job.name}`) % Math.max(1, jitterMin)
  return new Date(`${day}T00:00:00`).getTime() + (h * 60 + m) * 60_000 + jitter * 60_000
}


const DONE = new Set(['ok', 'failed', 'skipped', 'stopped'])

const RUNNING_STALE = 3 * 60 * 60_000


export function dueJobs({ jobs = [], now, state = {}, day }) {
  const out = []
  for (const job of jobs) {
    const at = fireAtMs(job, day)
    if (now < at) continue
    const rec = state[job.name]?.[day]
    if (rec && DONE.has(rec.outcome)) continue
    if (rec?.outcome === 'running' && now - (rec.startedAt ?? 0) < RUNNING_STALE) continue
    const grace = Number(job.graceMin ?? 90) * 60_000
    if (rec?.outcome === 'busy' && now - at > grace) {
      out.push({ job, at, giveUp: true })
      continue
    }
    out.push({ job, at })
  }
  
  return out.sort((a, b) => a.at - b.at)
}


export const isBusy = (r) => !!r?.busy

const OUTCOME_CN = {
  ok: '已完成',
  busy: '浏览器被占用，下一轮再试',
  failed: '未完成',
  stopped: '已停止',
  skipped: '今天跳过',
}


export function pickReason(text) {
  for (const raw of String(text || '').split('\n').reverse()) {
    const kv = raw.trim().match(/^"[^"]*"\s*:\s*(.+)$/)
    const s = (kv ? kv[1] : raw.trim()).replace(/^["']+|["',]+$/g, '').trim()
    if (s.length < 6 || /^[{}[\],\s]+$/.test(s)) continue
    if (/exited with code|nodejs process|ego-browser:notice/i.test(s)) continue
    
    if (/^[\w.@/-]+$/.test(s)) continue
    if (!kv && !/[：:（(]/.test(s)) continue
    return s.slice(0, 200)
  }
  return ''
}


export function failNoteOf(r) {
  const errPick = pickReason(r?.error)
  if (errPick) return errPick
  const direct = String(r?.error || '').trim().split('\n')[0].trim()
  if (direct && direct.length >= 2 && !/exited with code|ego-browser:notice/i.test(direct) && !/^[{}[\],\s]+$/.test(direct)) {
    return direct.slice(0, 200)
  }
  const tailPick = pickReason(r?.tail)
  if (tailPick) return tailPick
  if (r?.signal) return '运行超时或被系统终止'
  return `中途退出（退出码 ${r?.exitCode ?? '未知'}）`
}


function failDetailOf(r) {
  const raw = String(r?.tail || r?.error || '').trim()
  return raw ? raw.slice(-300) : ''
}


const POLL_MS = 15_000
const MAX_WAIT_MS = 90 * 60_000

const DEFAULT_COOLDOWN_MIN = 12


export function agentFetch(root, fetchImpl = fetch, { token: fixedToken = '' } = {}) {
  return (url, init = {}) => {
    let token = fixedToken
    if (!token) {
      try {
        token = String(JSON.parse(readFileSync(join(root, 'metrics', 'server.json'), 'utf8')).token || '')
      } catch {  }
    }
    return fetchImpl(url, { ...init, headers: { ...init.headers, ...(token ? { 'x-workbench-token': token } : {}) } })
  }
}


export async function runScriptTask({ base, task, arg, fetchImpl = fetch, wait = sleep }) {
  let started
  try {
    const res = await fetchImpl(`${base}/__run-script`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(arg ? { task, arg } : { task }),
    })
    started = await res.json().catch(() => ({ ok: false, error: `任务接口返回 ${res.status}` }))
  } catch (e) {
    return { ok: false, error: `任务服务连接失败：${e?.message || e}` }
  }
  if (!started?.ok) return started
  for (;;) {
    await wait(POLL_MS)
    let job = null
    try {
      const res = await fetchImpl(`${base}/__run-script?startedAt=${started.startedAt}`)
      const body = await res.json().catch(() => ({}))
      job = body?.job || null
    } catch {
      
    }
    
    if (job && job.startedAt === started.startedAt && !job.running) {
      
      return {
        ok: job.exitCode === 0,
        exitCode: job.exitCode,
        signal: job.signal ?? null,
        error: job.error,
        tail: job.tail,
        stopped: job.stopped,
        finishedAt: Date.now(),
      }
    }
    if (Date.now() - started.startedAt > MAX_WAIT_MS) {
      return { ok: false, error: `本次运行超过 ${Math.round(MAX_WAIT_MS / 60000)} 分钟仍未结束，定时任务不再等待` }
    }
  }
}


export function startAutoRun({ root = process.cwd(), port, logger = console, run = null, extraJobs = null } = {}) {
  const cfgPath = join(root, 'config', 'auto-run.json')
  
  const liveJobs = () => {
    try {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
      return {
        jobs: (cfg.jobs || []).filter((j) => j?.name && j?.task && j?.at && j.enabled !== false),
        cooldownMin: Number.isFinite(Number(cfg.cooldownMin)) ? Number(cfg.cooldownMin) : DEFAULT_COOLDOWN_MIN,
      }
    } catch {
      return null
    }
  }
  let cooldownMin = DEFAULT_COOLDOWN_MIN
  const first = liveJobs()
  if (!first) return null 
  cooldownMin = first.cooldownMin
  const statePath = join(root, 'metrics', 'auto-run.json')
  const load = () => {
    try {
      return JSON.parse(readFileSync(statePath, 'utf8'))
    } catch {
      return {}
    }
  }
  const save = (s) => {
    mkdirSync(dirname(statePath), { recursive: true })
    const tmp = `${statePath}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(s, null, 1))
    renameSync(tmp, statePath)
  }
  const base = `http://127.0.0.1:${port}`
  
  
  const exec = run || (({ task, arg }) => runScriptTask({ base, task, arg, fetchImpl: agentFetch(root) }))

  let busy = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      const now = Date.now()
      const day = dayKey(now)
      const state = load()
      const cfgNow = liveJobs()
      if (!cfgNow) return
      cooldownMin = cfgNow.cooldownMin
      
      const live = [...cfgNow.jobs]
      if (extraJobs) {
        try {
          for (const j of extraJobs() || []) if (j?.name && j?.task && j?.at) live.push(j)
        } catch {  }
      }
      for (const { job, at, giveUp } of dueJobs({ jobs: live, now, state, day })) {
        if (giveUp) {
          state[job.name] = { ...state[job.name], [day]: { outcome: 'skipped', at, note: '到点时浏览器正被别的任务占着，今天先跳过' } }
          save(state)
          logger.info(`[auto-run] 「${job.name}」今天跳过（浏览器一直被占用），不再重试`)
          continue
        }
        
        const last = state._meta?.lastFinishedAt
        if (last && Date.now() - last < cooldownMin * 60_000) {
          logger.info(`[auto-run] 「${job.name}」等下一轮：距上一项结束还不满 ${cooldownMin} 分钟`)
          break
        }
        state[job.name] = { ...state[job.name], [day]: { outcome: 'running', at, startedAt: now, task: job.task, arg: job.arg || null } }
        save(state)
        logger.info(`[auto-run] 开始运行「${job.name}」(${job.task}${job.arg ? ` ${job.arg}` : ''})`)
        let r = {}
        try {
          r = (await exec(job)) || {}
        } catch (e) {
          r = { ok: false, error: String(e?.message || e).split('\n')[0] }
        }
        const outcome = isBusy(r) ? 'busy' : r.ok ? 'ok' : r.stopped ? 'stopped' : 'failed'
        if (outcome !== 'busy') state._meta = { lastFinishedAt: Date.now() }
        const note =
          outcome === 'ok'
            ? ''
            : outcome === 'stopped'
              ? '在界面上按了停止，今天不再自动运行'
              : failNoteOf(r)
        const detail = outcome === 'failed' ? failDetailOf(r) : ''
        state[job.name] = {
          ...state[job.name],
          [day]: {
            outcome,
            at,
            startedAt: now,
            finishedAt: Date.now(),
            task: job.task,
            arg: job.arg || null,
            exitCode: r.exitCode ?? null,
            ...(r.signal ? { signal: r.signal } : {}),
            ...(detail ? { detail } : {}),
            note,
          },
        }
        save(state)
        logger.info(`[auto-run] 「${job.name}」${OUTCOME_CN[outcome]}${outcome === 'ok' ? '' : ` · ${note}`}`)
      }
    } finally {
      busy = false
    }
  }

  
  const timer = setInterval(tick, 60_000)
  const ready = tick()
  logger.info(`[auto-run] 定时已启动：${first.jobs.map((j) => `${j.name} ${j.at}`).join('、')}`)
  return { timer, tick, ready, stop: () => clearInterval(timer) }
}


export const LOCK_REL = 'metrics/auto-run-lock.json'

export const LOCK_STALE = 3 * 60_000

export const LOCK_RETRY_MS = 90_000


export function schedulerLockDecision(cur, { pid, now = Date.now(), staleMs = LOCK_STALE, isAlive = null } = {}) {
  if (!cur || cur.pid === pid) return { owned: true }
  if (isAlive && !isAlive(cur.pid)) return { owned: true }
  if (now - (cur.beatAt || 0) >= staleMs) return { owned: true }
  return { owned: false, holder: cur }
}

const pidAlive = (p) => {
  try {
    process.kill(Number(p), 0)
    return true
  } catch {
    return false
  }
}


export function takeSchedulerLock({ root, port, pid = process.pid, now = Date.now(), isAlive = pidAlive } = {}) {
  const path = join(root, LOCK_REL)
  let cur = null
  try {
    cur = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    cur = null
  }
  const decision = schedulerLockDecision(cur, { pid, now, isAlive })
  if (!decision.owned) return decision
  const beat = () => {
    const body = JSON.stringify({ pid, port, beatAt: Date.now(), startedAt: cur?.pid === pid ? cur.startedAt : Date.now() }, null, 1)
    try {
      mkdirSync(dirname(path), { recursive: true })
      const tmp = `${path}.${pid}.tmp`
      writeFileSync(tmp, body)
      renameSync(tmp, path)
    } catch {  }
  }
  beat()
  let timer = null
  try {
    timer = setInterval(beat, 60_000)
    timer.unref?.()
  } catch {  }
  return {
    owned: true,
    
    release: ({ remove = true } = {}) => {
      if (timer) clearInterval(timer)
      if (!remove) return
      try {
        unlinkSync(path)
      } catch {  }
    },
  }
}


export function startScheduled({ root = process.cwd(), port, logger = console, run = null, extraJobs = null, retryMs = LOCK_RETRY_MS, pid = process.pid, isAlive = pidAlive } = {}) {
  let api = null
  let announced = false
  let retry = null
  let resolveReady
  const ready = new Promise((r) => { resolveReady = r })

  const attempt = () => {
    if (api) return true
    const lock = takeSchedulerLock({ root, port, pid, isAlive })
    if (!lock.owned) {
      if (!announced) {
        announced = true
        const h = lock.holder || {}
        logger.info(`[auto-run] 定时已在进程 ${h.pid}（端口 ${h.port}）运行；本进程待命，持锁进程退出后自动接管`)
      }
      return false
    }
    
    try {
      const cur = JSON.parse(readFileSync(join(root, LOCK_REL), 'utf8'))
      if (cur?.pid !== pid) {
        lock.release({ remove: false })
        return false
      }
    } catch {  }
    const started = startAutoRun({ root, port, logger, run, extraJobs })
    if (!started) {
      lock.release()
      return false
    }
    api = { ...started, stop: () => { started.stop(); lock.release() } }
    if (announced) logger.info('[auto-run] 已接管定时：原持锁进程已退出')
    resolveReady?.(started.ready)
    if (retry) {
      clearInterval(retry)
      retry = null
    }
    return true
  }

  attempt()
  if (!api && retryMs > 0) {
    retry = setInterval(attempt, retryMs)
    retry.unref?.()
  }
  return {
    get running() { return !!api },
    ready,
    attempt,
    tick: () => api?.tick(),
    stop: () => {
      if (retry) {
        clearInterval(retry)
        retry = null
      }
      api?.stop()
    },
  }
}
