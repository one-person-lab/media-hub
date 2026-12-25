
const fs = await import('node:fs')
const { pathToFileURL } = await import('node:url')
const root = process.env.MEDIA_HUB_ROOT || process.cwd()
const payloadPath = process.env.MEDIA_HUB_PUBLISH_JSON || '/tmp/media-hub-publish.json'
const payload = JSON.parse(fs.readFileSync(payloadPath, 'utf8'))
const { saveDouyinVideoDraft } = await import(pathToFileURL(root + '/scripts/publish/douyin-video-draft.mjs').href)
const { saveKuaishouVideoDraft } = await import(pathToFileURL(root + '/scripts/publish/kuaishou-video.mjs').href)

try {
  if (!payload.videoAbs || !fs.existsSync(payload.videoAbs)) throw new Error('作品缺少成片')
  const save = { 抖音: saveDouyinVideoDraft, 快手: saveKuaishouVideoDraft }[payload.platform]
  if (!save) throw new Error('暂不支持自动保存视频草稿')
  const result = payload.platform === '抖音'
    ? await save(payload, { replaceExistingDraft: process.env.MEDIA_HUB_REPLACE_VIDEO_DRAFT === '1' })
    : await save(payload, root)
  console.log(JSON.stringify(result))
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: error.message }))
  process.exitCode = 1
}
