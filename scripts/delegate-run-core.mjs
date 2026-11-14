#!/usr/bin/env node
/**
 * 创作委托的编排底座：只管 HTTP，一条判据都不写（判据全在 delegate-core）。
 *
 * 全局单飞（生成、同步、推送、渲染）撞上了服务端返 {ok:false, busy:true}，
 * 编排线只许等空——人正在界面上创作，委托就排队，排队不是失败。
 * 等不到（15 分钟）才记一笔「等不到」，让人知道这一集为什么没跑。
 *
 * 一进程一套的运行时（createDelegate）也在这里：开机回收与排班任务表两处接线共用同一份，
 * 它只是把 delegate-core 那几道判据现取一次，依旧不在这儿写新的。
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { runScriptTask } from './auto-run.mjs'
import { readCardSidecar } from './collect-note-core.mjs'
import { classify, labelOf } from './error-catalog.mjs'
import {
  busyEpisodeText,
  closeEpisode,
  delegateIdOf,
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
    // 服务端的 400/409 body 里写的才是人话（busy、缺参数）：丢掉它就只能报「返回 409」，界面那一格就成了废话
    let o = null
    try { o = await res.json() } catch { /* 半截 JSON 就按状态码报 */ }
    // 409 在这套服务端只有一个意思：单飞位被占着（/__run-script 就这么回）。那是排队信号，不是这一集跑砸。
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

/** 单飞位是不是被占着：服务端有的端点回 busy，有的回 job.running / steps.state——三处都认 */
export const busyNow = (o) => !!o?.busy || o?.job?.running === true || (Array.isArray(o?.steps) && o.steps.some((s) => s.state === 'running'))

/** 等到全局单飞空出来：busy 不算失败，等不到才是 */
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
    if (now() - t0 > maxWaitMs) return { ok: false, error: `${path} 前头一直有活儿在跑，等了 ${Math.round(maxWaitMs / 60000)} 分钟还没空` }
    await sleep(pollMs)
  }
}

/** 认领自己起的那一趟：startedAt 对不上说明被后来的顶掉了，立刻判失败 */
export async function waitJob(fetchImpl, base, path, { startedAt, field = 'job', isDone, maxWaitMs = DEFAULT_WAIT_MS, pollMs = DEFAULT_POLL_MS, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), signal } = {}) {
  const t0 = now()
  for (;;) {
    let o = {}
    try {
      o = await httpJson(fetchImpl, base, path, { query: { startedAt }, signal })
    } catch (e) {
      // 服务端只在空闲位上受理，忙不过来那一下直接回 400：抛出来这一集就成了一条没头没尾的崩，
      // 交回「等不到」这件事，让调用方的排队与记账接住它
      return { ok: false, error: String(e?.message || e) }
    }
    const job = o?.[field]
    if (job && isDone(job)) {
      if (startedAt && job.startedAt && job.startedAt !== startedAt) {
        return { ok: false, error: `${path} 这一趟被后来的顶掉了（起于 ${startedAt}，现在挂着 ${job.startedAt}），不记这笔账` }
      }
      return { ok: true, done: job }
    }
    if (now() - t0 > maxWaitMs) return { ok: false, error: `${path} 超过 ${Math.round(maxWaitMs / 60000)} 分钟没收工，编排不再等它` }
    await sleep(pollMs)
  }
}

const SLOT_WAIT_MS = 15 * 60_000
const PUSH_POST_TRIES = 3
/** 自己发起的这一趟推草稿要等多久：服务端每一版最多 30 分钟就被掐（它的 PUSH_TIMEOUT_MS），
 *  版与版之间还随机停 10–30 秒。拿排队的 15 分钟当这一趟的闸门，会在草稿其实还在往里进的时候
 *  就把这一集判成「推草稿失败」——那一行假账比多等一小时贵得多。 */
const pushWaitMs = (count) => Math.max(1, count) * (30 * 60_000 + 30_000) + 60_000
/** limitMinutes 缺了别算成 NaN：NaN 比大小的两条判据恒假，轮询会死等 */
const limitMsOf = (delegation) => (Number(delegation?.limitMinutes) || 25) * 60_000

