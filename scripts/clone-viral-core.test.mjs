import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findUnverifiedClaims, planClone, writeClone } from './clone-viral-core.mjs'
import { declaredCardTemplate } from './collect-note-core.mjs'

/** 造一份隔离仓库：只把克隆要读的三张配置和一张采集卡复制进去，别拿真内容试写。
 *  brand 非空时：产品清单里追加第二个品牌（排在「醒醒老己」之后），采集卡上多一行「<brandLabel>：<brand>」——
 *  用来验 planClone 真按卡上那一行取数，而不是落到 products[0] 兜底。
 *  brandLabel 是卡上那一行的字段名：新卡写「品牌」，存量卡还是旧名「品牌」，读取处两个都认。
 *  platformLine 是卡上那行平台：采集卡写的是 accounts.json 的 key（xhs），老卡与收藏卡直接写中文平台名。 */
function fixture({ script = '## 脚本（拆解与创作的唯一材料）\n第一条：把手机放到看不见的地方。\n第二条：给自己一个 25 分钟的开局。', analysis = true, brand = '', brandLabel = '品牌', platformLine = '小红书', accounts = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'clone-'))
  mkdirSync(join(root, 'config'), { recursive: true })
  mkdirSync(join(root, 'content/Inbox/爆款采集/xiaohongshu'), { recursive: true })
  mkdirSync(join(root, 'content/Projects/作品'), { recursive: true })
  const accountList = accounts || [{ id: '小红书', platform: '小红书', key: 'xhs', nickname: '醒醒老己' }]
  for (const a of accountList) mkdirSync(join(root, `content/Projects/发布排期/${a.id}/待发布`), { recursive: true })
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify(accountList))
  const products = [{ name: '醒醒老己', kind: '微信小程序', status: '已上架', oneLiner: '24 道题叫醒自己', facts: ['24 道题', '约 5 分钟', '8 种生命力状态'] }]
  if (brand) products.push({ name: brand, kind: '微信小程序', status: '已上架', oneLiner: '品牌行取数专用详情', facts: ['24 道题', '约 5 分钟', '8 种生命力状态'] })
  writeFileSync(join(root, 'config/products.json'), JSON.stringify({ products }))
  writeFileSync(join(root, 'content/Inbox/爆款采集/xiaohongshu/abc.md'), [
    '---', 'title: "生活无聊怎么办？？？"', `platform: ${platformLine}`,
    analysis ? 'analysis:\n  why: "读者停下来是因为「把手机放到看不见的地方」这一句；愿意存是因为清单能照着做；我们能超越它的着力点是用自己 24 道题的实测把这句坐实。"\n  subject: "编号清单卡片"\n  hook: "封面第一句最狠"\n  structure: "顶部横幅＋编号条目"\n  emotion: "给掌控感"\n  mechanism: "一个可当场执行的动作"\nanalyzedAt: 2026-09-23' : '',
    '---', '', '# 生活无聊怎么办？？？', '', brand ? `- ${brandLabel}：${brand}` : '', script, '',
  ].filter(Boolean).join('\n'))
  return root
}

/** 三段模型输出一次给全：按调用顺序返回，跑不出顺序就是内核串了段 */
function fakeChat(responses) {
  const calls = []
  const chat = async (request) => { calls.push(request); return responses.shift() }
  chat.calls = calls
  return chat
}

