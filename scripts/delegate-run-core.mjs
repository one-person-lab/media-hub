#!/usr/bin/env node

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { agentFetch, runScriptTask } from './auto-run.mjs'
import { readCardSidecar } from './collect-note-core.mjs'
import { classify, labelOf } from './error-catalog.mjs'
import {
  busyEpisodeText,
  closeEpisode,
  delegateIdOf,
  delegationTargets,
  delegateJobs,
  episodeOutcome,
  episodesToday,
  newFillItems,
  nextEpisodeNo,
  openEpisode,
  pickTopic,
  PRESS_PLATFORMS,
  readAccounts,
  readDelegations,
  readRuns,
  readTopicQueue,
  readViralQueue,
  reconcileRuns,
  saveEpisode,
  stageCheck,
  weekTopicTitles,
  writeRuns,
} from './delegate-core.mjs'
import { cardSlug, createPrompt } from './delegate-prompt.mjs'
import { ensurePotentialScores } from './score-works.mjs'
import { reviewDelegation, reviewDelegationTopic } from './creation/delegation-review.mjs'

export async function httpJson(fetchImpl, base, path, { method = 'GET', body, query, signal } = {}) {
  const url = `${base}${path}${query ? `?${new URLSearchParams(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]),
  )}` : ''}`
  let res
  try {
    res = await fetchImpl(url, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch (e) {
    throw new Error(`${path} 请求没发出去：${e?.message || e}`)
  }
  if (!res.ok) {
    
    let o = null
    try { o = await res.json() } catch {  }
    
    if (res.status === 409 && o?.busy) return o
    const hint = String(o?.error || '')
    throw new Error(`${path} 返回 ${res.status}${hint ? `：${hint}` : ''}`)
  }
  let o
  try {
    o = await res.json()
  } catch {
    throw new Error(`${path} 的响应不是 JSON`)
  }
  return o
}

const DEFAULT_WAIT_MS = 15 * 60_000
const DEFAULT_POLL_MS = 15_000


export const busyNow = (o) => !!o?.busy || o?.job?.running === true || (Array.isArray(o?.steps) && o.steps.some((s) => s.state === 'running'))


export async function waitFree(fetchImpl, base, path, { maxWaitMs = DEFAULT_WAIT_MS, pollMs = DEFAULT_POLL_MS, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), signal } = {}) {
  const t0 = now()
  for (;;) {
    let o = {}
    try {
      o = await httpJson(fetchImpl, base, path, { signal })
    } catch (e) {
      return { ok: false, error: String(e?.message || e) }
    }
    if (!busyNow(o)) return { ok: true }
    if (now() - t0 > maxWaitMs) return { ok: false, error: `${path} 前面一直有任务在运行，等待 ${Math.round(maxWaitMs / 60000)} 分钟后仍未完成` }
    await sleep(pollMs)
  }
}


export async function waitJob(fetchImpl, base, path, { startedAt, field = 'job', isDone, maxWaitMs = DEFAULT_WAIT_MS, pollMs = DEFAULT_POLL_MS, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), signal } = {}) {
  const t0 = now()
  for (;;) {
    let o = {}
    try {
      o = await httpJson(fetchImpl, base, path, { query: { startedAt }, signal })
    } catch (e) {
      
      
      return { ok: false, error: String(e?.message || e) }
    }
    const job = o?.[field]
    if (job && isDone(job)) {
      if (startedAt && job.startedAt && job.startedAt !== startedAt) {
        return { ok: false, error: '本次运行已被新的运行替代，结果不计入' }
      }
      return { ok: true, done: job }
    }
    if (now() - t0 > maxWaitMs) return { ok: false, error: `运行超过 ${Math.round(maxWaitMs / 60000)} 分钟未完成，已停止等待` }
    await sleep(pollMs)
  }
}

const SLOT_WAIT_MS = 15 * 60_000
const PUSH_POST_TRIES = 3

const pushWaitMs = (count) => Math.max(1, count) * (30 * 60_000 + 30_000) + 60_000

const limitMsOf = (delegation) => (Number(delegation?.limitMinutes) || 25) * 60_000


const postBusy = (o) => o?.ok === false && busyNow(o)


const claimedAt = (o) => Number(o?.startedAt ?? o?.job?.startedAt) || 0


