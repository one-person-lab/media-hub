import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { httpJson, busyNow, waitFree, waitJob, makeDelegateRunner, createDelegate } from './delegate-run-core.mjs'
import { reviewDelegation, reviewDelegationTopic } from './creation/delegation-review.mjs'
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
  const busy = { fetch: async () => ({ ok: false, status: 409, json: async () => ({ ok: false, busy: true, error: '已有同步进行中：草稿推送' }) }) }
  const o = await httpJson(busy.fetch, 'http://x', '/__run-script', { method: 'POST', body: { task: 'viral' } })
  assert.equal(o.busy, true)
  assert.equal(o.error, '已有同步进行中：草稿推送')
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
  assert.match(r.error, /被新的运行替代/)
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
  
  const busy = { fetch: async () => ({ ok: false, status: 400, json: async () => ({ ok: false, busy: true, error: '已有推送进行中，等结束后再试' }) }) }
  const r = await waitJob(busy.fetch, 'http://x', '/__push', { startedAt: 1, sleep: async () => {}, isDone: (j) => j.finishedAt !== null })
  assert.equal(r.ok, false)
  assert.match(r.error, /已有推送进行中/)
})

test('busyNow：三种占位形状都认，跑完的空位不认', () => {
  assert.equal(busyNow({ ok: false, busy: true }), true)
  assert.equal(busyNow({ ok: true, job: { running: true } }), true)
  assert.equal(busyNow({ ok: true, steps: [{ platform: '小红书', state: 'running' }] }), true)
  assert.equal(busyNow({ ok: true, started: true, startedAt: 5 }), false)
  assert.equal(busyNow({ ok: true, job: { running: false, finishedAt: 8 } }), false)
})



const j = (o) => ({ ok: true, status: 200, json: async () => o })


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
  let genJob = null          
  let pushQueue = null       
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
    
    bodies: (p) => log.filter((x) => x.pathname === p && x.post).map((x) => x.body),
    fetch: async (url, init) => {
      const u = new URL(url)
      const post = String(init?.method || 'GET').toUpperCase() === 'POST'
      let body = null
      try { body = post ? JSON.parse(String(init?.body || '{}')) : null } catch { body = {} }
      
      if (init?.signal?.aborted) throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })
      log.push({ pathname: u.pathname, search: u.search, post, body })
      if (u.pathname === '/__topic') {
        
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
          if (genOtherRunning) return j({ ok: false, busy: true, error: '已有生成进行中（create 别人的题），等它结束' })
          genJob = { startedAt: genStartedAt, finishedAt: null, running: true, ok: null, error: '', progress: '' }
          return j({ ok: true, started: true, startedAt: genStartedAt })
        }
        if (!genJob) {
          
          return j({ ok: true, job: genOtherRunning ? { startedAt: 77, running: true, ok: null, error: '', progress: '人正在写自己那一版' } : null })
        }
        if (genJob.running) {
          if (genPolls++ < genPollsBusy) return j({ ok: true, job: { ...genJob, startedAt: runningGenAt, progress: '正在写第 3 版' } })
          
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
          return j({ ok: true, started: true, job: pushView() })   
        }
        if (pushQueue && pushQueue.finishedAt === null && pushPolls++ > pushPollsBusy) {
          pushQueue = { ...pushQueue, finishedAt: 8, steps: pushQueue.steps.map((s) => ({ ...s, state: 'done' })) }
          
          if (onPushDone) onPushDone()
        } else if (!pushQueue && onPushFree) {
          
          onPushFree()
        }
        return j({ ok: true, job: pushView() })   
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
  file: 'Projects/选题池/jia-topic.md',   
  status: '待创作',
  form: 'image',
  product: '甲产品',
  likes: '1千',
  collects: '',
  comments: '',
  ...over,
})

const pngNames = (n) => Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(2, '0')}.png`)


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


const LONG_MD = `# 甲选题的长标题

## 正文

真正的一段正文，写够一句人话，判稿才认得出这不是空壳。

配图数据：jia-topic.json
`


const shortMd = (section) => `# 甲选题的短标题

## ${section}

这一版的短文案，一段就够进草稿箱。
`


const emptyShortMd = (section) => `# 甲选题的短标题

## ${section}

`


const EMPTY_MD = `# 甲选题的长标题