const STRUCTURE = JSON.stringify({
  hook: '第一句就把读者的处境说破', audience: '下班后不知道自己怎么了的人群', pain: '不是累，是提不起劲',
  beats: [{ role: '开场', move: '说出一个对方没说出口的处境', why: '被说中才会往下看' }, { role: '给动作', move: '一个当场能做的最小动作', why: '可执行才有收藏价值' }],
  turn: '从抱怨转到动手', evidence: '亲历', cta: '评论区留一句',
})
const MAPPING = JSON.stringify({
  angle: '用我自己的小程序把这一步做实', avoid: '对方的原句和截图',
  beats: [{ role: '开场', mine: '写我上周三晚上的那次', need: '' }, { role: '给动作', mine: '引到小程序的 24 道题', need: '真实使用人数' }],
})
const VERSIONS = JSON.stringify({
  title: '晚上十点还醒着的，进来', coverText: '晚上十点\n还醒着的进来', shortCopy: '一个 5 分钟的开局',
  body: ['上周三我十一点还在刷手机。', '后来我只做一件事：打开小程序答 24 道题。', '约 5 分钟就能把自己叫醒。'],
  tags: ['#自我管理'], firstComment: '你一般几点睡？', cta: '想试的从评论区开始',
  video: { shots: [{ sec: 4, visual: '手机屏幕', voice: '晚上十点你还醒着吗', subtitle: '晚上十点' }], voiceover: '晚上十点你还醒着吗，我给你一个 5 分钟的开局。', outro: '评论区见' },
})

const SOURCE_FILE = 'content/Inbox/爆款采集/xiaohongshu/abc.md'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
function sourceMeta(root, lines) {
  const file = join(root, SOURCE_FILE)
  writeFileSync(file, readFileSync(file, 'utf8').replace('---\n', `---\n${lines}\n`))
}
function sourcePage(root, name, bytes = PNG) {
  const dir = join(root, 'public/inspiration/abc')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), bytes)
}

test('三阶段都接收超过六千字的完整脚本，不限定步数段数时长，推理钉低档', async (t) => {
  const script = `原稿开场。${'中段事实。'.repeat(1500)}最后的边界条件与完整结尾。`
  const root = fixture({ script: `## 脚本\n${script}` })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
  const plan = await planClone({ file: SOURCE_FILE, form: 'both' }, { root, chat })
  assert.equal(plan.ok, true)
  for (const [i, call] of chat.calls.entries()) {
    assert.ok(call.user.includes(script), `第 ${i + 1} 阶段丢失原稿`)
    assert.equal(call.reasoningEffort, 'low', `第 ${i + 1} 阶段未钉低推理档`)
    assert.doesNotMatch(call.system, /3[–-]7 步|3[–-]6 段|5[–-]9 个镜头|25[–-]45 秒/)
    assert.match(call.system, /顺序/)
    assert.match(call.system, /完整.*结尾|结尾.*完整/)
  }
})

test('原图按页序每批至多四张先读取，真实描述传入拆解和成品', async (t) => {
  const root = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  sourceMeta(root, 'sourceImages: abc')
  for (const name of ['page-10.png', 'page-2.png', 'page-1.png', 'page-4.png', 'page-3.png']) sourcePage(root, name)
  sourcePage(root, 'page-5.jpg', Buffer.from('<html>not an image</html>'))
  sourcePage(root, 'page-6.svg', Buffer.from('<svg/>'))
  const events = []
  const responses = [STRUCTURE, MAPPING, VERSIONS]
  const calls = []
  const vision = async (request) => {
    events.push('vision'); calls.push(request)
    return { ok: true, text: calls.length === 1 ? '第1至4页：左侧标题，右侧图示；文字：逐项说明。' : '第10页：留白与完整结论。' }
  }
  const chat = fakeChat(responses)
  const plan = await planClone({ file: SOURCE_FILE }, { root, vision, chat: async (r) => { events.push('chat'); return chat(r) } })
  assert.equal(plan.ok, true)
  assert.deepEqual(events, ['vision', 'vision', 'chat', 'chat', 'chat'])
  assert.deepEqual(calls.map((c) => c.files), [
    ['public/inspiration/abc/page-1.png', 'public/inspiration/abc/page-2.png', 'public/inspiration/abc/page-3.png', 'public/inspiration/abc/page-4.png'],
    ['public/inspiration/abc/page-10.png'],
  ])
  assert.match(calls[0].prompt, /构图/)
  assert.match(calls[0].prompt, /文字/)
  assert.match(calls[1].prompt, /page-10/)
  assert.equal(plan.source.visualEvidence.status, 'available')
  assert.equal(plan.source.visualEvidence.files.length, 5)
  for (const call of [chat.calls[0], chat.calls[2]]) {
    assert.ok(call.user.includes(plan.source.visualEvidence.description))
    assert.match(call.user, /左侧标题，右侧图示/)
    assert.match(call.user, /第10页：留白与完整结论/)
  }
})