/** 发起那一趟的 POST 是不是撞上单飞：服务端起成之后回的话本身就带一个 running 的 job，
 *  拿 busyNow 判它就会把「起成了」读成「还占着」，白排队三轮 */
const postBusy = (o) => o?.ok === false && busyNow(o)

/** 自己起的那一趟几点起的：推送的回话没有顶层 startedAt，它在 job 里 */
const claimedAt = (o) => Number(o?.startedAt ?? o?.job?.startedAt) || 0

/** 补渲要的卡片数据本体：读不到就当这一趟重渲不了，交回渲染段那句人话记账 */
function readCardSidecarSafe(rel, root) {
  try {
    return readCardSidecar(rel, root)
  } catch {
    return null
  }
}

/** 人一按停，服务端那趟还在写文件：先确认盘上挂着的就是自己起的那一趟，再替界面按下停止。
 *  生成与推送都是全局单槽，不先对账就会掐掉人正跑的那一趟，所以这里宁可不按。 */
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

/** 补采这一趟的尺：爆款采集在服务端的超时是 60 分钟（SYNC_TASKS.viral.timeoutMs），这里只多给收尾余量。
 *  委托的 limitMinutes 量的是写稿那一段，不许拿来量采集。 */
const FILL_POLL_MS = 30_000
const FILL_MAX_WAIT_MS = 62 * 60_000

/** generated.json 由服务端防抖后再起一次 build-data 重建，写完立刻读只读到旧表。
 *  等到 cond 给出真值为止；等不到返 null，由调用方说清是哪张表没回话。 */
export async function waitFor(cond, { rounds = 20, gapMs = 3_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; i < rounds; i++) {
    const v = await cond()
    if (v) return v
    if (i < rounds - 1) await sleep(gapMs)
  }
  return null
}

/** 本文件里唯一的 rel 归一：服务端回的有的带 content/ 有的不带，拼路径与比表都要同一种写法 */
export const asContent = (r) => (String(r || '').startsWith('content/') ? String(r) : `content/${r}`)

