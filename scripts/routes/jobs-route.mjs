
import { spawn } from 'node:child_process'
import { nodeExecutable, nodeEnv } from '../desktop/node-runtime.mjs'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { holdJob, runningJobs, stopJob } from '../run-jobs.mjs'
import { slotDecision } from '../sync-slot.mjs'
import { pickReason } from '../auto-run.mjs'
import { humanize, classify, stepHint, egoCrash, requiresBrowserAction } from '../error-catalog.mjs'
import { loginJobResult, loginQrIsCurrent } from '../login-session.mjs'
import { buildRun, appendRun, isCollectionTask } from '../collect-runs.mjs'
import { accountFromRel, buildVideoPublishPayload, contentDataRoot, draftVideoOf, listAccounts } from '../collect-note-core.mjs'
import { canSubmitPublish, platformTemplates } from '../accounts-core.mjs'
import { holdSlot, slotBusy } from '../env/slot-lock.mjs'
import { GATES } from '../entitlement-core.mjs'
import { activeWorkspaceRoot } from '../user-workspace.mjs'

export const AUTH_TASKS = new Set(['login', 'login-new', 'open-backend'])
export const isAuthTask = (task) => AUTH_TASKS.has(task)
export function authSlotKey(task, arg) {
  const key = String(arg || '').trim()
  if (!key) return ''
  if (task === 'login' || task === 'open-backend') return `account:${key}`
  if (task === 'login-new') return `new:${key}`
  return ''
}

