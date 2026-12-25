import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataDir = mkdtempSync(join(tmpdir(), 'mh-local-iso-data-'))
const root = mkdtempSync(join(tmpdir(), 'mh-local-iso-root-'))
process.env.MEDIA_HUB_ROOT = root
process.env.MEDIA_HUB_DATA_ROOT = dataDir
process.env.MEDIA_HUB_STORE_DIR = join(dataDir, 'store')
process.env.WORKBENCH_SESSION_SECRET = 'local-iso-secret-key'
delete process.env.WORKBENCH_REMOTE
delete process.env.DATABASE_URL

mkdirSync(join(root, 'src/data'), { recursive: true })
mkdirSync(join(root, 'config'), { recursive: true })
mkdirSync(join(root, 'metrics'), { recursive: true })
writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([{ id: 'shared-acct', key: 'shared', platform: '小红书' }]))
writeFileSync(join(root, 'config/platforms.json'), JSON.stringify({
  platforms: [{ platform: '小红书', key: 'xiaohongshu', script: './scripts/publish-xhs.mjs', backend: 'https://x' }],
}))
writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({
  generatedAt: '2026-12-20T00:00:00.000Z',
  articles: [{ id: 'shared-art', title: '共享旧稿', body: '不应该被新账号看到' }],
  accounts: [], snapshots: [],
}))

const { createApiHandler } = await import('./server-core.mjs')
const { SESSION_COOKIE, signSession, sessionSecret, findOrCreateByEmail } = await import('./auth-core.mjs')
const { ensureUserWorkspace, userWorkspaceRoot } = await import('./user-workspace.mjs')

const api = createApiHandler({ logger: { info() {} }, getDelegate: () => null })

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

function cookieFor(userId) {
  return { cookie: `${SESSION_COOKIE}=${signSession(sessionSecret(), userId)}` }
}

test('本地/桌面模式：不同账号的数据完全隔离，新账号不看到旧共享数据', async () => {
  const alice = await findOrCreateByEmail('alice-local@example.test')
  const bob = await findOrCreateByEmail('bob-local@example.test')
  ensureUserWorkspace(alice.id)
  writeFileSync(
    join(userWorkspaceRoot(alice.id), 'generated.json'),
    JSON.stringify({ generatedAt: 't', articles: [{ id: 'a1', title: 'Alice本地稿', body: 'Alice专属' }], accounts: [], snapshots: [] }),
  )
  writeFileSync(
    join(userWorkspaceRoot(alice.id), 'config/accounts.json'),
    JSON.stringify([{ id: 'alice-xhs', key: 'alice-xhs', platform: '小红书', nickname: 'Alice号' }]),
  )

  await withServer(async (base) => {
    const resA = await fetch(`${base}/generated.json`, { headers: cookieFor(alice.id) })
    assert.equal(resA.headers.get('cache-control'), 'no-store')
    const dataA = await resA.json()
    assert.ok(JSON.stringify(dataA).includes('Alice专属'))
    assert.ok(!JSON.stringify(dataA).includes('共享旧稿'))

    // Bob 未写任何数据，首次访问应得到空工作区，不能读到 Alice 或共享旧稿
    const resB = await fetch(`${base}/generated.json`, { headers: cookieFor(bob.id) })
    const dataB = await resB.json()
    assert.deepEqual(dataB.articles, [])
    assert.ok(!JSON.stringify(dataB).includes('Alice专属'))
    assert.ok(!JSON.stringify(dataB).includes('共享旧稿'))

    // 平台账号列表也按用户隔离
    const acctA = await (await fetch(`${base}/__accounts`, { headers: cookieFor(alice.id) })).json()
    const acctB = await (await fetch(`${base}/__accounts`, { headers: cookieFor(bob.id) })).json()
    assert.equal(acctA.platforms.find((p) => p.platform === '小红书')?.accounts, 1)
    assert.equal(acctB.platforms.find((p) => p.platform === '小红书')?.accounts, 0)
  })
})
