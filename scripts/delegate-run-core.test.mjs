import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { httpJson, busyNow, waitFree, waitJob, makeDelegateRunner, createDelegate } from './delegate-run-core.mjs'
import { nextEpisodeNo, readGenerated, readRuns, writeRuns, RUNS_STALE_MIN } from './delegate-core.mjs'

const replies = (list) => {
  const calls = []
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, method: init?.method || 'GET', body: init?.body })
      const next = list[Math.min(calls.length - 1, list.length - 1)]
      return { ok: next.status === 200, status: next.status, json: async () => next.json }
    },
  }
}

test('httpJson：GET 带 query，POST 带 JSON body', async () => {
  const f = replies([{ status: 200, json: { ok: true } }])
  assert.deepEqual(await httpJson(f.fetch, 'http://127.0.0.1:5173', '/__delegate', { query: { id: 'a' } }), { ok: true })
  assert.equal(f.calls[0].url, 'http://127.0.0.1:5173/__delegate?id=a')
  await httpJson(f.fetch, 'http://127.0.0.1:5173', '/__delegate', { method: 'POST', body: { action: 'stop' } })
  assert.equal(f.calls[1].method, 'POST')
  assert.equal(f.calls[1].body, '{"action":"stop"}')
})

test('httpJson：非 2xx 与半截 JSON 都要抛人话', async () => {
  const bad = { fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }) }
  await assert.rejects(() => httpJson(bad.fetch, 'http://x', '/__delegate'), /__delegate.*500/)
  const nan = { fetch: async () => ({ ok: true, status: 200, json: async () => { throw new Error('nope') } }) }
  await assert.rejects(() => httpJson(nan.fetch, 'http://x', '/__delegate'), /不是 JSON/)
})

test('httpJson：/__run-script 的 409 是「有人占着浏览器」，把 body 交回让编排排队', async () => {
  const busy = { fetch: async () => ({ ok: false, status: 409, json: async () => ({ ok: false, busy: true, error: '已有同步在跑：草稿推送' }) }) }
  const o = await httpJson(busy.fetch, 'http://x', '/__run-script', { method: 'POST', body: { task: 'viral' } })
  assert.equal(o.busy, true)
  assert.equal(o.error, '已有同步在跑：草稿推送')
})

test('httpJson：409 但 body 不带 busy（远程那道闸）照样抛，不许当成排队信号', async () => {
  const gate = { fetch: async () => ({ ok: false, status: 409, json: async () => ({ ok: false, error: '创作委托只在本机跑' }) }) }
  await assert.rejects(() => httpJson(gate.fetch, 'http://x', '/__delegate', { method: 'POST' }), /409/)
})

test('waitFree：busy 就等，空了就过；超过 15 分钟判等不到', async () => {
  let t = 0
  const sleep = async () => { t += 60_000 }
  const f = replies([{ status: 200, json: { ok: false, busy: true } }, { status: 200, json: { ok: false, busy: true } }, { status: 200, json: { ok: true } }])
  assert.deepEqual(await waitFree(f.fetch, 'http://x', '/__push', { sleep, pollMs: 60_000 }), { ok: true })
  const busy = { fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: false, busy: true }) }) }
  // 时钟由 sleep 推进（每轮 60 秒）：拿常量假时钟，15 分钟的到点判据永远走不到
  const r = await waitFree(busy.fetch, 'http://x', '/__push', { sleep, pollMs: 60_000, maxWaitMs: 15 * 60_000, now: () => t })
  assert.equal(r.ok, false)
  assert.match(r.error, /15 分钟/)
})

test('waitJob：startedAt 被顶掉立刻失败，不拿别人的结局记账', async () => {
  const sleep = async () => {}
  const f = replies([
    { status: 200, json: { ok: true, job: { startedAt: 999, running: false } } },
  ])
  const r = await waitJob(f.fetch, 'http://x', '/__generate', { startedAt: 1, sleep, isDone: (j) => !j.running })
  assert.equal(r.ok, false)
  assert.match(r.error, /被后来的顶掉/)
})

test('waitJob：跑完把 job 原样交回，失败原因一并带出来', async () => {
  const sleep = async () => {}
  const f = replies([
    { status: 200, json: { ok: true, job: { startedAt: 1, running: true } } },
    { status: 200, json: { ok: true, job: { startedAt: 1, running: false, ok: false, error: 'Agent 超时' } } },
  ])
  const r = await waitJob(f.fetch, 'http://x', '/__generate', { startedAt: 1, sleep, isDone: (j) => !j.running })
  assert.equal(r.done.error, 'Agent 超时')
})

test('waitJob：服务端直接回 400（busy 挡在门口）不抛出去，交回「等不到」这件事', async () => {
  // 服务端只在空闲时受理，忙不过来的那一下是 400，不是 200 带个 running 的 job
  const busy = { fetch: async () => ({ ok: false, status: 400, json: async () => ({ ok: false, busy: true, error: '已有推送在跑，等它结束' }) }) }
  const r = await waitJob(busy.fetch, 'http://x', '/__push', { startedAt: 1, sleep: async () => {}, isDone: (j) => j.finishedAt !== null })
  assert.equal(r.ok, false)
  assert.match(r.error, /已有推送在跑/)
})

test('busyNow：三种占位形状都认，跑完的空位不认', () => {
  assert.equal(busyNow({ ok: false, busy: true }), true)
  assert.equal(busyNow({ ok: true, job: { running: true } }), true)
  assert.equal(busyNow({ ok: true, steps: [{ platform: '小红书', state: 'running' }] }), true)
  assert.equal(busyNow({ ok: true, started: true, startedAt: 5 }), false)
  assert.equal(busyNow({ ok: true, job: { running: false, finishedAt: 8 } }), false)
})

/* ==================== 接力（六段的前五段） ==================== */

const j = (o) => ({ ok: true, status: 200, json: async () => o })

/** 假服务端。genPollsBusy = 生成段前几次轮询说「还在跑」（留给停止用例触发 sleep 里的动作）；
 *  topicRel = 建骨架这一步回的那条选题卡（选题重名时服务端回的是先立的那条，留给撞车用例）。
 *  号不由假服务端回（真端点 GET /__accounts 吐的是 accountCatalog()，里面没有账号 id），
 *  一律读 seedRoot 写进 src/data/generated.json 的那份；gen/push 的 job 形状照 genView()、pushView()。 */
