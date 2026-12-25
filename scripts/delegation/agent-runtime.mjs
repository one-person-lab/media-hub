#!/usr/bin/env node
/**
 * 创作委托本地 Agent 适配层与持久化任务调度运行时：
 * 1. 统一适配本地可执行智能体（codebuddy / codex / claude / default），不强耦合单一 AI 工具。
 * 2. 提供执行器在线状态检测与工具链能力探测；本地执行器离线时让任务保持等待态而非直接失败。
 * 3. 管理持久化任务队列领取、租约、心跳、重启恢复、过期触发合并及单委托并发控制。
 */
import { execFileSync, spawn } from 'node:child_process'
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  installedAgents,
  readLlmConfig,
  keyForBaseUrl,
  chatCompletion,
  runAgentJob,
  pingAgent,
} from '../llm-core.mjs'
import {
  cancelTasksForDelegation,
  claimNextTask,
  computeNextRunAt,
  createRun,
  enqueueTask,
  finishTask,
  getDelegation,
  getRun,
  heartbeatTask,
  listDelegations,
  listTasks,
  markTaskRunning,
  nextRunNo,
  recoverExpiredTasks,
  saveDelegation,
  setDelegationStatus,
  updateRun,
  zonedParts,
} from './delegation-db.mjs'
import { classifyDelegationError } from './error-policy.mjs'

const EXECUTOR_PRIORITY = ['antigravity', 'codebuddy', 'codex', 'claude', 'default']
const LEASE_MS = 120_000
const HEARTBEAT_MS = 20_000
const QUEUE_POLL_MS = 3_000
const SCHEDULER_TICK_MS = 30_000

