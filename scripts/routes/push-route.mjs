import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { contentDataRoot, listAccounts } from '../collect-note-core.mjs'
import { holdJob } from '../run-jobs.mjs'
import { labelOf, loginEvidenceOf, requiresBrowserAction } from '../error-catalog.mjs'
import { ensurePotentialScores } from '../score-works.mjs'
import { staggerMs } from '../env/policy.mjs'
import { holdSlot, slotBusy, busyLabel as slotBusyLabel } from '../env/slot-lock.mjs'
import { GATES } from '../entitlement-core.mjs'
import { accountFor, checkAccount, checkedArticle, draftTarget, payloadDigest, publishError, publishFailure, publishPayload, sameAccount } from '../publish/safety.mjs'
import { localDraftScript, saveLocalDraft } from '../publish/local-draft.mjs'

export function accountScript(root, account) {
  return localDraftScript(root, accountFor(listAccounts(root), account), false)
}

export function envPublishScript() {
  return ''
}

export function pushDoneOf(result) {
  if (result?.savedToDraft === true) {
    const count = result?.draftCount || result?.drafts
    const detail = Number.isSafeInteger(count?.before) && count.before >= 0 && Number.isSafeInteger(count?.after)
      ? `草稿箱 ${count.before} → ${count.after}` : ''
    return { text: '已存草稿', detail }
  }
  if (result?.filled === true) {
    return { text: '已填入编辑页', detail: '请切到平台标签页核对并保存' }
  }
  return { text: labelOf('draft_save_unconfirmed'), detail: '' }
}