function fakeServer({
  genPollsBusy = 0,
  topicRel = 'Projects/选题池/jia-topic.md',
  genStartedAt = 5,
  genPollStartedAt = null,
  genStopped = false,
  genOtherRunning = false,
  pushPollsBusy = 0,
  pushStartedAt = 7,
  pushThrows = false,
  onPushDone = null,
  onPushFree = null,
  onCard = null,
  cardFails = false,
} = {}) {
  const log = []
  let genJob = null          // 真服务端：起过才有 genView()，之前 GET 回 job:null
  let pushQueue = null       // 同上：POST /__push 成功那一刻才建队列
  let genPolls = 0
  let pushPolls = 0
  const runningGenAt = genPollStartedAt ?? genStartedAt
  const base = String(topicRel).split('/').pop()
  const pushView = () => pushQueue && {
    ...pushQueue,
    running: pushQueue.finishedAt === null,
    steps: pushQueue.steps.map((s) => ({ ...s })),
  }
  return {
    log,
    paths: () => log.map((x) => x.pathname),
    posts: (p) => log.filter((x) => x.pathname === p && x.post).length,
    /** 每次 POST 送出去的 body：用例靠它断「送的是账号 id」 */
    bodies: (p) => log.filter((x) => x.pathname === p && x.post).map((x) => x.body),
    fetch: async (url, init) => {
      const u = new URL(url)
      const post = String(init?.method || 'GET').toUpperCase() === 'POST'
      let body = null
      try { body = post ? JSON.parse(String(init?.body || '{}')) : null } catch { body = {} }
      // 真 fetch 就是这么演的：signal 已经 abort 就地断开，不等服务端回话
      if (init?.signal?.aborted) throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })
      log.push({ pathname: u.pathname, search: u.search, post, body })
      if (u.pathname === '/__topic') {
        // promoteTopic 把 platforms 当账号 id 校验，回来的 drafts[].platform 也是 id：照收到的原样吐回
        const ids = Array.isArray(body?.platforms) ? body.platforms : []
        return j({
          ok: true,
          rel: topicRel,
          platforms: ids,
          drafts: ids.map((id) => ({ platform: id, rel: `content/Projects/发布排期/${id}/待发布/${base}` })),
        })
      }
      if (u.pathname === '/__generate') {
        if (post) {
          if (genOtherRunning) return j({ ok: false, busy: true, error: '已有生成在跑（create 别人的题），等它结束' })
          genJob = { startedAt: genStartedAt, finishedAt: null, running: true, ok: null, error: '', progress: '' }
          return j({ ok: true, started: true, startedAt: genStartedAt })
        }
        if (!genJob) {
          // 生成位被人自己那一趟占着：起过的趟不是我们的，回话里挂的就是别人的 job
          return j({ ok: true, job: genOtherRunning ? { startedAt: 77, running: true, ok: null, error: '', progress: '人正在写自己那一版' } : null })
        }
        if (genJob.running) {
          if (genPolls++ < genPollsBusy) return j({ ok: true, job: { ...genJob, startedAt: runningGenAt, progress: '正在写第 3 版' } })
          // progress 是字符串不是数组：startGenJob 的 genJob.progress 每次被写成一行进度文本
          genJob = { ...genJob, startedAt: runningGenAt, running: false, ok: true, error: '', stopped: genStopped, progress: '' }
        }
        return j({ ok: true, job: genJob })
      }
      if (u.pathname === '/__push') {
        if (post) {
          if (pushThrows) throw new Error('推草稿这一步没走通')
          const items = Array.isArray(body?.items) ? body.items : []
          pushQueue = {
            startedAt: pushStartedAt,
            finishedAt: null,
            steps: items.map((x) => ({ platform: x.platform, rel: x.rel, state: 'running', error: '' })),
          }
          return j({ ok: true, started: true, job: pushView() })   // 顶层没有 startedAt：它在 job 里
        }
        if (pushQueue && pushQueue.finishedAt === null && pushPolls++ > pushPollsBusy) {
          pushQueue = { ...pushQueue, finishedAt: 8, steps: pushQueue.steps.map((s) => ({ ...s, state: 'done' })) }
          // 收工那一刻才有人按停：留给「晚到的停止不许改写已经收的活」那条用例
          if (onPushDone) onPushDone()
        } else if (!pushQueue && onPushFree) {
          // 空位刚报出来、那一趟 POST 还没发出去：留给「停止正好落在发起那一下」那条用例
          onPushFree()
        }
        return j({ ok: true, job: pushView() })   // 推之前还没起过任务：job 为 null，waitFree 认它不忙
      }
      if (u.pathname === '/__card') {
        if (cardFails) return { ok: false, status: 500, json: async () => ({ ok: false, error: '渲染没起来' }) }
        if (onCard) onCard(body)
        return j({ ok: true, saved: true, rendered: ['01', '02', '03', '04', '05'], pageCount: 5 })
      }
      return j({ ok: true })
    },
  }
}

/** 会推进的假时钟：waitFree/waitJob 的到点判据要它，台账的 startedAt 也要它落在真时刻上
 *  （writeRuns 的滚动窗按 Date.now() 砍 90 天，从 0 起表的行会被当老账整条删掉）。
 *  onSleep 只演 after 次（按停用例靠它卡在轮询间隙）。 */
function makeClock({ onSleep = null, after = 1, stepMs = 15_000 } = {}) {
  let t = Date.now()
  let n = 0
  return {
    now: () => t,
    sleep: async (ms) => {
      t += Number(ms) || stepMs
      n += 1
      if (onSleep && n <= after) await onSleep()
    },
  }
}

const quiet = { info() {} }

const topicRow = (over = {}) => ({
  title: '甲选题',
  file: 'Projects/选题池/jia-topic.md',   // 文件名带 ascii 是有意：cardSlug 对纯中文名要补散列，测试得钉住可预测的卡名
  status: '待创作',
  form: 'image',
  product: '甲产品',
  likes: '1千',
  collects: '',
  comments: '',
  ...over,
})

const pngNames = (n) => Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(2, '0')}.png`)

/** 一份 checkCard() 过得去的 5 页卡：封面要标题 + echo + 核心观点，页面上别踩禁词 */
const card5 = () => ({
  slug: 'jia-topic',
  brand: '甲产品',
  title: '甲选题',
  pages: [
    { layout: 'cover', title: '甲钩子', echo: '一句回声', items: [{ zh: '核心观点一', en: 'Point one' }] },
    { layout: 'list', title: '第二页', items: [{ zh: '观点二', en: 'Point two' }] },
    { layout: 'list', title: '第三页', items: [{ zh: '观点三', en: 'Point three' }] },
    { layout: 'list', title: '第四页', items: [{ zh: '观点四', en: 'Point four' }] },
    { layout: 'closing', title: '收尾页', items: [{ zh: '观点五', en: 'Point five' }] },
  ],
})

/** 长文案版（小红书那类）：非空 H1 + 一段真正文，末尾挂一行卡片声明 */
const LONG_MD = `# 甲选题的长标题

## 正文

真正的一段正文，写够一句人话，判稿才认得出这不是空壳。

卡片数据：jia-topic.json
`

/** 短文案版：H1 + 自己那段；「## 正文」按创作规范留空（那一段不进任何草稿箱） */
const shortMd = (section) => `# 甲选题的短标题

## ${section}

这一版的短文案，一段就够进草稿箱。
`

/** 短文案段留空的那一版：正文也不给字——给了就会被「正文首行当钩子」的兜底救活，判不出空文案 */
const emptyShortMd = (section) => `# 甲选题的短标题

## ${section}

`

/** 只有标题的长文案版：连正文一段都不给 */
const EMPTY_MD = `# 甲选题的长标题

