

const jobs = new Map()


export const STOPPED_TEXT = '人在界面上按了停止'

export const isUserStop = (e) => e?.name === 'AbortError' || e?.code === 'ABORT_ERR'


export function holdJob(id, { label, key = '', startedAt = Date.now(), limitMs = 0, stop }) {
  const entry = { id, key, label, startedAt, limitMs, stop }
  jobs.set(id, entry)
  return () => {
    if (jobs.get(id) === entry) jobs.delete(id)
  }
}


export function runningJobs(now = Date.now()) {
  return [...jobs.values()].map((j) => ({
    id: j.id, key: j.key, label: j.label, startedAt: j.startedAt, limitMs: j.limitMs,
    elapsed: Math.max(0, now - j.startedAt), stopping: !!j.reason,
  }))
}


export function stopJob(id, reason = STOPPED_TEXT) {
  const job = jobs.get(id)
  if (!job) return { ok: false, error: '现在没有进行中的任务' }
  try {
    job.stop(reason)
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
  job.reason = reason
  return { ok: true, id: job.id, label: job.label }
}

export const __test = { clear: () => jobs.clear() }
