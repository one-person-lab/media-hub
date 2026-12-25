import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataDir = mkdtempSync(join(tmpdir(), 'mh-iso-data-'))
const root = mkdtempSync(join(tmpdir(), 'mh-iso-root-'))
process.env.MEDIA_HUB_ROOT = root
process.env.MEDIA_HUB_DATA_ROOT = dataDir
process.env.MEDIA_HUB_STORE_DIR = join(dataDir, 'store')
process.env.WORKBENCH_SESSION_SECRET = 'user-workspace-secret-xx'
process.env.WORKBENCH_REMOTE = '1'
process.env.WORKBENCH_OPEN_SIGNUP = '1'
delete process.env.WORKBENCH_ALLOW_EMAILS
delete process.env.DATABASE_URL

mkdirSync(join(root, 'src/data'), { recursive: true })
mkdirSync(join(root, 'config'), { recursive: true })
mkdirSync(join(root, 'metrics'), { recursive: true })
writeFileSync(join(root, 'config/accounts.json'), '[]')
writeFileSync(join(root, 'config/platforms.json'), JSON.stringify({
  platforms: [{ platform: '小红书', key: 'xiaohongshu', script: './scripts/publish-xhs.mjs', backend: 'https://x' }],
}))
writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({
  generatedAt: '2026-11-18T00:00:00.000Z',
  target: { brandName: '演示', positioning: '', landing: '' },
  articles: [{ id: 'guest-a', title: '演示稿', body: '演示正文' }],
  accounts: [], snapshots: [], goals: [], revenue: { months: [] },
  capabilities: {}, topics: [], viral: [],
}))

const { createApiHandler } = await import('./server-core.mjs')
const {
  SESSION_COOKIE, signSession, sessionSecret,
  findOrCreateByEmail, findOrCreateByWechat, bindWechatToUser, bindEmailToUser, publicUser,
} = await import('./auth-core.mjs')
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

test('远程：用户 A 读不到用户 B 工作区产物', async () => {
  const a = await findOrCreateByEmail('alice-iso@example.test')
  const b = await findOrCreateByEmail('bob-iso@example.test')
  ensureUserWorkspace(a.id)
  ensureUserWorkspace(b.id)
  writeFileSync(
    join(userWorkspaceRoot(a.id), 'generated.json'),
    JSON.stringify({ generatedAt: 't', articles: [{ id: 'a1', title: 'Alice私稿', body: '只有Alice' }], accounts: [], snapshots: [] }),
  )
  writeFileSync(
    join(userWorkspaceRoot(b.id), 'generated.json'),
    JSON.stringify({ generatedAt: 't', articles: [{ id: 'b1', title: 'Bob私稿', body: '只有Bob' }], accounts: [], snapshots: [] }),
  )

  await withServer(async (base) => {
    const oa = await (await fetch(`${base}/generated.json`, { headers: cookieFor(a.id) })).json()
    const ob = await (await fetch(`${base}/generated.json`, { headers: cookieFor(b.id) })).json()
    assert.ok(JSON.stringify(oa).includes('只有Alice'))
    assert.ok(!JSON.stringify(oa).includes('只有Bob'))
    assert.ok(JSON.stringify(ob).includes('只有Bob'))
    assert.ok(!JSON.stringify(ob).includes('只有Alice'))
  })
})

test('远程网页版未登录：工作区数据需要登录', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/generated.json`)
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { ok: false, error: '请先登录', code: null })
  })
})

test('绑定微信：成功写到邮箱号；冲突拒绝', async () => {
  const mail = await findOrCreateByEmail('bind-owner@example.test')
  const wxShell = await findOrCreateByWechat({ id: 'UNION_BIND_1', openid: 'o1', name: '壳' })
  assert.notEqual(mail.id, wxShell.id)

  const ok = await bindWechatToUser(mail.id, { id: 'UNION_BIND_1', openid: 'o1', name: '壳' })
  assert.equal(ok.ok, true)
  assert.equal(ok.user.wechatId, 'UNION_BIND_1')
  assert.equal(publicUser(ok.user).wechatBound, true)

  const other = await findOrCreateByEmail('bind-other@example.test')
  const clash = await bindWechatToUser(other.id, { id: 'UNION_BIND_1', openid: 'o1', name: 'x' })
  assert.equal(clash.ok, false)
})

test('绑定邮箱：微信号可无邮箱，绑上后 hasEmail', async () => {
  const wx = await findOrCreateByWechat({ id: 'UNION_MAIL_1', openid: 'oM', name: '丸子' })
  assert.equal(wx.email, '')
  assert.equal(publicUser(wx).hasEmail, false)
  const r = await bindEmailToUser(wx.id, 'wx-owner@example.test')
  assert.equal(r.ok, true)
  assert.equal(r.user.email, 'wx-owner@example.test')
  assert.equal(publicUser(r.user).hasEmail, true)

  const taken = await findOrCreateByWechat({ id: 'UNION_MAIL_2', openid: 'o2', name: '二' })
  const fail = await bindEmailToUser(taken.id, 'wx-owner@example.test')
  assert.equal(fail.ok, false)
})

test('ensureUserWorkspace 建空壳 accounts', () => {
  const id = 'u_empty_shell'
  const dir = ensureUserWorkspace(id)
  assert.ok(existsSync(join(dir, 'config/accounts.json')))
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'config/accounts.json'), 'utf8')), [])
})
