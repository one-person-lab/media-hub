import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { slugOf, cardSlug, draftBrief, imageTail, createPrompt } from './delegate-prompt.mjs'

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

test('cardSlug：文件名里没有字母时补稳定散列，两集不共用一份配图 json', () => {
  
  assert.equal(cardSlug('Projects/选题池/promo-video-abc.md', '随便一个中文标题'), 'promo-video-abc')
  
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

test('视频形态第 5 步说的是视频，不是配图', () => {
  const lines = draftBrief({ cardFile: 'Projects/选题池/甲.md', targets: [{ account: '抖音' }], form: 'video' }).join('\n')
  assert.match(lines, /完整内容在这条作品的视频里/)
  assert.doesNotMatch(lines, /完整内容放在图片里/)
})

test('imageTail：不给封面口径时与创作台现状一致，给了就把版式/主题/页数写进去', () => {
  const plain = imageTail({ cardFile: 'Projects/选题池/甲.md', slug: 'jia' }).join('\n')
  assert.match(plain, /配图数据：jia\.json/)
  assert.doesNotMatch(plain, /版式用/)
  const withCard = imageTail({ cardFile: 'Projects/选题池/甲.md', slug: 'jia', card: { layout: 'cover', theme: 'cream-journal', pages: 5 } }).join('\n')
  assert.match(withCard, /版式用 cover/)
  assert.match(withCard, /主题用 cream-journal/)
  assert.match(withCard, /正文 4 页/)
  
  assert.match(plain, /\/__stock-image/)
  assert.match(plain, /imageType=illustration/)
  assert.doesNotMatch(plain, /可新画|\/__image-gen/)
})

test('createPrompt：图文走配图，视频走视频素材声明行', () => {
  const t = { cardFile: 'Projects/选题池/甲.md', slug: 'jia', targets: [{ account: '小红书' }] }
  assert.match(createPrompt({ ...t, form: 'image' }), /public\/cards\/jia\/NN\.png/)
  assert.match(createPrompt({ ...t, form: 'video' }), /视频素材：public\/videos\/jia\.mp4/)
})

test('视频创作先看爆款原片，只有逐字稿时停在参考片阶段', () => {
  const prompt = createPrompt({
    cardFile: 'Projects/作品/甲.md',
    slug: 'jia',
    form: 'video',
    videoReference: { url: 'https://example.com/video/1', title: '参考片' },
  })
  assert.match(prompt, /这条作品的来源：参考片 https:\/\/example\.com\/video\/1/)
  assert.match(prompt, /找不到就停在这一阶段/)
  assert.match(prompt, /逐镜记下参考片的起止时间、构图、主体运动、切点、字幕位置和声音/)
  assert.doesNotMatch(prompt, /init-video-project|video-factory/)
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
    assert.match(p, /本次任务提供的分组定位、受众和表达风格/)
    assert.doesNotMatch(p, /forge\/knowledge-base|语气样本\.md|账号定位\.md/)
  }
  assert.match(createPrompt({ ...t, form: 'video' }), /分镜/)
})

test('createPrompt：预测分由机器写，提示词不再让 Agent 手跑 score-potential', () => {
  const p = createPrompt({ cardFile: 'Projects/选题池/甲.md', slug: 'jia', targets: [{ account: '小红书' }], form: 'image' })
  assert.match(p, /预测分不用你跑命令/)
  assert.doesNotMatch(p, /score-potential/)
  assert.doesNotMatch(p, /score-works\.mjs/)
})

test('有原帖标题时沿用原题和选题范围', () => {
  const sourceTitle = '外刊精选: 如何在全职工作中坚持学'
  const options = { cardFile: 'Projects/作品/上班后，怎么坚持学英语.md', sourceTitle }
  for (const form of ['image', 'video']) {
    const prompt = createPrompt({ ...options, form })
    assert.ok(prompt.includes(`原帖标题：${sourceTitle}`))
    assert.match(prompt, /按原帖的选题范围写/)
    assert.match(prompt, /删除来源账号的栏目名/)
    assert.doesNotMatch(prompt, /各账号使用核对过的原帖发布标题/)
    assert.doesNotMatch(prompt, /素材撑不起原题就重写标题/)
  }
  assert.match(createPrompt({ ...options, form: 'image' }), /封面大字沿用核对过的原帖封面主标题/)
  assert.match(createPrompt({ ...options, form: 'image' }), /抖音 \/ 快手 \/ 视频号 = 各自文案段 \+ ## 话题标签/)
})

test('干净委托不注入固定产品话术', () => {
  const p = createPrompt({ cardFile: 'Projects/选题池/甲.md', slug: 'jia', targets: [{ account: '公众号' }], form: 'image' })
  for (const w of ['8 个玩法', '747', '不用注册', '一部手机传着玩', '86 对']) {
    assert.ok(!p.includes(w), `提示词里不该出现固定话术「${w}」`)
  }
})

test('产品资料只作参考，不要求每版都写', () => {
  const p = createPrompt({
    cardFile: 'Projects/选题池/甲.md', slug: 'jia', targets: [{ account: '公众号' }], form: 'image',
    assignment: { brand: '今晚整花活', facts: ['8 个玩法', '747 道题'] },
  })
  assert.match(p, /产品资料只作参考/)
  assert.doesNotMatch(p, /同一套产品事实/)
  assert.ok(!p.includes('8 个玩法'), 'facts 不该被逐条塞进提示词')
})