function readCardSidecarSafe(rel, root) {
  try {
    return readCardSidecar(rel, root)
  } catch {
    return null
  }
}


async function stopInFlight({ base, fetchImpl, logger, path, kind, startedAt }) {
  if (!startedAt) return false
  let view = null
  try {
    view = await httpJson(fetchImpl, base, path)
  } catch {
    return false
  }
  const job = view?.job
  if (!job || job.running !== true || Number(job.startedAt) !== startedAt) return false
  try {
    await httpJson(fetchImpl, base, '/__stop-script', { method: 'POST', body: { job: kind } })
    return true
  } catch (e) {
    logger?.info?.(`[delegate] 让服务端收手没成：${String(e?.message || e)}`)
    return false
  }
}


const FILL_POLL_MS = 30_000
const FILL_MAX_WAIT_MS = 62 * 60_000


export async function waitFor(cond, { rounds = 20, gapMs = 3_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; i < rounds; i++) {
    const v = await cond()
    if (v) return v
    if (i < rounds - 1) await sleep(gapMs)
  }
  return null
}


export const asContent = (r) => (String(r || '').startsWith('content/') ? String(r) : `content/${r}`)


async function fillQueue({ base, fetchImpl, sleep, now, logger, root, delegation, signal }) {
  const count = Number(delegation.queue?.fillCount) || 3
  const before = readViralQueue(root)
  const free = await waitFree(fetchImpl, base, '/__run-script', { sleep, now, signal })
  if (!free.ok) return { ok: false, note: `采集排不到空位：${free.error}` }
  let started = null
  for (let tries = 0; tries < 3 && !started; tries++) {
    let r
    try {
      r = await httpJson(fetchImpl, base, '/__run-script', { method: 'POST', body: { task: 'viral' }, signal })
    } catch (e) {
      
      return { ok: false, note: `采集启动失败：${String(e?.message || e)}` }
    }
    if (busyNow(r)) { await sleep(FILL_POLL_MS); continue }   
    if (r?.ok === false) return { ok: false, note: `采集启动失败：${r.error || '服务没响应'}` }
    started = r
  }
  if (!started) return { ok: false, note: '采集一直在排队（有别的任务在用浏览器）' }
  const done = await waitJob(fetchImpl, base, '/__run-script', {
    startedAt: started.startedAt, sleep, now, signal,
    isDone: (j) => j.running === false, maxWaitMs: FILL_MAX_WAIT_MS, pollMs: FILL_POLL_MS,
  })
  if (!done.ok) return { ok: false, note: `采集未完成：${done.error}` }
  if (done.done.stopped) return { ok: false, note: '采集已被手动停止' }
  const fresh = await waitFor(() => {
    const items = newFillItems({ before, after: readViralQueue(root), count })
    return items.length ? items : null
  }, { sleep })
  if (!fresh) {
    
    
    const code = done.done.exitCode
    if (code === 0) return { ok: false, note: '采集已完成，但未采集到新选题（平台没有新增，或采到的内容缺少热度数据）' }
    
    if (code === null) return { ok: false, note: '采集被超时中断，未运行完' }
    
    return { ok: false, note: `采集未完成：${labelOf(classify(done.done.error)) || '中途停止'}` }
  }
  const promoted = []
  const failed = []
  for (const it of fresh) {
    let r
    try {
      r = await httpJson(fetchImpl, base, '/__topic', {
        method: 'POST', signal,
        
        body: { title: it.title, fromKind: 'viral', from: it.title, sourceRel: it.rel, product: delegation.brand, queued: true },
      })
    } catch (e) {
      
      failed.push(`${it.title}：${String(e?.message || e)}`)
      continue
    }
    if (r?.ok === false) { failed.push(`${it.title}：${r.error}`); continue }
    
    if (r?.convertMarkError) failed.push(`${it.title}：源笔记标记写入失败（${r.convertMarkError}）`)
    if (r?.rel) promoted.push(asContent(r.rel))
  }
  if (!promoted.length) {
    if (failed.length) logger.info(`[delegate] 采集立项失败：${failed.join(' / ')}`)
    return { ok: false, note: `采到的 ${fresh.length} 条都未能进选题库` }
  }
  const seen = await waitFor(() => {
    const hits = readTopicQueue(root).filter((t) => promoted.includes(t.rel))
    return hits.length ? hits : null
  }, { sleep })
  if (!seen) return { ok: false, note: `采集添加了 ${promoted.length} 条，但新选题尚未出现在队列中` }
  if (failed.length) logger.info(`[delegate] 补采有 ${failed.length} 条未成功：${failed.join(' / ')}`)
  return { ok: true, note: `补回 ${promoted.length} 条`, promoted: promoted.length }
}


