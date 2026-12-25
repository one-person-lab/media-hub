import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJobsRoutes, authSlotKey, isAuthTask } from './jobs-route.mjs'
import { loginSignalFile, SYNC_TASKS } from '../server-core.mjs'
import { holdSlot, __test as slotTest } from '../env/slot-lock.mjs'
import { __test as jobsTest } from '../run-jobs.mjs'

function fakeChild() {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.killedWith = []
  child.kill = (sig) => { child.killedWith.push(sig) }
  return child
}

function makeHarness(t, { pushBusy = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'jobs-route-'))
  mkdirSync(join(root, 'metrics'), { recursive: true })
  const stopFile = join(root, 'sync-stop')
  const progressFile = join(root, 'run-progress.json')
  const spawned = []
  let refreshes = 0
  t.after(() => {
    for (const s of spawned) s.child.emit('close', 0, null)
    slotTest.clear()
    jobsTest.clear()
    rmSync(root, { recursive: true, force: true })
  })
  const route = createJobsRoutes({
    root,
    logger: { info() {} },
    json: (res, status, body) => Object.assign(res, { status, body }),
    readBody: async (req) => JSON.stringify(req.body || {}),
    errText: (e) => e?.message || String(e),
    refresh: () => { refreshes += 1 },
    SYNC_TASKS,
    taskCn: (k) => ({ login: '账号授权', 'login-new': '账号授权', 'open-backend': '打开后台', collect: '数据复盘', viral: '爆款采集' }[k] || k),
    ARG_RE: {
      key: /^[a-z0-9-]+(,[a-z0-9-]+)*$/,
      platform: /^[一-龥A-Za-z0-9-]{1,16}$/,
      url: /^https?:\/\/.+/,
      kw: /.+/,
      platkw: /.+/,
      platid: /.+/,
    },
    ARG_ASK: { key: 'bad key', platform: 'bad platform' },
    SYNC_STOP_FILE: stopFile,
    SYNC_PROGRESS_FILE: progressFile,
    PRESS_PREVIEW: join(root, 'press.png'),
    PRESS_SIGNAL: join(root, 'press-signal'),
    readRunProgress: (task, file = progressFile) => {
      try {
        const p = JSON.parse(readFileSync(file || progressFile, 'utf8'))
        return p && p.task === task ? p : null
      } catch {
        return null
      }
    },
    readStopSignal: () => {
      try { return readFileSync(stopFile, 'utf8').trim() } catch { return '' }
    },
    loginSignalFile,
    scheduleGate: () => '',
    favoriteSourcePending: () => false,
    teardownFavoritePending: async () => {},
    getPushBusyLabel: () => pushBusy,
    spawn: (cmd, args, opts) => {
      const child = fakeChild()
      spawned.push({ cmd, args, env: opts?.env || {}, child })
      return child
    },
  })
  return { route, spawned, root, refreshes: () => refreshes }
}

const post = (fn, body) => {
  const res = {}
  return fn({ method: 'POST', body }, res).then(() => res)
}

const get = (fn, url) => {
  const res = {}
  return fn({ method: 'GET', url }, res).then(() => res)
}

test('authSlotKey 按账号粒度隔离 login / open-backend 与 login-new', () => {
  assert.equal(isAuthTask('login'), true)
  assert.equal(isAuthTask('open-backend'), true)
  assert.equal(isAuthTask('login-new'), true)
  assert.equal(isAuthTask('collect'), false)
  assert.equal(authSlotKey('login', 'mp-2'), 'account:mp-2')
  assert.equal(authSlotKey('open-backend', 'mp-2'), 'account:mp-2')
  assert.equal(authSlotKey('login', 'mp'), 'account:mp')
  assert.equal(authSlotKey('login-new', '公众号'), 'new:公众号')
})

test('不同账号可并发执行 login 与 open-backend，全部统一走 ego(lite) 且互不覆盖结果', async (t) => {
  const { route, spawned, refreshes } = makeHarness(t)

  const r1 = await post(route.runScript, { task: 'login', arg: 'mp-2' })
  const r2 = await post(route.runScript, { task: 'login', arg: 'mp' })
  const r3 = await post(route.runScript, { task: 'open-backend', arg: 'xiaohongshu' })

  assert.equal(r1.status, 200)
  assert.equal(r2.status, 200)
  assert.equal(r3.status, 200)
  assert.equal(spawned.length, 3, '三个不同账号应并发起三个独立子进程')
  assert.notEqual(r1.body.startedAt, r2.body.startedAt)
  assert.notEqual(r2.body.startedAt, r3.body.startedAt)

  
  for (const s of spawned) {
    assert.equal(s.args[0], 'scripts/run-ego.mjs')
    assert.equal(s.args[1], 'scripts/open-login.mjs')
  }
  assert.ok(spawned[2].args.includes('--open'))

  
  assert.notEqual(spawned[0].env.MEDIA_HUB_LOGIN_SIGNAL, spawned[1].env.MEDIA_HUB_LOGIN_SIGNAL)
  assert.notEqual(spawned[0].env.MEDIA_HUB_LOGIN_QR, spawned[1].env.MEDIA_HUB_LOGIN_QR)
  assert.notEqual(spawned[0].env.MEDIA_HUB_PROGRESS_FILE, spawned[1].env.MEDIA_HUB_PROGRESS_FILE)

  
  spawned[0].child.stdout.emit('data', JSON.stringify({ ok: true, logged: true, key: 'mp-2' }))
  spawned[0].child.emit('close', 0, null)

  const q1 = await get(route.runScript, `/__run-script?startedAt=${r1.body.startedAt}`)
  const q2 = await get(route.runScript, `/__run-script?startedAt=${r2.body.startedAt}`)
  assert.equal(q1.body.job.running, false)
  assert.equal(q1.body.job.result.logged, true)
  assert.equal(q2.body.job.running, true)
  assert.equal(refreshes(), 1)
})

