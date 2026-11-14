import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/* 隔离走 MEDIA_HUB_ROOT，不走 createApiHandler 的参数：委托读写认的是模块级 ROOT，
   参数传进去也只改一路、改不全部委托那条线。ROOT 是模块级常量，所以必须先设环境变量、
   把目录建好，再 await import 那两份模块——静态 import 拿到的是仓库自己那棵树，
   测试就会把委托写进真的 config/delegations.json（它 gitignore 但常驻）。
   写法照 scripts/agent-cancel.test.mjs。远程那一屏要绕登录墙，用户表与口令也一并挪进临时目录。 */
const root = mkdtempSync(join(tmpdir(), 'dlg-route-'))
process.env.MEDIA_HUB_ROOT = root
process.env.MEDIA_HUB_STORE_DIR = mkdtempSync(join(tmpdir(), 'dlg-route-store-'))
process.env.WORKBENCH_SESSION_SECRET = 'dlg-route-session-secret'

mkdirSync(join(root, 'config'), { recursive: true })
mkdirSync(join(root, 'metrics'), { recursive: true })
mkdirSync(join(root, 'src/data'), { recursive: true })

/* 夹具按真形状：号主表在 config/accounts.json（编排线推草稿认的那一份，字典吃同一份），
   品牌在 config/products.json，版式与主题在两份登记表；台账文件名去掉 .md 要正好等于选题标题，
   近 7 天开过的那几题才扣得掉。generated.json 里故意不写 accounts：产物那份是投影，
   摆在这儿万一哪天字典又去吃它，用例当场就红。 */
writeFileSync(
  join(root, 'src/data/generated.json'),
  JSON.stringify({
    topics: [
      { title: '选题甲', file: 'a/选题甲.md', product: '甲产品' },
      { title: '选题乙', file: 'a/选题乙.md', product: '甲产品' },
      { title: '选题丙', file: 'a/选题丙.md', product: '乙产品' },
    ],
    viral: [],
  }),
)
writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([{ platform: '小红书', id: '小红书', key: 'xiaohongshu' }]))
writeFileSync(join(root, 'config/products.json'), JSON.stringify({ products: [{ name: '甲产品' }] }))
writeFileSync(join(root, 'config/card-layouts.json'), JSON.stringify({ layouts: [{ layout: 'poster-marker' }] }))
writeFileSync(join(root, 'config/card-themes.json'), JSON.stringify({ themes: [{ key: 'ink-dark' }] }))

const { createApiHandler } = await import('./server-core.mjs')
const { planDelegation } = await import('./delegate-core.mjs')
const { SESSION_COOKIE, signSession, sessionSecret, findOrCreateByEmail } = await import('./auth-core.mjs')

const NO_LOGGER = { info() {} }

/** 用例一条条往配置里存委托，文件是跨用例攒着的；要拿「刚存的那一条」就先清一次，
 *  否则后一个用例读到的是前一个用例留下的行，测的就不是自己设的那份配置了 */
const freshDelegations = () => writeFileSync(join(root, 'config/delegations.json'), '{"delegations":[]}')

/** 一条过得去校验的委托；各用例只改要测的那一个字段 */
const goodDelegation = (over = {}) => ({
  name: '每天一集甲',
  brand: '甲产品',
  accounts: ['小红书'],
  at: ['08:40'],
  days: [1, 2, 3, 4, 5, 6, 7],
  card: { layout: 'poster-marker', theme: 'ink-dark', pages: 5 },
  ...over,
})

async function withServer(api, fn) {
  const srv = createServer((req, res) => api.handle(req, res, () => {
    res.statusCode = 404
    res.end('no route')
  }))
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    return await fn(`http://127.0.0.1:${srv.address().port}`)
  } finally {
    srv.close()
    // fetch 的连接是保活的，不掐掉这条进程会一直等它
    srv.closeAllConnections?.()
  }
}

const makeApi = (opts = {}, logger = NO_LOGGER) => createApiHandler({ logger, ...opts })

