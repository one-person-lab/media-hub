import { egoResult, humanize, labelOf } from './error-catalog.mjs'

export function loginJobResult(job) {
  const result = job.result || egoResult(job.tail)
  if (job.exitCode !== 0 && result.ok) {
    return humanize({ ok: false, error: '授权中断，请重新扫码', code: 'script_crashed' })
  }
  const failure = humanize(result)
  return failure.code === 'browser_login_access_denied'
    ? { ...failure, error: labelOf(failure.code) }
    : failure
}

export function loginQrIsCurrent(job, startedAt, mtimeMs, now = Date.now()) {
  return !!job && ['login', 'login-new'].includes(job.task) && job.finishedAt === null
    && job.startedAt === startedAt && (job.uniqueQrFile || mtimeMs >= startedAt) && now - mtimeMs <= 90_000
}