export function createJobsRoutes(deps) {
  const {
    root: ROOT, logger, json, readBody, errText, refresh,
    SYNC_TASKS, taskCn, ARG_RE, ARG_ASK,
    SYNC_STOP_FILE, SYNC_PROGRESS_FILE, PRESS_PREVIEW, PRESS_SIGNAL,
    readRunProgress, readStopSignal, loginSignalFile, scheduleGate,
    favoriteSourcePending, teardownFavoritePending,
    getPushBusyLabel,
    gate, activationUser, noteActivation,
    spawn: spawnImpl = spawn,
  } = deps

  
  const denied = (req, res, gateName, ctx) => {
    const d = gate?.(req, gateName, ctx)
    if (!d) return false
    json(res, d.status, d.body)
    return true
  }

  let syncJob = null
  let pendingHand = null
  let lastStartedAt = 0
  const nextStartedAt = () => {
    const now = Date.now()
    lastStartedAt = now > lastStartedAt ? now : lastStartedAt + 1
    return lastStartedAt
  }
  
  const authJobs = new Map()
  
  const jobsByStartedAt = new Map()
  const lastJob = new Map()

  function rememberJob(job) {
    jobsByStartedAt.set(job.startedAt, job)
    if (jobsByStartedAt.size > 100) {
      for (const [at, item] of jobsByStartedAt) {
        if (item.finishedAt !== null) {
          jobsByStartedAt.delete(at)
          if (jobsByStartedAt.size <= 100) break
        }
      }
    }
  }

  function activeSyncJob() {
    return syncJob
  }

  function authDisplayLabel(task, arg) {
    const raw = String(arg || '').trim()
    if (!raw || task === 'login-new') return raw || taskCn(task)
    try {
      const a = listAccounts(contentDataRoot()).find((x) => x.key === raw || x.id === raw)
      if (a) return a.nickname ? `${a.platform}·${a.nickname}` : a.platform
    } catch {  }
    return raw
  }

  
  function takeStep(job, chunk) {
    job.lineBuf = (job.lineBuf || '') + chunk
    const lines = job.lineBuf.split('\n')
    job.lineBuf = lines.pop() || ''
    for (const line of lines) {
      const m = line.match(/^\[sync:step\] (\{.*\})$/)
      if (!m) continue
      try {
        const s = JSON.parse(m[1])
        const state = s.state === 'skip' ? 'skip' : s.state === 'error' ? 'error' : 'ok'
        const count = Number.isFinite(Number(s.count)) && s.count != null ? Number(s.count) : undefined
        if (s.platform) job.steps[s.platform] = { state, note: String(s.note || '').slice(0, 160), ...(count == null ? {} : { count }) }
      } catch {  }
    }
  }

  function findJobByStartedAt(wantAt) {
    if (!wantAt) return activeSyncJob()
    return jobsByStartedAt.get(wantAt)
      || (syncJob && syncJob.startedAt === wantAt ? syncJob : null)
      || [...lastJob.values()].find((j) => j.startedAt === wantAt)
      || null
  }

  async function runScript(req, res) {
    if (req.method === 'GET') {
      
      const wantAt = Number((req.url.match(/startedAt=(\d+)/) || [])[1]) || 0
      const source = findJobByStartedAt(wantAt)
      const running = !!source && source.finishedAt === null
      
      const prog = running ? readRunProgress(source.task, source.progressFile) : null
      const merged = { ...(source?.steps || {}), ...(prog?.steps || {}) }
      
      const steps = Object.entries(merged).map(([platform, s]) => {
        if (s.state !== 'error') return { platform, ...s }
        const hint = stepHint(s.note, source.task)
        return { platform, ...s, note: hint.note, code: hint.code, action: hint.action }
      })
      const job = source && {
        ...source, running, tail: source.tail.slice(-600), lineBuf: undefined,
        signalFile: undefined, qrFile: undefined, progressFile: undefined, slotKey: undefined,
        steps,
        progress: prog ? { platforms: prog.platforms || [], current: prog.current || null, updatedAt: prog.updatedAt || 0 } : null,
      }
      
      if (job && !job.running && isAuthTask(job.task)) {
        job.result = loginJobResult(source)
        if (!job.result.ok) Object.assign(job, job.result)
      } else if (job && !job.running && job.exitCode !== 0) {
        const crash = egoCrash(source.tail)
        if (!source.stopped && requiresBrowserAction(crash.code)) {
          Object.assign(job, humanize({ ok: false, ...crash }))
        } else {
          const reason = pickReason(job.tail)
          Object.assign(job, humanize({
            ok: false,
            error: source.stopped ? '已停止' : reason || '操作未完成',
            code: source.stopped ? undefined : classify(reason) || crash.code || undefined,
          }))
        }
      }
      json(res, 200, { ok: true, job })
      return
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    const { task, arg } = JSON.parse((await readBody(req)) || '{}')
    const cfg = SYNC_TASKS[task]
    if (!cfg) return json(res, 400, { ok: false, error: `未知的同步任务：${task}` })
    const kind = cfg.argKind || 'key'
    if (cfg.argRequired && !arg) {
      const ask = { url: '先把链接粘进来', platform: '先选一个平台', kw: '先输入关键词' }[kind]
      return json(res, 400, { ok: false, error: ask || `${task} 需要平台 key` })
    }
    if (arg && !ARG_RE[kind].test(String(arg))) return json(res, 400, { ok: false, error: ARG_ASK[kind] })
    
    if (task === 'login-new' && denied(req, res, GATES.ACCOUNT, { accounts: listAccounts(contentDataRoot()).length })) return

    
    if (isAuthTask(task)) {
      const slotKey = authSlotKey(task, arg)
      const existing = authJobs.get(slotKey)
      if (existing && existing.finishedAt === null) {
        return json(res, 409, { ok: false, busy: true, error: `${authDisplayLabel(task, arg)} 正在${taskCn(existing.task)}，请等待完成` })
      }
      if (task !== 'login-new' && slotBusy(String(arg))) {
        return json(res, 409, { ok: false, busy: true, error: `${authDisplayLabel(task, arg)} 正在执行其他任务，请等待完成` })
      }
      const startedAt = launchAuthJob(task, arg, {
        slotKey, startedAt: nextStartedAt(), userId: activationUser?.(req) || null,
      })
      return json(res, 200, { ok: true, startedAt })
    }

    const running = syncJob && syncJob.finishedAt === null ? syncJob : null
    if (running) {
      const slot = slotDecision({ task, running, queued: pendingHand })
      if (slot.action === 'yield') {
        
        pendingHand = { task, arg: arg || null, startedAt: nextStartedAt(), userId: activationUser?.(req) || null }
        writeFileSync(SYNC_STOP_FILE, running.task)
        running.stopping = true
        logger.info(`[sync] ${taskCn(task)} 让路：叫停 ${taskCn(running.task)}`)
        return json(res, 200, { ok: true, startedAt: pendingHand.startedAt, yielding: true })
      }
      return json(res, 409, { ok: false, busy: true, error: `已有同步进行中：${taskCn(running.task)}` })
    }
    if (task === 'press-publish') {
      const busyWith = getPushBusyLabel()
      if (busyWith) return json(res, 409, { ok: false, busy: true, error: `${busyWith}正在进行，等它结束再发布` })
    }
    json(res, 200, { ok: true, startedAt: launchSync(task, arg, nextStartedAt(), activationUser?.(req) || null) })
  }

  function childArgsFor(task, arg) {
    const cfg = SYNC_TASKS[task]
    return cfg.argFlag && arg
      ? [...cfg.args, '--args', cfg.argFlag, String(arg), ...(cfg.scriptArgs || [])]
      : cfg.args
  }

  
  function launchAuthJob(task, arg, { slotKey, startedAt, userId = null }) {
    const cfg = SYNC_TASKS[task]
    const jobDir = mkdtempSync(join(tmpdir(), 'loop-login-'))
    const signalFile = join(jobDir, 'signal')
    const qrFile = join(jobDir, 'qr.png')
    const progressFile = join(jobDir, 'progress.json')

    const displayLabel = authDisplayLabel(task, arg)
    const releaseAccountSlot = task !== 'login-new'
      ? holdSlot(String(arg), `「${displayLabel}」${taskCn(task)}`)
      : () => {}

    const thisJob = {
      task, label: taskCn(task), arg: arg || null, startedAt, finishedAt: null,
      exitCode: null, signal: null, tail: '', steps: {}, stopped: false, stopping: false,
      limitMs: cfg.timeoutMs, userId, slotKey, signalFile, qrFile, progressFile, uniqueQrFile: true,
    }
    authJobs.set(slotKey, thisJob)
    rememberJob(thisJob)

    const wsRoot = activeWorkspaceRoot('')
    const dataRoot = wsRoot || ROOT
    logger.info(`[sync] ${task} 启动(${arg || ''})（ego Profile）`)
    const child = spawnImpl(nodeExecutable, childArgsFor(task, arg), {
      cwd: ROOT, windowsHide: true,
      env: {
        ...nodeEnv(),
        MEDIA_HUB_ROOT: ROOT,
        ...(wsRoot ? { MEDIA_HUB_USER_WORKSPACE: wsRoot } : {}),
        MEDIA_HUB_TASK: task,
        MEDIA_HUB_LOGIN_SIGNAL: signalFile,
        MEDIA_HUB_LOGIN_QR: qrFile,
        MEDIA_HUB_PROGRESS_FILE: progressFile,
      },
    })

    let loginOutput = ''
    const receive = (c) => {
      thisJob.tail = (thisJob.tail + c).slice(-4000)
      loginOutput += c
      takeStep(thisJob, String(c))
    }
    child.stdout?.on('data', receive)
    child.stderr?.on('data', receive)
    const killer = setTimeout(() => child.kill('SIGKILL'), cfg.timeoutMs)

    const releaseJob = holdJob(`auth:${slotKey}`, {
      label: `${displayLabel} · ${taskCn(task)}`,
      key: task,
      startedAt: thisJob.startedAt,
      limitMs: cfg.timeoutMs,
      stop: () => {
        thisJob.stopping = true
        if (task === 'open-backend') {
          child.kill('SIGTERM')
        } else {
          try { writeFileSync(signalFile, 'cancel') } catch { child.kill('SIGTERM') }
        }
      },
    })

    let settled = false
    const finish = (code, signal, spawnErr = null) => {
      if (settled) return
      settled = true
      releaseJob()
      releaseAccountSlot()
      clearTimeout(killer)
      if (authJobs.get(slotKey) === thisJob) authJobs.delete(slotKey)
      if (spawnErr) {
        const msg = errText(spawnErr)
        thisJob.tail = (thisJob.tail + msg).slice(-4000)
        loginOutput += msg
      }
      thisJob.finishedAt = Date.now()
      thisJob.exitCode = code
      thisJob.signal = signal || null
      thisJob.stopped = !!thisJob.stopping
      thisJob.result = loginJobResult({ exitCode: code, tail: loginOutput })
      loginOutput = ''
      lastJob.set(task, thisJob)
      logger.info(`[sync] ${task} 结束(${arg || ''}) exit=${code}${signal ? ` signal=${signal}` : ''}${thisJob.stopped ? '（人工停止）' : ''}`)
      try {
        mkdirSync(join(dataRoot, 'metrics'), { recursive: true })
        appendFileSync(join(dataRoot, 'metrics', 'run-log.jsonl'), `${JSON.stringify({
          at: new Date(thisJob.startedAt).toISOString(), task, arg: arg || null, exitCode: code, signal: signal || null, stopped: thisJob.stopped,
          secs: Math.round((thisJob.finishedAt - thisJob.startedAt) / 1000), tail: thisJob.tail,
        })}\n`)
      } catch {  }
      rmSync(jobDir, { recursive: true, force: true })
      if (code === 0) refresh(wsRoot)
    }

    child.on('error', (e) => finish(1, null, e))
    child.on('close', (code, signal) => finish(code, signal))
    return thisJob.startedAt
  }

  function drainPendingHand() {
    if (!pendingHand) return
    const hand = pendingHand
    pendingHand = null
    launchSync(hand.task, hand.arg, hand.startedAt, hand.userId || null)
  }

  
  function launchSync(task, arg, startedAt, userId = null, wsOverride = '') {
    const cfg = SYNC_TASKS[task]
    const wsRoot = wsOverride || activeWorkspaceRoot('')
    const dataRoot = wsRoot || ROOT
    try {
      rmSync(SYNC_STOP_FILE)
    } catch {  }
    try {
      rmSync(SYNC_PROGRESS_FILE)
    } catch {  }
    syncJob = { task, label: taskCn(task), arg: arg || null, startedAt, finishedAt: null, exitCode: null, signal: null, tail: '', steps: {}, stopped: false, stopping: false, limitMs: cfg.timeoutMs, userId }
    const thisJob = syncJob
    rememberJob(thisJob)
    logger.info(`[sync] ${task} 启动`)
    const child = spawnImpl(nodeExecutable, childArgsFor(task, arg), {
      cwd: ROOT, windowsHide: true,
      env: {
        ...nodeEnv(),
        MEDIA_HUB_ROOT: ROOT,
        ...(wsRoot ? { MEDIA_HUB_USER_WORKSPACE: wsRoot } : {}),
        MEDIA_HUB_TASK: task,
      },
    })
    const receive = (c) => {
      thisJob.tail = (thisJob.tail + c).slice(-4000)
      takeStep(thisJob, String(c))
    }
    child.stdout?.on('data', receive)
    
    child.stderr?.on('data', receive)
    const killer = setTimeout(() => child.kill('SIGKILL'), cfg.timeoutMs)
    
    const releaseJob = holdJob('sync', {
      label: taskCn(task), key: task, startedAt: syncJob.startedAt, limitMs: cfg.timeoutMs,
      
      stop: () => { writeFileSync(SYNC_STOP_FILE, task); thisJob.stopping = true },
    })
    child.on('close', (code, signal) => {
      releaseJob()
      clearTimeout(killer)
      const stopped = readStopSignal() === task
      thisJob.finishedAt = Date.now()
      thisJob.exitCode = code
      thisJob.signal = signal || null
      thisJob.stopped = stopped
      lastJob.set(task, thisJob)
      logger.info(`[sync] ${task} 结束 exit=${code}${signal ? ` signal=${signal}` : ''}${stopped ? '（人工停止）' : ''}`)
      
      try {
        mkdirSync(join(dataRoot, 'metrics'), { recursive: true })
        appendFileSync(join(dataRoot, 'metrics', 'run-log.jsonl'), `${JSON.stringify({
          at: new Date(thisJob.startedAt).toISOString(), task, arg: arg || null, exitCode: code, signal: signal || null, stopped,
          secs: Math.round((thisJob.finishedAt - thisJob.startedAt) / 1000), tail: thisJob.tail,
        })}\n`)
      } catch {  }
      try {
        rmSync(SYNC_STOP_FILE)
      } catch {  }
      
      if (task === 'press-publish') {
        try {
          const line = String(thisJob.tail || '').split('\n').filter((l) => l.startsWith('[press-publish] ')).pop()
          const out = line ? JSON.parse(line.slice('[press-publish] '.length)) : null
          if (out && (out.outcome === 'published' || out.outcome === 'scheduled')) {
            refresh(wsRoot)
            noteActivation?.(thisJob.userId, 'publish')
          }
        } catch {  }
      }
      if (isCollectionTask(task)) {
        try {
          const rec = buildRun({
            root: dataRoot, task, startedAt: thisJob.startedAt, finishedAt: thisJob.finishedAt,
            exitCode: code, stopped, steps: thisJob.steps, tail: thisJob.tail, arg: thisJob.arg || '',
          })
          appendRun(dataRoot, rec)
          
          refresh(wsRoot)
          logger.info(`[sync] ${task} 留痕：${rec.ok ? '成功' : rec.partial ? '部分成功' : rec.stopped ? '已停止' : '失败'}·${Object.keys(rec.platforms).length} 个平台`)
        } catch (e) {
          logger.info(`[sync] ${task} 留痕没写成：${errText(e)}`)
        }
      }
      if (task === 'favorites-source' && !stopped) {
        teardownFavoritePending().catch((e) => logger.info(`[teardown] 收藏笔记补拆失败：${errText(e)}`))
      }
      
      if (task === 'favorites' && !stopped && !pendingHand && favoriteSourcePending()) {
        logger.info('[sync] 同步收藏结束，自动接上下载素材')
        launchSync('favorites-source', null, nextStartedAt(), userId, wsRoot)
        return
      }
      if (pendingHand) drainPendingHand()
    })
    return thisJob.startedAt
  }

  
  async function stopScript(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    const { task, job } = JSON.parse((await readBody(req)) || '{}')
    const id = job || 'sync'
    if (id === 'sync' && task && syncJob && syncJob.finishedAt === null && syncJob.task !== task) {
      return json(res, 200, { ok: false, error: `当前进行的是「${taskCn(syncJob.task)}」，停的不是这一个` })
    }
    json(res, 200, stopJob(id))
  }

  
  function runningJobsApi(req, res) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    json(res, 200, { ok: true, jobs: runningJobs() })
  }

  
  async function loginSignal(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    const { action, value, startedAt } = JSON.parse((await readBody(req)) || '{}')
    let payload
    try {
      payload = loginSignalFile({ action, value })
    } catch (e) {
      return json(res, 400, { ok: false, error: errText(e) })
    }
    const wantAt = Number(startedAt) || 0
    
    if (action === 'cancel' && pendingHand && (!wantAt || pendingHand.startedAt === wantAt)) {
      const cancelled = {
        ...pendingHand, label: taskCn(pendingHand.task), finishedAt: Date.now(), exitCode: 0,
        tail: '{"ok":true,"outcome":"cancelled"}', steps: {}, stopped: true, stopping: false, limitMs: 0,
      }
      lastJob.set(pendingHand.task, cancelled)
      rememberJob(cancelled)
      pendingHand = null
      return json(res, 200, { ok: true, action })
    }
    const target = wantAt
      ? jobsByStartedAt.get(wantAt)
      : [...authJobs.values()].find((j) => j.finishedAt === null && ['login', 'login-new'].includes(j.task))
    const signalPath = target?.signalFile || '/tmp/media-hub-login-signal'
    try {
      writeFileSync(signalPath, payload)
    } catch (e) {
      return json(res, 200, { ok: false, error: errText(e) })
    }
    json(res, 200, { ok: true, action })
  }

  
  async function loginQr(req, res) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    try {
      const startedAt = Number(new URL(req.url, 'http://localhost').searchParams.get('startedAt'))
      const job = (startedAt && jobsByStartedAt.get(startedAt)) || syncJob
      const qrPath = job?.qrFile || '/tmp/media-hub-login-qr.png'
      if (!loginQrIsCurrent(job, startedAt, statSync(qrPath).mtimeMs)) throw new Error('二维码已失效')
      const buf = readFileSync(qrPath)
      
      const type = buf[0] === 0x89 ? 'image/png' : buf[0] === 0xff ? 'image/jpeg' : 'application/octet-stream'
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'Content-Length': buf.length,
      })
      res.end(buf)
    } catch {
      json(res, 404, { ok: false, error: '未获取到二维码（尚未获取或授权已结束）' })
    }
  }

  
  async function pressParams(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const { rel, account, mode = 'publish', at = '' } = JSON.parse((await readBody(req)) || '{}')
      if (!rel || !String(rel).startsWith('content/') || String(rel).includes('..')) throw new Error('rel 不合法')
      if (mode === 'schedule' && denied(req, res, GATES.SCHEDULE)) return
      const atText = scheduleGate(mode, at)
      const workspace = contentDataRoot()
      const entry = listAccounts(workspace).find((a) => a.id === account)
      if (!entry) throw new Error(`账号「${account}」未添加到 config/accounts.json`)
      if (!canSubmitPublish(entry, mode, ROOT)) throw new Error('账号未授权此发布方式，请在授权页修改发布方式或保存草稿')
      const video = draftVideoOf(rel, workspace)
      const videoDirect = entry.platform === '快手' && mode === 'publish' &&
        !!platformTemplates(ROOT).find((p) => p.platform === entry.platform)?.videoDirectPublish &&
        !!video
      if (!videoDirect && (video || entry.platform !== '小红书')) throw new Error(`「${account}」暂不支持此发布方式，请到平台后台发布`)
      if (accountFromRel(rel) !== account) throw new Error('稿件和发布账号不一致')
      let md
      try {
        md = readFileSync(join(workspace, rel), 'utf8')
      } catch {
        throw new Error('稿子文件读不到')
      }
      const title = (md.match(/^# (.+)$/m) || [])[1]?.trim() || ''
      if (!title) throw new Error('稿件中没有 # 标题，无法识别草稿箱中的位置')
      if (md.split('\n').some((line) => line.startsWith(`- 就地已发-${account}：`) || line.startsWith(`- 发布链接-${account}：`) || line.startsWith('- 发布链接：'))) {
        throw new Error('这版作品已发布，请到平台后台核对')
      }
      const media = videoDirect ? buildVideoPublishPayload(rel, workspace, account).payload : undefined
      
      const pushedLine = md.split('\n').find((l) => l.startsWith(`- 草稿已推-${account}：`)) || ''
      const pushedAt = pushedLine ? pushedLine.split('：').slice(1).join('：').trim() : ''
      writeFileSync(`/tmp/media-hub-press-${entry.key}.json`, JSON.stringify({
        account, key: entry.key, platform: entry.platform, title,
        firstLine: '', pushedAt, rel, mode, at: mode === 'schedule' ? atText : '', ...(media ? { video: media } : {}),
      }))
      json(res, 200, { ok: true, key: entry.key, title, pushedAt, mode, at: atText })
    } catch (e) {
      json(res, 200, { ok: false, error: errText(e) })
    }
  }

  
  async function publishPreview(req, res) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    try {
      const buf = readFileSync(PRESS_PREVIEW)
      
      const type = buf[0] === 0x89 ? 'image/png' : buf[0] === 0xff ? 'image/jpeg' : 'application/octet-stream'
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Length': buf.length })
      res.end(buf)
    } catch {
      json(res, 404, { ok: false, error: '暂无截图（脚本正在草稿箱中查找内容）' })
    }
  }

  
  async function publishSignal(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    const { action } = JSON.parse((await readBody(req)) || '{}')
    if (!['publish', 'cancel', 'raise'].includes(action)) {
      return json(res, 400, { ok: false, error: 'action 只有 publish / cancel / raise' })
    }
    if (!syncJob || syncJob.finishedAt !== null || syncJob.task !== 'press-publish') {
      return json(res, 200, { ok: false, error: '当前没有等待中的发布，可关闭弹层' })
    }
    try {
      writeFileSync(PRESS_SIGNAL, action)
    } catch (e) {
      return json(res, 200, { ok: false, error: errText(e) })
    }
    json(res, 200, { ok: true, action })
  }


  return {
    runScript, stopScript, runningJobsApi,
    loginSignal, loginQr, pressParams, publishPreview, publishSignal,
    launchSync,
    getSyncJob: () => activeSyncJob(),
    syncBusyLabel: () => {
      const cur = activeSyncJob()
      return cur && cur.finishedAt === null ? taskCn(cur.task) : ''
    },
  }
}