async function relay(delegation, { base, dryRun, episode, fetchImpl, logger, now, root, sleep, state, reviewDrafts, reviewTopic }) {
  const stages = {}
  const stageSec = {}
  state.stages = stages
  state.stageSec = stageSec
  episode.stages = stages
  episode.stageSec = stageSec
  
  let segT0 = now()
  const markStage = (key, status) => {
    stages[key] = status
    stageSec[key] = Math.max(1, Math.round((now() - segT0) / 1000))
    segT0 = now()
    state.stageStartedAt = segT0   
    saveEpisode(episode, root)
  }

  
  const accounts = readAccounts(root)
  const nameOf = (id) => accounts.find((a) => a.id === id)?.platform || String(id)
  const expectPages = Number(delegation.card?.pages) || 0
  const limitMs = limitMsOf(delegation)
  const aborted = () => !!state.aborted
  
  const asStopped = (key) => {
    markStage(key, 'fail')
    return { stopped: true, error: '', stages, stageSec, drafts: ledgerDrafts }
  }
  
  const ac = new AbortController()
  state.abort = ac
  
  const excludeTitles = () => weekTopicTitles(readRuns(root), { now: now() })

  
  let picked = pickTopic({ queue: readTopicQueue(root), excludeTitles: excludeTitles(), delegation })
  const minLeft = Number(delegation.queue?.minLeft) || 0
  if (!dryRun && minLeft > 0 && picked.left < minLeft) {
    state.stage = 'fill'
    const fill = await fillQueue({ base, fetchImpl, sleep, now, logger, root, delegation, signal: ac.signal })
    const stoppedNow = state.aborted || ac.signal.aborted
    
    
    stages.fillNote = `只剩 ${picked.left} 条 · ${stoppedNow && !fill.ok ? '停在采集' : fill.note}`
    markStage('fill', fill.ok ? 'ok' : 'fail')   
    if (stoppedNow) return { stopped: true, error: '', stages, stageSec }
    picked = pickTopic({ queue: readTopicQueue(root), excludeTitles: excludeTitles(), delegation })
  }
  if (!picked.topic) {
    return {
      skipped: true,
      reason: [picked.reason, stages.fill === 'fail' ? '补充采集也未找到新选题' : ''].filter(Boolean).join('，'),
      stages,
    }
  }

  
  state.stage = 'pick'
  const topic = picked.topic
  episode.topicRel = topic.rel
  state.topicTitle = topic.title
  const assignment = {
    brief: delegation.brief,
    brand: delegation.brand,
  }
  if (reviewTopic) {
    const review = await reviewTopic({ topic, assignment, signal: ac.signal })
    if (aborted()) return asStopped('pick')
    if (!review.ok) {
      markStage('pick', 'fail')
      return { error: review.error, stages, stageSec }
    }
    assignment.answer = review.answer
    assignment.evidence = review.evidence
    assignment.reference = review.reference
  }
  
  const cardFile = topic.rel.replace(/^content\//, '')
  const slug = cardSlug(topic.rel, topic.title)
  state.cardSlug = slug   
  
  await httpJson(fetchImpl, base, '/__topic', { method: 'POST', body: { rel: topic.rel, form: delegation.form === 'video' ? 'video' : 'image' } })
  
  const targets = delegationTargets(delegation, root)
  
  const promoted = await httpJson(fetchImpl, base, '/__topic', { method: 'POST', body: { rel: topic.rel, platforms: targets } })
  const drafts = (promoted?.drafts || []).map((d) => ({ id: d.platform, platform: nameOf(d.platform), rel: asContent(d.rel), slug }))
  
  
  if (!drafts.length) {
    markStage('pick', 'fail')
    return { error: `本集未生成文案：未产出任何稿件（委托配置的账号：${targets.join('、') || '无'}）`, stages }
  }
  
  const absent = drafts.filter((d) => !existsSync(join(root, d.rel)))
  if (absent.length) {
    markStage('pick', 'fail')
    return { error: `稿件文件没有生成（可能是选题重名），请重试`, stages }
  }
  markStage('pick', 'ok')
  
  const ledgerDrafts = drafts.map(({ id, rel }) => ({ platform: id, rel }))
  
  state.drafts = ledgerDrafts

  
  state.stage = 'copy'
  const free = await waitFree(fetchImpl, base, '/__generate', { sleep, now, maxWaitMs: SLOT_WAIT_MS, signal: ac.signal })
  if (!free.ok) {
    if (aborted()) return asStopped('copy')
    markStage('copy', 'fail')
    return { error: free.error, stages, stageSec, drafts: ledgerDrafts }
  }
  const prompt = createPrompt({
    cardFile,
    slug,
    
    targets: drafts.map((d) => ({ account: d.id, rel: d.rel })),
    form: topic.form || delegation.form,
    card: delegation.card,
    assignment,
    videoReference: topic.reference,
  })
  const started = await httpJson(fetchImpl, base, '/__generate', {
    method: 'POST',
    signal: ac.signal,
    body: {
      kind: 'create', prompt, detail: `创作委托 · ${delegation.name} 第 ${episode.no} 集`, timeoutMs: limitMs,
      ...(delegation.form === 'video' ? { videoSlug: slug, draftFiles: drafts.map((d) => d.rel) } : {}),
    },
  })
  if (postBusy(started)) return { busy: true, error: started.error || '生成一直在排队', stages, drafts: ledgerDrafts }
  if (started?.ok === false) {
    markStage('copy', 'fail')
    return { error: started.error || '生成启动失败', stages, stageSec, drafts: ledgerDrafts }
  }
  const genAt = claimedAt(started)
  const gen = await waitJob(fetchImpl, base, '/__generate', {
    startedAt: genAt,
    sleep,
    now,
    signal: ac.signal,
    isDone: (job) => job.running === false,
    maxWaitMs: limitMs + 120_000,
  })
  
  if (gen.ok && gen.done?.stopped) state.aborted = true
  if (aborted()) {
    await stopInFlight({ base, fetchImpl, logger, path: '/__generate', kind: 'gen', startedAt: genAt })
    return asStopped('copy')
  }
  if (!gen.ok) {
    
    await stopInFlight({ base, fetchImpl, logger, path: '/__generate', kind: 'gen', startedAt: genAt })
    markStage('copy', 'fail')
    return { error: gen.error, stages, stageSec, drafts: ledgerDrafts }
  }
  if (gen.done.ok === false) {
    markStage('copy', 'fail')
    return { error: gen.done.error || '写稿未完成', stages, stageSec, drafts: ledgerDrafts }
  }

  
  
  state.stage = 'card'
  let verdict = stageCheck({ root, drafts, form: delegation.form, expectPages })
  if (!verdict.copy.ok) {
    markStage('copy', 'fail')
    return { error: verdict.copy.error, stages, stageSec, drafts: ledgerDrafts }
  }
  if (reviewDrafts) {
    const review = await reviewDrafts({ root, drafts, assignment, signal: ac.signal })
    if (aborted()) return asStopped('copy')
    if (!review.ok) {
      markStage('copy', 'fail')
      return { error: review.error, stages, stageSec, drafts: ledgerDrafts }
    }
  }
  markStage('copy', 'ok')
  if (!verdict.card.ok) {
    markStage('card', 'fail')
    return { error: verdict.card.error, stages, stageSec, drafts: ledgerDrafts }
  }
  markStage('card', 'ok')
  state.stage = 'render'
  if (!verdict.render.ok) {
    
    const side = delegation.form === 'video' ? null : readCardSidecarSafe(drafts[0].rel, root)
    if (side?.jsonRel && side?.data) {
      try {
        await httpJson(fetchImpl, base, '/__card', { method: 'POST', body: { jsonRel: side.jsonRel, data: side.data, renderAll: true } })
      } catch (e) {
        logger?.info?.(`[delegate] 「${delegation.name}」补渲没成：${String(e?.message || e)}`)
      }
      verdict = stageCheck({ root, drafts, form: delegation.form, expectPages })
    }
    if (!verdict.render.ok) {
      markStage('render', 'fail')
      return { error: verdict.render.error, stages, stageSec, drafts: ledgerDrafts }
    }
  }
  markStage('render', 'ok')
  const cardRel = verdict.card.detail?.jsonRel || ''
  const pngCount = verdict.render.detail?.pngCount || 0

  
  try {
    await ensurePotentialScores(drafts.map((d) => d.rel), { root, logger })
  } catch (e) {
    logger?.info?.(`[delegate] 「${delegation.name}」预测分写入失败：${String(e?.message || e).split('\n')[0]}`)
  }

  
  state.stage = 'push'
  if (dryRun || aborted()) {
    markStage('push', 'skipped')
    
    return { stages, stageSec, drafts: ledgerDrafts, cardRel, pngCount, pushSteps: [], stopped: aborted() }
  }
  
  const items = drafts.map((d) => ({ rel: d.rel, platform: d.id }))
  let push = {}
  for (let tries = 0; tries < PUSH_POST_TRIES; tries++) {
    const slot = await waitFree(fetchImpl, base, '/__push', { sleep, now, maxWaitMs: SLOT_WAIT_MS, signal: ac.signal })
    if (!slot.ok) {
      if (aborted()) return asStopped('push')
      markStage('push', 'fail')
      return { error: slot.error, stages, stageSec, drafts: ledgerDrafts, pushSteps: [] }
    }
    push = await httpJson(fetchImpl, base, '/__push', { method: 'POST', signal: ac.signal, body: { items } })
    
    if (!postBusy(push)) break
  }
  if (postBusy(push)) return { busy: true, error: push.error || '保存草稿一直在排队', stages, drafts: ledgerDrafts }
  if (push?.ok === false) {
    markStage('push', 'fail')
    return { error: push.error || '保存草稿启动失败', stages, stageSec, drafts: ledgerDrafts, pushSteps: [] }
  }
  const pushAt = claimedAt(push)
  const job = await waitJob(fetchImpl, base, '/__push', {
    startedAt: pushAt,
    sleep,
    now,
    signal: ac.signal,
    isDone: (x) => x.finishedAt !== null,
    maxWaitMs: pushWaitMs(items.length),
  })
  if (!job.ok) {
    
    if (aborted()) {
      await stopInFlight({ base, fetchImpl, logger, path: '/__push', kind: 'push', startedAt: pushAt })
      return asStopped('push')
    }
    markStage('push', 'fail')
    return { error: job.error, stages, stageSec, drafts: ledgerDrafts, pushSteps: [] }
  }
  
  
  const pushSteps = (job.done?.steps || []).map((s) => ({ platform: s.platform, ok: s.state === 'done', error: s.error || '' }))
  
  markStage('push', pushSteps.length && pushSteps.every((s) => s.ok) ? 'ok' : 'fail')
  return { stages, stageSec, drafts: ledgerDrafts, cardRel, pngCount, pushSteps }
}


function makeRunning({ id, name, episodeNo, now }) {
  return {
    id, name, episodeNo, stage: '', topicTitle: '', aborted: false, abort: null,
    stageStartedAt: now(), cardSlug: '', expectPages: 0, stages: {}, stageSec: {},
  }
}


export function makeDelegateRunner({ root, port, fetchImpl = fetch, reviewDrafts, reviewTopic, logger = console, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const base = `http://127.0.0.1:${port}`
  
  fetchImpl = agentFetch(root, fetchImpl)
  const running = new Map()   

  
  const current = () => [...running.values()].map((r) => {
    const dir = join(root, 'public/cards', r.cardSlug || '')
    const pngCount = r.cardSlug && existsSync(dir) ? readdirSync(dir).filter((f) => /^\d+\.png$/i.test(f)).length : 0
    return {
      id: r.id, name: r.name, episodeNo: r.episodeNo, topicTitle: r.topicTitle || '', stage: r.stage || '',
      stageSec: Math.max(0, Math.round((now() - (r.stageStartedAt || now())) / 1000)),
      pngCount, expectPages: r.expectPages || 0,
    }
  })

  function requestStop(id) {
    const hit = id === '@all' ? [...running.values()] : [...running.values()].filter((r) => r.id === id)
    for (const r of hit) {
      r.aborted = true
      r.abort?.abort()      
    }
    if (hit.length) logger.info(`[delegate] 收到停止：${hit.map((r) => r.name).join('、')}`)
    return hit.length > 0
  }

  async function run(job) {
    const id = delegateIdOf(job?.task) ?? ''
    const dryRun = String(job?.arg || '') === 'dry-run'
    const delegation = readDelegations(root).find((d) => d.id === id)
    if (!delegation) return { ok: false, error: `委托 ${id} 不存在（配置可能被删了）` }
    
    
    const busyNow = [...running.values()][0]
    if (busyNow) return { ok: false, busy: true, error: busyEpisodeText(busyNow.name) }

    const episodeNo = nextEpisodeNo(readRuns(root), id)
    const state = makeRunning({ id, name: delegation.name, episodeNo, now })
    state.expectPages = Number(delegation.card?.pages) || 0
    running.set(id, state)
    const episode = openEpisode({ id, name: delegation.name, episodeNo, topicRel: '', startedAt: now() })
    
    saveEpisode(episode, root)
    let finished = null
    try {
      finished = await relay(delegation, { dryRun, state, episode, base, fetchImpl, sleep, now, logger, root, reviewDrafts, reviewTopic })
    } catch (e) {
      
      finished = {
        error: String(e?.message || e).split('\n')[0],
        stages: state.stages || {},
        stageSec: state.stageSec || {},
        drafts: state.drafts || [],
        stopped: !!state.aborted,
      }
    } finally {
      running.delete(id)
    }
    
    
    if (finished?.skipped || finished?.busy) {
      writeRuns(readRuns(root).filter((r) => !(r.id === episode.id && r.no === episode.no)), root)
    }
    if (finished?.skipped) {
      
      return { ok: true, note: finished.reason }
    }
    if (finished?.busy) {
      
      return { ok: false, busy: true, error: finished.error }
    }
    const pushSteps = finished.pushSteps || []
    
    
    const press = readAccounts(root).filter((a) => PRESS_PLATFORMS.includes(a.platform)).map((a) => a.id)
    
    
    const stoppedByHuman = !!finished.stopped
    const { outcome, error, waiting } = episodeOutcome({
      aborted: stoppedByHuman, dryRun, error: stoppedByHuman ? '' : (finished.error || ''), pushSteps, press,
    })
    const done = closeEpisode(episode, {
      finishedAt: now(), outcome, error,
      stages: finished.stages || state.stages || {},
      stageSec: finished.stageSec || state.stageSec || {},
      minutes: (now() - episode.startedAt) / 60_000,
      drafts: finished.drafts || [], cardRel: finished.cardRel || '', pngCount: finished.pngCount || 0,
      pushSteps, waiting, dryRun,
    })
    
    saveEpisode(done, root)
    logger.info(`[delegate] 「${delegation.name}」第 ${done.no} 集 ${outcome}${error ? `：${error}` : ''}`)
    if (outcome === 'stopped') return { ok: false, stopped: true, error: error || '人按了停止' }
    if (outcome === 'failed') return { ok: false, error: error || '本段校验未通过' }
    return { ok: true, outcome, error: error || '' }
  }

  
  const scheduledRun = (job) =>
    delegateIdOf(job?.task) === null
      ? runScriptTask({ base, task: job?.task, arg: job?.arg, fetchImpl, wait: sleep })
      : run(job)

  return { run, scheduledRun, requestStop, current }
}


export function createDelegate({ root, port, logger = console } = {}) {
  const api = makeDelegateRunner({ root, port, logger, reviewDrafts: reviewDelegation, reviewTopic: reviewDelegationTopic })
  
  
  
  
  let taken = []
  try {
    taken = reconcileRuns({ root, live: api.current() })
  } catch (e) {
    logger.info(`[delegate] 开机回收没写成：${String(e?.message || e).split('\n')[0]}`)
  }
  if (taken.length) logger.info(`[delegate] 开机回收 ${taken.length} 集：${taken.map((r) => `「${r.name}」第 ${r.no} 集`).join('、')}`)
  return {
    ...api,
    
    
    extraJobs: () => {
      const now = Date.now()
      const jobs = delegateJobs(readDelegations(root), { now })
      const runs = readRuns(root)
      const perDay = new Map()
      for (const job of jobs) perDay.set(job.task, (perDay.get(job.task) || 0) + 1)
      return jobs.filter((job) => episodesToday(runs, delegateIdOf(job.task), { now }) < perDay.get(job.task))
    },
  }
}