function hasBinary(cmd, root) {
  try {
    if (cmd.includes('/')) {
      accessSync(cmd, constants.X_OK)
      return statSync(cmd).isFile()
    }
    const pathDirs = (process.env.PATH || '').split(':').filter(Boolean)
    return pathDirs.some((d) => {
      const p = join(d, cmd)
      try {
        accessSync(p, constants.X_OK)
        return statSync(p).isFile()
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

function checkPythonPil() {
  try {
    execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore', timeout: 3000 })
    return true
  } catch {
    return false
  }
}

function checkEdgeTts() {
  try {
    execFileSync('python3', ['-m', 'edge_tts', '--help'], { stdio: 'ignore', timeout: 3000 })
    return true
  } catch {
    return false
  }
}

/** 创建可测试、可注入的本地执行器适配器 */
export function createExecutorAdapter({ root, logger = console, probeOverrides = null } = {}) {
  const healthCache = new Map() // id -> { online, reason, checkedAt, latencyMs }
  const CACHE_TTL_MS = 5 * 60_000

  function detectCapabilities() {
    const egoBin = process.env.EGO_BIN || 'ego-browser'
    const hasEmbedded = !!process.env.MEDIA_HUB_EMBEDDED_BROWSER_URL
    const hasBrowser = hasEmbedded || hasBinary(egoBin, root)
    const openfilmBin = join(root, 'node_modules', '.bin', 'openfilm')
    return {
      browser: hasBrowser,
      cardRender: hasBrowser || checkPythonPil(),
      ffmpeg: hasBinary('ffmpeg', root) && hasBinary('ffprobe', root),
      openfilm: existsSync(openfilmBin),
      tts: checkEdgeTts(),
    }
  }

  function listConfiguredAgents() {
    const cfg = readLlmConfig()
    const installed = installedAgents(cfg.agent.command, cfg.agent.models)
    return installed.map((a) => {
      const cached = healthCache.get(a.id)
      let online = cached ? cached.online : null
      let reason = cached?.reason || ''
      if (a.id === 'default') {
        const hasKey = !!keyForBaseUrl(cfg.agent.baseUrl)
        if (!hasKey) {
          online = false
          reason = '未配置 API 密钥'
        } else if (online === null) {
          online = true
        }
      } else if (online === null) {
        // 已安装的原生 CLI（codebuddy / codex / claude）在尚未探测出错前默认视为可用，
        // 若真实探测或执行返回认证/模型错误则立即降级为离线并标注原因
        online = true
      }
      return {
        id: a.id,
        label: a.label,
        models: a.models || [],
        efforts: a.efforts || [],
        online: !!online,
        reason,
        checkedAt: cached?.checkedAt || 0,
      }
    })
  }

  async function probeExecutor(agentId = 'auto', { force = false, timeoutMs = 15_000 } = {}) {
    if (probeOverrides) {
      return probeOverrides(agentId)
    }
    const list = listConfiguredAgents()
    if (agentId === 'auto') {
      const results = []
      for (const id of EXECUTOR_PRIORITY) {
        const item = list.find((a) => a.id === id)
        if (!item) continue
        const r = await probeExecutor(id, { force, timeoutMs })
        results.push(r)
        if (r.online) return { online: true, selected: id, results }
      }
      return { online: false, selected: '', results, reason: '当前没有可用的本地执行器' }
    }

    const found = list.find((a) => a.id === agentId)
    if (!found) {
      return { id: agentId, online: false, reason: `未检测到本地执行器 ${agentId}` }
    }
    const cached = healthCache.get(agentId)
    if (!force && cached && Date.now() - cached.checkedAt < CACHE_TTL_MS) {
      return { id: agentId, ...cached }
    }
    const t0 = Date.now()
    let online = false
    let reason = ''
    try {
      if (agentId === 'default') {
        await pingAgent({ timeoutMs })
        online = true
      } else {
        const res = await runAgentJob('只回复两个字：正常。不要调用任何工具，不要修改任何文件。', {
          agentChoice: agentId,
          timeoutMs,
          cwd: root,
        })
        online = !!res.ok
        reason = res.ok ? '' : (res.error || '执行器无响应')
      }
    } catch (e) {
      online = false
      reason = String(e?.message || e).split('\n')[0]
    }
    const state = { online, reason, checkedAt: Date.now(), latencyMs: Date.now() - t0 }
    healthCache.set(agentId, state)
    return { id: agentId, ...state }
  }

  function markFailure(agentId, errorMsg) {
    const err = classifyDelegationError(errorMsg)
    if (['model_access_denied', 'llm_balance', 'executor_offline', 'capability_unsupported', 'network_transient'].includes(err.code)) {
      healthCache.set(agentId, {
        online: false,
        reason: err.message,
        checkedAt: Date.now(),
        latencyMs: 0,
      })
    }
  }

  function markSuccess(agentId) {
    healthCache.set(agentId, {
      online: true,
      reason: '',
      checkedAt: Date.now(),
      latencyMs: 0,
    })
  }

  function resolveCandidates(preferred = 'auto') {
    const agents = listConfiguredAgents()
    if (preferred && preferred !== 'auto') {
      const hit = agents.find((a) => a.id === preferred)
      return hit ? [hit] : []
    }
    return EXECUTOR_PRIORITY
      .map((id) => agents.find((a) => a.id === id))
      .filter(Boolean)
  }

  function checkOnline(preferred = 'auto') {
    if (probeOverrides) {
      const r = probeOverrides(preferred)
      if (typeof r?.then !== 'function') return r
    }
    const candidates = resolveCandidates(preferred)
    const onlineOne = candidates.find((a) => a.online)
    if (onlineOne) return { online: true, agent: onlineOne.id, label: onlineOne.label }
    const offlineReason = candidates[0]?.reason || '本地执行器当前离线或未安装'
    return { online: false, agent: '', reason: offlineReason }
  }

  /** 通过统一适配接口执行纯文本推理（优先可用 chat 模型，不可用时自动切本地可用 Agent） */
  async function generateText({ system = '', user = '', executor = {}, timeoutMs = 120_000, signal = null } = {}) {
    const cfg = readLlmConfig()
    if (keyForBaseUrl(cfg.baseUrl)) {
      try {
        const text = await chatCompletion({
          system,
          user,
          temperature: 0.2,
          maxTokens: 4000,
          timeoutMs: Math.min(timeoutMs, 90_000),
          reasoningEffort: 'low',
          signal,
        })
        if (text) return { ok: true, text, via: 'chat' }
      } catch (e) {
        logger?.info?.(`[agent-runtime] chatCompletion 回退至本地智能体：${String(e?.message || e).split('\n')[0]}`)
      }
    }

    const prompt = [
      system ? `【系统指令】\n${system}` : '',
      user ? `【任务输入】\n${user}` : '',
      '注意：本次只输出所需文本或 JSON 结果，不要修改工作区文件。',
    ].filter(Boolean).join('\n\n')

    const candidates = resolveCandidates(executor?.agent || 'auto').filter((a) => a.online && a.id !== 'default')
    const fallbackAll = candidates.length ? candidates : resolveCandidates('auto').filter((a) => a.id !== 'default')
    if (!fallbackAll.length) {
      return { ok: false, error: '没有可用的本地执行器' }
    }

    let lastErr = ''
    for (const c of fallbackAll) {
      const res = await runAgentJob(prompt, {
        agentChoice: c.id,
        model: c.id === executor?.agent ? executor?.model : '',
        effort: c.id === executor?.agent ? executor?.effort : '',
        timeoutMs,
        signal,
        cwd: root,
      })
      if (res.ok && (res.answer || res.tail)) {
        markSuccess(c.id)
        return { ok: true, text: String(res.answer || res.tail).trim(), via: c.id }
      }
      lastErr = res.error || '本地智能体未返回结果'
      markFailure(c.id, lastErr)
      if (signal?.aborted) break
      if (executor?.agent && executor.agent !== 'auto') break
    }
    return { ok: false, error: lastErr || '执行器调用失败' }
  }

  /** 通过统一适配接口执行需要读写工作区的 Agent 任务 */
  async function runWorkspaceTask({ prompt, executor = {}, timeoutMs = 25 * 60_000, signal = null, log = () => {}, env = {} } = {}) {
    const preferred = executor?.agent || 'auto'
    const onlineCandidates = resolveCandidates(preferred).filter((a) => a.online)
    const candidates = onlineCandidates.length ? onlineCandidates : resolveCandidates(preferred)
    if (!candidates.length) {
      return { ok: false, error: `找不到选中的智能体（${preferred}）` }
    }

    let lastRes = { ok: false, error: '没有可用的执行器' }
    for (const c of candidates) {
      const res = await runAgentJob(prompt, {
        agentChoice: c.id === 'default' ? undefined : c.id,
        model: c.id === executor?.agent || c.id === 'default' ? executor?.model : '',
        effort: c.id === executor?.agent ? executor?.effort : '',
        timeoutMs,
        signal,
        log,
        env,
        cwd: root,
      })
      if (res.ok) {
        markSuccess(c.id)
        return { ...res, agentUsed: c.id }
      }
      lastRes = { ...res, agentUsed: c.id }
      if (res.aborted || signal?.aborted) return lastRes
      markFailure(c.id, res.error || res.tail)
      if (preferred !== 'auto') return lastRes
    }
    return lastRes
  }

  return {
    detectCapabilities,
    listConfiguredAgents,
    probeExecutor,
    checkOnline,
    markFailure,
    markSuccess,
    generateText,
    runWorkspaceTask,
  }
}

/** 创建创作委托运行时（调度器 + 持久化队列执行器 + 心跳 + 重启恢复） */
export function createDelegationRuntime({
  root,
  executor,
  executeRun,
  logger = console,
  now = Date.now,
  ownerId = `worker-${process.pid}`,
} = {}) {
  const activeRuns = new Map() // delegationId -> { runId, taskId, abort, startedAt, stage, stageStartedAt, topicTitle, cardSlug, expectPages }
  let workerBusy = false
  let pollTimer = null
  let schedTimer = null

  // 启动恢复：先回收上一段进程未完成任务与过期租约
  const startupRecovery = recoverExpiredTasks({ now: now(), startup: true }, root)
  if (startupRecovery.recovered.length || startupRecovery.failed.length) {
    logger?.info?.(`[delegate] 启动恢复：重排 ${startupRecovery.recovered.length} 条，终止超限 ${startupRecovery.failed.length} 条`)
  }

  function currentRunning() {
    return [...activeRuns.entries()].map(([delegationId, r]) => ({
      id: delegationId,
      runId: r.runId,
      name: r.name,
      episodeNo: r.episodeNo,
      topicTitle: r.topicTitle || '',
      stage: r.stage || '',
      stageSec: Math.max(0, Math.round((now() - (r.stageStartedAt || r.startedAt)) / 1000)),
      pngCount: r.pngCount || 0,
      expectPages: r.expectPages || 0,
      waitingExecutor: false,
    }))
  }

  function waitingQueueSnapshot() {
    return listTasks({ status: 'waiting', limit: 30 }, root).map((t) => ({
      taskId: t.id,
      delegationId: t.delegationId,
      triggerType: t.triggerType,
      dryRun: t.dryRun,
      scheduledAt: t.scheduledAt,
      availableAt: t.availableAt,
      attempt: t.attempt,
      error: t.error,
    }))
  }

  /** 定时调度扫描：检查到期委托并按时区计算下次时间；合并过期积压任务 */
  function tickSchedule({ nowMs = now() } = {}) {
    const all = listDelegations(root)
    const triggered = []

    for (const d of all) {
      if (d.executionMode === 'once' || d.status !== 'enabled' || !d.trialPassed) continue
      const tz = d.timezone || d.frequency?.timezone || 'Asia/Shanghai'
      const nextAt = d.nextRunAt
      if (!nextAt || nowMs < nextAt) continue

      const catchupPolicy = d.advanced?.catchupPolicy === 'skip' ? 'skip' : 'merge'
      // 找截至此刻最近一次本该触发的时刻，合并中间错过的多次触发（避免重连后暴发）
      const pSlot = zonedParts(nextAt, tz)
      const latestSlot = zonedParts(nowMs, tz)
      const slotKey = catchupPolicy === 'merge' ? `${latestSlot.dateKey}:${latestSlot.hhmm}` : `${pSlot.dateKey}:${pSlot.hhmm}`
      const graceExceeded = catchupPolicy === 'skip' && (nowMs - nextAt > 120 * 60_000)

      if (!graceExceeded) {
        const dedupKey = `schedule:${d.id}:${slotKey}`
        const enq = enqueueTask({
          delegationId: d.id,
          triggerType: 'schedule',
          dedupKey,
          dryRun: false,
          scheduledAt: nextAt,
          availableAt: nowMs,
          maxAttempts: Math.max(1, (d.advanced?.maxRetries ?? 2) + 1),
        }, root, { now: nowMs })
        if (enq.enqueued) triggered.push({ delegationId: d.id, taskId: enq.task.id, dedupKey })
      }

      // 推进下一次执行时间到未来的下一个窗口，防止同分钟重复触发
      const nextFuture = computeNextRunAt(d, { now: Math.max(nowMs + 61_000, nextAt + 61_000) })
      saveDelegation({ ...d, nextRunAt: nextFuture }, root, { now: nowMs, preserveNextRunAt: true })
    }
    return triggered
  }

  async function processOneTask({ nowMs = now() } = {}) {
    if (workerBusy) return null
    workerBusy = true
    try {
      // 每轮先回收超时租约
      recoverExpiredTasks({ now: nowMs, liveTaskIds: [...activeRuns.values()].map((x) => x.taskId) }, root)

      const claimed = claimNextTask({
        owner: ownerId,
        now: nowMs,
        leaseMs: LEASE_MS,
        canRun: (task) => {
          const d = getDelegation(task.delegationId, root)
          if (!d) return true // 让执行阶段处理并清理已删除委托
          if (activeRuns.has(task.delegationId)) return false
          // 本地执行器离线时等待执行，不直接失败
          const status = executor.checkOnline(d.executor?.agent || 'auto')
          return !!status?.online
        },
      }, root)

      if (!claimed) return null

      const delegation = getDelegation(claimed.delegationId, root)
      if (!delegation) {
        finishTask(claimed.id, 'cancelled', { error: '委托已被删除', now: now() }, root)
        return { skipped: true, reason: 'deleted' }
      }

      const ac = new AbortController()
      const priorRun = claimed.resumeFromRunId ? getRun(claimed.resumeFromRunId, root) : null
      const run = priorRun && priorRun.status !== 'completed'
        ? updateRun(priorRun.id, {
            status: 'running',
            taskId: claimed.id,
            errorCode: '',
            errorMessage: '',
            errorSuggestion: '',
            finishedAt: null,
          }, root)
        : createRun({
            delegationId: delegation.id,
            delegationName: delegation.name,
            episodeNo: nextRunNo(delegation.id, root),
            taskId: claimed.id,
            triggerType: claimed.triggerType,
            dryRun: claimed.dryRun,
            status: 'running',
            currentStage: claimed.resumeStage || 'topic',
            startedAt: now(),
          }, root)

      markTaskRunning(claimed.id, run.id, ownerId, root, { now: now(), leaseMs: LEASE_MS })

      const liveState = {
        runId: run.id,
        taskId: claimed.id,
        name: delegation.name,
        episodeNo: run.episodeNo,
        abort: ac,
        startedAt: run.startedAt,
        stage: run.currentStage || 'topic',
        stageStartedAt: now(),
        topicTitle: run.topicTitle || '',
        pngCount: 0,
        expectPages: Number(delegation.template?.pages || delegation.card?.pages) || 5,
      }
      activeRuns.set(delegation.id, liveState)

      const hb = setInterval(() => {
        heartbeatTask(claimed.id, ownerId, root, { now: now(), leaseMs: LEASE_MS })
      }, HEARTBEAT_MS)
      hb.unref?.()

      let result
      try {
        result = await executeRun({
          delegation,
          run,
          task: claimed,
          resumeStage: claimed.resumeStage || '',
          signal: ac.signal,
          onStage: (stage, extra = {}) => {
            liveState.stage = stage
            liveState.stageStartedAt = now()
            if (extra.topicTitle) liveState.topicTitle = extra.topicTitle
            if (extra.pngCount != null) liveState.pngCount = extra.pngCount
          },
        })
      } catch (e) {
        const cls = classifyDelegationError(e?.message || e)
        result = {
          ok: false,
          aborted: ac.signal.aborted,
          errorCode: cls.code,
          errorMessage: cls.message,
          errorSuggestion: cls.suggestion,
          recoverable: cls.recoverable,
        }
      } finally {
        clearInterval(hb)
        activeRuns.delete(delegation.id)
      }

      const endMs = now()
      const durationSec = Math.max(1, Math.round((endMs - run.startedAt) / 1000))

      if (result.aborted || ac.signal.aborted) {
        updateRun(run.id, {
          status: 'cancelled',
          errorCode: 'user_cancelled',
          errorMessage: '任务已取消',
          errorSuggestion: '',
          finishedAt: endMs,
          durationSec,
        }, root)
        finishTask(claimed.id, 'cancelled', { error: '任务已取消', now: endMs }, root)
        return { ok: false, cancelled: true, runId: run.id }
      }

      if (result.ok) {
        const finalRunStatus = result.runStatus || 'completed'
        updateRun(run.id, {
          status: finalRunStatus,
          errorCode: result.errorCode || '',
          errorMessage: result.errorMessage || '',
          errorSuggestion: result.errorSuggestion || '',
          errorRecoverable: false,
          finishedAt: endMs,
          durationSec,
        }, root)
        finishTask(claimed.id, 'completed', { now: endMs }, root)

        const freshDlg = getDelegation(delegation.id, root)
        if (freshDlg) {
          const isOnce = freshDlg.executionMode === 'once'
          const patch = {
            consecutiveFailures: 0,
            lastErrorCode: '',
            lastError: '',
            lastSuggestion: '',
            ...(claimed.triggerType === 'trial' ? { trialPassed: true } : {}),
            ...(isOnce
              ? { status: 'paused', enabled: false }
              : ((claimed.triggerType === 'trial' || !freshDlg.trialPassed) ? { trialPassed: true, status: 'enabled', enabled: true } : {})),
          }
          if (!isOnce && claimed.triggerType === 'schedule') {
            patch.nextRunAt = freshDlg.nextRunAt && freshDlg.nextRunAt > endMs
              ? freshDlg.nextRunAt
              : computeNextRunAt(freshDlg, { now: endMs + 61_000 })
          }
          const targetStatus = patch.status || freshDlg.status
          setDelegationStatus(delegation.id, targetStatus, patch, root, {
            now: endMs,
            preserveNextRunAt: !isOnce && claimed.triggerType === 'schedule',
          })
        }
        return { ok: true, runId: run.id, runStatus: finalRunStatus }
      }

      // 失败处理：可恢复错误在预算内自动退避重排；不可恢复或连续失败超阈值立即熔断
      const errCls = result.errorCode
        ? { code: result.errorCode, message: result.errorMessage, suggestion: result.errorSuggestion, recoverable: !!result.recoverable }
        : classifyDelegationError(result.errorMessage || '执行未完成')

      const latestRun = getRun(run.id, root) || run
      const failedStage = result.failedStage || latestRun.currentStage || ''

      updateRun(run.id, {
        status: 'failed',
        currentStage: failedStage,
        errorCode: errCls.code,
        errorMessage: errCls.message,
        errorSuggestion: errCls.suggestion,
        errorRecoverable: errCls.recoverable,
        finishedAt: endMs,
        durationSec,
      }, root)

      const canAutoRetry = errCls.recoverable && claimed.attempt < claimed.maxAttempts
      if (canAutoRetry) {
        const backoffMs = Math.min(5 * 60_000, 15_000 * Math.pow(2, claimed.attempt - 1))
        // 重新回到 waiting 等待下次自动重试，从安全失败阶段恢复
        const db = (await import('./delegation-db.mjs')).openDelegationDb(root)
        db.prepare(`
          UPDATE task_queue
          SET status = 'waiting',
              lease_owner = '',
              lease_expires_at = 0,
              available_at = ?,
              resume_from_run_id = ?,
              resume_stage = ?,
              error = ?,
              updated_at = ?
          WHERE id = ?
        `).run(endMs + backoffMs, run.id, failedStage, errCls.message, endMs, claimed.id)
        logger?.info?.(`[delegate] 「${delegation.name}」发生可恢复异常（${errCls.message}），将在 ${Math.round(backoffMs / 1000)}s 后从「${failedStage}」阶段自动重试`)
        return { ok: false, retrying: true, runId: run.id }
      }

      finishTask(claimed.id, 'failed', { error: errCls.message, now: endMs }, root)

      const freshDlg = getDelegation(delegation.id, root)
      if (freshDlg && !claimed.dryRun) {
        const nextFails = (freshDlg.consecutiveFailures || 0) + 1
        const threshold = freshDlg.advanced?.maxConsecutiveFailures || 3
        const tripBreaker = !errCls.recoverable || nextFails >= threshold
        const nextStatus = tripBreaker ? 'error' : freshDlg.status
        setDelegationStatus(delegation.id, nextStatus, {
          consecutiveFailures: nextFails,
          lastErrorCode: errCls.code,
          lastError: errCls.message,
          lastSuggestion: errCls.suggestion,
        }, root, { now: endMs })
        if (tripBreaker) {
          logger?.info?.(`[delegate] 「${delegation.name}」触发异常保护（连续失败 ${nextFails} 次 / ${errCls.code}），已暂停自动调度`)
        }
      }
      return { ok: false, runId: run.id, error: errCls.message }
    } finally {
      workerBusy = false
    }
  }

  function triggerManual(delegationId, { dryRun = false, triggerType = dryRun ? 'trial' : 'manual', resumeFromRunId = '', resumeStage = '' } = {}) {
    const d = getDelegation(delegationId, root)
    if (!d) return { ok: false, error: '这条委托已经不在列表里了' }
    if (activeRuns.has(delegationId)) {
      return { ok: false, busy: true, error: `「${d.name}」正在执行中` }
    }
    const nowMs = now()
    const enq = enqueueTask({
      delegationId,
      triggerType,
      dedupKey: `${triggerType}:${delegationId}:${nowMs}:${Math.random().toString(36).slice(2, 6)}`,
      dryRun,
      resumeFromRunId,
      resumeStage,
      scheduledAt: nowMs,
      availableAt: nowMs,
      maxAttempts: dryRun ? 1 : Math.max(1, (d.advanced?.maxRetries ?? 2) + 1),
    }, root, { now: nowMs })
    if (!enq.enqueued) {
      return { ok: false, busy: true, error: `「${d.name}」已有待执行或进行中的任务` }
    }
    // 异步踢一次 worker
    queueMicrotask(() => { void processOneTask() })
    return { ok: true, started: true, taskId: enq.task.id }
  }

  function requestStop(delegationId) {
    const hit = delegationId === '@all'
      ? [...activeRuns.entries()]
      : activeRuns.has(delegationId)
        ? [[delegationId, activeRuns.get(delegationId)]]
        : []
    for (const [, r] of hit) r.abort.abort()
    const cancelled = delegationId === '@all'
      ? listDelegations(root).reduce((n, d) => n + cancelTasksForDelegation(d.id, root), 0)
      : cancelTasksForDelegation(delegationId, root)
    return hit.length > 0 || cancelled > 0
  }

  function start() {
    if (!pollTimer) {
      pollTimer = setInterval(() => { void processOneTask() }, QUEUE_POLL_MS)
      pollTimer.unref?.()
    }
    if (!schedTimer) {
      schedTimer = setInterval(() => {
        tickSchedule()
        void processOneTask()
      }, SCHEDULER_TICK_MS)
      schedTimer.unref?.()
    }
    // 启动后立即尝试恢复排队中的任务
    queueMicrotask(() => { void processOneTask() })
  }

  function stop() {
    if (pollTimer) clearInterval(pollTimer)
    if (schedTimer) clearInterval(schedTimer)
    pollTimer = null
    schedTimer = null
  }

  return {
    start,
    stop,
    tickSchedule,
    processOneTask,
    triggerManual,
    requestStop,
    currentRunning,
    waitingQueueSnapshot,
  }
}
