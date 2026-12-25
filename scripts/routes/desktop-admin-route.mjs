
import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readUsers, writeUsers } from '../auth-core.mjs'
import { peekBalance } from '../credits-core.mjs'
import { accountCatalog, renameAccount, setAccountGroup, setAccountPublishMode } from '../accounts-core.mjs'
import { readGroups, addGroup, renameGroup, deleteGroup } from '../account-groups-core.mjs'
import { readViralConfig, writeViralConfig, SUPPORTED_PLATFORMS } from '../viral-config-core.mjs'
import { readBenchConfig, writeBenchConfig, SUPPORTED_PLATFORMS as BENCH_SUPPORTED_PLATFORMS } from '../benchmark-config-core.mjs'
import { readFavoritesConfig, writeFavoritesConfig } from '../favorites-config-core.mjs'
import { addSkill, listImportable, readCapJson } from '../skills-core.mjs'
import { checkEnv } from '../env-core.mjs'
import { runSelfCheck } from '../selfcheck.mjs'
import { pickReason } from '../auto-run.mjs'
import { readRuns } from '../collect-runs.mjs'
import {
  readDelegations, planDelegation, delegationDict, upsertDelegation, removeDelegation, setEnabled, recentRuns, busyEpisodeText, delegateQueues,
} from '../delegate-core.mjs'
import {
  cancelTasksForDelegation,
  getDelegation,
  getDelegationStats,
  getDelegationSummary,
  listRuns,
  listTasks,
  listWorks,
} from '../delegation/delegation-db.mjs'
import { createExecutorAdapter } from '../delegation/agent-runtime.mjs'
import { parseCreationIntent } from '../delegation/intent-parser.mjs'
import { getDelegationTopicQueueView } from '../delegation/topic-engine.mjs'
import { activeContent, activeConfigRoot } from '../user-workspace.mjs'
import { resolveCreationKnowledgeAbs } from '../knowledge-paths.mjs'
import { GATES } from '../entitlement-core.mjs'


