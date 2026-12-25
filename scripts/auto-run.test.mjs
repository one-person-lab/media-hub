import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SYNC_TASKS } from './server-core.mjs'
import { dayKey, dueJobs, failNoteOf, fireAtMs, isBusy, pickReason, schedulerLockDecision, startAutoRun, startScheduled, takeSchedulerLock } from './auto-run.mjs'

const JOB = { name: '发布状态晨间补检', task: 'publish-check', arg: '', at: '08:42', jitterMin: 20, graceMin: 90 }
const at = (day, hm) => new Date(`${day}T${hm}`).getTime()

test('按本机日历算日期，午夜前后不会落到前一天', () => {
  assert.equal(dayKey(at('2026-10-23', '00:04')), '2026-10-23')
  assert.equal(dayKey(at('2026-10-23', '23:59')), '2026-10-23')
})

test('执行时刻带随机偏移，同一天重启不变；早上才打开应用时补执行仍是同一时刻', () => {
  const a = fireAtMs(JOB, '2026-10-23')
  assert.equal(a, fireAtMs(JOB, '2026-10-23'))
  assert.ok(a >= at('2026-10-23', '08:42') && a < at('2026-10-23', '09:02'), `偏移应落在 08:42～09:02：${a}`)
  const next = fireAtMs(JOB, '2026-10-25')
  assert.ok(next >= at('2026-10-25', '08:42') && next < at('2026-10-25', '09:02'))
})

test('未到点不执行；到点且今天还没跑过才纳入待执行', () => {
  const day = '2026-10-23'
  const fire = fireAtMs(JOB, day)
  assert.deepEqual(dueJobs({ jobs: [JOB], now: fire - 60_000, state: {}, day }), [])
  assert.equal(dueJobs({ jobs: [JOB], now: fire + 1, state: {}, day })[0].job.name, JOB.name)
})

test('今天已成功、失败或跳过的不再自动跑；失败不由定时当天重试', () => {
  const day = '2026-10-23'
  const fire = fireAtMs(JOB, day)
  for (const outcome of ['ok', 'failed', 'skipped']) {
    assert.deepEqual(dueJobs({ jobs: [JOB], now: fire + 60_000, state: { [JOB.name]: { [day]: { outcome } } }, day }), [], `${outcome} 不应再纳入`)
  }
  
  const fresh = { [JOB.name]: { [day]: { outcome: 'running', startedAt: fire + 60_000 } } }
  assert.deepEqual(dueJobs({ jobs: [JOB], now: fire + 30 * 60_000, state: fresh, day }), [])
  assert.equal(dueJobs({ jobs: [JOB], now: fire + 4 * 60 * 60_000, state: fresh, day })[0].job.name, JOB.name)
})

test('浏览器被占用：到点后每轮重试，超过最长等待时间后记为今天跳过', () => {
  const day = '2026-10-23'
  const fire = fireAtMs(JOB, day)
  const busy = { [JOB.name]: { [day]: { outcome: 'busy', at: fire } } }
  assert.equal(dueJobs({ jobs: [JOB], now: fire + 10 * 60_000, state: busy, day })[0].giveUp, undefined)
  assert.equal(dueJobs({ jobs: [JOB], now: fire + 100 * 60_000, state: busy, day })[0].giveUp, true)
})

test('识别浏览器被占用的返回，不当作失败', () => {
  assert.ok(isBusy({ ok: false, busy: true, error: '已有同步进行中：发布核对' }))
  assert.ok(!isBusy({ ok: false, error: '已有同步进行中：发布核对' }), '只认 busy 标志，不靠错误文案猜测')
  assert.ok(!isBusy({ ok: false, error: '脚本退出码 2' }))
})