test('没有原图不调用视觉；视频封面和图集页不能冒充全片关键帧', async (t) => {
  for (const meta of ['', 'sourceImages: missing', 'format: video\nsourceImages: abc\ncoverImage: /inspiration/abc/page-1.png']) {
    const root = fixture()
    t.after(() => rmSync(root, { recursive: true, force: true }))
    sourceMeta(root, meta)
    sourcePage(root, 'page-1.png')
    const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
    const plan = await planClone({ file: SOURCE_FILE }, { root, chat, vision: async () => assert.fail('无原图不应访问视觉服务') })
    assert.equal(plan.source.visualEvidence.status, 'unavailable')
    assert.deepEqual(plan.source.visualEvidence.files, [])
    assert.match(chat.calls[0].user, /未.*看|未.*读/)
    if (meta.includes('video')) assert.match(plan.source.visualEvidence.description, /关键帧/)
  }
})

test('原图路径拒绝目录穿越与符号链接越界，不把仓外文件送给视觉', async (t) => {
  const root = fixture()
  const outside = mkdtempSync(join(tmpdir(), 'clone-outside-'))
  t.after(() => { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }) })
  sourcePage(root, 'page-1.png')
  writeFileSync(join(outside, 'page-1.png'), PNG)
  symlinkSync(outside, join(root, 'public/inspiration/linked'))
  symlinkSync(join(outside, 'page-1.png'), join(root, 'public/inspiration/abc/page-2.png'))
  for (const path of ['../../../', outside, 'linked', 'abc']) {
    sourceMeta(root, `sourceImages: ${path}`)
    const calls = []
    const plan = await planClone({ file: SOURCE_FILE }, { root, chat: fakeChat([STRUCTURE, MAPPING, VERSIONS]), vision: async ({ files }) => { calls.push(...files); return { ok: true, text: '本地有效图片' } } })
    assert.deepEqual(calls, path === 'abc' ? ['public/inspiration/abc/page-1.png'] : [])
    if (path !== 'abc') assert.notEqual(plan.source.visualEvidence.status, 'available')
  }
})

test('视觉异常与空响应明确报错，已读批次的描述保留而未读页不伪造', async (t) => {
  for (const failure of [{ ok: false, error: 'private /secret/path' }, { ok: true, text: ' ' }, new Error('private /secret/path')]) {
    const root = fixture()
    t.after(() => rmSync(root, { recursive: true, force: true }))
    sourceMeta(root, 'sourceImages: abc')
    for (let i = 1; i <= 5; i++) sourcePage(root, `page-${i}.png`)
    let count = 0
    const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
    const plan = await planClone({ file: SOURCE_FILE }, { root, chat, vision: async () => {
      if (++count === 1) return { ok: true, text: '已读前四页真实文字' }
      if (failure instanceof Error) throw failure
      return failure
    } })
    assert.equal(plan.source.visualEvidence.status, 'error')
    assert.match(plan.source.visualEvidence.description, /已读前四页真实文字/)
    assert.match(plan.source.visualEvidence.description, /未.*读|失败/)
    assert.doesNotMatch(plan.source.visualEvidence.description, /private|secret/)
    assert.ok(chat.calls[2].user.includes(plan.source.visualEvidence.description))
  }
})

test('缺脚本的采集卡不跑模型，直接要人先补采', async () => {
  const { root } = (() => ({ root: fixture({ script: '' }) }))()
  const chat = fakeChat([])
  const r = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书' }, { root, chat })
  assert.equal(r.ok, false)
  assert.match(r.error, /补取原文/)
  assert.equal(chat.calls.length, 0)
})

