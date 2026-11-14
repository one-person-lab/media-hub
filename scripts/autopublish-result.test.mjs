import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'

/* 2026-11-13 实测：推草稿收工时 child 的 close 回调里 const done 把 Promise 的 resolve 遮蔽，
 * done({...}) 炸成 TypeError，未捕获异常把整个 dev server 带崩。
 * 这里用假 ego-browser 走一遍 /__autopublish 真实链路：收工回调必须把结果 resolve 回去。 */

const PAYLOAD_FILE = '/tmp/media-hub-publish.json'

test('存草稿收工：close 回调要把结果 resolve 回去，不能抛未捕获异常', async () => {
  const root = mkdtempSync(join(tmpdir(), 'media-hub-push-'))
  const rel = 'content/Projects/发布排期/小红书/已排期/2026-11/2026-11-13-测试.md'
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
    { id: '小红书', platform: '小红书', key: 'xhs-test', script: 'scripts/publish-xhs.mjs' },
  ]))
  mkdirSync(join(root, 'scripts'), { recursive: true })
  writeFileSync(join(root, 'scripts/publish-xhs.mjs'), '// 内容会被灌进假 ego，不会被执行\n')
  writeFileSync(join(root, 'scripts/build-data.mjs'), 'process.exit(0)\n')
  mkdirSync(join(root, 'content/Projects/发布排期/小红书/已排期/2026-11'), { recursive: true })
  writeFileSync(join(root, rel), '# 测试标题\n\n## 备忘录正文\n正文一行\n\n## 话题标签\n#测试\n')
  const ego = join(root, 'fake-ego.sh')
  writeFileSync(ego, '#!/bin/sh\ncat > /dev/null\nprintf \'%s\\n\' \'{"ok":true,"savedToDraft":true,"draftCount":{"before":0,"after":1}}\'\n')
  chmodSync(ego, 0o755)

  // payload 文件是共享单例：测试写它之前先收好原件，跑完还原
  const payloadBackup = existsSync(PAYLOAD_FILE) ? readFileSync(PAYLOAD_FILE, 'utf8') : null

  const prevRoot = process.env.MEDIA_HUB_ROOT
  const prevEgo = process.env.EGO_BIN
  process.env.MEDIA_HUB_ROOT = root
  process.env.EGO_BIN = ego
  let srv
  try {
    const { createApiHandler } = await import('./server-core.mjs')
    const api = createApiHandler({ logger: { info: () => {} }, getDelegate: () => null })
    srv = createServer((req, res) => api.handle(req, res, () => { res.statusCode = 404; res.end() }))
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const resp = await fetch(`http://127.0.0.1:${srv.address().port}/__autopublish`, {
      method: 'POST',
      body: JSON.stringify({ rel, platform: '小红书' }),
      signal: AbortSignal.timeout(20_000),
    })
    const body = await resp.json()
    assert.equal(resp.status, 200)
    assert.equal(body.ok, true, `推送应收工成功，实际：${JSON.stringify(body).slice(0, 300)}`)
    assert.equal(body.savedToDraft, true)
  } finally {
    srv?.closeAllConnections()
    await new Promise((r) => (srv ? srv.close(r) : r()))
    if (prevRoot === undefined) delete process.env.MEDIA_HUB_ROOT
    else process.env.MEDIA_HUB_ROOT = prevRoot
    if (prevEgo === undefined) delete process.env.EGO_BIN
    else process.env.EGO_BIN = prevEgo
    if (payloadBackup !== null) writeFileSync(PAYLOAD_FILE, payloadBackup)
    // 收工回调挂的防抖重建 1200ms 后才起，cwd 就是这份临时目录——等它跑完再删，不然 spawn ENOENT
    await new Promise((r) => setTimeout(r, 1600))
    rmSync(root, { recursive: true, force: true })
  }
})