/** 见底补采：借常驻服务那一趟爆款采集（它动浏览器，走全局单飞），把新采到的卡立进选题池。
 *  这一段是备料，不是判据：跑砸了这一集照跑，只在台账留一句 fillNote 让人查得到为什么慢了半小时。
 *  采集口径归 config/viral.json——/__run-script 只能转发 argFlag 那一个参数，委托的 queue.keywords 只管挑题命中。 */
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
      // 缺平台配置这类 400 才是真起不来：这一句要带上服务端的原因，不然界面上只剩一个「补采失败」
      return { ok: false, note: `采集没起来：${String(e?.message || e)}` }
    }
    if (busyNow(r)) { await sleep(FILL_POLL_MS); continue }   // 409 与 200 带 busy 同一个意思：有人占着浏览器
    if (r?.ok === false) return { ok: false, note: `采集没起来：${r.error || '服务没响应'}` }
    started = r
  }
  if (!started) return { ok: false, note: '采集一直排不到空位（有别的任务在跑浏览器）' }
  const done = await waitJob(fetchImpl, base, '/__run-script', {
    startedAt: started.startedAt, sleep, now, signal,
    isDone: (j) => j.running === false, maxWaitMs: FILL_MAX_WAIT_MS, pollMs: FILL_POLL_MS,
  })
  if (!done.ok) return { ok: false, note: `采集没收工：${done.error}` }
  if (done.done.stopped) return { ok: false, note: '采集被人在界面上停了' }
  const fresh = await waitFor(() => {
    const items = newFillItems({ before, after: readViralQueue(root), count })
    return items.length ? items : null
  }, { sleep })
  if (!fresh) {
    // 采集脚本跑砸时服务端特意把脚本最后一句装进 job.error（登录态过期、Profile not found 都在那里）。
    // 丢掉它就只能报「没带回新条」，而这一集已经白等了一小时浏览器——那句真因明明知道。
    const code = done.done.exitCode
    if (code === 0) return { ok: false, note: '采集跑完了，没带回新选题（没采到，或采到的没有热度数据）' }
    // 被服务端超时掐死的那一趟退出码是 null（信号杀的，不是非零数）：说「跑完了」又是句假话
    if (code === null) return { ok: false, note: '采集被超时中断，没跑完' }
    // 真因过 error-catalog 翻成人话再进台账，英文残句与退出码只留在服务端日志
    return { ok: false, note: `采集没跑成：${labelOf(classify(done.done.error)) || '中途停了'}` }
  }
  const promoted = []
  const failed = []
  for (const it of fresh) {
    let r
    try {
      r = await httpJson(fetchImpl, base, '/__topic', {
        method: 'POST', signal,
        // 与收集页「收进来」同一个 body：不带 rel 就是立项；sourceRel 用采集卡那条带 content/ 的路径，标记源卡两种写法都收
        body: { title: it.title, fromKind: 'viral', from: it.title, sourceRel: it.rel, product: delegation.brand },
      })
    } catch (e) {
      // 重名、标题为空、写盘炸都只砸这一条，其余照立：这一格的判据是「补没补到题」，不是「每一条都得成」
      failed.push(`${it.title}：${String(e?.message || e)}`)
      continue
    }
    if (r?.ok === false) { failed.push(`${it.title}：${r.error}`); continue }
    // 源卡标记没写上不算立项没成：题在池子里，只是收集页还会再看见它一次
    if (r?.convertMarkError) failed.push(`${it.title}：源卡标记没写上（${r.convertMarkError}）`)
    if (r?.rel) promoted.push(asContent(r.rel))
  }
  if (!promoted.length) {
    if (failed.length) logger.info(`[delegate] 采集立项没成：${failed.join(' / ')}`)
    return { ok: false, note: `采到的 ${fresh.length} 条都没能进选题库` }
  }
  const seen = await waitFor(() => {
    const hits = readTopicQueue(root).filter((t) => promoted.includes(t.rel))
    return hits.length ? hits : null
  }, { sleep })
  if (!seen) return { ok: false, note: `采集立了 ${promoted.length} 条，但新选题还没出现在队列里` }
  if (failed.length) logger.info(`[delegate] 补采有 ${failed.length} 条没立成：${failed.join(' / ')}`)
  return { ok: true, note: `补回 ${promoted.length} 条`, promoted: promoted.length }
}