`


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
      brief: '用一个软件选型场景给读者一条可以照做的判断',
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
  
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify(accounts.map((a) => ({ platform: a.platform, id: a.id, key: a.id })), null, 2))

  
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
  mkdirSync(join(root, 'content/Projects/配图'), { recursive: true })
  if (cardJson) writeFileSync(join(root, 'content/Projects/配图/jia-topic.json'), JSON.stringify(card5(), null, 2))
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

test('挑题空了不开集：不建骨架、不起生成、不写运行记录', async () => {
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
  
  assert.equal(s.bodies('/__topic').filter((b) => b.platforms).length, 1, '骨架只建一次')
  assert.equal(s.posts('/__generate'), 1, '写稿只起一趟')
  assert.match(s.bodies('/__generate')[0].prompt, /用一个软件选型场景给读者一条可以照做的判断/)
  assert.match(s.bodies('/__generate')[0].prompt, /产品资料只作参考/)
  assert.equal(s.posts('/__push'), 1, '草稿只推一趟')
  const runs = readRuns(root)
  assert.equal(runs.length, 1)
  assert.equal(runs[0].no, 1)
  assert.equal(runs[0].topicRel, 'content/Projects/选题池/jia-topic.md')
  assert.deepEqual(['pick', 'copy', 'card', 'render', 'push'].map((k) => runs[0].stages[k]), ['ok', 'ok', 'ok', 'ok', 'ok'])
  
  assert.equal(runs[0].outcome, 'waiting-publish')
  assert.deepEqual(runs[0].waiting, ['小红书'])
  assert.equal(runs[0].drafts.length, 2)
  assert.equal(runs[0].pngCount, 5)
  
  assert.deepEqual(s.bodies('/__topic').find((b) => b.platforms).platforms, ['小红书', '抖音'])
  assert.deepEqual(s.bodies('/__push')[0].items.map((x) => x.platform), ['小红书', '抖音'])
  assert.deepEqual(runs[0].pushSteps, [{ platform: '小红书', ok: true, error: '' }, { platform: '抖音', ok: true, error: '' }])
  
  assert.deepEqual(['pick', 'copy', 'card', 'render', 'push'].map((k) => runs[0].stageSec[k] >= 1), [true, true, true, true, true])
  assert.equal(runs[0].cardRel, 'content/Projects/配图/jia-topic.json')
  assert.ok(runs[0].finishedAt >= runs[0].startedAt)
})

test('品牌资料不能代替爆款原帖，无法核对的原话也不通过', async () => {
  const assignment = { brief: '写选型方法', facts: ['产品支持离线阅读'] }
  const noSource = await reviewDelegationTopic({
    topic: { title: '只给品牌资料', script: '编出的脚本' }, assignment,
    chat: async () => assert.fail('没有合格原帖就不调模型'),
  })
  assert.match(noSource.error, /没有达到采集门槛的原帖/)
  const topic = {
    title: '技术选型', script: '先列迁移条件，再选替代方案。',
    reference: { qualified: true, file: 'content/Inbox/爆款采集/xiaohongshu/a.md', title: '原帖' },
  }
  const response = { ok: true, evidence: topic.script, sourceQuote: topic.script, answer: '先查迁移条件', approach: '给出筛选方案的顺序' }
  const review = (output) => reviewDelegationTopic({ topic, assignment, chat: async () => JSON.stringify(output) })
  assert.equal((await review({ ...response, sourceQuote: '产品支持离线阅读' })).ok, false)
  const passed = await review(response)
  assert.equal(passed.ok, true)
  assert.equal(passed.reference.quote, topic.script)
})

test('选题答不了读者的问题时，停止在写稿之前', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer()
  const c = makeClock({})
  const api = makeDelegateRunner({
    root, port: 5173, fetchImpl: s.fetch, sleep: c.sleep, now: c.now, logger: quiet,
    reviewTopic: async () => ({ ok: false, error: '这个例子无法说明什么情况该换库。' }),
  })
  const result = await api.run({ task: 'delegate:a', arg: 'dry-run' })
  assert.match(result.error, /无法说明什么情况该换库/)
  assert.equal(s.posts('/__topic'), 0)
  assert.equal(s.posts('/__generate'), 0)
  assert.equal(readRuns(root)[0].stages.pick, 'fail')
})

test('审稿指出硬广时保留稿件并停止保存草稿', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer()
  const c = makeClock({})
  const api = makeDelegateRunner({
    root, port: 5173, fetchImpl: s.fetch, sleep: c.sleep, now: c.now, logger: quiet,
    reviewDrafts: ({ root, drafts, assignment }) => reviewDelegation({
      root, drafts, assignment,
      chat: async ({ user }) => {
        const first = JSON.parse(user).manuscripts[0]
        const quote = first.text.split('\n').find((line) => line && !line.startsWith('标题'))
        return JSON.stringify({ issues: [{ account: first.account, quote, fix: '把无关推广换成选型实例。' }] })
      },
    }),
  })
  const result = await api.run({ task: 'delegate:a' })
  assert.equal(result.ok, false)
  assert.match(result.error, /把无关推广换成选型实例/)
  assert.equal(s.posts('/__push'), 0)
  const [run] = readRuns(root)
  assert.equal(run.stages.copy, 'fail')
  assert.equal(run.drafts.length, 2)
})

test('同平台的第二个号：推草稿按账号 id，判稿按平台名，两条都不许认错', async () => {
  
  
  const root = seedRoot({
    cardJson: true, pngs: 5,
    accounts: [{ id: '小红书', platform: '小红书' }, { id: '抖音-老己', platform: '抖音' }],
    emptyCopyFor: '抖音-老己',   
  })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /抖音：发布文案为空/, '空文案要按平台名查到「## 抖音文案」那一段才报得出来')
  assert.ok(!s.paths().includes('/__push'), '判不过就不许推')
  assert.deepEqual(s.bodies('/__topic').find((b) => b.platforms).platforms, ['小红书', '抖音-老己'], '骨架要建在账号 id 的目录里')
})

test('推草稿送账号 id 一路到底：请求、运行记录、服务端回话三处都是带昵称的那个 id', async () => {
  
  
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
  assert.deepEqual(run.drafts.map((d) => d.platform), ['小红书', '抖音-老己'], '运行记录也记 id，界面按它开草稿箱')
  assert.deepEqual(run.pushSteps, [{ platform: '小红书', ok: true, error: '' }, { platform: '抖音-老己', ok: true, error: '' }])
  assert.deepEqual(run.waiting, ['小红书'], '点发布只给接了 press 的那个号')
})

test('建骨架回来的稿不在磁盘上：判失败，不起 Agent', async () => {
  
  
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ topicRel: 'Projects/选题池/别的题.md' })
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /稿件文件没有生成/)
  assert.equal(s.posts('/__generate'), 0, '稿没落盘就不许起 Agent')
})

test('一版稿都没回来：说「本集未生成文案」，不许长得像「没渲出来」', async () => {
  
  
  const root = seedRoot({ cardJson: true, pngs: 5, accounts: [] })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /未生成文案/)
  assert.ok(!/渲/.test(r.error), '一句「只渲出 0 张」不许顶替「本集未生成文案」')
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

test('封面判定不过：不推草稿，失败点名缺哪一段', async () => {
  const root = seedRoot({ cardJson: false })   
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.ok(!s.paths().includes('/__push'), '上一段没过就不许往下推')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'failed')
  assert.match(run.error, /配图/)
  assert.equal(run.stages.copy, 'ok', '写稿段是过了的，砸在封面')
})

test('全局互斥 busy 时排队再推，不算失败也不空转', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  let busyPosts = 0
  const s = fakeServer()
  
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

test('requestStop 命中在跑的集：生成收到 abort，推草稿不发起，运行记录记 stopped', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  let abortSeen = null
  const s = fakeServer({ genPollsBusy: 2 })   
  const fetchImpl = async (url, init) => {
    if (init?.signal) abortSeen = init.signal
    return s.fetch(url, init)
  }
  let t = Date.now()   
  const api = makeDelegateRunner({
    root, port: 5173, fetchImpl, now: () => t, logger: quiet,
    sleep: async () => { t += 15_000; api.requestStop('a') },   
  })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.equal(abortSeen?.aborted, true, '停止要把 signal 传给生成那一趟')
  assert.ok(!s.paths().includes('/__push'), '人一停，推草稿就不发起了')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'stopped')
  assert.equal(run.error, '人按了停止', '运行记录里只留人话，不留中断的那句系统话')
})

test('停止在排队等生成位那一下：那一趟 POST 不发了，也不替界面停止止', async () => {
  
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ genOtherRunning: true })
  let t = Date.now()
  const api = makeDelegateRunner({
    root, port: 5173, fetchImpl: s.fetch, now: () => t, logger: quiet,
    sleep: async () => { t += 15_000; api.requestStop('a') },
  })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.equal(s.posts('/__generate'), 0, '还没起成就被停止：不许再发那一趟 POST')
  assert.equal(s.posts('/__stop-script'), 0, '这一趟不是我们起的，不掐')
  const run = readRuns(root)[0]
  assert.equal(run.outcome, 'stopped')
  assert.equal(run.error, '人按了停止')
  assert.equal(api.requestStop('a'), false, '结束后不再有可停的集')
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
  assert.deepEqual(api.current(), [], '已结束的集不再出现在轮询里')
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
    
    if (u.pathname === '/__run-script') {
      return post ? j({ ok: true, startedAt: 1 }) : j({ ok: true, job: { startedAt: 1, running: false, exitCode: 0, error: '', tail: '' } })
    }
    return j({ ok: true })
  }
  const { api } = runner(root, { fetch }, { fetchImpl })
  const old = await api.scheduledRun({ name: 'viral@08:03', task: 'viral', arg: { limit: 20 }, at: '08:03' })
  assert.equal(old.ok, true, '既有定时那一项的结局原样交回定时')
  assert.deepEqual(calls[0], { path: '/__run-script', post: true, body: { task: 'viral', arg: { limit: 20 } } })
  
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
  assert.equal(second.busy, true, '两条委托撞同一时刻：后到的按 busy 让位，定时下一轮再来')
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
  
  
  const root = seedRoot({ cardJson: true, pngs: 5, limitMinutes: null })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, true)
  assert.equal(s.bodies('/__generate')[0].timeoutMs, 25 * 60_000)
})

test('运行中停止：服务端那一趟也在跑，就替界面按下停止', async () => {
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
  
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ genPollsBusy: 99, genPollStartedAt: 77 })
  let pressed = false
  const c = makeClock({ onSleep: () => { if (!pressed) { pressed = true; api.requestStop('a') } }, after: 99 })
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: s.fetch, sleep: c.sleep, now: c.now, logger: quiet })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.equal(s.posts('/__stop-script'), 0, '不是自己起的那一趟，不许掐')
})

test('服务端自己报了停止：结局记 stopped，不推草稿也不二次停止', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer({ genPollsBusy: 1, genStopped: true })
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.stopped, true)
  assert.ok(!s.paths().includes('/__push'))
  assert.equal(s.posts('/__stop-script'), 0, '那一项已经结束了，别再停止')
  assert.equal(readRuns(root)[0].outcome, 'stopped')
})

test('推草稿途中停止：服务端那一串也在推，就按 {job:\'push\'} 停它', async () => {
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
      assert.equal(body.renderAll, true, '整条重渲：缺的是图，不是某一页')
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
  assert.equal(body.jsonRel, 'content/Projects/配图/jia-topic.json')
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
  assert.equal(run.stages.card, 'ok', '封面过了，砸在渲染')
  assert.equal(run.stages.render, 'fail')
})

test('写稿撞全局互斥：回 busy 让定时下一轮重来，运行记录不留一行 running', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer()
  const fetchImpl = async (url, init) => {
    const u = new URL(url)
    if (u.pathname === '/__generate' && String(init?.method || 'GET').toUpperCase() === 'POST') {
      return j({ ok: false, busy: true, error: '已有生成进行中（create 甲选题），等它结束' })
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

test('推草稿三轮都排不到空位：回 busy，运行记录同样不留行', async () => {
  const root = seedRoot({ cardJson: true, pngs: 5 })
  const s = fakeServer()
  let busyPosts = 0
  const fetchImpl = async (url, init) => {
    const u = new URL(url)
    if (u.pathname === '/__push' && String(init?.method || 'GET').toUpperCase() === 'POST') {
      busyPosts += 1
      return j({ ok: false, busy: true, error: '已有推送进行中，等结束后再试' })
    }
    return s.fetch(url, init)
  }
  const { api } = runner(root, s, { fetchImpl })
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.equal(r.busy, true)
  assert.equal(busyPosts, 3, '就地排队最多三轮，还是占位才交回定时')
  assert.deepEqual(readRuns(root), [])
})

test('视频形态的委托：先定产出形态再建骨架，封面段本来就不适用', async () => {
  const root = seedRoot({ topics: [topicRow({ form: 'video' })], cardJson: true, pngs: 0, form: 'video' })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.deepEqual(s.bodies('/__topic').find((b) => b.form).form, 'video', '视频委托出的这一集要在界面上说视频，上面那行不能空着')
  const generation = s.bodies('/__generate')[0]
  assert.ok(generation.videoSlug)
  assert.ok(generation.draftFiles.length)
  assert.match(generation.prompt, /先看同平台、同题材的爆款原片/)
  assert.equal(readRuns(root)[0].stages.card, 'ok', '视频不写配图 json，封面段判据本来就不适用')
  assert.match(r.error, /成片/)
  assert.equal(s.posts('/__card'), 0, '没有配图 json 就不许去补渲配图')
  assert.ok(!s.paths().includes('/__push'))
})

test('推草稿结束之后人才停止：这一集算成了，不许改判成「没发生」', async () => {
  
  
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

test('推草稿半路抛出来：运行记录那一行仍要留着这一集的稿，不许只剩一句崩', async () => {
  
  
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
  
  const root = seedRoot({ cardJson: true, pngs: 5, noCopyFor: '小红书' })
  const s = fakeServer()
  const { api } = runner(root, s)
  const r = await api.run({ task: 'delegate:a', name: 'delegate:a@08:40', at: '08:40' })
  assert.equal(r.ok, false)
  assert.match(r.error, /小红书：版本没有正文/)
  assert.ok(!s.paths().includes('/__push'), '稿是空壳就不许推进草稿箱')
})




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

test('停用的与今天不在 days 里的那条不进定时；改了设定每轮现取', () => {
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
  assert.equal(delegate.extraJobs().length, 2, '定时每轮现取一次，不用重启服务')
})

test('createDelegate 读的是传进来的那个 root，定时用的三个成员一起交给接线的那两处', () => {
  const root = seedRoot()
  const { lines, logger } = recLogger()
  const delegate = createDelegate({ root, port: 5173, logger })
  assert.deepEqual(delegate.extraJobs().map((j) => j.name), ['delegate:a@08:40'])
  assert.equal(typeof delegate.run, 'function')
  assert.equal(typeof delegate.requestStop, 'function')
  assert.equal(lines.length, 0, '运行记录是空的就别报开机回收')
  const empty = mkdtempSync(join(tmpdir(), 'dlg-'))
  assert.deepEqual(createDelegate({ root: empty, port: 5173, logger: quiet }).extraJobs(), [], '没配置就是没设，不许炸调用方')
})

test('开机回收不动本进程的在跑表：收的是上一段进程留下的死集，不是这一段正在跑的活儿', () => {
  const root = seedRoot()
  writeRuns([runRow({ outcome: 'running', startedAt: Date.now() - (RUNS_STALE_MIN + 1) * 60_000, stages: { pick: 'ok' }, stageSec: { pick: 3 } })], root)
  const delegate = createDelegate({ root, port: 5173, logger: quiet })
  assert.deepEqual(delegate.current(), [], '死集不许被当成还在跑的那一集报给界面')
  const dead = readRuns(root).find((r) => r.outcome === 'failed')
  assert.ok(dead, '运行记录那一行要判死并落盘')
  assert.match(dead.error, /服务重启时回收/)
})

test('运行记录写不成也要起得来：开机回收失败只记一句人话，不把服务带倒', () => {
  const root = seedRoot()
  
  writeRuns([runRow({ outcome: 'running', startedAt: dayBeforeAt(12, 0) })], root)
  
  
  
  mkdirSync(join(root, 'metrics/delegate-runs.json.tmp'), { recursive: true })
  mkdirSync(join(root, `metrics/delegate-runs.json.${process.pid}.tmp`), { recursive: true })
  const { lines, logger } = recLogger()
  const delegate = createDelegate({ root, port: 5173, logger })
  assert.equal(lines.length, 1)
  assert.match(lines[0], /开机回收没写成/)
  assert.equal(readRuns(root)[0].outcome, 'running', '写不成就不许留下半截账')
  assert.deepEqual(delegate.extraJobs().map((j) => j.name), ['delegate:a@08:40'], '回收失败不该把定时任务表一起带走')
})




function seedTables(root, { topics, viral }) {
  const file = join(root, 'src/data/generated.json')
  const j = JSON.parse(readFileSync(file, 'utf8'))
  if (topics) j.topics = topics
  if (viral) j.viral = viral
  writeFileSync(file, JSON.stringify(j))
}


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


function withCollect(s, { root, fills = [], busyRuns = 0, pollsBusy = 0, exitCode = 0, jobError = '', stopped = false }) {
  let startedAt = 0
  let polls = 0
  let used = 0
  const paths = []
  const promoted = []   
  return {
    paths, promoted,
    fetch: async (url, init) => {
      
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
        if (busyRuns-- > 0) return { ok: false, status: 409, json: async () => ({ ok: false, busy: true, error: '已有同步进行中：草稿推送' }) }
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
  
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true)
  assert.equal(c.paths.filter((p) => p === '/__run-script:POST').length, 1, '只起一趟采集，补够就收手')
  assert.equal(c.promoted.length, 2, '带回两条就立两条')
  assert.equal(c.promoted[0].fromKind, 'viral', '立项走收集页那条路：fromKind + sourceRel')
  assert.equal(c.promoted[0].queued, true, '采回的题进入待创作队列')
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
  
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run({ ...dlgJob, arg: 'dry-run' })
  assert.equal(r.ok, true)
  assert.ok(!c.paths.includes('/__run-script:POST'), '试运行不许动浏览器')
  assert.equal(readRuns(root)[0].stages.fill, undefined, '没补采就不许在运行记录里凭空写一段')
  assert.equal(readRuns(root)[0].outcome, 'drafted')
})

test('补采没带回新条：这一格记 fail 并写清为什么，这一集照跑', async () => {
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [] })   
  
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true, '补采是备料不是判据：没补到不许把这一集判砸')
  const run = readRuns(root)[0]
  assert.equal(run.stages.fill, 'fail')
  assert.match(run.stages.fillNote, /采集已完成/)
  assert.match(run.stages.fillNote, /未采集到新选题/, '退出码 0 却读不到新卡：不许说成采集跑砸')
  assert.equal(run.outcome, 'waiting-publish')
  assert.equal(s.posts('/__generate'), 1, '库存不够也要把这一集写完')
})

test('采集那一趟本身跑砸：把服务端那句真因端上来，不许只说「没带回新条」', async () => {
  
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], exitCode: 1, jobError: '未登录，请先在 Ego Lite 登录' })
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true, '采集跑砸也是备料没成，这一集照跑')
  const run = readRuns(root)[0]
  assert.equal(run.stages.fill, 'fail')
  assert.match(run.stages.fillNote, /采集未完成：登录状态已过期/, '真因过 error-catalog 翻成人话进运行记录')
  assert.ok(!/未采集到新选题/.test(run.stages.fillNote), '知道真因就不许再报那句猜的话')
  assert.equal(c.promoted.length, 0, '表里没新卡就不许凭空立项')
  assert.equal(run.outcome, 'waiting-publish')
})

test('采集被服务端超时掐断：退出码是 null，不许说成「跑完了没等到新卡」', async () => {
  
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], exitCode: null, jobError: '这一条没跑成' })
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true)
  const run = readRuns(root)[0]
  assert.equal(run.stages.fill, 'fail')
  assert.match(run.stages.fillNote, /采集被超时中断，未运行完/)
  assert.ok(!/采集跑完了/.test(run.stages.fillNote), '被掐断的那一趟没跑完，不许说成跑完了')
  assert.equal(run.outcome, 'waiting-publish')
})

test('人在采集界面上按了停止：那句就说停在停止，不许和「采集没跑成」串味', async () => {
  
  
  
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], exitCode: 3, stopped: true, jobError: '人在界面上按了停止，这一趟没跑完' })
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true, '补采被停是备料没成，这一集照跑')
  const run = readRuns(root)[0]
  assert.equal(run.stages.fill, 'fail')
  assert.match(run.stages.fillNote, /只剩 1 条 · 采集已被手动停止/)
  assert.ok(!/没跑成|掐断/.test(run.stages.fillNote), '人按的停不许报成采集坏了')
  assert.equal(c.promoted.length, 0, '被停的那一趟没把卡带回表，不许立项')
  assert.equal(run.outcome, 'waiting-publish')
})

test('补采撞上 409（有人占着浏览器）：就地排队再发，不算失败', async () => {
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], busyRuns: 2 })
  
  let t = Date.now()
  const api = makeDelegateRunner({ root, port: 5173, fetchImpl: c.fetch, sleep: async (ms) => { t += Number(ms) || 0 }, now: () => t, logger: quiet })
  const r = await api.run(dlgJob)
  assert.equal(r.ok, true)
  assert.equal(c.paths.filter((p) => p === '/__run-script:POST').length, 3, '撞两次、第三次才起得来')
  assert.equal(readRuns(root)[0].stages.fill, 'ok')
  assert.equal(s.posts('/__push'), 1, '补采排队不占后面那几段')
})

test('人一停在补采段：不起生成、不推草稿，运行记录记 stopped', async () => {
  const root = seedRoot({ topics: [topicRow()], cardJson: true, pngs: 5, minLeft: 2, viral: [] })
  const s = fakeServer()
  const c = withCollect(s, { root, fills: [filledCard(1)], pollsBusy: 4 })   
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
