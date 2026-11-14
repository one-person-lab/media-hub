/** 整页假刷新的两道闸（2026-11-13 确诊：排班心跳落在监听目录，每分钟白刷一次界面）：
 *  1. watchDataDirs 放行真实数据文件，挡住程序自己的记账文件（排班心跳、端口登记）；
 *  2. createGenDataRefresher 重建后比产物指纹，内容没变不广播；失败恢复那一趟必须广播（界面错误条要清）。 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'media-hub-refresh-'))
process.env.MEDIA_HUB_ROOT = root
for (const d of ['content', 'config', 'metrics', 'scripts', 'src/data']) mkdirSync(join(root, d), { recursive: true })

const { watchDataDirs, createGenDataRefresher } = await import('./server-core.mjs')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitFor(cond, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (cond()) return
    await sleep(100)
  }
  assert.ok(cond(), '等到超时也没见动静')
}

let stopWatching = () => {}
after(() => { stopWatching(); rmSync(root, { recursive: true, force: true }) })

test('watchDataDirs：心跳与端口登记不触发重建，真实数据文件照旧触发', async () => {
  let hits = 0
  stopWatching = watchDataDirs(() => { hits++ }, null)
  const w = (rel, text) => writeFileSync(join(root, rel), text)
  // 与 auto-run.mjs 的 beat() 同形：先写 .pid.tmp 再 rename。macOS 会连带报目录自身的
  // change（文件名就是目录名），只挡文件名挡不住它——监听要等武装完再写，等足事件投递
  await sleep(400)
  w('metrics/auto-run-lock.json.123.tmp', '{}')
  renameSync(join(root, 'metrics/auto-run-lock.json.123.tmp'), join(root, 'metrics/auto-run-lock.json'))
  w('metrics/server.json.123.tmp', '{}')
  renameSync(join(root, 'metrics/server.json.123.tmp'), join(root, 'metrics/server.json'))
  w('metrics/.hidden', 'x')
  await sleep(1500)
  assert.equal(hits, 0, '记账文件与 dotfile 不该触发重建（含目录自身的连带事件）')
  w('content/note.md', '# 标题')
  await waitFor(() => hits > 0)
  const before = hits
  w('metrics/login-state.json', '{}')
  await waitFor(() => hits > before)
  assert.ok(hits > before, '登录态是真数据，必须照旧触发')
})

/* 替身 build-data：按 control.txt 写产物（带每次必变的 generatedAt，与真产物同形），
 * FAIL 时退出码 1；每跑一趟记一笔，测试靠它确认真跑过了 */
const STUB = `import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
const root = process.cwd()
appendFileSync(join(root, 'builds.log'), 'run\\n')
const control = readFileSync(join(root, 'control.txt'), 'utf8').trim()
if (control === 'FAIL') process.exit(1)
mkdirSync(join(root, 'src/data'), { recursive: true })
writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({ generatedAt: new Date().toISOString(), payload: control }))
`
const builds = () => {
  try { return readFileSync(join(root, 'builds.log'), 'utf8').split('\n').filter(Boolean).length } catch { return 0 }
}

test('createGenDataRefresher：内容没变不广播，变了广播，失败恢复必须广播', async () => {
  writeFileSync(join(root, 'scripts/build-data.mjs'), STUB)
  writeFileSync(join(root, 'control.txt'), 'v1')
  writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({ generatedAt: '2026-01-01T00:00:00.000Z', payload: 'v1' }))
  let data = 0
  let errs = 0
  const schedule = createGenDataRefresher({ info: () => {} }, () => { data++ }, () => { errs++ })

  schedule()
  await waitFor(() => builds() >= 1)
  assert.equal(data, 0, '重建跑完但内容没变，不许广播')

  writeFileSync(join(root, 'control.txt'), 'v2')
  schedule()
  await waitFor(() => builds() >= 2 && data === 1)
  assert.equal(data, 1, '内容变了要广播一次')

  writeFileSync(join(root, 'control.txt'), 'FAIL')
  schedule()
  await waitFor(() => builds() >= 3 && errs === 1)
  assert.equal(errs, 1, '失败走 onError')

  writeFileSync(join(root, 'control.txt'), 'v2')
  schedule()
  await waitFor(() => builds() >= 4 && data === 2)
  assert.equal(data, 2, '失败恢复那趟即使内容同上一版也要广播，界面错误条才清得掉')

  schedule()
  await waitFor(() => builds() >= 5)
  assert.equal(data, 2, '只有 generatedAt 变、内容没变，不许广播')
})