import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

test('浏览器与桌面端共用本机工作区，退出后撤销浏览器访问', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'loop-browser-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  process.env.MEDIA_HUB_ROOT = root
  process.env.MEDIA_HUB_STORE_DIR = join(root, 'store')
  process.env.MEDIA_HUB_DATA_ROOT = root
  process.env.WORKBENCH_REMOTE = '0'
  process.env.WORKBENCH_SESSION_SECRET = 'local-browser-test'
  process.env.MEDIA_HUB_NODE = process.execPath
  mkdirSync(join(root, 'scripts'), { recursive: true })
  writeFileSync(join(root, 'scripts', 'build-data.mjs'), '')

  const { createApiHandler } = await import('../server-core.mjs')
  const { findOrCreateByEmail, SESSION_COOKIE, sessionSecret, signSession } = await import('../auth-core.mjs')
  const { ensureUserWorkspace } = await import('../user-workspace.mjs')
  const owner = await findOrCreateByEmail('owner@example.test')
  const workspace = ensureUserWorkspace(owner.id)
  const file = 'Inbox/采集笔记/灵感.md'
  const fixtures = [
    { note: join(workspace, 'content', file), data: join(workspace, 'generated.json'), title: '账号工作区' },
    { note: join(root, 'content', file), data: join(root, 'src/data/generated.json'), title: '开发工作区' },
  ]
  for (const { note, data, title } of fixtures) {
    mkdirSync(dirname(note), { recursive: true })
    mkdirSync(dirname(data), { recursive: true })
    writeFileSync(note, `---\ntitle: ${title}\n---\n`)
    writeFileSync(data, JSON.stringify({ viewer: 'user', readings: [{ title }] }))
  }
  const desktop = { 'x-desktop-client': '1', cookie: `${SESSION_COOKIE}=${signSession(sessionSecret(), owner.id)}` }

  let refreshed
  const refreshDone = new Promise((resolve) => { refreshed = resolve })
  const api = createApiHandler({ logger: { info(message) {
    if (message.startsWith('[data] gen:data')) refreshed()
  } } })
  const server = createServer((req, res) => api.handle(req, res, () => res.writeHead(404).end()))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}`
  const open = '/__local-browser/open'
  const get = (path, options) => fetch(`${base}${path}`, { redirect: 'manual', ...options })
  const post = (path, headers, body) => get(path, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body || {}),
  })

  assert.equal((await post(open)).status, 403)
  assert.equal((await post(open, { ...desktop, origin: 'https://example.test' })).status, 403)
  const request = await post(open, desktop)
  assert.equal(request.status, 200)
  const { path } = await request.json()
  const entry = await get(path)
  assert.equal(entry.status, 303)
  assert.equal(entry.headers.get('location'), '/')
  const cookie = entry.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly; SameSite=Strict/)
  const browser = { cookie: cookie.split(';')[0] }
  assert.equal((await get(path)).status, 403)
  const me = await (await get('/__auth/me', { headers: browser })).json()
  assert.equal(me.user?.id, owner.id)
  const desktopData = await (await get('/generated.json', { headers: desktop })).json()
  assert.deepEqual(await (await get('/generated.json', { headers: browser })).json(), desktopData)
  const active = fixtures.find(({ title }) => title === desktopData.readings[0].title)
  assert.ok(active)

  assert.equal((await post('/__saved', browser, { file })).status, 200)
  assert.match(readFileSync(active.note, 'utf8'), /^savedAt:/m)
  assert.doesNotMatch(readFileSync(fixtures.find((entry) => entry !== active).note, 'utf8'), /^savedAt:/m)
  assert.equal((await post('/__saved', desktop, { file, on: false })).status, 200)
  assert.doesNotMatch(readFileSync(active.note, 'utf8'), /^savedAt:/m)
  await refreshDone
  assert.equal((await post('/__auth/logout', desktop)).status, 200)
  assert.equal((await get('/generated.json', { headers: browser })).status, 401)
  assert.equal((await post('/__saved', browser, { file })).status, 401)
})