export function createDesktopAdminRoutes(deps) {
  const {
    root: ROOT, content: fallbackContent, remote: REMOTE,
    logger, json, readBody, errText, refresh, getDelegate,
    gate, tierOf,
  } = deps

  
  const denied = (req, res, gateName, ctx) => {
    const d = gate?.(req, gateName, ctx)
    if (!d) return false
    json(res, d.status, d.body)
    return true
  }

  const configRoot = () => activeConfigRoot(ROOT)

  
  function knowledgeMd(req, res, url) {
    if (REMOTE || configRoot() !== ROOT) return json(res, 404, { ok: false, error: '请在账号管理中查看创作设置' })
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    const f = url.searchParams.get('file') || ''
    if (!/^[^/\\]+\.md$/.test(f) || f.includes('..')) {
      return json(res, 400, { ok: false, error: 'file 只接受已登记的创作知识文件名' })
    }
    const abs = resolveCreationKnowledgeAbs(ROOT, f)
    if (!abs) return json(res, 404, { ok: false, error: `${f} 不在创作知识登记表或不存在` })
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.statusCode = 200
    
    res.end(readFileSync(abs, 'utf8').replace(/<!--[\s\S]*?-->/g, ''))
  }

  function extensionPath(req, res) {
    json(res, 200, { ok: true, dir: join(ROOT, 'extension') })
  }

  
  async function envReport(req, res) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    json(res, 200, await checkEnv({ root: configRoot() }))
  }

  
  let selfChecking = false
  async function selfCheck(req, res) {
    const dataRoot = configRoot()
    if (req.method === 'GET') {
      let last = null
      try { last = JSON.parse(readFileSync(join(dataRoot, 'metrics/selfcheck.json'), 'utf8')) } catch {  }
      return json(res, 200, last || { ok: false, at: '', items: [], never: true })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    if (selfChecking) return json(res, 409, { ok: false, error: '自检进行中，等出结果后再试' })
    selfChecking = true
    try {
      json(res, 200, await runSelfCheck({ root: dataRoot, logger }))
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    } finally {
      selfChecking = false
    }
  }

  
  async function accountsApi(req, res) {
    const cfg = configRoot()
    if (req.method === 'GET') {
      try {
        return json(res, 200, { ok: true, platforms: accountCatalog(ROOT, cfg), groups: readGroups(cfg).map(({ id, name }) => ({ id, name })) })
      } catch (e) {
        return json(res, 400, { ok: false, error: errText(e) })
      }
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const { action, nickname, id, group, name, mode } = JSON.parse((await readBody(req)) || '{}')
      if (action === 'group-add' || action === 'group-rename' || action === 'group-delete') {
        if (action === 'group-add' && denied(req, res, GATES.GROUP, { groups: readGroups(cfg).length })) return
        const g = action === 'group-add'
          ? addGroup({ name }, cfg)
          : action === 'group-rename'
            ? renameGroup({ id, name }, cfg)
            : deleteGroup({ id }, cfg)
        logger.info(`[accounts] ${action} ${JSON.stringify(g)}`)
        json(res, 200, { ok: true, group: { id: g.id, name: g.name, moved: g.moved } })
        refresh()
        return
      }
      if (action === 'set-publish-mode' && mode === 'schedule' && denied(req, res, GATES.SCHEDULE)) return
      const account = action === 'rename'
        ? renameAccount({ id, nickname }, cfg)
        : action === 'set-group'
          ? setAccountGroup({ id, group }, cfg)
          : action === 'set-publish-mode'
            ? setAccountPublishMode({ id, mode }, cfg)
            : (() => { throw new Error('action 只有 rename / set-group / set-publish-mode / group-add / group-rename / group-delete') })()
      logger.info(`[accounts] ${action} ${account.id}（${account.nickname}）`)
      json(res, 200, { ok: true, account })
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function viralConfigApi(req, res) {
    const cfgRoot = configRoot()
    if (req.method === 'GET') {
      const config = readViralConfig(cfgRoot) || readViralConfig(ROOT)
      if (!config) return json(res, 400, { ok: false, error: '采集配置读取失败，请稍后重试' })
      return json(res, 200, {
        ok: true,
        config: {
          keywords: config.keywords || [],
          platforms: config.platforms || [],
          minLikes: config.minLikes ?? 0,
          minComments: config.minComments ?? 0,
          withinDays: config.withinDays ?? 0,
          dailyLimitPerPlatform: config.dailyLimitPerPlatform ?? 0,
          skipFaces: config.skipFaces !== false,
        },
        supportedPlatforms: SUPPORTED_PLATFORMS,
      })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      if (denied(req, res, GATES.COLLECT)) return
      const p = JSON.parse((await readBody(req)) || '{}')
      const config = writeViralConfig(p, cfgRoot)
      logger.info(`[viral-config] 采集条件已更新：${(config.keywords || []).length} 词 / ${(config.platforms || []).join('+')} / ≥${config.minLikes} 赞`)
      json(res, 200, { ok: true, config })
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function benchConfigApi(req, res) {
    const cfgRoot = configRoot()
    if (req.method === 'GET') {
      const config = readBenchConfig(cfgRoot) || readBenchConfig(ROOT)
      if (!config) return json(res, 400, { ok: false, error: '对标配置读取失败，请稍后重试' })
      return json(res, 200, {
        ok: true,
        config: {
          keywords: config.keywords || [],
          platforms: config.platforms || [],
          minFollowers: config.minFollowers ?? 0,
          maxInactiveDays: config.maxInactiveDays ?? 0,
          dailyLimitPerPlatform: config.dailyLimitPerPlatform ?? 0,
        },
        supportedPlatforms: BENCH_SUPPORTED_PLATFORMS,
      })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      if (denied(req, res, GATES.COLLECT)) return
      const p = JSON.parse((await readBody(req)) || '{}')
      const config = writeBenchConfig(p, cfgRoot)
      logger.info(`[benchmark-config] 对标条件已更新：${(config.keywords || []).length} 词 / ${(config.platforms || []).join('+')} / ≥${config.minFollowers} 粉`)
      json(res, 200, { ok: true, config })
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function favoritesConfigApi(req, res) {
    const cfgRoot = configRoot()
    if (req.method === 'GET') {
      const config = readFavoritesConfig(cfgRoot) || readFavoritesConfig(ROOT)
      if (!config) return json(res, 400, { ok: false, error: '收藏配置读取失败，请稍后重试' })
      return json(res, 200, {
        ok: true,
        config: { albums: config.albums || [], platforms: config.platforms || [] },
        supportedPlatforms: SUPPORTED_PLATFORMS,
      })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      if (denied(req, res, GATES.COLLECT)) return
      const p = JSON.parse((await readBody(req)) || '{}')
      const config = writeFavoritesConfig(p, cfgRoot)
      logger.info(`[favorites-config] 收藏条件已更新：${config.albums.join('、')} / ${(config.platforms || []).join('+')}`)
      json(res, 200, { ok: true, config })
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  
  async function delegateApi(req, res) {
    const delegate = getDelegate()
    // 指认一条不在表里的委托，所有动作回同一句话：界面只看这一句就知道那一行已经没了
    const gone = { ok: false, error: '这条委托已经不在列表里了，刷新一下再看' }
    const knownId = (id) => readDelegations(ROOT).some((d) => d.id === id)
    const execFallback = () => createExecutorAdapter({ root: ROOT, logger })
    const buildGetPayload = () => {
      const execState = delegate?.executorStatus?.() || (() => {
        const ad = execFallback()
        return { executors: ad.listConfiguredAgents(), capabilities: ad.detectCapabilities() }
      })()
      const waitingQueue = delegate?.waiting?.() || listTasks({ status: 'waiting', limit: 20 }, ROOT).map((t) => ({
        taskId: t.id,
        delegationId: t.delegationId,
        triggerType: t.triggerType,
        availableAt: t.availableAt,
        attempt: t.attempt,
        maxAttempts: t.maxAttempts,
        resumeStage: t.resumeStage,
        error: t.error,
      }))
      const delegationsList = readDelegations(ROOT)
      const topicQueues = {}
      const statsByDlg = {}
      for (const d of delegationsList) {
        topicQueues[d.id] = (delegate?.queueView ? delegate.queueView(d.id) : getDelegationTopicQueueView(d, ROOT)).slice(0, 30)
        statsByDlg[d.id] = delegate?.statsFor ? delegate.statsFor(d.id) : getDelegationStats(d.id, ROOT)
      }
      return {
        ok: true,
        mode: REMOTE ? 'remote' : 'local',
        delegations: delegationsList,
        running: delegate?.current?.() || [],
        waitingQueue,
        recent: recentRuns(ROOT),
        runs: listRuns({ limit: 80 }, ROOT),
        works: listWorks({ limit: 120 }, ROOT),
        summary: getDelegationSummary(ROOT),
        executors: execState.executors,
        capabilities: execState.capabilities,
        queues: delegateQueues(ROOT),
        topicQueues,
        statsByDlg,
      }
    }
    if (req.method === 'GET') {
      try {
        return json(res, 200, buildGetPayload())
      } catch (e) {
        return json(res, 500, { ok: false, error: errText(e) })
      }
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const raw = await readBody(req)
      if (REMOTE) return json(res, 409, { ok: false, error: '网页版不支持创作委托：写稿与保存草稿需要本机浏览器。' })
      const p = JSON.parse(raw || '{}')
      if (['save', 'enable', 'run-now', 'retry', 'recreate', 'publish-work', 'republish', 'promote-trial-work', 'save-as-recurring', 'queue-reorder', 'queue-remove', 'queue-fill'].includes(p.action) && denied(req, res, GATES.AUTO_COLLECT)) return
      if (p.action === 'save') {
        const next = planDelegation(p.delegation, delegationDict(ROOT), ROOT)
        const delegations = upsertDelegation(next, ROOT)
        let trial = null
        if (p.runTrial && delegate?.triggerManual) {
          trial = delegate.triggerManual(next.id, { dryRun: true, triggerType: 'trial' })
        }
        return json(res, 200, { ok: true, id: next.id, delegations, trial, ...buildGetPayload() })
      }
      if (p.action === 'duplicate') {
        const id = String(p.id || '')
        const src = getDelegation(id, ROOT)
        if (!src) return json(res, 400, gone)
        const copy = planDelegation({
          ...src,
          id: undefined,
          name: `${src.name}（副本）`.slice(0, 40),
          status: 'paused',
          enabled: false,
          trialPassed: false,
          consecutiveFailures: 0,
          lastErrorCode: '',
          lastError: '',
          lastSuggestion: '',
        }, delegationDict(ROOT), ROOT)
        const delegations = upsertDelegation(copy, ROOT)
        return json(res, 200, { ok: true, id: copy.id, delegations, ...buildGetPayload() })
      }
      if (p.action === 'delete') {
        const id = String(p.id || '')
        if (!knownId(id)) return json(res, 400, gone)
        try { delegate?.requestStop?.(id) } catch {}
        try { cancelTasksForDelegation(id, ROOT) } catch {}
        return json(res, 200, { ok: true, delegations: removeDelegation(id, ROOT), ...buildGetPayload() })
      }
      if (p.action === 'enable') {
        const id = String(p.id || '')
        if (!knownId(id)) return json(res, 400, gone)
        if (!p.enabled) {
          try { delegate?.requestStop?.(id) } catch {}
          try { cancelTasksForDelegation(id, ROOT) } catch {}
        }
        return json(res, 200, { ok: true, delegations: setEnabled(id, !!p.enabled, ROOT), ...buildGetPayload() })
      }
      if (p.action === 'stop') return json(res, 200, { ok: true, stopped: !!delegate?.requestStop?.(String(p.id || '')) })
      if (p.action === 'run-now') {
        if (!delegate?.run && !delegate?.triggerManual) {
          return json(res, 409, { ok: false, error: '这台机器尚未接入委托运行时（定时任务未启动），请刷新后重试。' })
        }
        const id = String(p.id || '')
        if (!knownId(id)) return json(res, 400, gone)
        const busy = (delegate.current?.() || [])[0]
        if (busy) return json(res, 409, { ok: false, error: busyEpisodeText(busy.name) })
        const out = delegate.triggerManual
          ? delegate.triggerManual(id, { dryRun: !!p.dryRun, triggerType: p.dryRun ? 'trial' : 'manual' })
          : (() => {
              delegate
                .run({ task: `delegate:${id}`, name: `manual:${id}`, at: '--', arg: p.dryRun ? 'dry-run' : undefined })
                .catch((e) => logger.info(`[delegate] 手动这一集出岔：${errText(e)}`))
              return { ok: true, started: true }
            })()
        if (out && !out.ok) return json(res, out.busy ? 409 : 400, out)
        return json(res, 200, { ok: true, started: true, ...(out || {}) })
      }
      if (p.action === 'retry') {
        if (!delegate?.retryRun) {
          return json(res, 409, { ok: false, error: '这台机器尚未接入委托运行时，无法发起重试' })
        }
        const resRetry = await delegate.retryRun(String(p.runId || ''), { resumeStage: String(p.resumeStage || '') })
        if (!resRetry?.ok) return json(res, resRetry?.busy ? 409 : 400, resRetry)
        return json(res, 200, { ok: true, ...resRetry })
      }
      if (p.action === 'recreate') {
        if (!delegate?.recreateRun) {
          return json(res, 409, { ok: false, error: '这台机器尚未接入委托运行时，无法发起重新创作' })
        }
        const resRec = delegate.recreateRun(String(p.runId || ''))
        if (!resRec?.ok) return json(res, resRec?.busy ? 409 : 400, resRec)
        return json(res, 200, { ok: true, ...resRec })
      }
      if (p.action === 'review-work') {
        if (delegate?.reviewWork) {
          const resRev = delegate.reviewWork(String(p.workId || ''), { action: String(p.reviewAction || ''), note: String(p.note || '') })
          if (!resRev?.ok) return json(res, 400, resRev)
          return json(res, 200, { ok: true, work: resRev.work, ...buildGetPayload() })
        }
        return json(res, 409, { ok: false, error: '委托运行时未启动，无法保存审核结果' })
      }
      if (p.action === 'publish-work' || p.action === 'republish') {
        if (!delegate?.publishWork) {
          return json(res, 409, { ok: false, error: '委托运行时未启动，无法执行发布' })
        }
        const resPub = await delegate.publishWork(String(p.workId || ''), {
          mode: String(p.mode || 'draft'),
          accounts: Array.isArray(p.accounts) ? p.accounts : [],
          onlyFailed: !!p.onlyFailed,
        })
        if (!resPub?.ok) return json(res, 400, { ...resPub, ...buildGetPayload() })
        return json(res, 200, { ok: true, ...resPub, ...buildGetPayload() })
      }
      if (p.action === 'parse-intent') {
        const resParse = delegate?.parseIntent
          ? await delegate.parseIntent(String(p.prompt || ''), { useLlm: !!p.useLlm })
          : await parseCreationIntent({ prompt: String(p.prompt || ''), root: ROOT, useLlm: false })
        if (!resParse?.ok) return json(res, 400, resParse)
        return json(res, 200, resParse)
      }
      if (p.action === 'promote-trial-work') {
        if (!delegate?.promoteTrial) {
          return json(res, 409, { ok: false, error: '委托运行时未启动，无法转正试运行作品' })
        }
        const resProm = delegate.promoteTrial(String(p.workId || ''))
        if (!resProm?.ok) return json(res, 400, resProm)
        return json(res, 200, { ok: true, work: resProm.work, ...buildGetPayload() })
      }
      if (p.action === 'save-as-recurring') {
        if (!delegate?.saveAsRecurring) {
          return json(res, 409, { ok: false, error: '委托运行时未启动，无法转为周期委托' })
        }
        const resRec = delegate.saveAsRecurring(String(p.id || ''), {
          frequency: p.frequency || null,
          enable: p.enable !== false,
        })
        if (!resRec?.ok) return json(res, 400, resRec)
        return json(res, 200, { ok: true, id: resRec.id, delegation: resRec.delegation, ...buildGetPayload() })
      }
      if (p.action === 'queue-reorder') {
        if (!delegate?.queueReorder) return json(res, 409, { ok: false, error: '委托运行时未启动' })
        const resOrd = delegate.queueReorder(String(p.delegationId || ''), Array.isArray(p.items) ? p.items : [])
        return json(res, 200, { ok: true, ...resOrd, ...buildGetPayload() })
      }
      if (p.action === 'queue-remove') {
        if (!delegate?.queueRemove) return json(res, 409, { ok: false, error: '委托运行时未启动' })
        const resRm = delegate.queueRemove(String(p.delegationId || ''), p.item || {})
        return json(res, 200, { ok: true, ...resRm, ...buildGetPayload() })
      }
      if (p.action === 'queue-fill') {
        if (!delegate?.queueFill) return json(res, 409, { ok: false, error: '委托运行时未启动' })
        const resFill = await delegate.queueFill(String(p.delegationId || ''), { count: Number(p.count) || 3 })
        return json(res, 200, { ok: true, ...resFill, ...buildGetPayload() })
      }
      if (p.action === 'probe-executor') {
        const resProbe = delegate?.probeExecutor
          ? await delegate.probeExecutor(String(p.executorId || ''))
          : await execFallback().probeExecutor(String(p.executorId || ''))
        return json(res, 200, { ok: true, ...resProbe, ...buildGetPayload() })
      }
      return json(res, 400, { ok: false, error: `未知动作：${p.action}` })
    } catch (e) {
      return json(res, 400, { ok: false, error: errText(e) })
    }
  }


  
  const VIA_CN = { github: 'GitHub', google: 'Google', wechat: '微信', mail: '邮箱验证码' }

  async function adminUsers(req, res) {
    const list = () =>
      Object.values(readUsers())
        .map((u) => ({
          id: u.id,
          name: u.name || '',
          email: u.email || '',
          createdAt: u.createdAt || '',
          credits: peekBalance(u.id),
          via: VIA_CN[u.githubId ? 'github' : u.googleId ? 'google' : u.wechatId ? 'wechat' : 'mail'],
        }))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    if (req.method === 'GET') return json(res, 200, { ok: true, users: list() })
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const { id } = JSON.parse((await readBody(req)) || '{}')
      const users = readUsers()
      const key = Object.keys(users).find((k) => users[k].id === String(id || ''))
      if (!key) return json(res, 200, { ok: false, error: '这个账号已经不在列表里了' })
      delete users[key]
      await writeUsers(users)
      return json(res, 200, { ok: true, users: list() })
    } catch (e) {
      return json(res, 200, { ok: false, error: errText(e) })
    }
  }

  async function adminAutoRun(req, res) {
    const cfgPath = join(ROOT, 'config', 'auto-run.json')
    const statePath = join(ROOT, 'metrics', 'auto-run.json')
    const readCfg = () => {
      try {
        return JSON.parse(readFileSync(cfgPath, 'utf8'))
      } catch {
        return null
      }
    }
    const readState = () => {
      try {
        return JSON.parse(readFileSync(statePath, 'utf8'))
      } catch {
        return {}
      }
    }
    const reply = (cfg) => {
      
      const since = Date.now() - 8 * 86_400_000
      const dayOf = new Map()
      for (const rec of Object.values(readState())) {
        for (const [day, d] of Object.entries(rec)) {
          if (d?.task && d.at >= since) dayOf.set(`${d.task}|${day}`, d)
        }
      }
      const runs = {}
      const seen = new Set()
      for (const r of readRuns(ROOT)) {
        if (!r?.task || !(r.finishedAt >= since)) continue
        seen.add(`${r.task}|${r.day}`)
        const diary = dayOf.get(`${r.task}|${r.day}`)
        const reason = r.ok
          ? ''
          : diary?.note || (r.stopped ? '在界面上按了停止，这次未运行完' : pickReason(r.tail) || '中途退出')
        ;(runs[r.task] ||= []).push({
          day: r.day,
          at: r.finishedAt,
          ok: !!r.ok,
          stopped: !!r.stopped,
          reason,
          counts: r.counts && Object.keys(r.counts).length ? r.counts : null,
        })
      }
      for (const [key, d] of dayOf) {
        const [task, day] = key.split('|')
        if (seen.has(key) || !d.finishedAt || !['ok', 'failed', 'stopped'].includes(d.outcome)) continue
        ;(runs[task] ||= []).push({
          day,
          at: d.finishedAt,
          ok: d.outcome === 'ok',
          stopped: d.outcome === 'stopped',
          reason: d.note || '',
          counts: null,
        })
      }
      for (const list of Object.values(runs)) list.sort((a, b) => b.at - a.at)
      
      const today = {}
      const day = new Date().toLocaleDateString('en-CA')
      for (const d of dayOf.values()) {
        if (d.outcome === 'skipped') today[d.task] = d.note || '今天跳过了'
      }
      json(res, 200, {
        ok: true,
        cooldownMin: Number(cfg?.cooldownMin) || 0,
        
        jobs: (cfg?.jobs || []).map((j) => ({ ...j, enabled: j.enabled !== false })),
        today,
        runs,
      })
    }
    if (req.method === 'GET') {
      const cfg = readCfg()
      return cfg ? reply(cfg) : json(res, 200, { ok: false, error: '这台机器上没有定时任务配置' })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const { task, enabled } = JSON.parse((await readBody(req)) || '{}')
      if (enabled === true && denied(req, res, GATES.AUTO_COLLECT)) return
      const cfg = readCfg()
      const job = (cfg?.jobs || []).find((j) => j.task === String(task || ''))
      if (!job) return json(res, 200, { ok: false, error: '定时任务里没有这一项' })
      job.enabled = !!enabled
      const tmp = `${cfgPath}.${process.pid}.tmp`
      writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`)
      renameSync(tmp, cfgPath)
      return reply(cfg)
    } catch (e) {
      return json(res, 200, { ok: false, error: errText(e) })
    }
  }

  
  async function skillsApi(req, res) {
    if (req.method === 'GET') {
      const stages = (readCapJson(ROOT)?.stages || []).map((s) => s.stage)
      return json(res, 200, { ok: true, stages, candidates: listImportable(ROOT) })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      return json(res, 200, { ok: true, added: addSkill(ROOT, p) })
    } catch (e) {
      return json(res, 200, { ok: false, error: errText(e) })
    }
  }


  function dirSizeBytes(dir, maxDepth = 4) {
    if (!dir || !existsSync(dir) || maxDepth < 0) return 0
    let total = 0
    try {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isSymbolicLink()) continue
        if (e.isDirectory()) total += dirSizeBytes(p, maxDepth - 1)
        else if (e.isFile()) {
          try { total += statSync(p).size } catch {}
        }
      }
    } catch {}
    return total
  }

  function storageCacheDirs(wsRoot) {
    return [
      join(wsRoot, 'tmp'),
      join(wsRoot, '.cache'),
      join(ROOT, 'tmp/render-cache'),
      join(ROOT, 'metrics/tmp'),
    ]
  }

  async function storageApi(req, res) {
    const wsRoot = configRoot()
    if (req.method === 'GET') {
      const workspaceBytes = dirSizeBytes(wsRoot, 5)
      const cacheBytes = storageCacheDirs(wsRoot).reduce((sum, d) => sum + dirSizeBytes(d, 4), 0)
      return json(res, 200, {
        ok: true,
        workspaceDir: wsRoot,
        workspaceBytes,
        cacheBytes,
      })
    }
    return json(res, 405, { ok: false, error: 'GET only' })
  }

  async function clearStorageCacheApi(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    const wsRoot = configRoot()
    let freedBytes = 0
    for (const dir of storageCacheDirs(wsRoot)) {
      if (!existsSync(dir)) continue
      const sz = dirSizeBytes(dir, 4)
      try {
        for (const e of readdirSync(dir)) {
          rmSync(join(dir, e), { recursive: true, force: true })
        }
        freedBytes += sz
      } catch {}
    }
    logger.info(`[storage] 清理临时缓存释放 ${freedBytes} 字节`)
    return json(res, 200, {
      ok: true,
      freedBytes,
      workspaceBytes: dirSizeBytes(wsRoot, 5),
      cacheBytes: storageCacheDirs(wsRoot).reduce((sum, d) => sum + dirSizeBytes(d, 4), 0),
    })
  }

  return {
    knowledgeMd, extensionPath,
    envReport, selfCheck, accountsApi,
    viralConfigApi, benchConfigApi, favoritesConfigApi,
    delegateApi, adminUsers, adminAutoRun, skillsApi,
    storageApi, clearStorageCacheApi,
  }
}
