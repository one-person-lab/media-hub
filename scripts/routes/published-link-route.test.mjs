import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { withWorkspace } from '../user-workspace.mjs'
import { createPublishedLinkRoute } from './published-link-route.mjs'

test('只给对应账号的在编作品关联合法平台链接', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'loop-published-link-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const account = '公众号·主号'
  const rel = `content/Projects/发布排期/${account}/已排期/2026-12/作品.md`
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  mkdirSync(join(root, 'config'))
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([{ id: account, key: 'mp', platform: '公众号' }]))
  writeFileSync(join(root, rel), '# 作品\n\n## 发布后数据\n\n- 点赞：3\n')
  let refreshes = 0
  const route = createPublishedLinkRoute({
    readBody: async (req) => JSON.stringify(req.body),
    json: (res, status, body) => ({ status, body }),
    refresh: () => { refreshes++ },
  })
  const submit = (body) => withWorkspace({ isolated: true, workspaceRoot: root },
    () => route({ method: 'POST', body: { account, rel, ...body } }, {}))
  const url = 'https://mp.weixin.qq.com/s/real-work'
  assert.equal((await submit({ account: '公众号·分号', url })).body.code, 'articleUnavailable')
  assert.equal((await submit({ url: 'https://mp.weixin.qq.com.example/s/real-work' })).body.code, 'invalidLink')
  assert.equal((await submit({ rel: rel.replace('2026-12', '../2026-12'), url })).body.code, 'articleUnavailable')
  assert.equal(refreshes, 0)
  assert.equal((await submit({ url })).status, 200)
  assert.equal(refreshes, 1)
  const saved = readFileSync(join(root, rel), 'utf8')
  assert.ok(saved.includes('- 点赞：3\n'))
  assert.ok(saved.includes(`- 发布链接-${account}：${url}\n`))
})