/** 五段接力：每段「等空 → 发起 → 判文件」，跑完（成与不成都算跑完）就把结论与耗时落回台账那一行。 */
async function relay(delegation, { base, dryRun, episode, fetchImpl, logger, now, root, sleep, state }) {
  const stages = {}
  const stageSec = {}
  state.stages = stages
  state.stageSec = stageSec
  episode.stages = stages
  episode.stageSec = stageSec
  // 每段跑完就原地重写那一行：进程下一秒断了，重启回收时也知道这一集走到第几段、每段用了多久
  let segT0 = now()
  const markStage = (key, status) => {
    stages[key] = status
    stageSec[key] = Math.max(1, Math.round((now() - segT0) / 1000))
    segT0 = now()
    state.stageStartedAt = segT0   // 界面那格的秒表从这里起算：上一段落盘 = 下一段开跑
    saveEpisode(episode, root)
  }

  // 号从 generated.json 读：GET /__accounts 回的是 accountCatalog()，那张表只有平台模板，没有账号 id
  const accounts = readAccounts(root)
  const nameOf = (id) => accounts.find((a) => a.id === id)?.platform || String(id)
  const expectPages = Number(delegation.card?.pages) || 0
  const limitMs = limitMsOf(delegation)
  const aborted = () => !!state.aborted
  /** 人按的停止不是崩：这一段就地收住，错误话不给中断的那句系统话 */
  const asStopped = (key) => {
    markStage(key, 'fail')
    return { stopped: true, error: '', stages, stageSec, drafts: ledgerDrafts }
  }
  // AbortController 从写稿段提到这里：补采那一趟最长一小时，人按了停就要立刻掐得到
  const ac = new AbortController()
  state.abort = ac
  // 本周开过的题不再选（不分是哪条委托用的，两条委托也不撞同一题）；判据与界面那列队列同一个函数
  const excludeTitles = () => weekTopicTitles(readRuns(root), { now: now() })

  // 0) 见底补采：库存低于留底先去爆款采集拉一批，再挑题（试运行不补——人来跑几十秒自检，不是来等一小时采集）
  let picked = pickTopic({ queue: readTopicQueue(root), excludeTitles: excludeTitles(), delegation })
  const minLeft = Number(delegation.queue?.minLeft) || 0
  if (!dryRun && minLeft > 0 && picked.left < minLeft) {
    state.stage = 'fill'
    const fill = await fillQueue({ base, fetchImpl, sleep, now, logger, root, delegation, signal: ac.signal })
    const stoppedNow = state.aborted || ac.signal.aborted
    // 这一格只摆读数：见底几条、补回几条，或者没补到的原因。按钮不加——那一步机器自己会做
    // 人一停，没补成的那句是「请求被中断」那句系统话，界面上只说停在补采
    stages.fillNote = `只剩 ${picked.left} 条 · ${stoppedNow && !fill.ok ? '停在采集' : fill.note}`
    markStage('fill', fill.ok ? 'ok' : 'fail')   // fillNote 先写再落盘：markStage 存的就是这同一个 stages
    if (stoppedNow) return { stopped: true, error: '', stages, stageSec }
    picked = pickTopic({ queue: readTopicQueue(root), excludeTitles: excludeTitles(), delegation })
  }
  if (!picked.topic) {
    return {
      skipped: true,
      reason: [picked.reason, stages.fill === 'fail' ? '补采也没带回题' : ''].filter(Boolean).join('，'),
      stages,
    }
  }

  // 1) 建骨架
  state.stage = 'pick'
  const topic = picked.topic
  episode.topicRel = topic.rel
  state.topicTitle = topic.title
  // 提示词里那条路径不带 content/（创作台同款）；发给服务端的两条 rel 必须带——它直接 join(root, rel) 拼路径
  const cardFile = topic.rel.replace(/^content\//, '')
  const slug = cardSlug(topic.rel, topic.title)
  state.cardSlug = slug   // 渲染那一段的「第 N/M 张」按这个目录现数 png
  // 先定形态再建骨架：卡上那一行空着，创作台整页按图文走，视频委托出的这一集在界面上就说错了话
  await httpJson(fetchImpl, base, '/__topic', { method: 'POST', body: { rel: topic.rel, form: delegation.form === 'video' ? 'video' : 'image' } })
  // platforms 送账号 id：promoteTopic 拿它对着 listAccounts() 的 id 校验，回来的 drafts[].platform 也是 id
  const promoted = await httpJson(fetchImpl, base, '/__topic', { method: 'POST', body: { rel: topic.rel, platforms: delegation.accounts } })
  const drafts = (promoted?.drafts || []).map((d) => ({ id: d.platform, platform: nameOf(d.platform), rel: asContent(d.rel), slug }))
  // 一版稿都没有：这是「这一集没出稿」，不是「没渲出来」。stageCheck 拿到空 drafts 会把两件事长得一样（只渲出 0 张 png），
  // 所以在这里就收住，绝不把空 drafts 喂进后面的判定
  if (!drafts.length) {
    markStage('pick', 'fail')
    return { error: `这一集没出稿：建骨架没回任何一版稿（委托配的账号：${delegation.accounts.join('、') || '一个也没有'}）`, stages }
  }
  // 回来的 rel 必须在磁盘上：选题同名时 promote 动的是别人那一条，接着往下跑会把别人的稿与卡片 json 顶掉
  const absent = drafts.filter((d) => !existsSync(join(root, d.rel)))
  if (absent.length) {
    markStage('pick', 'fail')
    return { error: `骨架没落到磁盘上：${absent[0].rel} 读不到（多半是选题同名撞车）`, stages }
  }
  markStage('pick', 'ok')
  // 台账与界面只认这一份形状：platform 存账号 id（发布排期目录名就是它）
  const ledgerDrafts = drafts.map(({ id, rel }) => ({ platform: id, rel }))
  // 半路抛出来时 relay 的返回值没有了，台账那一行还得靠它知道这一集有哪几版稿
  state.drafts = ledgerDrafts

  // 2) 写稿：一趟 Agent 调用；这一段不兜底，判不过直接失败，重来只会把稿改得更乱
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
    // 提示词里那个 account 是发布排期的目录名，必须给账号 id
    targets: drafts.map((d) => ({ account: d.id, rel: d.rel })),
    form: topic.form || delegation.form,
    card: delegation.card,
  })
  const started = await httpJson(fetchImpl, base, '/__generate', {
    method: 'POST',
    signal: ac.signal,
    body: { kind: 'create', prompt, detail: `创作委托 · ${delegation.name} 第 ${episode.no} 集`, timeoutMs: limitMs },
  })
  if (postBusy(started)) return { busy: true, error: started.error || '生成位一直排不到空', stages, drafts: ledgerDrafts }
  if (started?.ok === false) {
    markStage('copy', 'fail')
    return { error: started.error || '生成没起来', stages, stageSec, drafts: ledgerDrafts }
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
  // 界面上按的那一下与服务端报的 stopped 是同一件事：这一集就是被人停了
  if (gen.ok && gen.done?.stopped) state.aborted = true
  if (aborted()) {
    await stopInFlight({ base, fetchImpl, logger, path: '/__generate', kind: 'gen', startedAt: genAt })
    return asStopped('copy')
  }
  if (!gen.ok) {
    // 等不到收工就被断：先替界面把那一趟按下停止，别让一个没人认领的 Agent 继续改这一集的稿
    await stopInFlight({ base, fetchImpl, logger, path: '/__generate', kind: 'gen', startedAt: genAt })
    markStage('copy', 'fail')
    return { error: gen.error, stages, stageSec, drafts: ledgerDrafts }
  }
  if (gen.done.ok === false) {
    markStage('copy', 'fail')
    return { error: gen.done.error || '写稿这一趟没成', stages, stageSec, drafts: ledgerDrafts }
  }

  // 3–4) 分段判文件；卡面与渲染是机器活可以重试，写稿是人机接力里唯一不许重试的一段
  // stageCheck 吃的 drafts[].platform 是平台名：给它账号 id 就等于没查「## 抖音文案」那一段，空稿也能放行推上去
  state.stage = 'card'
  let verdict = stageCheck({ root, drafts, form: delegation.form, expectPages })
  if (!verdict.copy.ok) {
    markStage('copy', 'fail')
    return { error: verdict.copy.error, stages, stageSec, drafts: ledgerDrafts }
  }
  markStage('copy', 'ok')
  if (!verdict.card.ok) {
    markStage('card', 'fail')
    return { error: verdict.card.error, stages, stageSec, drafts: ledgerDrafts }
  }
  markStage('card', 'ok')
  state.stage = 'render'
  if (!verdict.render.ok) {
    // 补渲这个端点 POST only，且 jsonRel 与 data 缺一个就报参数错：整段兜住，失败也不许把参数错写成渲染结论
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

  // 5) 推草稿：试运行与「人已停」都不发起
  state.stage = 'push'
  if (dryRun || aborted()) {
    markStage('push', 'skipped')
    // 停在推草稿门口与试运行走同一条收口，但结局不许混：前者是人按的停，后者是照设定不推
    return { stages, stageSec, drafts: ledgerDrafts, cardRel, pngCount, pushSteps: [], stopped: aborted() }
  }
  // platform 送账号 id：runPush 拿它去 listAccounts() 找推草稿的脚本，只认 id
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
    // 这一集前面四段都跑完了，撞在发起那一下就地排队，别把 busy 抛给排班白扔一集
    if (!postBusy(push)) break
  }
  if (postBusy(push)) return { busy: true, error: push.error || '推草稿一直排不到空位', stages, drafts: ledgerDrafts }
  if (push?.ok === false) {
    markStage('push', 'fail')
    return { error: push.error || '推草稿没起来', stages, stageSec, drafts: ledgerDrafts, pushSteps: [] }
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
    // 等不到收工就被断：先替界面按下停止，再就地收住
    if (aborted()) {
      await stopInFlight({ base, fetchImpl, logger, path: '/__push', kind: 'push', startedAt: pushAt })
      return asStopped('push')
    }
    markStage('push', 'fail')
    return { error: job.error, stages, stageSec, drafts: ledgerDrafts, pushSteps: [] }
  }
  // 已经收工的这一趟不改判：草稿真进了箱，晚到的那一下停止不能把它读成「没发生」
  // 服务端回的 steps[].platform 就是送出去的账号 id，原样进台账
  const pushSteps = (job.done?.steps || []).map((s) => ({ platform: s.platform, ok: s.state === 'done', error: s.error || '' }))
  // stages.push 只有这一个值：每步的成没成只进 pushSteps，加 push.<id> 键界面读不到
  markStage('push', pushSteps.length && pushSteps.every((s) => s.ok) ? 'ok' : 'fail')
  return { stages, stageSec, drafts: ledgerDrafts, cardRel, pngCount, pushSteps }
}

