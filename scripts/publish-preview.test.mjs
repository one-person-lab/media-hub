import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildPublishPayload, buildPublishPreview } from './collect-note-core.mjs'


function scratch() {
  const root = mkdtempSync(join(tmpdir(), 'media-hub-preview-'))
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(
    join(root, 'config/accounts.json'),
    JSON.stringify([
      { id: '小红书', platform: '小红书', key: 'xiaohongshu' },
      { id: '抖音', platform: '抖音', key: 'douyin' },
      { id: '公众号', platform: '公众号', key: 'mp' },
      { id: '快手', platform: '快手', key: 'ks' },
      { id: '视频号', platform: '视频号', key: 'sph' },
    ]),
  )
  writeFileSync(
    join(root, 'config/publish-music.json'),
    JSON.stringify({ enabled: true, query: 'III', title: 'III (Find Yourself)', author: 'Athletics' }),
  )
  
  writeFileSync(
    join(root, 'config/products.json'),
    JSON.stringify({
      products: [{ name: '测试小程序', kind: '微信小程序', weapp: '#小程序://测试口令/abc' }],
    }),
  )
  mkdirSync(join(root, 'content/Projects/配图'), { recursive: true })
  writeFileSync(join(root, 'content/Projects/配图/preview-test.json'), JSON.stringify({ slug: 'preview-test' }))
  const cardDir = join(root, 'public/cards/preview-test')
  mkdirSync(cardDir, { recursive: true })
  writeFileSync(join(cardDir, '01.png'), 'png')
  writeFileSync(
    join(cardDir, 'manifest.json'),
    JSON.stringify({ slug: 'preview-test', images: [join(cardDir, '01.png'), join(cardDir, '02.png')] }),
  )
  const draft = (platform, name, body) => {
    const abs = join(root, `content/Projects/发布排期/${platform}/待发布/${name}.md`)
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, body)
    return `content/Projects/发布排期/${platform}/待发布/${name}.md`
  }
  return {
    root,
    xhs: draft(
      '小红书',
      '长标题稿',
      '# 这是一个明显超过二十字上限的预览测试标题\n\n配图数据：preview-test.json\n\n## 正文\n\n第一段正文。\n\n第二段正文。\n\n## 话题标签\n\n#预览 #异常态\n',
    ),
    douyin: draft(
      '抖音',
      '缺段稿',
      '# 缺短文案段的稿\n\n配图数据：preview-test.json\n\n## 正文\n\n首行当钩子。\n\n第二行不该出现在短文案里。\n\n## 话题标签\n\n#预览\n',
    ),
    mp: draft(
      '公众号',
      '贴图稿',
      '# 公众号贴图稿\n\n配图数据：preview-test.json\n\n## 正文\n\n长正文母本，不发布。\n\n## 贴图描述\n\n贴图第一段。\n\n贴图第二段。\n\n## 话题标签\n\n#预览\n',
    ),
    ks: draft(
      '快手',
      '短稿',
      '# 快手标题根本不进草稿\n\n## 正文\n\n正文不发布。\n\n## 话题标签\n\n#预览\n\n## 快手文案\n\n发出去的就是这一段。\n\n配图数据：preview-test.json\n',
    ),
    ksMany: draft(
      '快手',
      '多话题稿',
      '# 快手六个话题\n\n配图数据：preview-test.json\n\n## 正文\n\n正文不发布。\n\n## 快手文案\n\n发出去的就是这一段。\n\n## 话题标签\n\n#一 #二 #三 #四 #五 #六\n',
    ),
    sph: draft(
      '视频号',
      '图文稿',
      '# 视频号图文稿\n\n配图数据：preview-test.json\n\n## 正文\n\n长正文母本，不发布。\n\n## 视频号文案\n\n发出去的就是这一段。\n\n## 话题标签\n\n#一 #二 #三 #四 #五 #六\n',
    ),
  }
}