test('执行成功时写入运行记录', async () => {
  const root = join(tmpdir(), `mh-auto-${Date.now()}`)
  mkdirSync(join(root, 'config'), { recursive: true })
  const day = dayKey(Date.now())
  writeFileSync(join(root, 'config', 'auto-run.json'), JSON.stringify({ jobs: [{ ...JOB, at: '00:00', jitterMin: 1 }] }))
  const logs = []
  const runs = []
  const api = startAutoRun({
    root,
    port: 1,
    logger: { info: (m) => logs.push(m) },
    run: async (job) => {
      runs.push(job.name)
      return { ok: true, exitCode: 0 }
    },
  })
  try {
    await api.ready
    const state = JSON.parse(readFileSync(join(root, 'metrics', 'auto-run.json'), 'utf8'))
    assert.equal(runs.length, 1, '启动时补执行一次，完成后不再重复')
    assert.equal(state[JOB.name][day].outcome, 'ok')
    assert.equal(state[JOB.name][day].task, 'publish-check')
    assert.ok(logs.some((l) => l.includes('开始运行')), logs.join('\n'))
  } finally {
    api.stop()
  }
})

test('浏览器被占用时先记 busy 并重试；超过最长等待后记跳过并写明原因', async () => {
  const root = join(tmpdir(), `mh-auto-${Date.now()}-busy`)
  mkdirSync(join(root, 'config'), { recursive: true })
  
  writeFileSync(join(root, 'config', 'auto-run.json'), JSON.stringify({ jobs: [{ ...JOB, at: '00:00', jitterMin: 1, graceMin: 1440 }] }))
  let n = 0
  const api = startAutoRun({
    root,
    port: 1,
    logger: { info: () => {} },
    run: async () => {
      n++
      return n === 1 ? { ok: false, busy: true, error: '已有推送进行中，等结束后再试' } : { ok: true, exitCode: 0 }
    },
  })
  try {
    await api.ready
    await api.tick()
    const day = dayKey(Date.now())
    const state = JSON.parse(readFileSync(join(root, 'metrics', 'auto-run.json'), 'utf8'))
    assert.equal(n, 2, '第一次被占用，第二次应重试')
    assert.equal(state[JOB.name][day].outcome, 'ok')
  } finally {
    api.stop()
  }

  
  const root2 = join(tmpdir(), `mh-auto-${Date.now()}-giveup`)
  mkdirSync(join(root2, 'config'), { recursive: true })
  writeFileSync(join(root2, 'config', 'auto-run.json'), JSON.stringify({ jobs: [{ ...JOB, at: '00:00', jitterMin: 1, graceMin: 0 }] }))
  let m = 0
  const api2 = startAutoRun({
    root: root2,
    port: 1,
    logger: { info: () => {} },
    run: async () => {
      m++
      return { ok: false, busy: true, error: '已有同步进行中：发布核对发布结果' }
    },
  })
  try {
    await api2.ready
    await api2.tick()
    const day = dayKey(Date.now())
    const st2 = JSON.parse(readFileSync(join(root2, 'metrics', 'auto-run.json'), 'utf8'))
    assert.equal(st2[JOB.name][day].outcome, 'skipped')
    assert.match(st2[JOB.name][day].note, /今天先跳过/)
    assert.equal(m, 1, '记为跳过后不应再开第三次')
  } finally {
    api2.stop()
  }
})

test('失败原因取输出里第一句人话，去掉 JSON 碎片和浏览器工具退出提示', () => {
  const tail = ['  "errors": {', '    "sph": "视频号助手未登录：Profile not found"', '  }', '}', "ego's nodejs process exited with code 2"].join('\n')
  assert.equal(pickReason(tail), '视频号助手未登录：Profile not found')
  assert.equal(pickReason("}\nego's nodejs process exited with code 2"), '')
  assert.equal(pickReason(''), '')
})

test('中文原因即使没有冒号也要识别；统计字段路径与浏览器工具通知不算原因', () => {
  const live = [
    'ollect","platform":"douyin","state":"error","note":"人工停止，该平台本轮没跑"}',
    '[ego-browser:notice] Ego Lite update is available (current 0.6.0.16). Finish the current browser task, then ask the user before running `ego-browser upgrade`.',
    '{',
    '"date": "2026-10-23",',
    '"file": "metrics/raw/2026-10-23.json",',
    '"xiaohongshu": {',
    '"账号": "醒醒老己",',
    '"粉丝": 61,',
    '"日序列": 30',
    '},',
    '"errors": {',
    '"douyin": "人工停止，该平台本轮没跑"',
    '}',
    '}',
    "ego's nodejs process exited with code 3.",
  ].join('\n')
  assert.equal(pickReason(live), '人工停止，该平台本轮没跑')
})