/** 这一条委托的在跑状态：界面按它出「跑到哪一段、这一段跑了多久、渲染出了几张」 */
function makeRunning({ id, name, episodeNo, now }) {
  return {
    id, name, episodeNo, stage: '', topicTitle: '', aborted: false, abort: null,
    stageStartedAt: now(), cardSlug: '', expectPages: 0, stages: {}, stageSec: {},
  }
}

/** 一条委托的一集：机器跑 挑题→写稿→卡面→渲染→推草稿 五段，段段有判据；第六段（发布）永远归人。 */
export function makeDelegateRunner({ root, port, fetchImpl = fetch, logger = console, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const base = `http://127.0.0.1:${port}`
  const running = new Map()   // id → 在跑那一集的状态

  // 界面每轮问一次。pngCount 在这里现读盘——渲染是 Agent 在子进程里干的，编排问不出第几张，只能看盘。
  const current = () => [...running.values()].map((r) => {
    const dir = join(root, 'public/cards', r.cardSlug || '')
    const pngCount = r.cardSlug && existsSync(dir) ? readdirSync(dir).filter((f) => /\.png$/i.test(f)).length : 0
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
      r.abort?.abort()      // 生成与推送那一趟立刻死；没起成的那段不再发起
    }
    if (hit.length) logger.info(`[delegate] 收到停止：${hit.map((r) => r.name).join('、')}`)
    return hit.length > 0
  }

  async function run(job) {
    const id = delegateIdOf(job?.task) ?? ''
    const dryRun = String(job?.arg || '') === 'dry-run'
    const delegation = readDelegations(root).find((d) => d.id === id)
    if (!delegation) return { ok: false, error: `委托 ${id} 不存在（配置可能被删了）` }
    // 闩是全局的（spec §9.2「同一时刻只允许一条创作委托的一集在跑」）：两条委托的时刻撞车，
    // 后到的这一条按 busy 让位，排班下一轮再来——两集抢同一只浏览器才是真事故
    const busyNow = [...running.values()][0]
    if (busyNow) return { ok: false, busy: true, error: busyEpisodeText(busyNow.name) }

    const episodeNo = nextEpisodeNo(readRuns(root), id)
    const state = makeRunning({ id, name: delegation.name, episodeNo, now })
    state.expectPages = Number(delegation.card?.pages) || 0
    running.set(id, state)
    const episode = openEpisode({ id, name: delegation.name, episodeNo, topicRel: '', startedAt: now() })
    // 开集先落一行：进程下一秒死了，台账也认得出「跑过第几集、到哪一段」；后面 relay 每段跑完原地重写这一行
    saveEpisode(episode, root)
    let finished = null
    try {
      finished = await relay(delegation, { dryRun, state, episode, base, fetchImpl, sleep, now, logger, root })
    } catch (e) {
      // 抛出来时 relay 什么也没返回：这一段跑到哪、有哪几版稿、是不是人被停了，只能从在跑的那份状态里捞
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
    // 没题、撞单飞这两种 return 不经 closeEpisode：本集那一行还停在 'running'，
    // 留着它就会被开机回收写成「进程断了」的失败，还把下一轮编号顶掉——这一集压根没跑，就不该有账
    if (finished?.skipped || finished?.busy) {
      writeRuns(readRuns(root).filter((r) => !(r.id === episode.id && r.no === episode.no)), root)
    }
    if (finished?.skipped) {
      // 没题就没开集：台账不写，auto-run 那边按 ok 记账（不报警）
      return { ok: true, note: finished.reason }
    }
    if (finished?.busy) {
      // 撞全局单飞：不算失败也不记账，让排班按 busy 处理（等下一轮），别把这一笔写成一集跑砸
      return { ok: false, busy: true, error: finished.error }
    }
    const pushSteps = finished.pushSteps || []
    // 「要人到场按发布键」只认就地发布那份名单（PRESS_PLATFORMS 是平台名），台账与 pushSteps 里存的是账号 id，
    // 所以按平台名换成 id 再交给 episodeOutcome
    const press = readAccounts(root).filter((a) => PRESS_PLATFORMS.includes(a.platform)).map((a) => a.id)
    // 人按的停止不把中断的那句系统话进台账：它要说的是「人在界面上按了停止」，不是编排线怎么断的
    // 停不停这一集由接力自己报：活儿已经收工、停止晚到一步时，结局要按收的那些算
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
    // 收尾走的还是 saveEpisode：这一集在开集时已经有一行了，不许写成第二条
    saveEpisode(done, root)
    logger.info(`[delegate] 「${delegation.name}」第 ${done.no} 集 ${outcome}${error ? `：${error}` : ''}`)
    if (outcome === 'stopped') return { ok: false, stopped: true, error: error || '人按了停止' }
    if (outcome === 'failed') return { ok: false, error: error || '这一段没通过' }
    return { ok: true, outcome, error: error || '' }
  }

  /** 排班那一侧唯一的入口：delegate: 打头的交给编排线，其余照旧交给 /__run-script。
   *  排班器那边压根不认识委托（它只拿到这一颗 run），但派发不许省——
   *  直接把 run 当全局执行体传进去，爆款采集、每日数据那几趟会被当成委托来找，每天全红。 */
  const scheduledRun = (job) =>
    delegateIdOf(job?.task) === null
      ? runScriptTask({ base, task: job?.task, arg: job?.arg, fetchImpl, wait: sleep })
      : run(job)

  return { run, scheduledRun, requestStop, current }
}

/** 一个进程一套委托运行时：排班要它的 run 与任务表，界面要它的 requestStop 与 current。
 *  开发服务与独立服务共用这一份，两处接线不许各写一遍。 */
export function createDelegate({ root, port, logger = console } = {}) {
  const api = makeDelegateRunner({ root, port, logger })
  // 开机回收：起服务这件事本身就是「上一段进程已经没了」的唯一确证。上一段死在半路的那些行
  // 此刻既不在本进程的 live 表里，又过了回收阈值，一律判失败（阈值比最坏的一集还长，误杀不了真在跑的）。
  // 这一句写不成不许把服务带倒：台账落不下去（盘满、目录被占）时那行假账留给下一次开机再收，
  // 排班与界面照常——没有一集该因为回收失败而不跑。
  let taken = []
  try {
    taken = reconcileRuns({ root, live: api.current() })
  } catch (e) {
    logger.info(`[delegate] 开机回收没写成：${String(e?.message || e).split('\n')[0]}`)
  }
  if (taken.length) logger.info(`[delegate] 开机回收 ${taken.length} 集：${taken.map((r) => `「${r.name}」第 ${r.no} 集`).join('、')}`)
  return {
    ...api,
    // 排班每轮现取一次：改了设定不用重启服务。一天几集就是这条委托填了几个时刻（同一 task 有几行任务），
    // 今天已经开够这个数的委托就不再报任务。闸门落在这一层：排班那边压根不认识委托这件事。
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
