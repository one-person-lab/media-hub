import { egoResult, humanize } from './error-catalog.mjs'

export function loginJobResult(job) {
  const result = job.result || egoResult(job.tail)
  if (job.exitCode !== 0 && result.ok) {
    return humanize({ ok: false, error: '授权中断，请重新扫码', code: 'script_crashed' })
  }
  return humanize(result)
}

export function loginQrIsCurrent(job, startedAt, mtimeMs, now = Date.now()) {
  return !!job && ['login', 'login-new'].includes(job.task) && job.finishedAt === null
    && job.startedAt === startedAt && mtimeMs >= startedAt && now - mtimeMs <= 90_000
}
