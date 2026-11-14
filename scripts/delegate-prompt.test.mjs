import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { slugOf, cardSlug, draftBrief, imageTail, videoTail, createPrompt } from './delegate-prompt.mjs'

test('模块一行 node 依赖都没有：浏览器要 import 它', () => {
  const src = readFileSync(join(process.cwd(), 'scripts/delegate-prompt.mjs'), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/, '共享给浏览器的模块不许 import node:')
  assert.doesNotMatch(src, /require\(/, '不许出现 require()')
})

test('slugOf：中文名也能变进 npm 包名的字符串', () => {
  assert.equal(slugOf('content/Projects/选题池/做自媒体,一定知道哪个真相.md'), 'topic')
  assert.match(slugOf('promo-video-abc.md'), /^promo-video-abc$/)
  assert.equal(slugOf('##'), 'topic')
})

test('cardSlug：文件名里没有字母时补稳定散列，两集不共用一份卡片 json', () => {
  // 有 ascii 字母的照旧走 slugOf（卡片目录里现存的 AI.json / SOP-80.json 都是这么来的）
  assert.equal(cardSlug('Projects/选题池/promo-video-abc.md', '随便一个中文标题'), 'promo-video-abc')
  // 全中文、或只剩数字的：都不许直接当卡名，要带散列
  const a = cardSlug('Projects/选题池/一个小时之后我找到了人生价值.md', '一个小时之后，我找到了人生价值')
  const b = cardSlug('Projects/选题池/我先把手艺练好再谈理想.md', '先把手艺练好')
  const c = cardSlug('Projects/选题池/20分钟硬核拆解《经济学原理》.md', '20 分钟硬核拆解')
  for (const s of [a, b, c]) assert.match(s, /^topic-[0-9a-z]+$/)
  assert.equal(new Set([a, b, c]).size, 3)
  assert.equal(a, cardSlug('Projects/选题池/一个小时之后我找到了人生价值.md', '一个小时之后，我找到了人生价值'))
})

test('draftBrief：目标稿路径直接给，缺路径的按文件名推到待发布', () => {
  const lines = draftBrief({
    cardFile: 'Projects/选题池/甲.md',
    targets: [{ account: '小红书', rel: 'content/Projects/发布排期/小红书/待发布/甲.md' }, { account: '抖音' }],
    form: 'image',
  }).join('\n')
  assert.match(lines, /小红书：content\/Projects\/发布排期\/小红书\/待发布\/甲\.md/)
  assert.match(lines, /抖音：content\/Projects\/发布排期\/抖音\/待发布\/甲\.md/)
  assert.match(lines, /完整内容放在图片里/)
})

test('视频形态第 5 步说的是视频，不是图卡', () => {
  const lines = draftBrief({ cardFile: 'Projects/选题池/甲.md', targets: [{ account: '抖音' }], form: 'video' }).join('\n')
  assert.match(lines, /完整内容在这条作品的视频里/)
  assert.doesNotMatch(lines, /完整内容放在图片里/)
})

test('imageTail：不给卡面口径时与创作台现状一致，给了就把版式/主题/页数写进去', () => {
  const plain = imageTail({ cardFile: 'Projects/选题池/甲.md', slug: 'jia' }).join('\n')
  assert.match(plain, /卡片数据：jia\.json/)
  assert.doesNotMatch(plain, /版式用/)
  const withCard = imageTail({ cardFile: 'Projects/选题池/甲.md', slug: 'jia', card: { layout: 'cover', theme: 'cream-journal', pages: 5 } }).join('\n')
  assert.match(withCard, /版式用 cover/)
  assert.match(withCard, /主题用 cream-journal/)
  assert.match(withCard, /正文 4 页/)
})

test('createPrompt：图文走图卡，视频走视频素材声明行', () => {
  const t = { cardFile: 'Projects/选题池/甲.md', slug: 'jia', targets: [{ account: '小红书' }] }
  assert.match(createPrompt({ ...t, form: 'image' }), /public\/cards\/jia\/NN\.png/)
  assert.match(createPrompt({ ...t, form: 'video' }), /视频素材：public\/videos\/jia\.mp4/)
})

test('createPrompt：写法与创作规范一致——钩子能留、整句重写、原帖事实带出处，不逼「超越」', () => {
  const t = { cardFile: 'Projects/选题池/甲.md', slug: 'jia', targets: [{ account: '小红书' }] }
  for (const form of ['image', 'video']) {
    const p = createPrompt({ ...t, form })
    assert.doesNotMatch(p, /主体用原文原话/)
    assert.doesNotMatch(p, /必须顶上去/)
    assert.doesNotMatch(p, /全部规范/)
    assert.match(p, /整句整段用自己的话/)
    assert.match(p, /注明出自原帖/)
    assert.match(p, /创作规范\.md/)
    assert.match(p, /语气样本\.md/)
  }
  assert.match(createPrompt({ ...t, form: 'video' }), /视频创作\.md/)
})
