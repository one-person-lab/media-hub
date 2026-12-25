import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { confirmedDraft, createPushRoutes, pushDoneOf, recordPushEvidence } from './push-route.mjs'
import { draftVideoOf, markDraftPushed, prepareXhsPublish, scheduleNote } from '../collect-note-core.mjs'
import { ENV_STAGGER_MS } from '../env/policy.mjs'

test('存草稿成功态统一为已存草稿或已填入编辑页', () => {
  assert.deepEqual(pushDoneOf({ savedToDraft: true }), { text: '已存草稿', detail: '' })
  assert.deepEqual(pushDoneOf({ filled: true }), { text: '已填入编辑页', detail: '请切到平台标签页核对并保存' })
  assert.deepEqual(
    pushDoneOf({ savedToDraft: true, draftCount: { before: 2, after: 3 } }),
    { text: '已存草稿', detail: '草稿箱 2 → 3' },
  )
  assert.deepEqual(confirmedDraft({ ok: true, filled: true }, false), { ok: true, savedToDraft: false, filled: true })
  const videoRes = confirmedDraft({ ok: true, filled: true }, true)
  assert.equal(videoRes.ok, false)
  assert.equal(videoRes.code, 'video_draft_unconfirmed')
})

test('登录证据：成功记 ok，账号类失败记 out', () => {
  const root = mkdtempSync(join(tmpdir(), 'push-ev-'))
  try {
    mkdirSync(join(root, 'metrics'), { recursive: true })
    recordPushEvidence(root, '小红书', {
      state: 'done', evidence: '草稿箱 1 → 2', code: '', error: '', action: '',
    })
    let doc = JSON.parse(readFileSync(join(root, 'metrics/login-state.json'), 'utf8'))
    assert.equal(doc.platforms['小红书'].state, 'ok')

    recordPushEvidence(root, '抖音', {
      state: 'fail', code: 'login_expired', error: '登录过期', action: '去扫码',
    })
    doc = JSON.parse(readFileSync(join(root, 'metrics/login-state.json'), 'utf8'))
    assert.equal(doc.platforms['抖音'].state, 'out')
    assert.equal(doc.platforms['抖音'].code, 'login_expired')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('视频草稿在排期和启动上传之前被识别', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'push-video-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const rel = 'content/Projects/发布排期/抖音/待发布/示例.md'
  for (const dir of ['config', 'content/Projects/作品', 'content/Projects/发布排期/抖音/待发布', 'public/videos']) {
    mkdirSync(join(root, dir), { recursive: true })
  }
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([{ id: '抖音', platform: '抖音', key: 'douyin' }]))
  writeFileSync(join(root, 'content/Projects/作品/示例.md'), '# 示例\n\n- 内容形式：视频\n')
  writeFileSync(join(root, rel), '# 示例\n\n## 抖音文案\n\n测试描述\n')
  assert.equal(draftVideoOf(rel, root).videoAbs, '')

  writeFileSync(join(root, rel), '# 示例\n\n视频素材：public/videos/示例.mp4\n')
  writeFileSync(join(root, 'public/videos/示例.mp4'), '')
  assert.throws(() => prepareXhsPublish(rel, root, '抖音'), /请使用视频草稿入口/)
  const route = createPushRoutes({
    root, logger: { info() {} }, refresh() {}, json: (res, status, body) => Object.assign(res, { status, body }),
    readBody: (req) => JSON.stringify(req.body), errText: (error) => error.message,
    workspaceRoot: () => root, score: async () => [],
    scheduleNote: () => assert.fail('视频不能进入图文草稿的排期步骤'),
    prepareXhsPublish: () => assert.fail('视频不能交给图文上传脚本'),
  })
  const job = {}
  await route.pushApi({ method: 'POST', body: { items: [{ rel, platform: '抖音' }], date: '2026-11-28' } }, job)
  assert.equal(job.body.job.running, false)
  assert.equal(job.body.job.steps[0].code, 'video_draft_manual')
  assert.equal(job.body.job.steps[0].file, '')
  assert.equal(job.body.job.steps[0].action, '打开平台后台，选择上传视频')

  const single = {}
  await route.autopublish({ method: 'POST', body: { rel, platform: '抖音' } }, single)
  assert.equal(single.status, 400)
  assert.equal(single.body.code, 'video_draft_manual')

  rmSync(join(root, 'content/Projects/作品/示例.md'))
  assert.equal(draftVideoOf(rel, root).videoAbs, join(root, 'public/videos/示例.mp4'))
  writeFileSync(join(root, rel), '# 示例\n\n## 抖音文案\n\n测试描述\n')
  assert.equal(draftVideoOf(rel, root), null)
})

test('envPublishScript 已退役，所有平台统一经 ego(lite) 账号专属 Profile 脚本存草稿', async () => {
  const { envPublishScript, accountScript } = await import('./push-route.mjs')
  const { fileURLToPath } = await import('node:url')
  const { dirname, resolve } = await import('node:path')
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  assert.equal(envPublishScript(root, '公众号-今晚整花活'), '')
  assert.equal(envPublishScript(root, '公众号'), '')
  assert.equal(envPublishScript(root, '抖音'), '')
  assert.equal(envPublishScript(root, '小红书'), '')
  assert.equal(envPublishScript(root, '不存在的账号'), '')
  assert.equal(accountScript(root, '公众号-今晚整花活'), join(root, 'scripts/publish-mp.mjs'))
  assert.equal(accountScript(root, '公众号'), join(root, 'scripts/publish-mp.mjs'))
  assert.equal(accountScript(root, '抖音'), join(root, 'scripts/publish-douyin.mjs'))
  assert.equal(accountScript(root, '小红书'), join(root, 'scripts/publish-xhs.mjs'))
})

test('同平台账号共用一份视频稿，只排期一次并分别记录保存结果', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'push-shared-video-'))
  const source = 'content/Projects/发布排期/抖音/待发布/示例.md'
  const keys = ['draft-test-a', 'draft-test-b'].map((key) => `${key}-${process.pid}`)
  const previousStagger = { ...ENV_STAGGER_MS }
  Object.assign(ENV_STAGGER_MS, { min: 0, max: 0 })
  t.after(() => {
    Object.assign(ENV_STAGGER_MS, previousStagger)
    rmSync(root, { recursive: true, force: true })
  })
  for (const dir of ['config', 'metrics', 'scripts/publish', 'content/Projects/发布排期/抖音/待发布', 'public/videos']) {
    mkdirSync(join(root, dir), { recursive: true })
  }
  const accounts = [
    { id: '抖音', platform: '抖音', key: keys[0], platformUid: 'dy-1', script: 'video.mjs' },
    { id: '抖音-二号', platform: '抖音', key: keys[1], platformUid: 'dy-2', script: 'video.mjs' },
    { id: '快手', platform: '快手', key: 'draft-test-ks', script: 'video.mjs' },
  ]
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify(accounts))
  writeFileSync(join(root, 'metrics/ego-profiles.json'), JSON.stringify(Object.fromEntries(
    keys.map((key, id) => [key, { profileId: 'fake-' + id }]),
  )))
  writeFileSync(join(root, 'config/platforms.json'), JSON.stringify({
    platforms: [{ platform: '抖音', videoDraftScript: 'scripts/publish/video-draft.mjs' }],
  }))
  writeFileSync(join(root, source), '# 示例\n\n视频素材：public/videos/示例.mp4\n\n## 抖音文案\n\n测试描述\n')
  writeFileSync(join(root, 'public/videos/示例.mp4'), '')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'commonjs' }))
  writeFileSync(join(root, 'nodejs'), "eval(require('node:fs').readFileSync(0, 'utf8'))")
  writeFileSync(join(root, 'scripts/publish/video-draft.mjs'), `
    const payload = JSON.parse(require('node:fs').readFileSync(process.env.MEDIA_HUB_PUBLISH_JSON, 'utf8'));
    const expected = ${JSON.stringify(Object.fromEntries(accounts.map((a) => [a.id, a.key])))};
    const needsReplacement = payload.account === '抖音-二号';
    if (needsReplacement && process.env.MEDIA_HUB_REPLACE_VIDEO_DRAFT !== '1') {
      console.log(JSON.stringify({ok:false,error:'抖音已有未发布的视频草稿'}));
    } else console.log(JSON.stringify({
      ok: payload.accountKey === expected[payload.account] && payload.videoAbs.endsWith('/示例.mp4')
        && payload.title === '示例' && payload.lines.includes('测试描述'),
      savedToDraft: true,
    }));
  `)
  let schedules = 0
  let finish
  async function run(body) {
    const completed = new Promise((resolve) => { finish = resolve })
    const timeout = setTimeout(() => finish(), 5000)
    try {
      const response = {}
      await route.pushApi({ method: 'POST', body }, response)
      assert.equal(response.status, 200)
      await completed
      await route.pushApi({ method: 'GET' }, response)
      return response.body.job.steps
    } finally {
      clearTimeout(timeout)
    }
  }
  const route = createPushRoutes({
    root, egoBin: process.execPath, logger: { info: (line) => {
      if (line.startsWith('[push] 队列结束')) finish()
    } },
    refresh() {}, json: (res, status, body) => Object.assign(res, { status, body }),
    readBody: (req) => JSON.stringify(req.body), errText: (error) => error.message,
    workspaceRoot: () => root, score: async () => [],
    markDraftPushed: (rel, id) => markDraftPushed(rel, id, root),
    scheduleNote: (rel, date) => {
      schedules++
      return scheduleNote(rel, date, root)
    },
  })
  const [first, second, other] = await run({
    items: accounts.map(({ id }) => ({ rel: source, platform: id })), date: '2026-11-28',
  })
  assert.deepEqual([first.state, second.state, other.state], ['done', 'fail', 'fail'])
  assert.equal(second.code, 'video_draft_exists')
  assert.equal(other.code, 'draft_account_mismatch')
  assert.match(other.error, /稿件与目标账号不符/)
  assert.equal(first.file, second.file)
  const savedPath = join(root, 'content', first.file)
  assert.doesNotMatch(readFileSync(savedPath, 'utf8'), /草稿已推-抖音-二号：/)
  const [replacement] = await run({
    items: [{ rel: `content/${second.file}`, platform: second.platform, replaceExistingDraft: true }],
  })
  assert.equal(replacement.state, 'done')
  assert.equal(schedules, 1)
  const draft = readFileSync(savedPath, 'utf8')
  assert.match(draft, /草稿已推-抖音：/)
  assert.match(draft, /草稿已推-抖音-二号：/)
})