test('运行记录的说明用挑出的那句；挑不到就写退出码', async () => {
  const root = join(tmpdir(), `mh-auto-${Date.now()}-note`)
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(
    join(root, 'config', 'auto-run.json'),
    JSON.stringify({ cooldownMin: 0, jobs: [{ ...JOB, name: '有原因', at: '00:00', jitterMin: 1 }, { ...JOB, name: '没原因', at: '00:01', jitterMin: 1 }] }),
  )
  const api = startAutoRun({
    root,
    port: 1,
    logger: { info: () => {} },
    run: async (j) =>
      j.name === '有原因'
        ? { ok: false, exitCode: 2, tail: '    "sph": "视频号助手未登录：Profile not found"\n  }\n}\nego\'s nodejs process exited with code 2' }
        : { ok: false, exitCode: 1, tail: "ego's nodejs process exited with code 1" },
  })
  try {
    await api.ready
    const day = dayKey(Date.now())
    const st = JSON.parse(readFileSync(join(root, 'metrics', 'auto-run.json'), 'utf8'))
    assert.equal(st['有原因'][day].note, '视频号助手未登录：Profile not found')
    assert.equal(st['没原因'][day].note, '中途退出（退出码 1）')
  } finally {
    api.stop()
  }
})

test('多项待补时按当天执行时刻先后，不按配置文件书写顺序', () => {
  const day = '2026-10-23'
  const early = { ...JOB, name: '早的那项', at: '07:40', jitterMin: 1 }
  const late = { ...JOB, name: '晚的那项', at: '21:47', jitterMin: 1 }
  const list = dueJobs({ jobs: [late, early], now: at(day, '23:00'), state: {}, day })
  assert.deepEqual(list.map((d) => d.job.name), ['早的那项', '晚的那项'])
})

test('多项待补时两次之间须满最短间隔，不会连着开', async () => {
  const root = join(tmpdir(), `mh-auto-${Date.now()}-cool`)
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(
    join(root, 'config', 'auto-run.json'),
    JSON.stringify({ cooldownMin: 30, jobs: [{ ...JOB, name: '甲', at: '00:00', jitterMin: 1 }, { ...JOB, name: '乙', at: '00:01', jitterMin: 1 }] }),
  )
  const runs = []
  const ledger = join(root, 'metrics', 'auto-run.json')
  const api = startAutoRun({
    root,
    port: 1,
    logger: { info: () => {} },
    run: async (j) => {
      runs.push(j.name)
      return { ok: true, exitCode: 0 }
    },
  })
  try {
    await api.ready
    assert.deepEqual(runs, ['甲'], '一项跑完，同一轮不应立刻开第二项')
    await api.tick()
    assert.deepEqual(runs, ['甲'], '间隔未满不应开')
    const st = JSON.parse(readFileSync(ledger, 'utf8'))
    st._meta.lastFinishedAt = Date.now() - 31 * 60_000
    writeFileSync(ledger, JSON.stringify(st))
    await api.tick()
    assert.deepEqual(runs, ['甲', '乙'], '间隔满了应补下一项')
  } finally {
    api.stop()
  }
})

test('用户在界面上点了停止：写入记录，今天不再自动运行这项', async () => {
  const root = join(tmpdir(), `mh-auto-${Date.now()}-stop`)
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config', 'auto-run.json'), JSON.stringify({ jobs: [{ ...JOB, at: '00:00', jitterMin: 1 }] }))
  let n = 0
  const api = startAutoRun({
    root,
    port: 1,
    logger: { info: () => {} },
    run: async () => {
      n++
      return { ok: false, exitCode: 143, stopped: true }
    },
  })
  try {
    await api.ready
    const day = dayKey(Date.now())
    await api.tick()
    const st = JSON.parse(readFileSync(join(root, 'metrics', 'auto-run.json'), 'utf8'))
    assert.equal(st[JOB.name][day].outcome, 'stopped')
    assert.match(st[JOB.name][day].note, /按了停止/)
    assert.equal(n, 1, '用户停止后不应自动再跑')
  } finally {
    api.stop()
  }
})

