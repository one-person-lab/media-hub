#!/usr/bin/env node
/**
 * 创作委托服务入口（整合 DB、执行器适配、流水线执行、断点重试、审核与幂等发布）：
 * - 供 serve.mjs、vite.config.ts 与测试直接挂载。
 * - 自动执行启动中断任务恢复与心跳/定时调度。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentFetch, runScriptTask } from '../auto-run.mjs'
import { accountFromRel } from '../collect-note-core.mjs'
import { delegateIdOf, delegationDict, normTitle, planDelegation, readAccounts, upsertDelegation } from '../delegate-core.mjs'
import { createDelegationRuntime, createExecutorAdapter } from './agent-runtime.mjs'
import {
  excludeQueueItem,
  getDelegation,
  getDelegationStats,
  getRun,
  getWork,
  openDelegationDb,
  promoteTrialWork,
  recordTopicHistory,
  recordWorkPublishIdempotency,
  recoverExpiredTasks,
  saveQueueOrder,
  setDelegationStatus,
  updateWorkReview,
  upsertWork,
} from './delegation-db.mjs'
import { parseCreationIntent } from './intent-parser.mjs'
import { executeDelegationPipeline, STAGES } from './pipeline.mjs'
import { getDelegationTopicQueueView, manualFillQueue } from './topic-engine.mjs'

export function createDelegationService({
  root,
  port = 0,
  token = '',
  fetchImpl = globalThis.fetch,
  logger = console,
  refresh = null,
  executorOverrides = null,
  autoStart = true,
  now = Date.now,
} = {}) {
  openDelegationDb(root)

  const executor = createExecutorAdapter({ root, logger, probeOverrides: executorOverrides })
  const wrappedFetch = agentFetch(root, fetchImpl, { token })
  const base = port ? `http://127.0.0.1:${port}` : ''

  const pipeline = executeDelegationPipeline({
    root,
    base,
    fetchImpl: wrappedFetch,
    token,
    executor,
    logger,
    refreshFn: refresh,
  })

  const runtime = createDelegationRuntime({
    root,
    executor,
    executeRun: pipeline.executeRun,
    logger,
    now,
  })

  // 启动时回收上一次进程崩溃或超时的遗留任务
  try {
    const rec = recoverExpiredTasks({ startup: true, now: now() }, root)
    if (rec.recovered.length || rec.failed.length) {
      logger?.info?.(`[delegate] 启动恢复：${rec.recovered.length} 个未完成任务已重新排队，${rec.failed.length} 条超限终止`)
    }
  } catch (e) {
    logger?.info?.(`[delegate] 启动恢复异常：${String(e?.message || e)}`)
  }

  if (autoStart) {
    runtime.start()
  }

  function safeResumeStageOf(run) {
    const cur = run?.currentStage || 'topic'
    if (cur === 'quality') {
      // 质量检查失败时从 render 重新合成（或若产物齐全则重跑 render）
      return run.artifacts?.copyReady ? 'render' : 'topic'
    }
    return STAGES.includes(cur) ? cur : 'topic'
  }

  async function retryRun(runId, { resumeStage = '' } = {}) {
    const targetRun = getRun(runId, root)
    if (!targetRun) return { ok: false, error: '找不到该执行记录' }
    const dlg = getDelegation(targetRun.delegationId, root)
    if (!dlg) return { ok: false, error: '所属委托已不在列表中' }
    // 手动从异常断点重试时，如委托处于 error 态，恢复为 enabled（如果未传暂停）
    if (dlg.status === 'error') {
      setDelegationStatus(dlg.id, 'enabled', {
        consecutiveFailures: 0,
        lastErrorCode: '',
        lastError: '',
        lastSuggestion: '',
      }, root, { now: now() })
    }
    const stage = resumeStage && STAGES.includes(resumeStage) ? resumeStage : safeResumeStageOf(targetRun)
    return runtime.triggerManual(targetRun.delegationId, {
      dryRun: !!targetRun.dryRun,
      triggerType: 'retry',
      resumeFromRunId: targetRun.id,
      resumeStage: stage,
    })
  }

  function recreateRun(runId) {
    const targetRun = getRun(runId, root)
    if (!targetRun) return { ok: false, error: '找不到该执行记录' }
    const dlg = getDelegation(targetRun.delegationId, root)
    if (!dlg) return { ok: false, error: '所属委托已不在列表中' }
    if (dlg.status === 'error') {
      setDelegationStatus(dlg.id, 'enabled', {
        consecutiveFailures: 0,
        lastErrorCode: '',
        lastError: '',
        lastSuggestion: '',
      }, root, { now: now() })
    }
    return runtime.triggerManual(targetRun.delegationId, {
      dryRun: false,
      triggerType: 'manual',
    })
  }

  function reviewWork(workId, { action, note = '' } = {}) {
    const work = getWork(workId, root)
    if (!work) return { ok: false, error: '找不到该交付作品' }
    if (action === 'approve') {
      const updated = updateWorkReview(work.id, { reviewStatus: 'approved', reviewerNote: note }, root, { now: now() })
      return { ok: true, work: updated }
    }
    if (action === 'reject') {
      const updated = updateWorkReview(work.id, { reviewStatus: 'rejected', reviewerNote: note }, root, { now: now() })
      return { ok: true, work: updated }
    }
    return { ok: false, error: `不支持的审核操作：${action}` }
  }

  async function publishWork(workId, { mode = 'draft', accounts = [], onlyFailed = false } = {}) {
    const work = getWork(workId, root)
    if (!work) return { ok: false, error: '找不到该交付作品' }
    if (work.isTrial) {
      return { ok: false, error: '试运行作品暂未转为正式作品，请先点击「另存为正式作品」后再推送草稿箱' }
    }

    const rels = Array.isArray(work.draftRels) ? work.draftRels.filter((r) => existsSync(join(root, r))) : []
    if (!rels.length) {
      return { ok: false, error: '作品对应的草稿文件不存在，无法推送' }
    }

    const filterAccts = Array.isArray(accounts) && accounts.length ? new Set(accounts) : null
    const allAccounts = readAccounts(root)
    const results = []
    const nextVersions = Array.isArray(work.platformVersions) ? [...work.platformVersions] : []
    let failedCount = 0
    let successCount = 0
    let lastError = ''

    for (const rel of rels) {
      const accountId = accountFromRel(rel) || allAccounts.find((a) => rel.includes(`/${a.id}/`))?.id || ''
      if (!accountId) continue
      if (filterAccts && !filterAccts.has(accountId)) continue

      const prev = work.publishIdempotency?.[accountId]
      if (onlyFailed && prev && ['draft_saved', 'published'].includes(prev.status)) {
        results.push({ account: accountId, rel, skipped: true, status: prev.status, message: '已完成，跳过' })
        continue
      }
      const targetDone = mode === 'publish' ? ['published'] : ['draft_saved', 'published']
      if (prev && targetDone.includes(prev.status)) {
        results.push({ account: accountId, rel, skipped: true, status: prev.status, message: '已完成过推送，跳过重复执行' })
        successCount++
        continue
      }

      if (!base) {
        return { ok: false, error: '当前服务未就绪，无法连接发布服务' }
      }

      const headers = {
        'Content-Type': 'application/json',
        ...(token ? { 'X-MH-Token': token } : {}),
      }
      let respOk = false
      let out = {}
      let errMsg = ''
      try {
        const resp = await wrappedFetch(`${base}/__push`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ rel, account: accountId }),
          signal: AbortSignal.timeout(180_000),
        })
        out = await resp.json().catch(() => ({}))
        respOk = resp.ok && !!out?.ok
        if (!respOk) errMsg = out?.error || `HTTP ${resp.status}`
      } catch (e) {
        errMsg = String(e?.message || e)
      }

      const vIdx = nextVersions.findIndex((v) => v.accountId === accountId || v.rel === rel)
      if (!respOk) {
        failedCount++
        lastError = errMsg || `「${accountId}」推送失败`
        recordWorkPublishIdempotency(work.id, accountId, {
          status: 'failed',
          error: lastError,
        }, root, { now: now() })
        if (vIdx >= 0) nextVersions[vIdx] = { ...nextVersions[vIdx], draftStatus: 'failed', error: lastError }
        results.push({ account: accountId, rel, ok: false, status: 'failed', error: lastError, code: out?.code || '' })
        continue
      }

      const nextStatus = mode === 'publish' ? 'published' : 'draft_saved'
      successCount++
      recordWorkPublishIdempotency(work.id, accountId, {
        status: nextStatus,
        rel,
      }, root, { now: now() })
      if (vIdx >= 0) nextVersions[vIdx] = { ...nextVersions[vIdx], draftStatus: nextStatus, error: '' }
      results.push({ account: accountId, rel, ok: true, status: nextStatus })
    }

    const latest = getWork(work.id, root)
    if (latest) upsertWork({ ...latest, platformVersions: nextVersions }, root, { now: now() })

    if (work.reviewStatus === 'pending_review' && failedCount === 0 && successCount > 0) {
      updateWorkReview(work.id, { reviewStatus: 'approved', reviewerNote: work.reviewerNote }, root, { now: now() })
    }
    if (typeof refresh === 'function') {
      try { refresh() } catch {}
    }

    if (failedCount > 0) {
      return {
        ok: false,
        partial: successCount > 0,
        error: successCount > 0 ? `部分账号推送未成功：${lastError}` : lastError,
        work: getWork(work.id, root),
        results,
      }
    }

    return { ok: true, work: getWork(work.id, root), results }
  }

  function promoteTrial(workId) {
    const work = getWork(workId, root)
    if (!work) return { ok: false, error: '找不到该试运行作品' }
    if (!work.isTrial) return { ok: true, work }
    const updated = promoteTrialWork(workId, root, { now: now() })
    if (work.topicRel) {
      const abs = join(root, work.topicRel)
      if (existsSync(abs)) {
        const md = readFileSync(abs, 'utf8')
        writeFileSync(abs, md.replace(/^- 状态：.*$/m, '- 状态：待发布'))
      }
    }
    recordTopicHistory({
      delegationId: work.delegationId,
      titleNorm: normTitle(work.title),
      topicRel: work.topicRel,
      status: 'used',
      reason: '试运行作品转为正式作品',
    }, root, { now: now() })
    const dlg = getDelegation(work.delegationId, root)
    if (dlg && !dlg.trialPassed) {
      setDelegationStatus(dlg.id, dlg.status, { trialPassed: true }, root, { now: now() })
    }
    if (typeof refresh === 'function') {
      try { refresh() } catch {}
    }
    return { ok: true, work: updated }
  }

  function saveAsRecurring(delegationId, { frequency = null, enable = true } = {}) {
    const src = getDelegation(delegationId, root)
    if (!src) return { ok: false, error: '找不到来源委托' }
    const nextFreq = frequency || {
      type: 'daily',
      at: src.frequency?.at?.length ? src.frequency.at : ['09:00'],
      days: src.frequency?.days?.length ? src.frequency.days : [1, 2, 3, 4, 5, 6, 7],
      intervalDays: 1,
      timezone: src.timezone || 'Asia/Shanghai',
    }
    const planned = planDelegation({
      ...src,
      id: undefined,
      name: `${src.name}·周期`.slice(0, 24),
      executionMode: 'recurring',
      frequency: nextFreq,
      at: nextFreq.at,
      days: nextFreq.days,
      topicMode: src.topicMode === 'single_topic' ? 'auto' : src.topicMode,
      status: enable && src.trialPassed ? 'enabled' : 'paused',
      enabled: !!(enable && src.trialPassed),
      consecutiveFailures: 0,
      lastErrorCode: '',
      lastError: '',
      lastSuggestion: '',
    }, delegationDict(root), root)
    upsertDelegation(planned, root)
    return { ok: true, id: planned.id, delegation: planned }
  }

  function parseIntent(prompt, { useLlm = false } = {}) {
    return parseCreationIntent({ prompt, root, executor, useLlm })
  }

  function queueView(delegationId) {
    const d = getDelegation(delegationId, root)
    return d ? getDelegationTopicQueueView(d, root) : []
  }

  function queueReorder(delegationId, items = []) {
    saveQueueOrder(delegationId, items, root, { now: now() })
    return { ok: true, items: queueView(delegationId) }
  }

  function queueRemove(delegationId, item = {}) {
    excludeQueueItem(delegationId, item, root, { now: now() })
    return { ok: true, items: queueView(delegationId) }
  }

  async function queueFill(delegationId, { count = 3 } = {}) {
    const d = getDelegation(delegationId, root)
    if (!d) return { ok: false, error: '找不到该委托' }
    const res = await manualFillQueue({ delegation: d, count, root, executor })
    return { ...res, items: queueView(delegationId) }
  }

  function statsFor(delegationId) {
    return getDelegationStats(delegationId, root, { now: now() })
  }

  function executorStatus() {
    return {
      executors: executor.listConfiguredAgents(),
      capabilities: executor.detectCapabilities(),
    }
  }

  async function probeExecutor(id = '') {
    const res = await executor.probeExecutor(id)
    return { ...res, ...executorStatus() }
  }

  function scheduledRun(job) {
    const id = delegateIdOf(job?.task)
    if (id === null) {
      return runScriptTask({
        base,
        task: job?.task,
        arg: job?.arg,
        token,
        fetchImpl: wrappedFetch,
      })
    }
    return runtime.triggerManual(id, {
      triggerType: 'schedule',
      dryRun: String(job?.arg || '') === 'dry-run',
    })
  }

  return {
    current: runtime.currentRunning,
    waiting: runtime.waitingQueueSnapshot,
    run: (job) => {
      const id = delegateIdOf(job?.task) || ''
      const dryRun = String(job?.arg || '') === 'dry-run'
      return runtime.triggerManual(id, { dryRun, triggerType: dryRun ? 'trial' : 'manual' })
    },
    scheduledRun,
    triggerManual: runtime.triggerManual,
    retryRun,
    recreateRun,
    reviewWork,
    publishWork,
    promoteTrial,
    saveAsRecurring,
    parseIntent,
    queueView,
    queueReorder,
    queueRemove,
    queueFill,
    statsFor,
    executorStatus,
    probeExecutor,
    requestStop: runtime.requestStop,
    extraJobs: () => [],
    tickSchedule: runtime.tickSchedule,
    processOneTask: runtime.processOneTask,
    start: runtime.start,
    stop: runtime.stop,
  }
}