test('未知账号不白跑模型', async () => {
  const root = fixture()
  const r = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '不存在号' }, { root, chat: fakeChat([]) })
  assert.equal(r.ok, false)
  assert.match(r.error, /不认识的号/)
})

test('三段跑完出可预览计划，映射步骤数对不上就报错', async () => {
  const root = fixture()
  const ok = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书', form: 'both' }, { root, chat: fakeChat([STRUCTURE, MAPPING, VERSIONS]) })
  assert.equal(ok.ok, true, ok.errors?.join('\n'))
  assert.equal(ok.structure.beats.length, 2)
  assert.equal(ok.versions.image.body.length, 3)
  assert.equal(ok.versions.video.shots.length, 1)
  assert.deepEqual(ok.gates.needFacts, ['真实使用人数'])

  const bad = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书' }, {
    root, chat: fakeChat([STRUCTURE, JSON.stringify({ angle: 'x', beats: [{ role: '开场', mine: '只给一步' }], avoid: '' }), VERSIONS]),
  })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /对不上拆出来的步数/)
})

test('第三段写成品时能看到原文脚本和拆出的结构，不是只听转述', async () => {
  const root = fixture()
  const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
  const plan = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书' }, { root, chat })
  assert.equal(plan.ok, true, plan.errors?.join('\n'))
  const third = chat.calls[2]
  assert.match(third.user, /把手机放到看不见的地方/, '原文脚本没喂进第三段')
  assert.match(third.user, /第一句就把读者的处境说破/, '拆出的钩子没喂进第三段')
  assert.match(third.user, /【原文脚本】/)
  assert.match(third.system, /口语|节奏/, '第三段没要求贴住原文的口语节奏')
})

test('第三段写成品时能看到爆款核心原因，并被要求把它顶上去', async () => {
  const root = fixture()
  const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
  const plan = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书' }, { root, chat })
  assert.equal(plan.ok, true, plan.errors?.join('\n'))
  const third = chat.calls[2]
  assert.match(third.user, /【爆款核心原因】/, '核心原因没喂进第三段')
  assert.match(third.user, /把手机放到看不见的地方/, '核心原因里的引擎原话丢了')
  assert.match(third.system, /着力点/, '第三段没要求把「我们能超越它的着力点」顶上去')
})

test('Knowledge 里的语气样本随规范一起喂进第三段', async () => {
  const root = fixture()
  mkdirSync(join(root, 'content/Knowledge'), { recursive: true })
  writeFileSync(join(root, 'content/Knowledge/语气样本.md'), '# 语气样本\n短句口语，不堆 emoji。')
  const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
  const plan = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书' }, { root, chat })
  assert.equal(plan.ok, true, plan.errors?.join('\n'))
  assert.match(chat.calls[2].user, /短句口语，不堆 emoji/, '语气样本没喂进第三段')
})

test('采集卡上写了品牌那一行就按它取数：新旧字段名都认，不落到产品清单第一条兜底', async () => {
  for (const brandLabel of ['品牌', '品牌']) {
    const root = fixture({ brand: '夜跑打卡小程序', brandLabel })
    const plan = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书' }, { root, chat: fakeChat([STRUCTURE, MAPPING, VERSIONS]) })
    assert.equal(plan.ok, true, plan.errors?.join('\n'))
    // 正则读不到这一行时 want 为空，会回落 products[0]（醒醒老己）——取名必须落在卡上那个品牌
    assert.equal(plan.product.name, '夜跑打卡小程序', `${brandLabel} 这一行没读到`)
    const w = writeClone(plan, { root })
    assert.equal(w.ok, true, w.error)
    // 卡与稿上这一行由建卡那一头写（scripts/collect-note-core.mjs 的 writeTopicMd / writeDraftMd）
    assert.match(readFileSync(join(root, w.topicRel), 'utf8'), /^- (?:品牌|归属品牌)：夜跑打卡小程序$/m)
    assert.match(readFileSync(join(root, w.draftRel), 'utf8'), /^- (?:品牌|归属品牌)：夜跑打卡小程序$/m)
  }
})