test('没有定时配置文件则不定时', () => {
  assert.equal(startAutoRun({ root: join(tmpdir(), 'mh-auto-none'), port: 1, logger: { info: () => {} } }), null)
})

test('后台开关无需重启：关掉本轮不跑，打开下一轮再跑', async () => {
  const root = join(tmpdir(), `mh-auto-${Date.now()}-switch`)
  mkdirSync(join(root, 'config'), { recursive: true })
  const cfgPath = join(root, 'config', 'auto-run.json')
  const runs = []
  const cfg = (enabled) => JSON.stringify({ jobs: [{ ...JOB, at: '00:00', jitterMin: 1, ...(enabled === undefined ? {} : { enabled }) }] })
  writeFileSync(cfgPath, cfg(false))
  const api = startAutoRun({
    root,
    port: 1,
    logger: { info: () => {} },
    run: async (job) => {
      runs.push(job.name)
      return { ok: true, exitCode: 0 }
    },
  })
  try {
    await api.ready
    assert.equal(runs.length, 0, '关闭的项不应运行')
    writeFileSync(cfgPath, cfg(true))
    await api.tick()
    assert.deepEqual(runs, [JOB.name], '开关写回文件后下一轮生效，无需重启')
  } finally {
    api.stop()
  }
})

test('随包定时配置与任务清单一致：任务名在清单里、时间格式正确、名字不重复', () => {
  const cfg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'config', 'auto-run.json'), 'utf8'))
  const seen = new Set()
  for (const j of cfg.jobs) {
    assert.ok(SYNC_TASKS[j.task], `「${j.name}」的任务 ${j.task} 不在任务清单里`)
    assert.match(j.at, /^\d{2}:\d{2}$/, `${j.name} 的 at 应为 HH:MM`)
    assert.ok(!seen.has(j.name), `任务名重复：${j.name}`)
    seen.add(j.name)
    const scheduled = new Date(`2026-10-23T${j.at}:00`).getTime()
    const fire = fireAtMs(j, '2026-10-23')
    assert.ok(fire >= scheduled && fire < scheduled + (j.jitterMin ?? 20) * 60_000, `${j.name} 的实际时刻应在 ${j.at} 起 ${j.jitterMin} 分钟内`)
  }
})

test('同一时刻只启动一份定时：其他进程仍存活且标记未过期时不重复开', () => {
  const now = at('2026-10-28', '12:00')
  const alive = { isAlive: () => true }
  const dead = { isAlive: () => false }
  assert.equal(schedulerLockDecision({ pid: 111, port: 5173, beatAt: now - 30_000 }, { pid: 222, now, ...alive }).owned, false)
  assert.equal(
    schedulerLockDecision({ pid: 111, port: 5173, beatAt: now - 30_000 }, { pid: 222, now, ...dead }).owned,
    true,
    '开发服务重启后：旧标记时间还新但进程已不在，新进程应能接管',
  )
  assert.equal(schedulerLockDecision({ pid: 111, port: 5173, beatAt: now - 4 * 60_000 }, { pid: 222, now, ...alive }).owned, true, '存活更新停了三分钟以上也可接管')
  assert.equal(schedulerLockDecision(null, { pid: 222, now }).owned, true)
  assert.equal(schedulerLockDecision({ pid: 222, port: 5198, beatAt: now }, { pid: 222, now, ...alive }).owned, true, '本进程原先持有的标记应能收回')
})

