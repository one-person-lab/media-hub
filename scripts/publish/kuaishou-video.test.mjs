import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmKuaishouDraft, confirmKuaishouVideo } from './kuaishou-video.mjs'

test('快手视频与发布预览不一致时不点击发布', async () => {
  const page = {
    evaluate: async () => false,
    click: async () => assert.fail('内容核对失败时不应点击发布'),
  }
  await assert.rejects(confirmKuaishouVideo(page, '作品描述', () => assert.fail('未提交')), /未能核对/)
})

test('快手视频只点击一次，平台回执缺失时不确认发布', async () => {
  let evaluated = 0
  let clicks = 0
  let submitted = false
  const page = {
    evaluate: async () => ++evaluated === 1,
    click: async (selector) => {
      assert.equal(selector, '[data-loop-publish-video]')
      assert.equal(submitted, true)
      clicks++
    },
    waitForFunction: async () => { throw new Error('未收到平台回执') },
  }
  assert.equal(await confirmKuaishouVideo(page, '作品描述', () => { submitted = true }), '')
  assert.equal(clicks, 1)
})

test('快手只在平台显示未发布视频后确认草稿', async () => {
  const clicks = []
  const page = {
    evaluate: async () => true,
    click: async selector => clicks.push(selector),
    waitForFunction: async () => false,
  }
  await assert.rejects(confirmKuaishouDraft(page, '作品描述'), /平台未确认视频草稿已保存/)
  page.waitForFunction = async () => true
  assert.deepEqual(await confirmKuaishouDraft(page, '作品描述'), { ok: true, savedToDraft: true })
  assert.deepEqual(clicks, ['[data-loop-save-video-draft]', '[data-loop-save-video-draft]'])
})

test('授权失效时不点击快手发布按钮', async () => {
  const page = {
    evaluate: async () => true,
    click: async () => assert.fail('授权失效时不应点击发布'),
  }
  await assert.rejects(confirmKuaishouVideo(page, '作品描述', () => {
    throw new Error('账号未授权此发布方式')
  }), /账号未授权此发布方式/)
})
