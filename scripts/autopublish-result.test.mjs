import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'




test('存草稿结束：close 回调要把结果 resolve 回去，不能抛未捕获异常', async () => {
  const root = mkdtempSync(join(tmpdir(), 'media-hub-push-'))
  const rel = 'content/Projects/发布排期/小红书/已排期/2026-11/2026-11-13-测试.md'
  const videoRel = 'content/Projects/发布排期/抖音/待发布/视频.md'
  const videoPath = 'public/videos/test-video.mp4'
  const coverPath = 'public/videos/films/test-video/01.png'
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
    { id: '小红书', platform: '小红书', key: 'xhs-test', platformUid: 'xhs-uid', script: 'scripts/publish-xhs.mjs' },
    { id: '抖音', platform: '抖音', key: 'douyin-test', platformUid: 'dy-uid', script: 'scripts/publish-xhs.mjs' },
  ]))
  writeFileSync(join(root, 'config/platforms.json'), JSON.stringify({ platforms: [{ platform: '抖音', videoDraftScript: 'scripts/publish/video-draft.mjs' }] }))
  mkdirSync(join(root, 'scripts/publish'), { recursive: true })
  mkdirSync(join(root, 'metrics'), { recursive: true })
  writeFileSync(join(root, 'metrics/ego-profiles.json'), JSON.stringify({
    'xhs-test': { profileId: 'xhs-session' }, 'douyin-test': { profileId: 'dy-session' },
  }))
  writeFileSync(join(root, 'scripts/publish-xhs.mjs'), '// 内容会被灌进假 ego，不会被执行\n')
  writeFileSync(join(root, 'scripts/publish/video-draft.mjs'), '// TEST_VIDEO_DRAFT\n')
  writeFileSync(join(root, 'scripts/build-data.mjs'), 'process.exit(0)\n')
  mkdirSync(join(root, 'content/Projects/发布排期/小红书/已排期/2026-11'), { recursive: true })
  writeFileSync(join(root, rel), '# 测试标题\n\n## 备忘录正文\n正文一行\n\n## 话题标签\n#测试\n')
  for (const dir of ['content/Projects/发布排期/抖音/待发布', 'public/videos/films/test-video']) mkdirSync(join(root, dir), { recursive: true })
  const videoDraft = '# 视频\n\n## 抖音文案\n字幕摘要\n\n## 话题标签\n#测试\n\n## 素材\n视频素材：' + videoPath + '\n'
  writeFileSync(join(root, videoRel), videoDraft)
  writeFileSync(join(root, videoPath), 'test video')
  writeFileSync(join(root, coverPath), 'test cover')
  const ego = join(root, 'fake-ego.cjs')
  writeFileSync(ego, `#!/usr/bin/env node
const fs = require('node:fs')
const source = fs.readFileSync(0, 'utf8')
const init = source.split('\\n')[0]
eval(init)
const file = process.env.MEDIA_HUB_PUBLISH_JSON
fs.writeFileSync('params.json', JSON.stringify({
  file, mode: fs.statSync(file).mode & 0o777, directoryMode: fs.statSync(require('node:path').dirname(file)).mode & 0o777,
  payload: JSON.parse(fs.readFileSync(file, 'utf8')),
}))
if (source.includes('TEST_VIDEO_DRAFT')) {
  console.log(JSON.stringify(fs.existsSync('confirm-video') ? { ok: true, savedToDraft: true } : { ok: true, filled: true }))
} else {
  console.log(JSON.stringify({ ok: true, savedToDraft: true, draftCount: { before: 0, after: 1 } }))
}
`)
  chmodSync(ego, 0o755)

  const prevRoot = process.env.MEDIA_HUB_ROOT
  const prevEgo = process.env.EGO_BIN
  const prevStore = process.env.MEDIA_HUB_STORE_DIR
  const prevSecret = process.env.WORKBENCH_SESSION_SECRET
  process.env.MEDIA_HUB_ROOT = root
  process.env.EGO_BIN = ego
  
  process.env.MEDIA_HUB_STORE_DIR = mkdtempSync(join(tmpdir(), 'media-hub-push-store-'))
  process.env.WORKBENCH_SESSION_SECRET = 'media-hub-push-secret'
  let srv
  try {
    const { createApiHandler } = await import('./server-core.mjs')
    const { SESSION_COOKIE, signSession, sessionSecret, findOrCreateByEmail } = await import('./auth-core.mjs')
    const { ensureUserWorkspace } = await import('./user-workspace.mjs')
    const owner = await findOrCreateByEmail('push-test@example.test')
    const ws = ensureUserWorkspace(owner.id)
    writeFileSync(join(ws, 'config/accounts.json'), readFileSync(join(root, 'config/accounts.json')))
    writeFileSync(join(ws, 'metrics/ego-profiles.json'), readFileSync(join(root, 'metrics/ego-profiles.json')))
    mkdirSync(join(ws, 'content/Projects/发布排期/小红书/已排期/2026-11'), { recursive: true })
    writeFileSync(join(ws, rel), readFileSync(join(root, rel)))
    for (const dir of ['content/Projects/发布排期/抖音/待发布', 'public/videos/films/test-video']) mkdirSync(join(ws, dir), { recursive: true })
    writeFileSync(join(ws, videoRel), readFileSync(join(root, videoRel)))
    writeFileSync(join(ws, videoPath), 'test video')
    writeFileSync(join(ws, coverPath), 'test cover')
    const api = createApiHandler({ logger: { info: () => {} }, getDelegate: () => null })
    srv = createServer((req, res) => api.handle(req, res, () => { res.statusCode = 404; res.end() }))
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const resp = await fetch(`http://127.0.0.1:${srv.address().port}/__autopublish`, {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE}=${signSession(sessionSecret(), owner.id)}` },
      body: JSON.stringify({ rel, platform: '小红书' }),
      signal: AbortSignal.timeout(20_000),
    })
    const body = await resp.json()
    assert.equal(resp.status, 200)
    assert.equal(body.ok, true, `推送应成功结束，实际：${JSON.stringify(body).slice(0, 300)}`)
    assert.equal(body.savedToDraft, true)

    const saveVideo = () => fetch(`http://127.0.0.1:${srv.address().port}/__autopublish`, {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE}=${signSession(sessionSecret(), owner.id)}` },
      body: JSON.stringify({ rel: videoRel, platform: '抖音' }),
      signal: AbortSignal.timeout(20_000),
    }).then(r => r.json())
    const unconfirmed = await saveVideo()
    assert.equal(unconfirmed.ok, false)
    assert.equal(unconfirmed.code, 'video_draft_unconfirmed')
    assert.doesNotMatch(readFileSync(join(ws, videoRel), 'utf8'), /草稿已推-抖音/)
    const params = JSON.parse(readFileSync(join(root, 'params.json'), 'utf8'))
    assert.equal(params.mode, 0o600)
    assert.equal(params.directoryMode, 0o700)
    assert.equal(existsSync(params.file), false)
    const uploaded = params.payload
    assert.equal(uploaded.videoAbs, join(ws, videoPath))
    assert.equal(uploaded.coverAbs, join(ws, coverPath))
    assert.deepEqual(uploaded.lines, ['字幕摘要'])
    assert.deepEqual(uploaded.tags, ['#测试'])
    assert.deepEqual(uploaded.imagesAbs, [])
    assert.equal(uploaded.music, undefined)

    writeFileSync(join(root, 'confirm-video'), '')
    const confirmed = await saveVideo()
    assert.equal(confirmed.savedToDraft, true)
    assert.match(readFileSync(join(ws, videoRel), 'utf8'), /草稿已推-抖音/)
  } finally {
    srv?.closeAllConnections()
    await new Promise((r) => (srv ? srv.close(r) : r()))
    if (prevRoot === undefined) delete process.env.MEDIA_HUB_ROOT
    else process.env.MEDIA_HUB_ROOT = prevRoot
    if (prevEgo === undefined) delete process.env.EGO_BIN
    else process.env.EGO_BIN = prevEgo
    if (prevStore === undefined) delete process.env.MEDIA_HUB_STORE_DIR
    else process.env.MEDIA_HUB_STORE_DIR = prevStore
    if (prevSecret === undefined) delete process.env.WORKBENCH_SESSION_SECRET
    else process.env.WORKBENCH_SESSION_SECRET = prevSecret
    
    await new Promise((r) => setTimeout(r, 1600))
    rmSync(root, { recursive: true, force: true })
  }
})