test('不关联品牌是勾出来的：卡上写了品牌也不取，三段提示词里不出现品牌名，稿上这一行留空', async () => {
  const root = fixture({ brand: '夜跑打卡小程序', brandLabel: '品牌' })
  const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
  const plan = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书', noBrand: true }, { root, chat })
  assert.equal(plan.ok, true, plan.errors?.join('\n'))
  assert.equal(plan.product, null)
  const all = chat.calls.map((c) => `${c.system}\n${c.user}`).join('\n')
  assert.doesNotMatch(all, /夜跑打卡小程序/)
  assert.match(chat.calls[1].user, /【这一稿不关联品牌】纯内容稿/)
  assert.match(chat.calls[2].system, /这一稿不关联品牌/)
  const w = writeClone(plan, { root })
  assert.equal(w.ok, true, w.error)
  assert.match(readFileSync(join(root, w.topicRel), 'utf8'), /^- (?:品牌|归属品牌)：$/m)
  assert.match(readFileSync(join(root, w.draftRel), 'utf8'), /^- (?:品牌|归属品牌)：$/m)
})

test('不关联品牌就没有出处可查：带数字的效果说法照样拦住，也不写进文件', async () => {
  const root = fixture()
  const chat = fakeChat([STRUCTURE, MAPPING, JSON.stringify({
    ...JSON.parse(VERSIONS), body: ['我们帮 3000 个用户涨回了作息。'],
  })])
  const r = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书', noBrand: true }, { root, chat })
  assert.equal(r.ok, false)
  assert.equal(r.gates.unverifiedClaims.length, 1)
  assert.match(r.errors[0], /不关联品牌/)
  assert.deepEqual(readdirSync(join(root, 'content/Projects/作品')), [])
  assert.deepEqual(readdirSync(join(root, 'content/Projects/发布排期/小红书/待发布')), [])
})

test('详情里没有的数字效果说法拦住，存不进去', async () => {
  const root = fixture()
  const chat = fakeChat([STRUCTURE, MAPPING, JSON.stringify({
    ...JSON.parse(VERSIONS), body: ['我们帮 3000 个用户涨回了作息。'],
  })])
  const r = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书' }, { root, chat })
  assert.equal(r.ok, false)
  assert.equal(r.gates.unverifiedClaims.length, 1)
  assert.match(r.errors[0], /品牌详情/)
  const w = writeClone(r, { root })
  assert.equal(w.ok, false)
  assert.deepEqual(readdirSync(join(root, 'content/Projects/作品')), [])
  assert.deepEqual(readdirSync(join(root, 'content/Projects/发布排期/小红书/待发布')), [])
})