test('同一账号重复触发 login 或交叉触发 open-backend 时返回 409 防重入，结束后可再次触发', async (t) => {
  const { route, spawned } = makeHarness(t)

  const first = await post(route.runScript, { task: 'login', arg: 'mp-2' })
  assert.equal(first.status, 200)
  assert.equal(spawned.length, 1)

  const dupLogin = await post(route.runScript, { task: 'login', arg: 'mp-2' })
  assert.equal(dupLogin.status, 409)
  assert.equal(dupLogin.body.busy, true)
  assert.equal(spawned.length, 1)

  const dupOpen = await post(route.runScript, { task: 'open-backend', arg: 'mp-2' })
  assert.equal(dupOpen.status, 409)
  assert.equal(dupOpen.body.busy, true)
  assert.equal(spawned.length, 1)

  
  spawned[0].child.emit('close', 0, null)
  const retry = await post(route.runScript, { task: 'open-backend', arg: 'mp-2' })
  assert.equal(retry.status, 200)
  assert.equal(spawned.length, 2)
})

test('同账号被存草稿槽占用时拦住该号，但不影响其他账号并发授权', async (t) => {
  const { route, spawned } = makeHarness(t)
  const release = holdSlot('mp-2', '「公众号-今晚整花活」存草稿')
  try {
    const blocked = await post(route.runScript, { task: 'login', arg: 'mp-2' })
    assert.equal(blocked.status, 409)
    assert.equal(blocked.body.busy, true)

    const allowed = await post(route.runScript, { task: 'login', arg: 'mp' })
    assert.equal(allowed.status, 200)
    assert.equal(spawned.length, 1)
  } finally {
    release()
  }
})

test('并发授权时信号文件与二维码按 startedAt 精确路由，互不串写', async (t) => {
  const { route, spawned } = makeHarness(t)

  const r1 = await post(route.runScript, { task: 'login', arg: 'xiaohongshu' })
  const r2 = await post(route.runScript, { task: 'login', arg: 'douyin' })
  assert.equal(r1.status, 200)
  assert.equal(r2.status, 200)

  
  const sig = await post(route.loginSignal, { action: 'cancel', startedAt: r2.body.startedAt })
  assert.equal(sig.status, 200)
  assert.equal(readFileSync(spawned[1].env.MEDIA_HUB_LOGIN_SIGNAL, 'utf8'), 'cancel')
  assert.throws(() => readFileSync(spawned[0].env.MEDIA_HUB_LOGIN_SIGNAL, 'utf8'), '不能误写到另一个账号的信号文件')

  
  const pngA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01])
  const pngB = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x02])
  writeFileSync(spawned[0].env.MEDIA_HUB_LOGIN_QR, pngA)
  writeFileSync(spawned[1].env.MEDIA_HUB_LOGIN_QR, pngB)

  const readQr = async (at) => {
    let headStatus = 0
    let payload = null
    const res = {
      writeHead: (s) => { headStatus = s },
      end: (buf) => { payload = buf },
    }
    await route.loginQr({ method: 'GET', url: `/__login-qr?startedAt=${at}` }, res)
    return { status: headStatus || res.status, payload }
  }

  const qr1 = await readQr(r1.body.startedAt)
  const qr2 = await readQr(r2.body.startedAt)
  assert.equal(qr1.status, 200)
  assert.equal(qr2.status, 200)
  assert.deepEqual(qr1.payload, pngA)
  assert.deepEqual(qr2.payload, pngB)
})

test('采集任务进行中：各账号通过独立 ego Profile 直接并发授权与打开后台，不再受全局单槽阻塞', async (t) => {
  const { route, spawned } = makeHarness(t)

  const col = await post(route.runScript, { task: 'collect' })
  assert.equal(col.status, 200)
  assert.equal(spawned.length, 1)

  const authA = await post(route.runScript, { task: 'login', arg: 'mp-2' })
  assert.equal(authA.status, 200)
  assert.equal(authA.body.yielding, undefined)
  assert.equal(spawned.length, 2)
  assert.equal(spawned[1].args[0], 'scripts/run-ego.mjs')

  const openB = await post(route.runScript, { task: 'open-backend', arg: 'xiaohongshu' })
  assert.equal(openB.status, 200)
  assert.equal(openB.body.yielding, undefined)
  assert.equal(spawned.length, 3)
  assert.equal(spawned[2].args[0], 'scripts/run-ego.mjs')

  
  const dupB = await post(route.runScript, { task: 'login', arg: 'xiaohongshu' })
  assert.equal(dupB.status, 409)
})