test('占用标记写入进程号与存活时间，释放后删除', () => {
  const root = join(tmpdir(), `mh-lock-${Math.random().toString(36).slice(2)}`)
  mkdirSync(join(root, 'metrics'), { recursive: true })
  const one = takeSchedulerLock({ root, port: 5173, pid: 111, isAlive: () => false })
  assert.ok(one.owned)
  const written = JSON.parse(readFileSync(join(root, 'metrics', 'auto-run-lock.json'), 'utf8'))
  assert.equal(written.pid, 111)
  assert.equal(written.port, 5173)
  const two = takeSchedulerLock({ root, port: 5198, pid: 222, isAlive: (p) => p === 111 })
  assert.equal(two.owned, false)
  assert.equal(two.holder.pid, 111)
  one.release()
  assert.equal(takeSchedulerLock({ root, port: 5198, pid: 222, isAlive: () => false }).owned, true, '前一个释放后应能接手')
})

test('额外任务本轮现取即认，无需重启定时', async () => {
  const root = join(tmpdir(), `mh-auto-${Date.now()}-extra`)
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config', 'auto-run.json'), JSON.stringify({ jobs: [] }))
  const ran = []
  let extra = []
  const api = startAutoRun({
    root,
    port: 1,
    logger: { info: () => {} },
    run: async (job) => {
      ran.push(job.task)
      return { ok: true, exitCode: 0 }
    },
    extraJobs: () => extra,
  })
  try {
    await api.ready
    assert.deepEqual(ran, [], '没有额外任务时不应跑')
    extra = [{ name: 'delegate:a@08:40', task: 'delegate:a', at: '00:00', jitterMin: 0, graceMin: 120 }]
    await api.tick()
    assert.deepEqual(ran, ['delegate:a'], '本轮新取到的额外任务当轮应执行')
  } finally {
    api.stop()
  }
})

test('额外任务表读失败不影响配置里的定时', async () => {
  const root = join(tmpdir(), `mh-auto-${Date.now()}-throw`)
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config', 'auto-run.json'), JSON.stringify({ jobs: [{ name: '老定时', task: 'viral', at: '00:00', jitterMin: 0 }] }))
  const ran = []
  let asked = 0
  const api = startAutoRun({
    root,
    port: 1,
    logger: { info: () => {} },
    run: async (job) => {
      ran.push(job.task)
      return { ok: true, exitCode: 0 }
    },
    extraJobs: () => {
      asked++
      throw new Error('配置读崩')
    },
  })
  try {
    await api.ready
    await api.tick()
    assert.ok(asked > 0, '每轮都应尝试取一次额外任务')
    assert.deepEqual(ran, ['viral'], '额外任务表读失败时，配置里的项照常跑')
  } finally {
    api.stop()
  }
})

test('不带冒号的单行错误原因直接保留；信号强杀记录 signal 而非退出码未知', async () => {
  assert.equal(failNoteOf({ error: '这一段没通过' }), '这一段没通过')
  assert.equal(failNoteOf({ exitCode: null, signal: 'SIGKILL', tail: '' }), '运行超时或被系统终止')

  const root = join(tmpdir(), `mh-auto-${Date.now()}-signal`)
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(
    join(root, 'config', 'auto-run.json'),
    JSON.stringify({
      cooldownMin: 0,
      jobs: [
        { ...JOB, name: '委托失败', task: 'delegate:a', at: '00:00', jitterMin: 1 },
        { ...JOB, name: '超时强杀', task: 'viral', at: '00:01', jitterMin: 1 },
      ],
    }),
  )
  const api = startAutoRun({
    root,
    port: 1,
    logger: { info: () => {} },
    run: async (j) =>
      j.name === '委托失败'
        ? { ok: false, error: '这一段没通过' }
        : { ok: false, exitCode: null, signal: 'SIGKILL', tail: '' },
  })
  try {
    await api.ready
    const day = dayKey(Date.now())
    const st = JSON.parse(readFileSync(join(root, 'metrics', 'auto-run.json'), 'utf8'))
    assert.equal(st['委托失败'][day].note, '这一段没通过')
    assert.equal(st['委托失败'][day].detail, '这一段没通过')
    assert.equal(st['超时强杀'][day].note, '运行超时或被系统终止')
    assert.equal(st['超时强杀'][day].signal, 'SIGKILL')
  } finally {
    api.stop()
  }
})