test('存进创作台：作品卡回链来源，稿里正文/配文/标签/首评都填上，采集卡打转化标记', async () => {
  const root = fixture()
  const plan = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书', form: 'both' }, { root, chat: fakeChat([STRUCTURE, MAPPING, VERSIONS]) })
  const w = writeClone(plan, { root })
  assert.equal(w.ok, true, w.error)

  const topic = readFileSync(join(root, w.topicRel), 'utf8')
  assert.match(topic, /- 来源文件：content\/Inbox\/爆款采集\/xiaohongshu\/abc\.md/)
  assert.match(topic, /- (?:品牌|归属品牌)：醒醒老己/)

  const draft = readFileSync(join(root, w.draftRel), 'utf8')
  assert.match(draft, /## 备忘录正文\n上周三我十一点还在刷手机。/)
  assert.match(draft, /### 分镜\n\n1\. 4s｜手机屏幕｜晚上十点你还醒着吗/)
  assert.match(draft, /### 口播全文\n\n晚上十点你还醒着吗/)
  assert.match(draft, /## 话题标签\n#自我管理/)
  assert.match(draft, /## 首评引导\n你一般几点睡？/)
  assert.match(draft, /- 开头类型：第一句就把读者的处境说破/)
  assert.match(draft, /- 灵感来源：生活无聊怎么办？？？（克隆结构）/)

  const card = readFileSync(join(root, 'content/Inbox/爆款采集/xiaohongshu/abc.md'), 'utf8')
  assert.match(card, /^convertedToTopic: \d{4}-\d{2}-\d{2}$/m)
})

test('重复保存不覆盖已有稿，报得清楚', async () => {
  const root = fixture()
  const plan = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书' }, { root, chat: fakeChat([STRUCTURE, MAPPING, VERSIONS]) })
  assert.equal(writeClone(plan, { root }).ok, true)
  const again = writeClone(plan, { root })
  assert.equal(again.ok, false)
  assert.match(again.error, /已有同名/)
})

test('不关联品牌仍可忠实引用原稿数字，改指标或冒充亲历不能借相同数字过关', async (t) => {
  const script = '这项调查覆盖 3000 名用户。原作者说：我用 30 天涨粉 1000。'
  const root = fixture({ script: `## 脚本\n${script}` })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const chat = fakeChat([STRUCTURE, MAPPING, JSON.stringify({ ...JSON.parse(VERSIONS), body: ['原文记载：这项调查覆盖 3000 名用户。'] })])
  const plan = await planClone({ file: SOURCE_FILE, noBrand: true }, { root, chat })
  assert.equal(plan.ok, true, plan.errors?.join('\n'))
  assert.deepEqual(plan.gates.unverifiedClaims, [])
  for (const call of [chat.calls[1], chat.calls[2]]) {
    assert.match(call.system, /原稿.*事实|原文.*事实/)
    assert.match(call.system, /出处/)
    assert.doesNotMatch(call.system + call.user, /没有事实来源|没有可引的事实|只写一句让读者自己接着做|必须顶上去|换成我们自己的或虚拟的/)
    assert.match(call.system, /不.*冒充.*亲历/)
  }
  assert.deepEqual(findUnverifiedClaims('原作者说：“我用 30 天涨粉 1000。”', '', { script }), [])
  assert.deepEqual(findUnverifiedClaims('这项调查覆盖 3000 名用户。', '', { script }), [])
  for (const claim of ['我们帮助 3000 名用户变现。', '这项调查覆盖 3001 名用户。', '我用 30 天涨粉 1000。', '原文记载：这项调查带来 3000 万元收入。']) {
    assert.deepEqual(findUnverifiedClaims(claim, '', { script }), [claim])
  }
})

test('出处数字要整项匹配，不能从三千人借一个三人或把人数变成收入', () => {
  assert.deepEqual(findUnverifiedClaims('我们有 3000 名用户。', '我们有 3000 名用户。'), [])
  assert.equal(findUnverifiedClaims('我们有 3 名用户。', '我们有 3000 名用户。').length, 1)
  assert.equal(findUnverifiedClaims('我们收入 3000 万元。', '我们有 3000 名用户。').length, 1)
})

test('封面摘要首评与分镜字幕的数字效果也必须有出处', async (t) => {
  for (const patch of [{ coverText: '涨粉 99999' }, { shortCopy: '收入 99999' }, { firstComment: '已有 99999 名客户' }, { video: { ...JSON.parse(VERSIONS).video, shots: [{ sec: 3, visual: '手机', voice: '播放 99999', subtitle: '播放 99999' }] } }]) {
    const root = fixture()
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const plan = await planClone({ file: SOURCE_FILE, form: 'both' }, { root, chat: fakeChat([STRUCTURE, MAPPING, JSON.stringify({ ...JSON.parse(VERSIONS), ...patch })]) })
    assert.equal(plan.ok, false)
    assert.ok(plan.gates.unverifiedClaims.length > 0)
  }
})

test('克隆规范按形式读取，账号资料单独传递而不拿全局定位替代', async (t) => {
  const root = fixture({ accounts: [{ id: '测试账号', platform: '小红书', key: 'xhs', positioning: '园艺爱好者', facts: ['自有苗圃'] }] })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'content/Knowledge'), { recursive: true })
  writeFileSync(join(root, 'content/Knowledge/视频创作.md'), '视频专用规范')
  writeFileSync(join(root, 'content/Knowledge/00-定位.md'), '不应覆盖的全局作者')
  for (const form of ['image', 'video']) {
    const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
    await planClone({ file: SOURCE_FILE, form }, { root, chat })
    for (const call of [chat.calls[1], chat.calls[2]]) {
      assert.match(call.user, /园艺爱好者/)
      assert.doesNotMatch(call.system + call.user, /不应覆盖的全局作者/)
      assert.equal((call.system + call.user).includes('视频专用规范'), form === 'video')
    }
  }
})

test('带数字但详情里有出处的说法不算违规', () => {
  const facts = '24 道题\n约 5 分钟\n8 种生命力状态'
  assert.deepEqual(findUnverifiedClaims('打开小程序答 24 道题，约 5 分钟就能把自己叫醒。', facts), [])
  assert.equal(findUnverifiedClaims('我们靠它变现 12 万元。', facts).length, 1)
})

test('不传账号：按卡上那行平台取号，平台名和 key 都认', async () => {
  for (const platformLine of ['小红书', 'xhs']) {
    const root = fixture({ platformLine })
    const plan = await planClone({ file: 'content/Inbox/爆款采集/xiaohongshu/abc.md' }, { root, chat: fakeChat([STRUCTURE, MAPPING, VERSIONS]) })
    assert.equal(plan.ok, true, plan.errors?.join('\n'))
    assert.equal(plan.account.id, '小红书')
    assert.equal(plan.source.platform, '小红书')
    assert.equal(writeClone(plan, { root }).ok, true)
  }
})

test('选中的图卡模板随稿写进文件：图文写、视频不写、自动匹配不写', async () => {
  const cases = [
    { form: 'image', template: 'clean-list', want: 'clean-list' },
    { form: 'video', template: 'clean-list', want: '' },
    { form: 'image', template: '', want: '' },
  ]
  for (const c of cases) {
    const root = fixture()
    const plan = await planClone(
      { file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书', form: c.form, template: c.template },
      { root, chat: fakeChat([STRUCTURE, MAPPING, VERSIONS]) },
    )
    assert.equal(plan.ok, true, plan.errors?.join('\n'))
    const w = writeClone(plan, { root })
    assert.equal(w.ok, true, w.error)
    const md = readFileSync(join(root, w.draftRel), 'utf8')
    assert.equal(declaredCardTemplate(md), c.want, `${c.form}/${c.template || '自动匹配'}`)
    if (c.want) assert.match(md, /^## 创作信息[\s\S]*?^- 图卡模板：clean-list$/m)
  }
})

test('一键同款给每个发布账号各写一份同名稿：短文案版只写自己那段，正文留空', async () => {
  const accts = [
    { id: '小红书', platform: '小红书', key: 'xhs', nickname: '醒醒老己' },
    { id: '抖音', platform: '抖音', key: 'douyin', nickname: '醒醒老己' },
    { id: '公众号', platform: '公众号', key: 'mp', nickname: '醒醒老己' },
    { id: '快手', platform: '快手', key: 'kuaishou', nickname: '醒醒老己' },
    { id: '视频号', platform: '视频号', key: 'shipinhao', nickname: '醒醒老己' },
  ]
  const root = fixture({ accounts: accts })
  const plan = await planClone(
    { file: 'content/Inbox/爆款采集/xiaohongshu/abc.md', account: '小红书', form: 'image', template: 'clean-list' },
    { root, chat: fakeChat([STRUCTURE, MAPPING, VERSIONS]) },
  )
  assert.equal(plan.ok, true, plan.errors?.join('\n'))
  const w = writeClone(plan, { root })
  assert.equal(w.ok, true, w.error)
  assert.equal(w.draftRels.length, accts.length)
  const name = w.draftRels[0].split('/').pop()
  const drafts = Object.fromEntries(accts.map((a) => [
    a.platform, readFileSync(join(root, `content/Projects/发布排期/${a.id}/待发布/${name}`), 'utf8'),
  ]))
  assert.match(drafts['小红书'], /## 备忘录正文\n上周三我十一点还在刷手机。/)
  assert.match(drafts['小红书'], /## 首评引导\n你一般几点睡？/)
  for (const [platform, sec] of Object.entries({ 抖音: '抖音文案', 快手: '快手文案', 公众号: '贴图描述', 视频号: '视频号文案' })) {
    assert.match(drafts[platform], new RegExp(`## ${sec}\\n`), `${platform} 缺自己的文案段`)
    assert.doesNotMatch(drafts[platform], /## 备忘录正文\n上周三/, `${platform} 不该复制长正文`)
    assert.match(drafts[platform], /- 图卡模板：clean-list/, `${platform} 缺图卡模板声明`)
  }
  assert.doesNotMatch(drafts['公众号'], /## 话题标签\n#/, '公众号贴图不带话题')
})

test('一键复刻把复盘结论喂进映射与成品两段：飞轮转得到下一篇，超长按字数封顶', async (t) => {
  const root = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'metrics'), { recursive: true })
  writeFileSync(join(root, 'metrics/lessons.md'), '# 复盘结论（机器生成，勿手改）\n\n## 2026-10-08｜封面给清单\n- 结论：收藏型内容的封面要给出可带走的清单\n')
  const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
  const plan = await planClone({ file: SOURCE_FILE }, { root, chat })
  assert.equal(plan.ok, true, plan.errors?.join('\n'))
  // calls[1]=映射段（system 带规范），calls[2]=成品段（user 带规范）
  assert.match(chat.calls[1].system, /【复盘结论】/)
  assert.match(chat.calls[1].system, /收藏型内容的封面要给出可带走的清单/)
  assert.match(chat.calls[2].user, /收藏型内容的封面要给出可带走的清单/)
  // 带了结论就要明说照做，不是摆着不看
  assert.match(chat.calls[2].system, /复盘结论/)
})

test('复盘结论超长时按字数封顶并留全文回链，没有结论文件就不摆空块', async (t) => {
  const root = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'metrics'), { recursive: true })
  writeFileSync(join(root, 'metrics/lessons.md'), '# 复盘结论\n' + '结论很长。'.repeat(3000))
  const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
  const plan = await planClone({ file: SOURCE_FILE }, { root, chat })
  assert.equal(plan.ok, true, plan.errors?.join('\n'))
  const block = chat.calls[1].system.split('【复盘结论】')[1] || ''
  assert.ok(block.length < 7000, `结论没压住：${block.length}`)
  assert.match(block, /全文见 metrics\/lessons\.md/)
  // 没有结论文件：不摆【复盘结论】空块，也不加照做指令
  const root2 = fixture()
  t.after(() => rmSync(root2, { recursive: true, force: true }))
  const chat2 = fakeChat([STRUCTURE, MAPPING, VERSIONS])
  await planClone({ file: SOURCE_FILE }, { root: root2, chat: chat2 })
  assert.doesNotMatch(chat2.calls[1].system, /【复盘结论】/)
})

test('评测要对照「有没有复盘结论」：skipLessons 时即便有结论文件也不喂', async (t) => {
  const root = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'metrics'), { recursive: true })
  writeFileSync(join(root, 'metrics/lessons.md'), '# 复盘结论\n- 结论：收藏型内容的封面要给出可带走的清单\n')
  const chat = fakeChat([STRUCTURE, MAPPING, VERSIONS])
  const plan = await planClone({ file: SOURCE_FILE, skipLessons: true }, { root, chat })
  assert.equal(plan.ok, true, plan.errors?.join('\n'))
  assert.doesNotMatch(chat.calls[1].system, /【复盘结论】/)
  assert.doesNotMatch(chat.calls[2].user, /收藏型内容的封面要给出可带走的清单/)
  assert.doesNotMatch(chat.calls[2].system, /复盘结论/)
})
