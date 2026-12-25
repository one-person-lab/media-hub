import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'


const root = mkdtempSync(join(tmpdir(), 'local-wall-'))
process.env.MEDIA_HUB_ROOT = root
process.env.MEDIA_HUB_STORE_DIR = mkdtempSync(join(tmpdir(), 'local-wall-store-'))
process.env.WORKBENCH_SESSION_SECRET = 'local-wall-secret'
delete process.env.WORKBENCH_REMOTE
delete process.env.WORKBENCH_ALLOW_EMAILS

mkdirSync(join(root, 'src/data'), { recursive: true })
mkdirSync(join(root, 'metrics'), { recursive: true })
mkdirSync(join(root, 'config'), { recursive: true })
writeFileSync(join(root, 'config/accounts.json'), '[]')
writeFileSync(
  join(root, 'src/data/generated.json'),
  JSON.stringify({
    generatedAt: '2026-11-14T00:00:00.000Z',
    target: { brandName: '甲', positioning: '定位', landing: 'https://x.app' },
    articles: [
      { id: 'a1', title: '没发出去的真稿子', file: 'f/a1.md', status: 'ready', account: '小红书', body: '真稿子的正文', card: { slug: 'a1', urls: ['/cards/a1/01.png'] } },
    ],
    accounts: [{ id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '号主真昵称' }],
    snapshots: [{ date: '2026-10-20', platforms: { xiaohongshu: { nickname: '号主真昵称', followers: 31 } } }],
    goals: [], revenue: { months: [] }, capabilities: {},
    topics: [], viral: [],
  }),
)

const { createApiHandler } = await import('./server-core.mjs')
const { SESSION_COOKIE, signSession, sessionSecret, findOrCreateByEmail } = await import('./auth-core.mjs')
const { ensureUserWorkspace, userWorkspaceRoot } = await import('./user-workspace.mjs')

const api = createApiHandler({ logger: { info() {} }, getDelegate: () => null })
const user = await findOrCreateByEmail('owner@example.test')
ensureUserWorkspace(user.id)
writeFileSync(
  join(userWorkspaceRoot(user.id), 'generated.json'),
  JSON.stringify({
    generatedAt: '2026-10-20T00:00:00.000Z',
    target: { brandName: '真牌子', positioning: '真定位', landing: '真落地' },
    articles: [
      { id: 'a1', title: '没发出去的真稿子', file: 'f/a1.md', status: 'ready', account: '小红书', body: '真稿子的正文', card: { slug: 'a1', urls: ['/cards/a1/01.png'] } },
    ],
    accounts: [{ id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '号主真昵称' }],
    snapshots: [{ date: '2026-10-20', platforms: { xiaohongshu: { nickname: '号主真昵称', followers: 31 } } }],
    goals: [], revenue: { months: [] }, capabilities: {},
    topics: [], viral: [],
  }),
)
const cookieHeaders = { cookie: `${SESSION_COOKIE}=${signSession(sessionSecret(), user.id)}` }
const tokenHeaders = { 'x-workbench-token': 'local-wall-token' }
writeFileSync(join(root, 'metrics/server.json'), JSON.stringify({ port: 1, token: 'local-wall-token' }))

async function withServer(fn) {
  const srv = createServer((req, res) => api.handle(req, res, () => {
    res.statusCode = 404
    res.end('no route')
  }))
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    return await fn(`http://127.0.0.1:${srv.address().port}`)
  } finally {
    srv.close()
    srv.closeAllConnections?.()
  }
}

test('本机网页版未登录：工作区数据需要登录', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/generated.json`)
    assert.equal(response.status, 401)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), { ok: false, error: '请先登录', code: null })
  })
})

test('本机未登录：写操作与私有读一律 401', async () => {
  await withServer(async (base) => {
    const write = await fetch(`${base}/__delegate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stop', id: 'x' }),
    })
    assert.equal(write.status, 401)
    const read = await fetch(`${base}/__delegate`)
    assert.equal(read.status, 401)
    
    const llm = await fetch(`${base}/__llm`)
    assert.equal(llm.status, 401)
    const llmIn = await fetch(`${base}/__llm`, { headers: cookieHeaders })
    assert.equal(llmIn.status, 200)
  })
})

test('本机登录了：回号主盘上的真产物', async () => {
  await withServer(async (base) => {
    const o = await (await fetch(`${base}/generated.json`, { headers: cookieHeaders })).json()
    assert.notEqual(o.viewer, 'guest')
    assert.ok(JSON.stringify(o).includes('真稿子的正文'))
    assert.ok(Array.isArray(o.snapshots))
  })
})

test('本机回环通行证：定时/编排没 cookie 也读真产物、写得进', async () => {
  await withServer(async (base) => {
    const o = await (await fetch(`${base}/generated.json`, { headers: tokenHeaders })).json()
    assert.notEqual(o.viewer, 'guest')
    const write = await fetch(`${base}/__delegate`, {
      method: 'POST', headers: { ...tokenHeaders, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stop', id: 'x' }),
    })
    assert.equal(write.status, 200)
  })
})

test('本机未登录：可加载登录界面，工作区文件需要登录', async () => {
  const guestReq = { headers: {} }
  assert.equal(api.assetAllowed(guestReq, '/cards/a1/01.png'), false)
  assert.equal(api.assetAllowed(guestReq, '/cards/_templates/default.png'), false)
  assert.equal(api.assetAllowed(guestReq, '/favicon.svg'), true)
  assert.equal(api.assetAllowed({ headers: cookieHeaders }, '/cards/a1/01.png'), true)
  assert.equal(api.assetAllowed({ headers: tokenHeaders }, '/cards/a1/01.png'), true)
})

test('本机白名单：配了就只认名单里的邮箱，没配才谁都能登', async () => {
  await withServer(async (base) => {
    const send = (email) => fetch(`${base}/__auth/code`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }),
    }).then((r) => r.json().then((o) => ({ status: r.status, ...o })))

    const open = await send('stranger@example.test')
    assert.equal(open.ok, true, '没配名单的本机（新装机）不该把人挡在登录外')

    process.env.WORKBENCH_ALLOW_EMAILS = 'owner@example.test'
    try {
      const blocked = await send('stranger@example.test')
      assert.equal(blocked.status, 403)
      const allowed = await send('owner@example.test')
      assert.equal(allowed.ok, true)
    } finally {
      delete process.env.WORKBENCH_ALLOW_EMAILS
    }
  })
})