test('启动定时时会带上额外任务', async () => {
  const root = join(tmpdir(), `mh-auto-${Date.now()}-sched`)
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config', 'auto-run.json'), JSON.stringify({ jobs: [] }))
  const ran = []
  const api = startScheduled({
    root,
    port: 1,
    logger: { info: () => {} },
    run: async (job) => {
      ran.push(job.task)
      return { ok: true, exitCode: 0 }
    },
    extraJobs: () => [{ name: 'delegate:b@09:00', task: 'delegate:b', at: '00:00', jitterMin: 0, graceMin: 120 }],
  })
  try {
    await api.ready
    assert.deepEqual(ran, ['delegate:b'])
  } finally {
    api.stop()
  }
})

test('持锁进程退出后，待命进程周期重试并接管，补跑当天漏掉的任务', async () => {
  const root = join(tmpdir(), `mh-sched-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(join(root, 'config'), { recursive: true })
  mkdirSync(join(root, 'metrics'), { recursive: true })
  writeFileSync(join(root, 'config', 'auto-run.json'), JSON.stringify({ jobs: [{ ...JOB, at: '00:00', jitterMin: 1 }] }))
  
  writeFileSync(join(root, 'metrics', 'auto-run-lock.json'), JSON.stringify({ pid: 424242, port: 5999, beatAt: Date.now() }, null, 1))
  let holderAlive = true
  const isAlive = (p) => (p === 424242 ? holderAlive : true)
  const ran = []
  const api = startScheduled({
    root,
    port: 1,
    pid: 5150,
    isAlive,
    retryMs: 10,
    logger: { info: () => {} },
    run: async (job) => {
      ran.push(job.name)
      return { ok: true, exitCode: 0 }
    },
  })
  try {
    assert.equal(api.running, false, '持锁进程活着时本进程只待命')
    assert.deepEqual(ran, [], '待命时不跑任务')
    holderAlive = false 
    for (let i = 0; i < 50 && !api.running; i++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(api.running, true, '重试应在持锁进程退出后接管')
    await api.ready
    assert.deepEqual(ran, [JOB.name], '接管后应补跑当天到点未执行的任务')
    const day = dayKey(Date.now())
    const st = JSON.parse(readFileSync(join(root, 'metrics', 'auto-run.json'), 'utf8'))
    assert.equal(st[JOB.name][day].outcome, 'ok')
    const lock = JSON.parse(readFileSync(join(root, 'metrics', 'auto-run-lock.json'), 'utf8'))
    assert.equal(lock.pid, 5150, '占用标记应写成本进程号')
  } finally {
    api.stop()
  }
})

test('两个服务并存只有持锁方跑定时，持锁方退出后另一个接管且不重复执行', async () => {
  const root = join(tmpdir(), `mh-sched-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config', 'auto-run.json'), JSON.stringify({ jobs: [{ ...JOB, at: '00:00', jitterMin: 1 }] }))
  const ranA = []
  const ranB = []
  const logger = { info: () => {} }
  const runA = async (job) => { ranA.push(job.name); return { ok: true, exitCode: 0 } }
  const runB = async (job) => { ranB.push(job.name); return { ok: true, exitCode: 0 } }
  const a = startScheduled({ root, port: 1, pid: 1111, isAlive: () => true, retryMs: 0, logger, run: runA })
  const b = startScheduled({ root, port: 2, pid: 2222, isAlive: (p) => p === 1111, retryMs: 0, logger, run: runB })
  try {
    await a.ready
    assert.deepEqual(ranA, [JOB.name], '持锁方应跑当日任务')
    assert.equal(b.running, false, '另一服务应待命')
    assert.equal(b.attempt(), false, '对方进程活着时重试也抢不到')
    assert.deepEqual(ranB, [], '待命方不应执行任务')
    a.stop()
    assert.equal(b.attempt(), true, '持锁方退出后待命方应能接管')
    assert.equal(b.running, true)
    await b.ready
    assert.deepEqual(ranB, [], '任务今天已有终态，接管不重复执行')
    const lock = JSON.parse(readFileSync(join(root, 'metrics', 'auto-run-lock.json'), 'utf8'))
    assert.equal(lock.pid, 2222)
  } finally {
    a.stop()
    b.stop()
  }
})