`

/** 在临时 root 里建齐这一集要读的所有文件；号从 config/accounts.json 来（编排线推草稿与判发布认的那张表） */
function seedRoot({
  topics = [topicRow()],
  viral = [],
  cardJson = false,
  pngs = 0,
  accounts = [{ id: '小红书', platform: '小红书' }, { id: '抖音', platform: '抖音' }],
  emptyCopyFor = '',
  noCopyFor = '',
  delegationId = 'a',
  form = 'image',
  limitMinutes = 40,
  minLeft = 0,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config/delegations.json'), JSON.stringify({
    delegations: [{
      id: delegationId,
      name: '甲委托',
      enabled: true,
      brand: '甲产品',
      form,
      brief: '',
      accounts: accounts.map((a) => a.id),
      at: ['08:40'],
      days: [1, 2, 3, 4, 5, 6, 7],
      card: { layout: '', theme: '', pages: 5 },
      queue: { minLeft, keywords: [], fillCount: 3 },
      ...(limitMinutes === null ? {} : { limitMinutes }),
    }],
  }, null, 2))
  mkdirSync(join(root, 'src/data'), { recursive: true })
  writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({
    generatedAt: '2026-11-05T00:00:00.000Z',
    topics,
    viral,
  }, null, 2))
  // 号这一张表按真形状落 config/accounts.json：id 是号的身份、key 是登录态与快照桶，两样都不可缺
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify(accounts.map((a) => ({ platform: a.platform, id: a.id, key: a.id })), null, 2))

  // 每号一版稿总是写出来，路径按账号 id 走（与 fakeServer 回的 drafts[].rel 一字不差）
  for (const a of accounts) {
    const dir = join(root, 'content/Projects/发布排期', a.id, '待发布')
    mkdirSync(dir, { recursive: true })
    const md = a.id === emptyCopyFor
      ? emptyShortMd('抖音文案')
      : a.id === noCopyFor
        ? EMPTY_MD
        : a.platform === '小红书'
          ? LONG_MD
          : shortMd('抖音文案')
    writeFileSync(join(dir, 'jia-topic.md'), md)
  }
  mkdirSync(join(root, 'content/Projects/卡片'), { recursive: true })
  if (cardJson) writeFileSync(join(root, 'content/Projects/卡片/jia-topic.json'), JSON.stringify(card5(), null, 2))
  mkdirSync(join(root, 'public/cards/jia-topic'), { recursive: true })
  for (const f of pngNames(pngs)) writeFileSync(join(root, 'public/cards/jia-topic', f), '')
  return root
}

const runner = (root, s, { fetchImpl, clock } = {}) => {
  const c = makeClock(clock || {})
  const api = makeDelegateRunner({
    root, port: 5173, fetchImpl: fetchImpl || s.fetch, sleep: c.sleep, now: c.now, logger: quiet,
  })
  return { api, c }
}

test('挑题空了不开集：不建骨架、不起生成、不写台账', async () => {
  const root = seedRoot({ topics: [] })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, true)
  assert.match(r.note, /待创作/)
  assert.ok(!s.paths().includes('/__topic'), '没题就不许建骨架')
  assert.ok(!s.paths().includes('/__generate'), '没题就不许起生成')
  assert.deepEqual(readRuns(root), [])
})

test('接力跑通：起生成、判定看文件、非试运行才推草稿', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, true)
  // 建骨架只发一次（另一次 POST /__topic 只带 form，是把产出形态写到卡上）
  assert.equal(s.bodies('/__topic').filter((b) => b.platforms).length, 1, '骨架只建一次')
  assert.equal(s.posts('/__generate'), 1, '写稿只起一趟')
  assert.equal(s.posts('/__push'), 1, '草稿只推一趟')
  const runs = readRuns(root)
  assert.equal(runs.length, 1)
  assert.equal(runs[0].no, 1)
  assert.equal(runs[0].topicRel, 'content/Projects/选题池/jia-topic.md')
  assert.deepEqual(['pick', 'copy', 'card', 'render', 'push'].map((k) => runs[0].stages[k]), ['ok', 'ok', 'ok', 'ok', 'ok'])
  // 两个号都推进了草稿箱，但只有小红书接了「就地发布」→ 这一集停在「等你点发布（小红书）」
  assert.equal(runs[0].outcome, 'waiting-publish')
  assert.deepEqual(runs[0].waiting, ['小红书'])
  assert.equal(runs[0].drafts.length, 2)
  assert.equal(runs[0].pngCount, 5)
  // 送出去的是账号 id（发布排期目录名就是它），不是平台名
  assert.deepEqual(s.bodies('/__topic').find((b) => b.platforms).platforms, ['小红书', '抖音'])
  assert.deepEqual(s.bodies('/__push')[0].items.map((x) => x.platform), ['小红书', '抖音'])
  assert.deepEqual(runs[0].pushSteps, [{ platform: '小红书', ok: true, error: '' }, { platform: '抖音', ok: true, error: '' }])
  // 段段落盘：五段各有耗时，界面按它出读数
  assert.deepEqual(['pick', 'copy', 'card', 'render', 'push'].map((k) => runs[0].stageSec[k] >= 1), [true, true, true, true, true])
  assert.equal(runs[0].cardRel, 'content/Projects/卡片/jia-topic.json')
  assert.ok(runs[0].finishedAt >= runs[0].startedAt)
})

test('同平台的第二个号：推草稿按账号 id，判稿按平台名，两条都不许认错', async () => {
  // 号 id 带昵称时目录名与平台名不再是同一个串：
  // 推草稿认错 → 服务端按 id 找不到号；判稿认错 → 「抖音文案」那一段没人查，空稿照样放行推上去
  const root = seedRoot({
    cardJson: true, pngs: 5,
    accounts: [{ id: '小红书', platform: '小红书' }, { id: '抖音-老己', platform: '抖音' }],
    emptyCopyFor: '抖音-老己',   // 这一版只写正文都不给，「## 抖音文案」留空
  })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /抖音文案/, '空文案要按平台名查到「## 抖音文案」那一段才报得出来')
  assert.ok(!s.paths().includes('/__push'), '判不过就不许推')
  assert.deepEqual(s.bodies('/__topic').find((b) => b.platforms).platforms, ['小红书', '抖音-老己'], '骨架要建在账号 id 的目录里')
})

test('推草稿送账号 id 一路到底：请求、台账、服务端回话三处都是带昵称的那个 id', async () => {
  // 服务端 runPush 只按 listAccounts() 的 id 找号：送平台名「抖音」它找不到「抖音-老己」，
  // 这一集四段全白跑，界面上却记成推成功了。id 与平台名不同形的这一条必须一路钉到台账。
  const root = seedRoot({
    cardJson: true, pngs: 5,
    accounts: [{ id: '小红书', platform: '小红书' }, { id: '抖音-老己', platform: '抖音' }],
  })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, true)
  assert.deepEqual(s.bodies('/__push')[0].items.map((x) => x.platform), ['小红书', '抖音-老己'])
  const run = readRuns(root)[0]
  assert.deepEqual(run.drafts.map((d) => d.platform), ['小红书', '抖音-老己'], '台账也记 id，界面按它开草稿箱')
  assert.deepEqual(run.pushSteps, [{ platform: '小红书', ok: true, error: '' }, { platform: '抖音-老己', ok: true, error: '' }])
  assert.deepEqual(run.waiting, ['小红书'], '点发布只给接了 press 的那个号')
})

test('建骨架回来的稿不在磁盘上：判失败，不起 Agent', async () => {
  // 两条选题卡同名时 writeTopicMd 抛「选题已存在」，这条线不能拿别人那一份稿接着写：
  // 提示词与卡片 json 都按这条的卡名算，接着跑会把别人的稿顶掉
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ topicRel: 'Projects/选题池/别的题.md' })
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /骨架/)
  assert.equal(s.posts('/__generate'), 0, '稿没落盘就不许起 Agent')
})

test('一版稿都没回来：说「这一集没出稿」，不许长得像「没渲出来」', async () => {
  // stageCheck 拿到空 drafts 会报「只渲出 0 张 png」——那是渲染段的结论，用在没出稿上界面会指错地方
  // （空 drafts 由编排这一层收住，绝不喂进后面的判定）
  const root = seedRoot({ cardJson: true, pngs: 5, accounts: [] })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /没出稿/)
  assert.ok(!/渲/.test(r.error), '一句「只渲出 0 张」不许顶替「这一集没出稿」')
  assert.equal(s.posts('/__generate'), 0, '没稿就不许起 Agent')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'failed')
  assert.equal(run.stages.pick, 'fail')
})

test('试运行：稿与卡照写，推到草稿箱那一步不发起', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40', arg: 'dry-run' })
  assert.equal(r.ok, true)
  assert.ok(!s.paths().includes('/__push'), '试运行绝不碰推草稿')
  assert.ok(s.paths().includes('/__generate'), '但生成照跑，不然试运行没意义')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'drafted')
  assert.equal(run.dryRun, true)
  assert.equal(run.stages.push, 'skipped')
})

test('卡面判定不过：不推草稿，失败点名缺哪一段', async () => {
  const root = seedRoot({ cardJson: false })   // 没有卡片 json
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.ok(!s.paths().includes('/__push'), '上一段没过就不许往下推')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'failed')
  assert.match(run.error, /卡片/)
  assert.equal(run.stages.copy, 'ok', '写稿段是过了的，砸在卡面')
})

test('全局单飞 busy 时排队再推，不算失败也不空转', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  let busyPosts = 0
  const s = fakeServer()
  // 只有 POST /__push 头两次报占位；GET 轮询照常放行（占位的是发起那一下，不是队列）
  const fetchImpl = async (url, init) => {
    const u = new URL(url)
    if (u.pathname === '/__push' && String(init?.method || 'GET').toUpperCase() === 'POST') {
      busyPosts += 1
      if (busyPosts < 3) return j({ ok: false, busy: true })
    }
    return s.fetch(url, init)
  }
  const { api } = runner(root, s, { fetchImpl })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, true)
  assert.equal(busyPosts, 3, '等到空才推成，排队不算失败')
  assert.equal(readRuns(root)[0].outcome, 'waiting-publish')
})

test('requestStop 命中在跑的集：生成收到 abort，推草稿不发起，台账记 stopped', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  let abortSeen = null
  const s = fakeServer({ genPollsBusy: 2 })   // 轮询两次说还在跑，给停止留出时机
  const fetchImpl = async (url, init) => {
    if (init?.signal) abortSeen = init.signal
    return s.fetch(url, init)
  }
  let t = Date.now()   // 台账的 startedAt 要落在真时刻上：滚动窗会当 0 起表的老账删掉
  const api = makeDelegateRunner({
    root, port: 5173, fetchImpl, now: () => t, logger: quiet,
    sleep: async () => { t += 15_000; api.requestStop('a') },   // 第一次轮询间隙人就按了停
  })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.equal(abortSeen?.aborted, true, '停止要把 signal 传给生成那一趟')
  assert.ok(!s.paths().includes('/__push'), '人一停，推草稿就不发起了')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'stopped')
  assert.equal(run.error, '人按了停止', '台账里只留人话，不留中断的那句系统话')
})

test('按停在排队等生成位那一下：那一趟 POST 不发了，也不替界面按停止', async () => {
  // 占位的是人自己那一趟创作：我们压根没起成任务，去按 /__stop-script 就是掐别人的活儿
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ genOtherRunning: true })
  let t = Date.now()
  const api = makeDelegateRunner({
    root, port: 5173, fetchImpl: s.fetch, now: () => t, logger: quiet,
    sleep: async () => { t += 15_000; api.requestStop('a') },
  })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.equal(s.posts('/__generate'), 0, '还没起成就被按停：不许再发那一趟 POST')
  assert.equal(s.posts('/__stop-script'), 0, '这一趟不是我们起的，不掐')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'stopped')
  assert.equal(run.error, '人按了停止')
  assert.equal(api.requestStop('a'), false, '收工之后不再有可停的集')
})

test('current()：界面轮询到跑到哪一段、这段跑了多久、卡目录里现数出几张图', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ genPollsBusy: 1 })
  const seen = []
  const c = makeClock({ onSleep: () => { seen.push(api.current()) }, after: 1 })
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: s.fetch, sleep: c.sleep, now: c.now, logger: quiet })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, true)
  assert.equal(seen.length, 1)
  const one = seen[0]
  assert.equal(one.length, 1)
  assert.equal(one[0].id, 'a')
  assert.equal(one[0].name, '甲委托')
  assert.equal(one[0].episodeNo, 1)
  assert.equal(one[0].topicTitle, '甲选题')
  assert.equal(one[0].stage, 'copy')
  assert.equal(one[0].expectPages, 5)
  assert.equal(one[0].pngCount, 5, '渲染是 Agent 在子进程里干的，编排问不出第几张，只能看盘')
  assert.ok(one[0].stageSec >= 1, '这一段跑了多少秒：从上一段落盘起算')
  assert.deepEqual(api.current(), [], '收工的集不再出现在轮询里')
})

test('同一条委托这一集还在跑：再来一次只回 busy；@all 停全部', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ genPollsBusy: 3 })
  const { api } = runner(root, s)
  const first = api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(api.current().length, 1)
  const again = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(again.busy, true)
  assert.equal(again.ok, false)
  assert.equal(api.requestStop('nope'), false, '没在跑的 id 不假装停成功了')
  assert.equal(api.requestStop('@all'), true)
  const r = await first
  assert.equal(r.stopped, true)
  assert.equal(readRuns(root).length, 1, '撞在跑的那一次不许多开一集')
  assert.equal(readRuns(root)[0].outcome, 'stopped')
})

test('scheduledRun 按前缀派发：既有定时照旧交给 /__run-script，只有 delegate: 那几趟进编排线', async () => {
  const root = seedRoot({ topics: [] })
  const calls = []
  const fetchImpl = async (url, init) => {
    const u = new URL(url)
    const post = String(init?.method || 'GET').toUpperCase() === 'POST'
    let body = null
    try { body = post ? JSON.parse(String(init?.body || '{}')) : null } catch { body = {} }
    calls.push({ path: u.pathname, post, body })
    // 既有定时那一趟的假队列：POST 起成，GET 立刻回收工（exitCode 0 = 这趟成了）
    if (u.pathname === '/__run-script') {
      return post ? j({ ok: true, startedAt: 1 }) : j({ ok: true, job: { startedAt: 1, running: false, exitCode: 0, error: '', tail: '' } })
    }
    return j({ ok: true })
  }
  const { api } = runner(root, { fetch }, { fetchImpl })
  const old = await api.scheduledRun({ name: 'viral@08:03', task: 'viral', arg: { limit: 20 }, at: '08:03' })
  assert.equal(old.ok, true, '既有定时那一趟的结局原样交回排班器')
  assert.deepEqual(calls[0], { path: '/__run-script', post: true, body: { task: 'viral', arg: { limit: 20 } } })
  // 委托那一趟归编排线：一次 /__run-script 都不发（发了就等于把一集六段当成一条脚本一趟在跑）
  calls.length = 0
  const d = await api.scheduledRun({ name: 'delegate:a@08:40', task: 'delegate:a', at: '08:40' })
  assert.equal(d.ok, true)
  assert.ok(!calls.some((c) => c.path === '/__run-script'), '委托那一趟不许交给 /__run-script')
})

test('闩是全局的：甲委托还在跑时乙委托只回 busy，不开第二集', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  seedDelegations(root, [twoEpisodesADay(), twoEpisodesADay({ id: 'b', name: '乙委托' })])
  const s = fakeServer({ genPollsBusy: 3 })
  const { api } = runner(root, s)
  const first = api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  const second = await api.run({ task: 'delegate:b', name: 'delegate:b@08:40', at: '08:40' })
  assert.equal(second.ok, false)
  assert.equal(second.busy, true, '两条委托撞同一时刻：后到的按 busy 让位，排班下一轮再来')
  assert.match(second.error, /甲委托/, '让位那句要说出挡在前头的是哪一条')
  await first
  assert.equal(s.posts('/__generate'), 1, '乙那一集压根没起生成：全程只有甲那一趟')
  assert.deepEqual(readRuns(root).map((r) => r.id), ['a'], '撞闩那一次不许多开一行账')
})

test('委托不存在就不跑', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:zz', name: 'delegate:zz@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /不存在/)
  assert.ok(!s.paths().includes('/__topic'))
  assert.deepEqual(readRuns(root), [])
})

test('委托没写单集上限：按 25 分兜底，别把 NaN 当毫秒送出去', async () => {
  // NaN 比大小的两条到点判据恒假，轮询会死等；服务端 clampGenTimeoutMs 收到 null 也会掉回默认值，
  // 两边各默认一次就等于这一集没有上限——发起那一刻就要把秒数定死
  const root = seedRoot({ cardJson: true, pngs: 5, limitMinutes: null })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, true)
  assert.equal(s.bodies('/__generate')[0].timeoutMs, 25 * 60_000)
})

test('运行中按停：服务端那一趟也在跑，就替界面按下停止', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ genPollsBusy: 99 })
  let pressed = false
  const c = makeClock({ onSleep: () => { if (!pressed) { pressed = true; api.requestStop('a') } }, after: 99 })
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: s.fetch, sleep: c.sleep, now: c.now, logger: quiet })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.equal(s.posts('/__stop-script'), 1, '只 abort 自己的 fetch 不够：服务端的 Agent 还在写文件')
  assert.deepEqual(s.bodies('/__stop-script')[0], { job: 'gen' })
  assert.ok(!s.paths().includes('/__push'), '人一停，推草稿就不发起了')
})

test('盘上挂着的是别人的那一趟：不掐，一次 /__stop-script 都不发', async () => {
  // 生成是全局单槽：按停时盘上那趟的 startedAt 已经不是我们认领的那个，说明人正跑自己的创作
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ genPollsBusy: 99, genPollStartedAt: 77 })
  let pressed = false
  const c = makeClock({ onSleep: () => { if (!pressed) { pressed = true; api.requestStop('a') } }, after: 99 })
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: s.fetch, sleep: c.sleep, now: c.now, logger: quiet })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.equal(s.posts('/__stop-script'), 0, '不是自己起的那一趟，不许掐')
})

test('服务端自己报了停止：结局记 stopped，不推草稿也不二次按停', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ genPollsBusy: 1, genStopped: true })
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.ok(!s.paths().includes('/__push'))
  assert.equal(s.posts('/__stop-script'), 0, '那一趟已经收工了，别再按停')
  assert.equal(readRuns(root)[0].outcome, 'stopped')
})

test('推草稿途中按停：服务端那一串也在推，就按 {job:\'push\'} 停它', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ pushPollsBusy: 5 })
  let pressed = false
  const c = makeClock({ onSleep: () => { if (!pressed) { pressed = true; api.requestStop('a') } }, after: 99 })
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: s.fetch, sleep: c.sleep, now: c.now, logger: quiet })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.equal(s.posts('/__push'), 1, '成功起那一趟的 POST 回话本身就带一个 running 的 job，别把它读成占位')
  assert.equal(s.posts('/__stop-script'), 1)
  assert.deepEqual(s.bodies('/__stop-script')[0], { job: 'push' })
  assert.equal(readRuns(root)[0].outcome, 'stopped')
})

test('图没渲够先补渲一次：POST /__card 同时带 jsonRel 与 data，渲够了才推草稿', async () => {
  const root = seedRoot({ cardJson: true, pngs: 0 })
  const s = fakeServer({
    onCard: (body) => {
      assert.equal(body.renderAll, true, '整张卡重渲：缺的是图，不是某一页')
      mkdirSync(join(root, 'public/cards/jia-topic'), { recursive: true })
      for (const f of pngNames(5)) writeFileSync(join(root, 'public/cards/jia-topic', f), '')
    },
  })
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, true)
  assert.equal(s.posts('/__card'), 1, '渲染是机器活，可以重试一次')
  assert.equal(s.log.filter((x) => x.pathname === '/__card' && !x.post).length, 0, '这个端点 POST only，轮询它只会拿到 405')
  const body = s.bodies('/__card')[0]
  assert.equal(body.jsonRel, 'content/Projects/卡片/jia-topic.json')
  assert.equal(body.data?.slug, 'jia-topic', '服务端 jsonRel 与 data 缺一个就报「缺少 jsonRel 或 data」')
  assert.equal(readRuns(root)[0].stages.render, 'ok')
  assert.equal(readRuns(root)[0].pngCount, 5)
})

test('补渲也没渲出来：失败那句还是「只渲出几张」，不是服务端的参数错', async () => {
  const root = seedRoot({ cardJson: true, pngs: 0 })
  const s = fakeServer({ cardFails: true })
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /只渲出 0 张/)
  assert.equal(s.posts('/__card'), 1)
  assert.ok(!s.paths().includes('/__push'))
  const run = readRuns(root)[0]
  assert.equal(run.stages.card, 'ok', '卡面过了，砸在渲染')
  assert.equal(run.stages.render, 'fail')
})

test('写稿撞全局单飞：回 busy 让排班下一轮重来，台账不留一行 running', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer()
  const fetchImpl = async (url, init) => {
    const u = new URL(url)
    if (u.pathname === '/__generate' && String(init?.method || 'GET').toUpperCase() === 'POST') {
      return j({ ok: false, busy: true, error: '已有生成在跑（create 甲选题），等它结束' })
    }
    return s.fetch(url, init)
  }
  const { api } = runner(root, s, { fetchImpl })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.equal(r.busy, true)
  assert.deepEqual(readRuns(root), [], '这一集根本没跑成：不许留一行 running 让开机回收写成「进程断了」')
  assert.equal(nextEpisodeNo(readRuns(root), 'a'), 1, '没跑成的那一集不顶掉下一轮编号')
  assert.equal(s.posts('/__stop-script'), 0, '这一趟压根不是我们起的')
})

test('推草稿三轮都排不到空位：回 busy，台账同样不留行', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer()
  let busyPosts = 0
  const fetchImpl = async (url, init) => {
    const u = new URL(url)
    if (u.pathname === '/__push' && String(init?.method || 'GET').toUpperCase() === 'POST') {
      busyPosts += 1
      return j({ ok: false, busy: true, error: '已有推送在跑，等它结束' })
    }
    return s.fetch(url, init)
  }
  const { api } = runner(root, s, { fetchImpl })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.equal(r.busy, true)
  assert.equal(busyPosts, 3, '就地排队最多三轮，还是占位才交回排班')
  assert.deepEqual(readRuns(root), [])
})

test('视频形态的委托：先定产出形态再建骨架，卡面段本来就不适用', async () => {
  const root = seedRoot({ topics: [topicRow({ form: 'video' })], cardJson: true, pngs: 0, form: 'video' })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.deepEqual(s.bodies('/__topic').find((b) => b.form).form, 'video', '视频委托出的这一集要在界面上说视频，卡上那行不能空着')
  assert.equal(readRuns(root)[0].stages.card, 'ok', '视频不写卡片 json，卡面段判据本来就不适用')
  assert.match(r.error, /成片/)
  assert.equal(s.posts('/__card'), 0, '没有卡片 json 就不许去补渲图卡')
  assert.ok(!s.paths().includes('/__push'))
})

test('推草稿收工之后人才按停：这一集算成了，不许改判成「没发生」', async () => {
  // 草稿已经真进了箱——晚到的那一下停止只是人改了主意，不能把收完的活读成失败；
  // 队列这时候已经空了，也不许再替界面按一次 /__stop-script
  const root = seedRoot({ cardJson: true, pngs: 5 })
  let api
  const s = fakeServer({ onPushDone: () => api.requestStop('a') })
  api = runner(root, s).api
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, true, '活儿收完了才算这一集的结局，停止晚到一步不改判')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'waiting-publish')
  assert.equal(run.stages.push, 'ok')
  assert.equal(run.pushSteps.length, 2)
  assert.equal(s.posts('/__stop-script'), 0)
})

test('停止正好落在发起那一趟 POST 上：记 stopped，不记中断的那句系统话', async () => {
  // 空位刚报出来人就按了停：signal 已经断，那一趟 POST 压根没发出去。
  // 这条线不经 relay 的返回值，结局只能从在跑的那份状态里认——认不出来就写成「跑砸一集」
  const root = seedRoot({ cardJson: true, pngs: 5 })
  let api
  const s = fakeServer({ onPushFree: () => api.requestStop('a') })
  api = runner(root, s).api
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.equal(s.posts('/__push'), 0, 'signal 已断：那一趟 POST 没发出去')
  assert.equal(s.posts('/__stop-script'), 0, '压根没起成任务，不掐')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'stopped')
  assert.equal(run.error, '人按了停止')
  assert.equal(run.stages.render, 'ok')
})

test('推草稿半路抛出来：台账那一行仍要留着这一集的稿，不许只剩一句崩', async () => {
  // 异常路径不经 relay 的返回值：这一集有哪几版稿、跑到第几段，只能从在跑的状态里捞。
  // 稿名丢了，界面这一集就看不出「给谁写的」，人去草稿箱也接不上
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ pushThrows: true })
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /没走通/)
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'failed')
  assert.deepEqual(run.drafts.map((d) => d.platform), ['小红书', '抖音'])
  assert.equal(run.stages.render, 'ok', '崩在推草稿，前面那段是过了的')
})

test('正文一段都没有的空壳稿：机器这条线也拦在推草稿之前', async () => {
  // 判定是机器与界面共用的那份：判据在机器这边失效，人在界面上不会立刻发现
  const root = seedRoot({ cardJson: true, pngs: 5, noCopyFor: '小红书' })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /小红书版没有正文/)
  assert.ok(!s.paths().includes('/__push'), '稿是空壳就不许推进草稿箱')
})

/* ==================== 接进本机排班的那一层：开机回收 + 一天几集 ==================== */

/** 今天墙上这天几点：闸门按本机日历日算，用例不许拿 UTC 截出来的日子对账 */
const todayAt = (h, m = 0) => {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.getTime()
}

const dayBeforeAt = (h, m = 0) => {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  d.setHours(h, m, 0, 0)
  return d.getTime()
}

/** 设定写进那个临时 root：一天几集就是 at 填了几个时刻，没有第二个配置字段 */
const seedDelegations = (root, list) => {
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config/delegations.json'), JSON.stringify({ delegations: list }, null, 2))
}

const twoEpisodesADay = (over = {}) => ({
  id: 'a', name: '甲委托', enabled: true, brand: '甲产品', form: 'image', brief: '',
  accounts: ['小红书'], at: ['08:40', '20:10'], days: [1, 2, 3, 4, 5, 6, 7],
  card: { layout: '', theme: '', pages: 5 }, queue: { minLeft: 0, keywords: [], fillCount: 3 }, limitMinutes: 40,
  ...over,
})

const runRow = (over = {}) => ({
  id: 'a', name: '甲委托', no: 1, startedAt: todayAt(8, 40), outcome: 'pushed', error: '',
  stages: {}, stageSec: {}, dryRun: false, ...over,
})

const recLogger = () => {
  const lines = []
  return { lines, logger: { info: (m) => lines.push(m) } }
}

test('开机回收：起服务这一下把上一段进程留下的在跑行判失败并落盘，日志报一行', () => {
  const root = seedRoot()
  const now = Date.now()
  writeRuns([
    { id: 'a', name: '甲委托', no: 1, startedAt: now - (RUNS_STALE_MIN + 1) * 60_000, outcome: 'running', stages: { pick: 'ok', copy: 'ok' }, stageSec: { pick: 3, copy: 41 } },
    { id: 'a', name: '甲委托', no: 2, startedAt: now - (RUNS_STALE_MIN - 1) * 60_000, outcome: 'running', stages: {}, stageSec: {} },
  ], root)
  const { lines, logger } = recLogger()
  createDelegate({ root, port: 5173, logger })
  const got = readRuns(root)
  const dead = got.find((r) => r.no === 1)
  assert.equal(dead.outcome, 'failed', '回收要落盘')
  assert.match(dead.error, /服务重启时回收/)
  assert.deepEqual(dead.stages, { pick: 'ok', copy: 'ok' }, '跑到第几段就停在第几段：那是这一集的验尸报告')
  assert.equal(got.find((r) => r.no === 2).outcome, 'running', '还差一分钟到阈值的可能是真在跑的那一集，不许误杀')
  assert.equal(lines.length, 1, '收了几集才报几集，没陈旧行就一句别说')
  assert.match(lines[0], /开机回收 1 集/)
  assert.match(lines[0], /「甲委托」第 1 集/)
})

test('一天几集的闸门在时刻个数上：开够了就不再报任务，还差一集就把两个时刻都报出来', () => {
  const root = seedRoot()
  seedDelegations(root, [twoEpisodesADay()])
  const delegate = createDelegate({ root, port: 5173, logger: quiet })
  writeRuns([
    runRow({ no: 1, startedAt: todayAt(8, 40) }),
    runRow({ no: 2, startedAt: todayAt(20, 10), outcome: 'failed', error: '渲染没够' }),
  ], root)
  assert.deepEqual(delegate.extraJobs(), [], '跑砸的那一集也算开过：这一格不重试')
  writeRuns([runRow({ no: 1, startedAt: todayAt(8, 40) })], root)
  assert.deepEqual(delegate.extraJobs(), [
    { name: 'delegate:a@08:40', task: 'delegate:a', at: '08:40', jitterMin: 10, graceMin: 120 },
    { name: 'delegate:a@20:10', task: 'delegate:a', at: '20:10', jitterMin: 10, graceMin: 120 },
  ])
})

test('试运行与昨天的行都不占机器今天那一格', () => {
  const root = seedRoot()
  seedDelegations(root, [twoEpisodesADay()])
  const delegate = createDelegate({ root, port: 5173, logger: quiet })
  writeRuns([
    runRow({ no: 1, startedAt: todayAt(8, 40), outcome: 'drafted', dryRun: true }),
    runRow({ no: 2, startedAt: todayAt(20, 10) }),
  ], root)
  assert.equal(delegate.extraJobs().length, 2, '人按的试运行不该把机器今天这一集吃掉：今天只算开过一集')
  writeRuns([runRow({ no: 1, startedAt: todayAt(8, 40) }), runRow({ no: 2, startedAt: dayBeforeAt(20, 10) })], root)
  assert.equal(delegate.extraJobs().length, 2, '昨天那一集不算今天的')
  writeRuns([runRow({ no: 1, startedAt: todayAt(8, 40) }), runRow({ no: 2, startedAt: todayAt(20, 10) })], root)
  assert.equal(delegate.extraJobs().length, 0, '两个时刻都是今天的：满了')
})

test('停用的与今天不在 days 里的那条不进排班；改了设定每轮现取', () => {
  const root = seedRoot()
  const dow = new Date().getDay() || 7
  const { logger } = recLogger()
  seedDelegations(root, [
    twoEpisodesADay({ id: 'off', enabled: false }),
    twoEpisodesADay({ id: 'otherday', days: [dow === 1 ? 2 : 1] }),
  ])
  const delegate = createDelegate({ root, port: 5173, logger })
  assert.deepEqual(delegate.extraJobs(), [])
  seedDelegations(root, [twoEpisodesADay()])
  assert.equal(delegate.extraJobs().length, 2, '排班每轮现取一次，不用重启服务')
})

test('createDelegate 读的是传进来的那个 root，排班用的三个成员一起交给接线的那两处', () => {
  const root = seedRoot()
  const { lines, logger } = recLogger()
  const delegate = createDelegate({ root, port: 5173, logger })
  assert.deepEqual(delegate.extraJobs().map((j) => j.name), ['delegate:a@08:40'])
  assert.equal(typeof delegate.run, 'function')
  assert.equal(typeof delegate.requestStop, 'function')
  assert.equal(lines.length, 0, '台账是空的就别报开机回收')
  const empty = mkdtempSync(join(tmpdir(), 'dlg-'))
  assert.deepEqual(createDelegate({ root: empty, port: 5173, logger: quiet }).extraJobs(), [], '没配置就是没设，不许炸调用方')
})

test('开机回收不动本进程的在跑表：收的是上一段进程留下的死集，不是这一段正在跑的活儿', () => {
  const root = seedRoot()
  writeRuns([runRow({ outcome: 'running', startedAt: Date.now() - (RUNS_STALE_MIN + 1) * 60_000, stages: { pick: 'ok' }, stageSec: { pick: 3 } })], root)
  const delegate = createDelegate({ root, port: 5173, logger: quiet })
  assert.deepEqual(delegate.current(), [], '死集不许被当成还在跑的那一集报给界面')
  const dead = readRuns(root).find((r) => r.outcome === 'failed')
  assert.ok(dead, '台账那一行要判死并落盘')
  assert.match(dead.error, /服务重启时回收/)
})

test('台账写不成也要起得来：开机回收失败只记一句人话，不把服务带倒', () => {
  const root = seedRoot()
  // 昨天中午那一行：无论此刻是几点都过了回收阈值，又不会占掉今天那一格
  writeRuns([runRow({ outcome: 'running', startedAt: dayBeforeAt(12, 0) })], root)
  // 落盘是「写 delegate-runs.json.<pid>.tmp 再改名」（带 pid 是为了两个进程各写各的临时件）：
  // 把那两个名字都占成目录，写必炸。拿权限去挡不可靠——root 与 CI 都能绕开只读位。
  // 临时件改名了这里没挡住时，这条会红而不是悄悄绿：写成了就没有那句「没写成」。
  mkdirSync(join(root, 'metrics/delegate-runs.json.tmp'), { recursive: true })
  mkdirSync(join(root, `metrics/delegate-runs.json.${process.pid}.tmp`), { recursive: true })
  const { lines, logger } = recLogger()
  const delegate = createDelegate({ root, port: 5173, logger })
  assert.equal(lines.length, 1)
  assert.match(lines[0], /开机回收没写成/)
  assert.equal(readRuns(root)[0].outcome, 'running', '写不成就不许留下半截账')
  assert.deepEqual(delegate.extraJobs().map((j) => j.name), ['delegate:a@08:40'], '回收失败不该把排班任务表一起带走')
})

/* ==================== 见底补采 ==================== */

/** 换掉 generated.json 的 topics / viral 两张表（委托配置与磁盘上的稿都不动）。
 *  真机上这两张表是脚本跑完后由 build-data 重建的，用例得能在「脚本跑完」那一刻把它们换掉。 */
function seedTables(root, { topics, viral }) {
  const file = join(root, 'src/data/generated.json')
  const j = JSON.parse(readFileSync(file, 'utf8'))
  if (topics) j.topics = topics
  if (viral) j.viral = viral
  writeFileSync(file, JSON.stringify(j))
}

/** 一张新采回来的爆款卡 + 它立进选题池后多出的那一行。
 *  热度都低于 topicRow() 的甲选题（赞 1 千 → heat 1000），补完仍选甲，用例才钉得住一条稿路径。
 *  likes 必须给：hasHeat 只由赞藏评三个计数串决定，光有 heat 那个数会被「没读数就不立项」那道闸挡在外面。 */
const filledCard = (n) => ({
  viralRow: {
    id: `xin-${n}`, title: `新采题${n}`, file: `Inbox/爆款采集/xiaohongshu/xin-${n}.md`,
    platform: '小红书', heat: 900 - n, likes: String(900 - n), collects: '', comments: '',
    converted: '', capturedAt: new Date().toISOString(),
  },
  topicRow: {
    title: `新采题${n}`, file: `Projects/选题池/xin-${n}.md`, status: '待创作',
    form: 'image', product: '甲产品', likes: String(900 - n), collects: '', comments: '',
  },
})

/** 套在 fakeServer 外面的一层「脚本 + 表重建」：
 *  POST /__run-script = 爆款采集起一趟，跑完把 fills 里那几张采集卡写进 viral 表；
 *  GET /__run-script = 回那一趟的实时态（pollsBusy 次说「还在跑」，留给停止用例一个按停的窗口）；
 *  POST /__topic 只带 sourceRel = 立项，把对应的选题行写进 topics 表；
 *  其余一律转给 fakeServer。busyRuns = 头几次 POST /__run-script 回 409（有人占着浏览器）。
 *  exitCode 非 0 = 那一趟跑砸：卡不写进表，服务端那句真因（error）跟着 job 一起回；stopped = 人在采集界面上按了停。 */
function withCollect(s, { root, fills = [], busyRuns = 0, pollsBusy = 0, exitCode = 0, jobError = '', stopped = false }) {
  let startedAt = 0
  let polls = 0
  let used = 0
  const paths = []
  const promoted = []   // 立项那几次 POST /__topic 的 body
  return {
    paths, promoted,
    fetch: async (url, init) => {
      // 真 fetch 在人一停之后立刻拒掉在飞的这一趟；假 fetch 不认 signal 就永远测不到那条路
      if (init?.signal?.aborted) throw new Error('The operation was aborted')
      const u = new URL(url)
      const post = String(init?.method || 'GET').toUpperCase() === 'POST'
      paths.push(u.pathname + (post ? ':POST' : ''))
      if (u.pathname === '/__run-script') {
        if (!post) {
          if (startedAt && polls++ < pollsBusy) return j({ ok: true, job: { startedAt, running: true } })
          return j({
            ok: true,
            job: startedAt ? { startedAt, running: false, exitCode, stopped, ...(jobError ? { error: jobError } : {}) } : null,
          })
        }
        if (busyRuns-- > 0) return { ok: false, status: 409, json: async () => ({ ok: false, busy: true, error: '已有同步在跑：草稿推送' }) }
        startedAt = 11
        if (fills.length && exitCode === 0 && !stopped) seedTables(root, { viral: [...readGenerated(root).viral, ...fills.map((f) => f.viralRow)] })
        return j({ ok: true, started: true, startedAt })
      }
      if (u.pathname === '/__topic' && post) {
        const body = JSON.parse(String(init?.body || '{}'))
        if (!body.rel && body.sourceRel) {
          promoted.push(body)
          const f = fills[used++]
          if (f) seedTables(root, { topics: [...readGenerated(root).topics, f.topicRow] })
          return j({ ok: true, rel: f ? f.topicRow.file : '' })
        }
      }
      return s.fetch(url, init)
    },
  }
}

const dlgJob = { task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' }

test('见底就补采：库存低于留底先跑采集，新卡立进选题池后才挑题', async () => {
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1), filledCard(2)] })
  // 时钟从真时刻起表：writeRuns 的滚动窗按 Date.now() 砍 90 天，0 起表的那一行会被当老账整条删掉
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true)
  assert.equal(c.paths.filter((p) => p === '/__run-script:POST').length, 1, '只起一趟采集，补够就收手')
  assert.equal(c.promoted.length, 2, '带回两条就立两条')
  assert.equal(c.promoted[0].fromKind, 'viral', '立项走收集页那条路：fromKind + sourceRel')
  assert.equal(c.promoted[0].sourceRel, 'content/Inbox/爆款采集/xiaohongshu/xin-1.md')
  assert.equal(c.promoted[0].product, '甲产品', '立进委托自己的品牌名下，否则挑题那道品牌闸门又把它挡在外面')
  const run = readRuns(root)[0]
  assert.equal(run.stages.fill, 'ok')
  assert.match(run.stages.fillNote, /只剩 1 条/)
  assert.match(run.stages.fillNote, /补回 2 条/)
  assert.equal(run.topicRel, 'content/Projects/选题池/jia-topic.md', '补回来的题热度低于甲选题，这一集仍写甲选题')
  assert.equal(run.outcome, 'waiting-publish')
})

test('试运行不补采：人来跑几十秒自检，不是来等一小时采集', async () => {
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)] })
  // 时钟从真时刻起表：writeRuns 的滚动窗按 Date.now() 砍 90 天，0 起表的那一行会被当老账整条删掉
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run({ ...dlgJob, arg: 'dry-run' })
  assert.equal(r.ok, true)
  assert.ok(!c.paths.includes('/__run-script:POST'), '试运行不许动浏览器')
  assert.equal(readRuns(root)[0].stages.fill, undefined, '没补采就不许在台账里凭空写一段')
  assert.equal(readRuns(root)[0].outcome, 'drafted')
})

test('补采没带回新条：这一格记 fail 并写清为什么，这一集照跑', async () => {
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [] })   // 脚本跑完了，viral 表一条新的都没多
  // 时钟从真时刻起表：writeRuns 的滚动窗按 Date.now() 砍 90 天，0 起表的那一行会被当老账整条删掉
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true, '补采是备料不是判据：没补到不许把这一集判砸')
  const run = readRuns(root)[0]
  assert.equal(run.stages.fill, 'fail')
  assert.match(run.stages.fillNote, /采集跑完了/)
  assert.match(run.stages.fillNote, /没带回新选题/, '退出码 0 却读不到新卡：不许说成采集跑砸')
  assert.equal(run.outcome, 'waiting-publish')
  assert.equal(s.posts('/__generate'), 1, '库存不够也要把这一集写完')
})

test('采集那一趟本身跑砸：把服务端那句真因端上来，不许只说「没带回新条」', async () => {
  // 登录态过期这类成因，服务端已经特意装进 job.error；丢掉它，界面那一格就成了猜
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], exitCode: 1, jobError: '未登录，请先在 Ego Lite 登录' })
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true, '采集跑砸也是备料没成，这一集照跑')
  const run = readRuns(root)[0]
  assert.equal(run.stages.fill, 'fail')
  assert.match(run.stages.fillNote, /采集没跑成：登录过期/, '真因过 error-catalog 翻成人话进台账')
  assert.ok(!/没带回新选题/.test(run.stages.fillNote), '知道真因就不许再报那句猜的话')
  assert.equal(c.promoted.length, 0, '表里没新卡就不许凭空立项')
  assert.equal(run.outcome, 'waiting-publish')
})

test('采集被服务端超时掐断：退出码是 null，不许说成「跑完了没等到新卡」', async () => {
  // 信号杀掉的进程 close 回来的是 null，不是非零数；服务端按 exitCode !== 0 判砸并端出真因，这里得同一把尺
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], exitCode: null, jobError: '这一条没跑成' })
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true)
  const run = readRuns(root)[0]
  assert.equal(run.stages.fill, 'fail')
  assert.match(run.stages.fillNote, /采集被超时中断，没跑完/)
  assert.ok(!/采集跑完了/.test(run.stages.fillNote), '被掐断的那一趟没跑完，不许说成跑完了')
  assert.equal(run.outcome, 'waiting-publish')
})

test('人在采集界面上按了停止：那句就说停在停止，不许和「采集没跑成」串味', async () => {
  // 真服务端这一趟的形状：脚本收到停止信号后自己收尾退 3，服务端组装的 error 恰好就是「人在界面上按了停止，这一趟没跑完」
  // （server-core.mjs 的 launchSync 注释「脚本在一个平台跑完后自己收尾（exit 3）」与 :2175 那句）。
  // 退出码给成 3 才测得出判据顺序：拿掉 stopped 那支，这句会落进「采集没跑成（退出码 3）」——正是这里要钉住的串味。
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], exitCode: 3, stopped: true, jobError: '人在界面上按了停止，这一趟没跑完' })
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true, '补采被停是备料没成，这一集照跑')
  const run = readRuns(root)[0]
  assert.equal(run.stages.fill, 'fail')
  assert.match(run.stages.fillNote, /只剩 1 条 · 采集被人在界面上停了/)
  assert.ok(!/没跑成|掐断/.test(run.stages.fillNote), '人按的停不许报成采集坏了')
  assert.equal(c.promoted.length, 0, '被停的那一趟没把卡带回表，不许立项')
  assert.equal(run.outcome, 'waiting-publish')
})

test('补采撞上 409（有人占着浏览器）：就地排队再发，不算失败', async () => {
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], busyRuns: 2 })
  // 时钟从真时刻起表：writeRuns 的滚动窗按 Date.now() 砍 90 天，0 起表的那一行会被当老账整条删掉
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true)
  assert.equal(c.paths.filter((p) => p === '/__run-script:POST').length, 3, '撞两次、第三次才起得来')
  assert.equal(readRuns(root)[0].stages.fill, 'ok')
  assert.equal(s.posts('/__push'), 1, '补采排队不占后面那几段')
})

test('人一停在补采段：不起生成、不推草稿，台账记 stopped', async () => {
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], pollsBusy: 4 })   // 补采那一趟一直在「还在跑」，给停止留出窗口
  let t = Date.now()
  let stopped = false
  const api = makeDelegateRunner({
    root, port: 5173, fetchImpl: c.fetch, logger: quiet, now: () => t,
    sleep: async (ms) => { t += Number(ms) || 0; if (!stopped) { stopped = true; api.requestStop('a') } },
  })
  const r = await api.run(dlgJob)
  assert.equal(r.stopped, true)
  assert.equal(s.posts('/__generate'), 0, '补采段人就停了，写稿段根本不进门')
  assert.ok(!s.paths().includes('/__push'), '推草稿也不发起')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'stopped')
  assert.equal(run.stages.fill, 'fail', '停在补采也要记下停在哪一段')
  assert.match(run.stages.fillNote, /只剩 1 条 · 停在采集/)
  assert.ok(!/[Aa]bort/.test(run.stages.fillNote), '中断那句系统话不许摆进界面')
})