export function recordPushEvidence(root, account, s, { logger = { info() {} } } = {}) {
  if (s.state !== 'done' && !loginEvidenceOf(s.code)) return
  const p = join(root, 'metrics', 'login-state.json')
  const temp = join(root, 'metrics', `.${randomUUID()}.tmp`)
  try {
    const doc = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : { checkedAt: null, platforms: {} }
    if (!doc.platforms || typeof doc.platforms !== 'object' || Array.isArray(doc.platforms)) throw new Error('无法读取账号状态')
    const at = new Date().toISOString()
    const prev = doc.platforms[account] || {}
    doc.platforms[account] = s.state === 'done'
      ? { ...prev, state: 'ok', evidence: s.evidence || '已存草稿', error: '', code: '', label: '', action: '', checkedAt: at }
      : { ...prev, state: 'out', error: s.error, code: s.code, label: labelOf(s.code), action: s.action, checkedAt: at }
    doc.checkedAt = at
    mkdirSync(join(root, 'metrics'), { recursive: true })
    writeFileSync(temp, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temp, p)
  } catch {
    logger.info('[push] 无法更新登录状态，请重新检查账号')
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}

const DRAFT_TIMEOUT_MS = 330_000
const MAX_ACTIVE_ACCOUNTS = 5
const RECENT_SAVE_MS = 60_000

export function confirmedDraft(result, video) {
  if (result?.ok !== true) return publishFailure(result, 'draft_save_unconfirmed')
  if (result.savedToDraft !== true) {
    if (!video && result.filled === true) return { ok: true, savedToDraft: false, filled: true }
    const code = video ? 'video_draft_unconfirmed' : 'draft_save_unconfirmed'
    return publishFailure(publishError(code))
  }
  const counts = result.draftCount || result.drafts
  const valid = Number.isSafeInteger(counts?.before) && Number.isSafeInteger(counts?.after)
  return { ok: true, savedToDraft: true, ...(valid && { draftCount: { before: counts.before, after: counts.after } }) }
}

export function createPushRoutes(deps) {
  const {
    root, egoBin, logger, refresh, json, readBody,
    markDraftPushed, scheduleNote, buildPublishPreview,
    workspaceRoot = contentDataRoot, desktopPublish,
    gate, activationUser, noteActivation,
    score = ensurePotentialScores,
  } = deps

  const denied = (req, res, gateName) => {
    const d = gate?.(req, gateName)
    if (!d) return false
    json(res, d.status, d.body)
    return true
  }

  const saving = new Set()
  const recentSaves = new Map()
  let pushQueue = null

  function pushView() {
    if (!pushQueue) return null
    const { userId, controller, ...view } = pushQueue
    return { ...view, running: view.finishedAt === null, steps: view.steps.map((s) => ({ ...s })) }
  }

  function preflight(rel, ref, replaceExistingDraft = false) {
    const workspace = workspaceRoot()
    const target = draftTarget(workspace, rel, ref)
    const { account, video } = target
    if (replaceExistingDraft && (!video || account.platform !== '抖音')) throw publishError('draft_account_mismatch')
    if (slotBusy(account.key)) throw publishError('account_busy')
    const script = desktopPublish ? null : localDraftScript(root, account, video)
    checkAccount(account, workspace, { desktopPublish, video })
    const payload = publishPayload(workspace, rel, target)
    return { account, script, video, payload, digest: payloadDigest(payload), workspace }
  }

  async function saveDraft(rel, plan, replaceExistingDraft, controller, onStage) {
    const { account, script, video, payload, digest, workspace = root } = plan
    const release = holdSlot(account.key, '保存草稿')
    saving.add(account.key)
    const timer = setTimeout(() => controller.abort(publishError('too_slow')), DRAFT_TIMEOUT_MS)
    const { signal } = controller
    try {
      signal.throwIfAborted()
      const now = Date.now()
      for (const [key, expires] of recentSaves) if (expires <= now) recentSaves.delete(key)
      let result = { ok: true, savedToDraft: true, alreadySaved: true }
      if (!recentSaves.has(digest) || replaceExistingDraft) {
        const options = { account, payload, replaceExistingDraft, signal }
        const response = desktopPublish
          ? await desktopPublish.saveDraft(options)
          : await saveLocalDraft({ ...options, root, workspace, egoBin, script, onStage })
        result = confirmedDraft(response, video)
        if (result.ok) recentSaves.set(digest, Date.now() + RECENT_SAVE_MS)
      }
      if (!sameAccount(account, accountFor(listAccounts(workspaceRoot()), account.id))) {
        throw publishError('draft_changed')
      }
      if (result.ok && result.savedToDraft === true) {
        try {
          const current = draftTarget(workspaceRoot(), rel, account.id)
          if (payloadDigest(publishPayload(workspaceRoot(), rel, current)) !== digest) throw publishError('draft_changed')
          if (!result.alreadySaved && markDraftPushed(rel, account.id, workspaceRoot())?.ok === false) {
            throw publishError('data_read_failed')
          }
        } catch (error) {
          logger.info('[push] 平台已保存草稿，本地记录未更新，请到平台核对')
          result.warning = labelOf(error?.code) || labelOf('data_read_failed')
        }
      }
      recordPushEvidence(workspace, account.id, {
        ...result, state: result.ok ? 'done' : 'fail', evidence: pushDoneOf(result).text,
      }, { logger })
      return result
    } catch (error) {
      if (!signal.aborted && !error?.code) {
        logger.info(`[push] 保存草稿异常(${account.key}): ${String(error?.message || error).slice(0, 160)}`)
      }
      return publishFailure(signal.aborted ? signal.reason : error, 'draft_save_unconfirmed')
    } finally {
      clearTimeout(timer)
      saving.delete(account.key)
      release()
    }
  }

  function onFinished(userId, result) {
    try {
      if (result.ok && !result.alreadySaved) noteActivation?.(userId, 'draft')
      refresh()
    } catch {
      logger.info('[push] 草稿状态未能刷新，请重新打开作品')
    }
  }

  async function runOneStep(job, step, planned) {
    step.state = 'running'
    step.startedAt = Date.now()
    try {
      let rel = step.file ? `content/${step.file}` : step.rel
      // 等待期间可能重新授权、移除账号或改稿，不能沿用排队时的检查结果。
      let plan = preflight(rel, step.platform, step.replaceExistingDraft)
      if (!sameAccount(plan.account, planned.account) || plan.digest !== planned.digest) {
        throw publishError('draft_changed')
      }
      if (job.date && !rel.includes('/已排期/')) {
        rel = scheduleNote(rel, job.date, workspaceRoot()).rel
        for (const sibling of job.steps) {
          if (sibling.rel === step.rel) sibling.file = rel.replace(/^content\//, '')
        }
        plan = preflight(rel, step.platform, step.replaceExistingDraft)
      }
      step.file = rel.replace(/^content\//, '')
      const controller = new AbortController()
      const stop = () => controller.abort()
      job.controller.signal.addEventListener('abort', stop, { once: true })
      let result
      try {
        result = await saveDraft(rel, plan, !!step.replaceExistingDraft, controller, (stage) => {
          step.stage = stage
        })
      } finally {
        job.controller.signal.removeEventListener('abort', stop)
        delete step.stage
      }
      onFinished(job.userId, result)
      if (result.ok) {
        const done = pushDoneOf(result)
        step.evidence = done.text
        step.detail = result.warning || done.detail
      } else {
        Object.assign(step, result)
      }
    } catch (error) {
      Object.assign(step, publishFailure(error))
    }
    step.endedAt = Date.now()
    step.state = step.error ? 'fail' : 'done'
  }

  async function runPushQueue(job, plans) {
    const releaseJob = holdJob('push', {
      label: '存草稿', startedAt: job.startedAt,
      stop: () => { job.stopRequested = true; job.controller.abort() },
    })
    try {
      const byKey = new Map()
      for (const step of job.steps) {
        if (step.state !== 'queued') continue
        const key = plans.get(step).account.key
        if (!byKey.has(key)) byKey.set(key, [])
        byKey.get(key).push(step)
      }
      const groups = [...byKey.values()]
      const signal = job.controller.signal
      async function worker(index) {
        while (groups.length && !signal.aborted) {
          const steps = groups.shift()
          if (index > 0 && !desktopPublish) await wait(staggerMs(), null, { signal })
          for (const [i, step] of steps.entries()) {
            if (i > 0) await wait(5_000 + Math.round(Math.random() * 10_000), null, { signal })
            if (signal.aborted) break
            await runOneStep(job, step, plans.get(step))
            // 人工验证和账号失效只暂停该账号，其他账号继续。
            if (requiresBrowserAction(step.code) || loginEvidenceOf(step.code) || step.code === 'risk_verify') break
          }
        }
      }
      const count = Math.min(MAX_ACTIVE_ACCOUNTS, groups.length)
      const results = await Promise.allSettled(Array.from({ length: count }, (_, i) => worker(i)))
      if (!signal.aborted && results.some((r) => r.status === 'rejected')) job.aborted = true
    } finally {
      if (job.stopRequested) job.stopped = true
      for (const s of job.steps) if (s.state === 'queued') s.state = 'skipped'
      job.finishedAt = Date.now()
      releaseJob()
      logger.info(`[push] 队列结束，已保存 ${job.steps.filter((s) => s.state === 'done').length} 条`)
    }
    const scored = job.steps.filter((s) => s.state === 'done').map((s) => s.file || s.rel).filter(Boolean)
    if (!scored.length || job.stopRequested) return
    try {
      const scores = await score(scored, { root, logger })
      if (scores.some((entry) => entry.written)) refresh()
    } catch {
      logger.info('[push] 作品评分未更新，请稍后重试')
    }
  }

  async function single(req, res, body) {
    const { rel, replaceExistingDraft = false } = body
    const ref = body.platform || body.account
    try {
      if (!ref || (body.platform && body.account && body.platform !== body.account)) throw publishError('draft_account_mismatch')
      const plan = preflight(rel, ref, replaceExistingDraft === true)
      const userId = activationUser?.(req)
      const result = await saveDraft(rel, plan, replaceExistingDraft === true, new AbortController())
      onFinished(userId, result)
      return json(res, 200, { savedToDraft: false, ...result })
    } catch (error) {
      return json(res, 400, { ...publishFailure(error), savedToDraft: false })
    }
  }

  async function autopublish(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      return await single(req, res, JSON.parse((await readBody(req)) || '{}'))
    } catch {
      return json(res, 400, { ...publishFailure(null), savedToDraft: false })
    }
  }

  async function previewApi(req, res) {
    if (req.method !== 'POST' && req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const url = new URL(req.url || '/', 'http://media-hub.local')
      const body = req.method === 'POST' ? JSON.parse((await readBody(req)) || '{}') : {}
      const rel = String(body.rel || url.searchParams.get('rel') || '')
      const account = String(body.account || url.searchParams.get('account') || '')
      checkedArticle(workspaceRoot(), rel)
      if (!account) throw publishError('account_unregistered')
      json(res, 200, { ok: true, preview: buildPublishPreview(rel, workspaceRoot(), account) })
    } catch (error) {
      json(res, 400, publishFailure(error, 'content_incomplete'))
    }
  }

  async function pushApi(req, res) {
    if (req.method === 'GET') return json(res, 200, { ok: true, job: pushView() })
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const body = JSON.parse((await readBody(req)) || '{}')
      if (!('items' in body) && body.rel && body.account) return await single(req, res, body)
      const { items, date = '' } = body
      if (pushQueue?.finishedAt === null) {
        return json(res, 200, { ok: false, busy: true, job: pushView(), error: '正在保存草稿，请稍后重试' })
      }
      if (!Array.isArray(items) || !items.length || items.some((x) => typeof x?.rel !== 'string' || typeof x?.platform !== 'string')) {
        return json(res, 400, publishFailure(publishError('draft_account_mismatch')))
      }
      if (items.length > 1 && denied(req, res, GATES.SYNC)) return
      if (date && denied(req, res, GATES.SCHEDULE)) return
      if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
          !new Date(date).toISOString().startsWith(date))) throw publishError('draft_changed')
      const now = Date.now()
      const plans = new Map()
      const steps = []
      const seen = new Set()
      for (const item of items) {
        const step = {
          platform: item.platform, rel: item.rel, file: '', state: 'queued',
          ...(item.replaceExistingDraft === true && { replaceExistingDraft: true }),
          evidence: '', detail: '', error: '', code: '', action: '', startedAt: null, endedAt: null,
        }
        try {
          const plan = preflight(step.rel, step.platform, step.replaceExistingDraft)
          step.platform = plan.account.id
          const key = JSON.stringify([step.rel, plan.account.key])
          if (seen.has(key)) continue
          seen.add(key)
          plans.set(step, { account: plan.account, digest: plan.digest })
        } catch (error) {
          Object.assign(step, publishFailure(error), { state: 'fail', startedAt: now, endedAt: now })
        }
        steps.push(step)
      }
      pushQueue = {
        date, startedAt: now, finishedAt: plans.size ? null : now,
        current: 0, aborted: false, napUntil: 0, stopRequested: false, steps,
        userId: activationUser?.(req) || null, controller: new AbortController(),
      }
      if (plans.size) void runPushQueue(pushQueue, plans).catch(() => logger.info('[push] 队列未完成，请核对平台草稿箱'))
      json(res, 200, { ok: true, started: !!plans.size, job: pushView() })
    } catch (error) {
      json(res, 400, publishFailure(error))
    }
  }

  return {
    autopublish,
    pushApi,
    previewApi,
    isPublishing: () => saving.size > 0 || pushQueue?.finishedAt === null,
    pushView,
    pushBusyLabel: () => saving.size > 0 || pushQueue?.finishedAt === null ? '保存草稿' : slotBusyLabel(),
  }
}
