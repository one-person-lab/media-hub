import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { withWorkspace } from '../user-workspace.mjs'
import { createArticleStatusRoute } from './article-status-route.mjs'

test('支持免填链接标记已发布、带链接标记已发布，以及跳过与恢复单平台版本', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'loop-article-status-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const account = '公众号'
  const rel = `content/Projects/发布排期/${account}/已排期/2026-12/作品.md`
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  mkdirSync(join(root, 'config'))
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([{ id: account, key: 'mp', platform: '公众号' }]))
  writeFileSync(join(root, rel), '# 作品\n\n## 创作信息\n\n- 品牌：无\n')
  let refreshes = 0
  const route = createArticleStatusRoute({
    readBody: async (req) => JSON.stringify(req.body),
    json: (res, status, body) => ({ status, body }),
    refresh: () => { refreshes++ },
  })
  const submit = (body) => withWorkspace({ isolated: true, workspaceRoot: root },
    () => route({ method: 'POST', body: { account, rel, ...body } }, {}))

  assert.equal((await submit({ action: 'unknown' })).status, 400)
  assert.equal((await submit({ account: '视频号', action: 'skip' })).body.code, 'articleUnavailable')
  assert.equal((await submit({ rel: rel.replace('2026-12', '../2026-12'), action: 'skip' })).body.code, 'articleUnavailable')
  assert.equal(refreshes, 0)

  // 跳过此平台
  assert.equal((await submit({ action: 'skip' })).status, 200)
  assert.equal(refreshes, 1)
  assert.match(readFileSync(join(root, rel), 'utf8'), /- 作废：是/)

  // 恢复此平台
  assert.equal((await submit({ action: 'unskip' })).status, 200)
  assert.equal(refreshes, 2)
  assert.doesNotMatch(readFileSync(join(root, rel), 'utf8'), /- 作废：/)

  // 跳过后再直接标记已发布（免填链接）应同时清除作废并写入就地已发
  assert.equal((await submit({ action: 'skip' })).status, 200)
  assert.equal((await submit({ action: 'publish' })).status, 200)
  const afterMark = readFileSync(join(root, rel), 'utf8')
  assert.doesNotMatch(afterMark, /- 作废：/)
  assert.match(afterMark, /- 就地已发-公众号：\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)

  // 带非法链接报错
  assert.equal((await submit({ action: 'publish', url: 'https://example.com/bad' })).body.code, 'invalidLink')

  // 带合法链接同时写入发布链接
  const url = 'https://mp.weixin.qq.com/s/real-work'
  assert.equal((await submit({ action: 'publish', url })).status, 200)
  assert.ok(readFileSync(join(root, rel), 'utf8').includes(`- 发布链接-公众号：${url}\n`))
})