test('预览与真推同源：标题按脚本规则截断，正文/话题/图逐字对齐 payload', () => {
  const { root, xhs } = scratch()
  try {
    const { payload } = buildPublishPayload(xhs, root, '小红书')
    const p = buildPublishPreview(xhs, root, '小红书')
    assert.equal(p.titleChars, [...payload.title].length)
    assert.equal(p.title, [...payload.title].slice(0, 20).join(''))
    assert.equal(p.titleLimit, 20)
    assert.equal(p.body, payload.lines.join('\n'))
    assert.deepEqual(p.tags, payload.tags)
    
    assert.deepEqual(p.images, [
      { url: '/cards/preview-test/01.png', exists: true },
      { url: '/cards/preview-test/02.png', exists: false },
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('各家形态差异照实画：快手无标题框、公众号不推话题、公众号与小红书都不配乐', () => {
  const { root, ks, mp, xhs } = scratch()
  try {
    const k = buildPublishPreview(ks, root, '快手')
    assert.equal(k.titlePushed, false)
    assert.equal(k.title, '快手标题根本不进草稿')
    assert.equal(k.body, '发出去的就是这一段。')
    assert.equal(k.images.length, 2)
    assert.deepEqual(buildPublishPayload(ks, root, '快手').payload.lines, ['发出去的就是这一段。'])
    assert.equal(k.music.title, 'III (Find Yourself)')

    const m = buildPublishPreview(mp, root, '公众号')
    assert.equal(m.tagsPushed, false)
    assert.deepEqual(m.tags, ['#预览'])
    assert.equal(m.body, '贴图第一段。\n\n贴图第二段。')
    assert.equal(m.music, null)

    assert.equal(buildPublishPreview(xhs, root, '小红书').music, null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('快手话题只收前 4 个：第 5 个起平台不吃，预览与告警一起说清楚', () => {
  const { root, ksMany } = scratch()
  try {
    const { payload, warnings } = buildPublishPayload(ksMany, root, '快手')
    assert.deepEqual(payload.tags, ['#一', '#二', '#三', '#四'])
    assert.deepEqual(warnings, ['快手话题上限 4 个，只带前 4 个（多出的 2 个不进草稿）'])
    const p = buildPublishPreview(ksMany, root, '快手')
    assert.deepEqual(p.tags, payload.tags)
    assert.deepEqual(p.warnings, warnings)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('视频号图文吃默认配乐：2026-11-13 实测后台有「音乐 → 选择背景音乐」，脚本会换掉平台自动配的随机曲', () => {
  const { root, sph } = scratch()
  try {
    const { payload } = buildPublishPayload(sph, root, '视频号')
    assert.deepEqual(payload.tags, ['#一', '#二', '#三', '#四', '#五', '#六'])
    assert.equal(payload.music.title, 'III (Find Yourself)')
    assert.equal(buildPublishPreview(sph, root, '视频号').music.title, 'III (Find Yourself)')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('有标题框的平台：文案首行与标题相同时不进描述，避免发布页标题出现两次', () => {
  const root = mkdtempSync(join(tmpdir(), 'media-hub-title-dup-'))
  try {
    mkdirSync(join(root, 'config'), { recursive: true })
    writeFileSync(
      join(root, 'config/accounts.json'),
      JSON.stringify([
        { id: '视频号', platform: '视频号', key: 'sph' },
        { id: '快手', platform: '快手', key: 'ks' },
      ]),
    )
    mkdirSync(join(root, 'content/Projects/配图'), { recursive: true })
    writeFileSync(join(root, 'content/Projects/配图/preview-test.json'), JSON.stringify({ slug: 'preview-test' }))
    const cardDir = join(root, 'public/cards/preview-test')
    mkdirSync(cardDir, { recursive: true })
    writeFileSync(join(cardDir, '01.png'), 'png')
    writeFileSync(join(cardDir, 'manifest.json'), JSON.stringify({ slug: 'preview-test', images: [join(cardDir, '01.png')] }))

    const sphRel = 'content/Projects/发布排期/视频号/待发布/标题重复.md'
    mkdirSync(join(root, 'content/Projects/发布排期/视频号/待发布'), { recursive: true })
    writeFileSync(
      join(root, sphRel),
      '# 哈佛：如何在全职工作中坚持学习\n\n配图数据：preview-test.json\n\n## 视频号文案\n\n哈佛：如何在全职工作中坚持学习\n日历上有空，精力却常常先用完了。\n\n## 话题标签\n\n#学习\n',
    )
    const sph = buildPublishPayload(sphRel, root, '视频号').payload
    assert.equal(sph.title, '哈佛：如何在全职工作中坚持学习')
    assert.deepEqual(sph.lines, ['日历上有空，精力却常常先用完了。'])

    
    const ksRel = 'content/Projects/发布排期/快手/待发布/标题当首行.md'
    mkdirSync(join(root, 'content/Projects/发布排期/快手/待发布'), { recursive: true })
    writeFileSync(
      join(root, ksRel),
      '# 快手标题\n\n配图数据：preview-test.json\n\n## 快手文案\n\n快手标题\n真正的描述。\n\n## 话题标签\n\n#学习\n',
    )
    assert.deepEqual(buildPublishPayload(ksRel, root, '快手').payload.lines, ['快手标题', '真正的描述。'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('缺短文案段不静默回退：预览带告警，正文是回退后的那一行', () => {
  const { root, douyin } = scratch()
  try {
    const p = buildPublishPreview(douyin, root, '抖音')
    assert.deepEqual(p.warnings, ['缺「## 抖音文案」段，取正文首行当钩子'])
    assert.equal(p.body, '首行当钩子。')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