const post = (base, body, headers = {}) =>
  fetch(`${base}/__delegate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

const postJson = async (...a) => (await post(...a)).json()

/** 排班那侧的运行时是懒取的：用例里要改在跑的集、要数 run 被叫了几次，都靠这个开关 */
const runtimeBox = (over = {}) => {
  const box = { running: [], calls: [], stopped: [], ...over }
  box.delegate = () => ({
    current: () => box.running,
    run: (job) => {
      box.calls.push(job)
      return box.runImpl ? box.runImpl(job) : Promise.resolve({ ok: true })
    },
    requestStop: (id) => {
      box.stopped.push(id)
      return box.stopImpl ? box.stopImpl(id) : false
    },
  })
  return box
}

test('GET /__delegate：没配置回空列表，不炸', async () => {
  await withServer(makeApi(), async (base) => {
    const o = await (await fetch(`${base}/__delegate`)).json()
    assert.equal(o.ok, true)
    assert.equal(o.mode, 'local')
    assert.deepEqual(o.delegations, [])
    assert.deepEqual(o.running, [])
    assert.deepEqual(o.recent, [])
    assert.deepEqual(o.queues, {})
  })
})

test('POST save 校验不过就 400，错误是人话', async () => {
  await withServer(makeApi(), async (base) => {
    const res = await post(base, { action: 'save', delegation: { name: '', brand: '甲' } })
    assert.equal(res.status, 400)
    const o = await res.json()
    assert.match(o.error, /名字/)
  })
})

test('POST save：品牌要登记过——字典里的品牌取自 config/products.json', async () => {
  await withServer(makeApi(), async (base) => {
    const res = await post(base, { action: 'save', delegation: goodDelegation({ brand: '没登记的品牌' }) })
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /品牌/)
  })
})

test('POST save：账号要在本机号主表里——账号取自 config/accounts.json，与编排线同一张表', async () => {
  await withServer(makeApi(), async (base) => {
    const res = await post(base, { action: 'save', delegation: goodDelegation({ accounts: ['没这个号'] }) })
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /账号不存在/)
  })
})

test('POST save：版式要在登记表里', async () => {
  await withServer(makeApi(), async (base) => {
    const res = await post(base, { action: 'save', delegation: goodDelegation({ card: { layout: '没这版式' } }) })
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /版式/)
  })
})

test('POST save：主题要在登记表里', async () => {
  await withServer(makeApi(), async (base) => {
    const res = await post(base, { action: 'save', delegation: goodDelegation({ card: { theme: '没这主题' } }) })
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /主题/)
  })
})

test('POST save 成功写盘；再保存认旧 id 与 createdAt；enable/delete 按 id 生效', async () => {
  freshDelegations()
  await withServer(makeApi(), async (base) => {
    const o = await postJson(base, { action: 'save', delegation: goodDelegation() })
    assert.equal(o.ok, true)
    assert.equal(o.delegations.length, 1)
    const dlg = o.delegations[0]
    assert.equal(dlg.brand, '甲产品')
    assert.match(readFileSync(join(root, 'config/delegations.json'), 'utf8'), /每天一集甲/)

    const again = await postJson(base, { action: 'save', delegation: goodDelegation({ id: dlg.id }) })
    assert.equal(again.delegations.length, 1, '同一条委托再保存不该长出第二行')
    assert.equal(again.delegations[0].createdAt, dlg.createdAt)

    const off = await postJson(base, { action: 'enable', id: dlg.id, enabled: false })
    assert.equal(off.delegations[0].enabled, false)

    const del = await postJson(base, { action: 'delete', id: dlg.id })
    assert.deepEqual(del.delegations, [])
    assert.doesNotMatch(readFileSync(join(root, 'config/delegations.json'), 'utf8'), /每天一集甲/)
  })
})

test('POST 不认的动作 400，错误里点名是哪个动作', async () => {
  await withServer(makeApi(), async (base) => {
    const res = await post(base, { action: 'reload' })
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /未知动作：reload/)
  })
})

test('POST 传进来的不是 JSON：400 一句人话，请求不许吊在那儿', async () => {
  await withServer(makeApi(), async (base) => {
    const res = await fetch(`${base}/__delegate`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '半截的请求' })
    assert.equal(res.status, 400)
    const o = await res.json()
    assert.ok(o.error, '错误要是一句话，不是栈')
    assert.ok(!o.error.includes('\n'), `不该把栈摊给界面：${o.error}`)
  })
})

test('PUT /__delegate 不收', async () => {
  await withServer(makeApi(), async (base) => {
    const res = await fetch(`${base}/__delegate`, { method: 'PUT', body: '{}' })
    assert.equal(res.status, 405)
  })
})

test('没接上运行时（远程那份、或排班没挂）：run-now 明确拒绝，stop 不许报假成功', async () => {
  await withServer(makeApi(), async (base) => {
    const res = await post(base, { action: 'run-now', id: 'a' })
    assert.equal(res.status, 409)
    assert.match((await res.json()).error, /本机|没接/)

    const stop = await postJson(base, { action: 'stop', id: 'a' })
    assert.equal(stop.ok, true)
    assert.equal(stop.stopped, false)
  })
})

test('run-now 认不出的 id 不回「开始了」，也不许惊动运行时', async () => {
  const box = runtimeBox()
  await withServer(makeApi({ getDelegate: box.delegate }), async (base) => {
    const res = await post(base, { action: 'run-now', id: 'dlg-没这一条' })
    assert.equal(res.status, 400)
    assert.equal(box.calls.length, 0)
  })
})

test('delete 与 enable 认不出的 id 同样回 400，而且一次盘都不许落', async () => {
  freshDelegations()
  const before = statSync(join(root, 'config/delegations.json')).mtimeMs
  await withServer(makeApi(), async (base) => {
    for (const action of ['delete', 'enable']) {
      const res = await post(base, { action, id: 'dlg-没这一条' })
      assert.equal(res.status, 400, `${action} 对着不存在的 id 回 200，界面分不清是没删掉还是删早了`)
      assert.match((await res.json()).error, /不在列表里/)
    }
  })
  // 没改动的写也算一次写：config/ 的 watcher 会把它当成数据变了，白起一趟 gen:data 再广播整页刷
  assert.equal(statSync(join(root, 'config/delegations.json')).mtimeMs, before, '认不出的 id 不该碰盘')
})

test('运行时那一屏算不出来时 GET 回 500 一句人话，不许没回话', async () => {
  /* current() 是运行时那个实例算的（里面还要扫台账目录），端点替它兜着：
     抛出去不是 500 而是「请求没回话 + 一次未处理拒绝」，界面那一屏就永远停在骨架上。 */
  const api = makeApi({
    getDelegate: () => ({
      current: () => {
        throw new Error('台账目录扫不动')
      },
      run: () => Promise.resolve({ ok: true }),
      requestStop: () => false,
    }),
  })
  await withServer(api, async (base) => {
    const res = await fetch(`${base}/__delegate`)
    assert.equal(res.status, 500)
    const o = await res.json()
    assert.match(o.error, /台账目录扫不动/)
    assert.ok(!o.error.includes('\n'), `不该把栈摊给界面：${o.error}`)
  })
})

test('run-now 交给运行时的就是这条委托那一集，试运行带 dry-run', async () => {
  freshDelegations()
  const box = runtimeBox()
  await withServer(makeApi({ getDelegate: box.delegate }), async (base) => {
    const saved = await postJson(base, { action: 'save', delegation: goodDelegation() })
    const id = saved.delegations[0].id

    const started = await postJson(base, { action: 'run-now', id })
    assert.equal(started.ok, true)
    assert.equal(started.started, true)
    assert.equal(box.calls[0].task, `delegate:${id}`)
    assert.equal(box.calls[0].name, `manual:${id}`)
    assert.equal(box.calls[0].arg, undefined)

    await postJson(base, { action: 'run-now', id, dryRun: true })
    assert.equal(box.calls[1].arg, 'dry-run')
  })
})

test('这一集已经在跑时 run-now 回 409，不许再开一集', async () => {
  freshDelegations()
  const box = runtimeBox()
  await withServer(makeApi({ getDelegate: box.delegate }), async (base) => {
    const saved = await postJson(base, { action: 'save', delegation: goodDelegation() })
    const id = saved.delegations[0].id
    box.running = [{ id, name: '每天一集甲', episodeNo: 1, stage: 'copy' }]

    const res = await post(base, { action: 'run-now', id })
    assert.equal(res.status, 409)
    assert.match((await res.json()).error, /每天一集甲.*这一集还在跑/)
    assert.equal(box.calls.length, 0, '在跑的时候不该再叫一次运行时')
  })
})

test('手动那一集跑岔了只记一句日志，不许把 200 变成 500', async () => {
  freshDelegations()
  const logs = []
  const box = runtimeBox({ runImpl: () => Promise.reject(new Error('浏览器没起来')) })
  await withServer(makeApi({ getDelegate: box.delegate }, { info: (m) => logs.push(m) }), async (base) => {
    const saved = await postJson(base, { action: 'save', delegation: goodDelegation() })
    const res = await post(base, { action: 'run-now', id: saved.delegations[0].id })
    assert.equal(res.status, 200)
    await new Promise((r) => setTimeout(r, 0))
    assert.match(logs.join('\n'), /浏览器没起来/)
  })
})

test('stop 交给运行时的是这条委托的 id，停没停成照实回', async () => {
  const box = runtimeBox({ stopImpl: (id) => id === 'dlg-stop-me' })
  await withServer(makeApi({ getDelegate: box.delegate }), async (base) => {
    assert.equal((await postJson(base, { action: 'stop', id: 'dlg-stop-me' })).stopped, true)
    assert.equal((await postJson(base, { action: 'stop', id: 'dlg-别人' })).stopped, false)
    assert.deepEqual(box.stopped, ['dlg-stop-me', 'dlg-别人'])
  })
})

test('GET 的 running 与 queues 读数来自注入的运行时与同一套挑题判据', async () => {
  freshDelegations()
  const box = runtimeBox()
  await withServer(makeApi({ getDelegate: box.delegate }), async (base) => {
    const saved = await postJson(base, { action: 'save', delegation: goodDelegation({ at: ['08:40', '20:10'] }) })
    const id = saved.delegations[0].id
    box.running = [{ id, name: '每天一集甲', episodeNo: 1, topicTitle: '选题甲', stage: 'copy', stageSec: 12 }]
    writeFileSync(
      join(root, 'metrics/delegate-runs.json'),
      JSON.stringify({ runs: [{ id, no: 1, topicRel: 'content/a/选题甲.md', startedAt: Date.now() - 3600_000, outcome: 'pushed' }] }),
    )

    const o = await (await fetch(`${base}/__delegate`)).json()
    assert.deepEqual(o.running, box.running)
    assert.equal(o.recent.length, 1)
    assert.equal(o.queues[id].left, 1, '近 7 天开过的那题要从队列扣掉，界面列的题才和机器挑的一致')
    assert.deepEqual(o.queues[id].top.map((t) => t.title), ['选题乙'])
    assert.equal(o.queues[id].days, 0, '一天两集、只剩一条，就不该报「还够跑一天」')
  })
})

test('GET 的 recent 只报末尾那几十条台账', async () => {
  writeFileSync(
    join(root, 'metrics/delegate-runs.json'),
    JSON.stringify({
      runs: Array.from({ length: 45 }, (_, i) => ({
        id: 'dlg-old',
        no: i + 1,
        topicRel: `content/a/题${i}.md`,
        startedAt: Date.now() - (45 - i) * 60_000,
      })),
    }),
  )
  await withServer(makeApi(), async (base) => {
    const o = await (await fetch(`${base}/__delegate`)).json()
    assert.equal(o.recent.length, 40)
    assert.equal(o.recent[39].no, 45)
  })
})

test('远程模式：这一屏读得通，写得挡在 409', async () => {
  process.env.WORKBENCH_REMOTE = '1'
  try {
    // 换一个模块实例：REMOTE 也是模块级常量，同一份模块翻不出远程那张脸
    const { createApiHandler: createRemoteApi } = await import('./server-core.mjs?remote')
    const user = findOrCreateByEmail('dlg-route@example.test')
    const cookieHeaders = { cookie: `${SESSION_COOKIE}=${signSession(sessionSecret(), user.id)}` }
    await withServer(createRemoteApi({ logger: NO_LOGGER, getDelegate: () => null }), async (base) => {
      const res = await fetch(`${base}/__delegate`, { headers: cookieHeaders })
      assert.equal(res.status, 200)
      const o = await res.json()
      assert.equal(o.mode, 'remote')
      assert.ok(Array.isArray(o.delegations))

      const bad = await post(base, { action: 'save', delegation: goodDelegation() }, cookieHeaders)
      assert.equal(bad.status, 409)
      assert.match((await bad.json()).error, /远程模式不跑创作委托/)

      // 这道 409 不能由请求体像不像 JSON 决定：半截的体在远程那份也只能是 409，不许先撞上解析
      const half = await fetch(`${base}/__delegate`, {
        method: 'POST', headers: { ...cookieHeaders, 'content-type': 'text/plain' }, body: '半截的请求',
      })
      assert.equal(half.status, 409, '远程的写请求被解析抢先一步，就成了 400')
      assert.match((await half.json()).error, /远程模式不跑创作委托/)
    })
  } finally {
    delete process.env.WORKBENCH_REMOTE
  }
})

test('planDelegation 按调用方给的 root 找回旧条目', async () => {
  const other = mkdtempSync(join(tmpdir(), 'dlg-route-other-'))
  mkdirSync(join(other, 'config'), { recursive: true })
  const prior = { ...goodDelegation(), id: 'dlg-prior', createdAt: '2020-01-01T00:00:00.000Z' }
  writeFileSync(join(other, 'config/delegations.json'), JSON.stringify({ delegations: [prior] }))

  const out = planDelegation(goodDelegation({ id: 'dlg-prior' }), {}, other)
  assert.equal(out.createdAt, '2020-01-01T00:00:00.000Z', '旧条目在调用方那棵树上，认错了地方就会把建账日冲成今天')
})
