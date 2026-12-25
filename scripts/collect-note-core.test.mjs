import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadAiContext, markSaved, markTopicConverted, writeArticleText, setTopicForm, promoteTopic, deleteTopicDrafts, readCardSidecar, declaredCardTemplate, splitAccountList, markPublished } from './collect-note-core.mjs'

function scratch() {
  return mkdtempSync(join(tmpdir(), 'media-hub-topic-'))
}

test('创作应用内置规则，拆解与复盘各自加载对应的资料', (t) => {
  const root = scratch()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = {
    'forge/knowledge-base/Knowledge/产品/创作体系/创作规范.md': `创作正文${'完整规范'.repeat(2500)}末尾规则<!-- 隐藏注释 -->`,
    'forge/knowledge-base/Knowledge/产品/创作体系/语气样本.md': '语气参考',
    'forge/knowledge-base/Knowledge/产品/创作体系/视频创作规范.md': '视频规范',
    'forge/knowledge-base/Knowledge/产品/产品研究/内容传播研究.md': '传播规则',
    'forge/knowledge-base/Knowledge/产品/创作体系/账号定位.md': '全局作者定位',
    'forge/knowledge-base/Knowledge/产品/产品文档/未来新增.md': '未知规则',
    'forge/knowledge-base/Knowledge/产品/产品规划/产品战略.md': '私有规则',
  }
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), body)
  }
  const create = loadAiContext(root)
  assert.match(create, /图文封面/)
  assert.doesNotMatch(create, /语气参考|隐藏注释|传播规则|全局作者定位|未知|私有规则/)
  for (const form of ['video', 'both']) {
    assert.match(loadAiContext(root, { form }), /短视频按时间顺序/)
  }
  assert.equal(loadAiContext(root, { task: 'teardown', form: 'video' }), '【内容传播研究.md】\n传播规则')
  assert.equal(loadAiContext(root, { task: 'review' }), '【评分体系.md】\n传播规则')
  assert.doesNotMatch(loadAiContext(root, { includePositioning: true }), /全局作者定位/)
  assert.equal(loadAiContext(root, { task: 'unknown' }), '')
  assert.match(loadAiContext(join(root, 'empty')), /具体事实、数字和第一人称经历必须有依据/)

})

function card(root, rel, withFrontmatter = true) {
  const abs = join(root, rel)
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, withFrontmatter ? `---\ntitle: 测试卡\n---\n\n# 卡\n` : `# 没有 frontmatter 的卡\n`)
  return abs
}

test('采集笔记（平铺）与爆款采集（平台子目录）都能打转化标记', () => {
  const root = scratch()
  try {
    const flat = card(root, 'content/Inbox/采集笔记/某条笔记.md')
    const nested = card(root, 'content/Inbox/爆款采集/douyin/7663451783460703524.md')
    assert.equal(markTopicConverted('content/Inbox/采集笔记/某条笔记.md', root).ok, true)
    assert.equal(markTopicConverted('content/Inbox/爆款采集/douyin/7663451783460703524.md', root).ok, true)
    for (const abs of [flat, nested]) {
      assert.match(readFileSync(abs, 'utf8'), /^---\nconvertedToTopic: \d{4}-\d{2}-\d{2}\n/m)
    }
    
    assert.deepEqual(markTopicConverted('content/Inbox/爆款采集/douyin/7663451783460703524.md', root), { ok: true, already: true })
    assert.equal(readFileSync(nested, 'utf8').match(/convertedToTopic:/g).length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})



test('收藏只写 savedAt 一行：再点一次取消，把那一行整条删掉', () => {
  const root = scratch()
  try {
    const abs = card(root, 'content/Inbox/爆款采集/xiaohongshu/6601.md')
    assert.equal(markSaved('content/Inbox/爆款采集/xiaohongshu/6601.md', true, root).ok, true)
    assert.match(readFileSync(abs, 'utf8'), /^---\nsavedAt: \d{4}-\d{2}-\d{2}\n/m)
    assert.deepEqual(markSaved('content/Inbox/爆款采集/xiaohongshu/6601.md', true, root), { ok: true, already: true })

    assert.equal(markSaved('content/Inbox/爆款采集/xiaohongshu/6601.md', false, root).ok, true)
    assert.equal(readFileSync(abs, 'utf8').includes('savedAt'), false)
    assert.throws(() => markSaved('content/Projects/作品/某个作品.md', true, root), /只能收藏/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('目录外与缺 frontmatter 的卡一律拒绝，且不动文件', () => {
  const root = scratch()
  try {
    card(root, 'content/Projects/作品/某个作品.md')
    assert.throws(
      () => markTopicConverted('content/Projects/作品/某个作品.md', root),
      /只能给灵感库/,
    )
    const noFm = card(root, 'content/Inbox/采集笔记/没头.md', false)
    assert.throws(() => markTopicConverted('content/Inbox/采集笔记/没头.md', root), /信息不完整/)
    assert.equal(readFileSync(noFm, 'utf8').includes('convertedToTopic'), false)
    
    assert.throws(
      () => markTopicConverted('content/Inbox/爆款采集/douyin/不存在的卡.md', root),
      /文件不存在/,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})




function hubRoot() {
  const root = scratch()
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
    { id: '小红书', platform: '小红书', key: 'xhs' },
    { id: '抖音-成长号', platform: '抖音', key: 'douyin-growth' },
  ]))
  return root
}

function article(root, rel, md) {
  const abs = join(root, rel)
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, md)
  return abs
}

const XHS_MD = `---\ntitle: 忘掉收入\n---\n\n# 忘掉自己的收入，像小学生一样花钱\n\n## 正文\n\n第一条：把收入忘掉。\n\n第二条：花完不心疼。\n\n## 话题标签\n\n#理财 #消费观\n\n## 发布后数据\n\n草稿已推-小红书: 2026-10-27 10:00\n`

test('手改稿：标题写 H1、正文整段替换，其余段落与机器读数一个字不动', () => {
  const root = hubRoot()
  try {
    const rel = 'content/Projects/发布排期/小红书/待发布/忘掉收入.md'
    const abs = article(root, rel, XHS_MD)
    const r = writeArticleText(rel, { title: '  新标题  ', copy: '只留一条：把收入忘掉。' }, root)
    assert.deepEqual(r.changed, ['标题', '正文'])
    const md = readFileSync(abs, 'utf8')
    assert.match(md, /^# 新标题$/m)
    assert.match(md, /## 正文\n\n只留一条：把收入忘掉。\n+\n## 话题标签/)
    assert.ok(md.includes('#理财 #消费观'))
    assert.ok(md.includes('草稿已推-小红书: 2026-10-27 10:00'))
    assert.ok(md.startsWith('---\ntitle: 忘掉收入'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('没改动就不写盘：改回原样 changed 为空，文件时间戳不动', () => {
  const root = hubRoot()
  try {
    const rel = 'content/Projects/发布排期/小红书/待发布/忘掉收入.md'
    const abs = article(root, rel, XHS_MD)
    const r = writeArticleText(rel, { title: '忘掉自己的收入，像小学生一样花钱', copy: '' }, root)
    assert.deepEqual(r.changed, [])
    assert.equal(readFileSync(abs, 'utf8'), XHS_MD)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('短文案形态写自己那段：抖音稿不碰正文，缺段就补在稿尾', () => {
  const root = hubRoot()
  try {
    const rel = 'content/Projects/发布排期/抖音-成长号/已排期/2026-10/2026-10-27-忘掉收入.md'
    const abs = article(root, rel, `# 标题\n\n## 正文\n\n母本正文，不直接发。\n`)
    writeArticleText(rel, { copy: '发出去就这一句。' }, root)
    let md = readFileSync(abs, 'utf8')
    assert.match(md, /## 抖音文案\n\n发出去就这一句。\n$/)
    assert.ok(md.includes('母本正文，不直接发。'))

    
    writeArticleText(rel, { copy: '换成这一句。' }, root)
    md = readFileSync(abs, 'utf8')
    assert.equal((md.match(/## 抖音文案/g) || []).length, 1)
    assert.ok(md.includes('换成这一句。'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('归档区与越界路径一律拒绝，文件不动', () => {
  const root = hubRoot()
  try {
    assert.throws(
      () => writeArticleText('content/Archive/发布排期/小红书/忘掉收入.md', { title: 'x' }, root),
      /R3 违规/,
    )
    assert.throws(() => writeArticleText('content/../../etc/pwd.md', { title: 'x' }, root), /越界/)
    assert.throws(
      () => writeArticleText('content/Projects/发布排期/小红书/待发布/没有这条.md', { title: 'x' }, root),
      /文件不存在/,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('内容形式只认图文与视频：写进上面独立一行，改第二次只换那一行', () => {
  const root = scratch()
  const rel = 'content/Projects/作品/某个作品.md'
  try {
    const abs = join(root, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, '# 某个作品\n\n- 状态：创作中\n- 品牌：\n- 发布账号：小红书 抖音\n')
    assert.equal(setTopicForm(rel, 'video', root).ok, true)
    let md = readFileSync(abs, 'utf8')
    assert.match(md, /^- 内容形式：视频$/m)
    assert.match(md, /^- 发布账号：小红书 抖音$/m)
    assert.equal(setTopicForm(rel, 'image', root).ok, true)
    md = readFileSync(abs, 'utf8')
    assert.equal(md.match(/^- 内容形式：/gm).length, 1)
    assert.match(md, /^- 内容形式：图文$/m)
    assert.throws(() => setTopicForm(rel, 'audio', root), /只有图文与视频/)
    assert.throws(() => setTopicForm('content/Projects/作品/归档/某个作品.md', 'video', root), /只能操作 作品/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('旧稿还是旧键名（内容形式／发布账号）时照样读得到，改完只留新键名那一行', () => {
  const root = scratch()
  const rel = 'content/Projects/作品/老卡.md'
  try {
    const abs = join(root, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, '# 老卡\n\n- 状态：创作中\n- 归属品牌：醒醒老己小程序\n- 产出形态：视频\n- 立项平台：小红书 抖音\n')
    assert.equal(setTopicForm(rel, 'image', root).ok, true)
    const md = readFileSync(abs, 'utf8')
    
    assert.match(md, /^- 内容形式：图文$/m)
    assert.equal(/产出形态/.test(md), false)
    assert.equal(md.match(/^- 内容形式：/gm).length, 1)
    
    assert.equal(/立项平台：小红书 抖音/.test(md), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('送去创作按作品上「品牌」那一行取数：品牌随立项写进每一版稿', () => {
  const root = hubRoot()
  try {
    const rel = 'content/Projects/作品/某个作品.md'
    article(root, rel, '# 某个作品\n\n- 状态：待创作\n- 来源：自有产品推广\n- 归属品牌：醒醒老己小程序\n- 立项平台：\n')
    const r = promoteTopic(rel, undefined, root)
    assert.equal(r.ok, true)
    assert.deepEqual(r.platforms, ['小红书', '抖音-成长号'])
    for (const d of r.drafts) {
      assert.ok(!d.skipped, `版式没建出来：${d.skipped}`)
      assert.match(readFileSync(join(root, d.rel), 'utf8'), /^- (?:品牌|归属品牌)：醒醒老己小程序$/m)
    }
    
    const card = readFileSync(join(root, rel), 'utf8')
    assert.match(card, /^- 状态：创作中$/m)
    assert.match(card, /^- 发布账号：小红书 抖音-成长号$/m)
    assert.match(card, /^- (?:品牌|归属品牌)：醒醒老己小程序$/m)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('送去创作读旧键名「品牌」的作品：品牌仍然带进每一版稿', () => {
  const root = hubRoot()
  try {
    const rel = 'content/Projects/作品/老作品.md'
    article(root, rel, '# 老作品\n\n- 状态：待创作\n- 来源：自有产品推广\n- 归属品牌：醒醒老己小程序\n- 立项平台：\n')
    const r = promoteTopic(rel, undefined, root)
    assert.equal(r.ok, true)
    for (const d of r.drafts) {
      assert.ok(!d.skipped, `版式没建出来：${d.skipped}`)
      assert.match(readFileSync(join(root, d.rel), 'utf8'), /^- (?:品牌|归属品牌)：醒醒老己小程序$/m)
    }
    const card = readFileSync(join(root, rel), 'utf8')
    
    assert.match(card, /^- 发布账号：小红书 抖音-成长号$/m)
    assert.match(card, /^- (?:品牌|归属品牌)：醒醒老己小程序$/m)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})



test('发布账号清单切分：空格、顿号、逗号都切成账号 id，空串得空列表', () => {
  assert.deepEqual(splitAccountList('小红书 抖音 公众号'), ['小红书', '抖音', '公众号'])
  assert.deepEqual(splitAccountList('小红书、抖音、公众号、快手、视频号'), ['小红书', '抖音', '公众号', '快手', '视频号'])
  assert.deepEqual(splitAccountList('小红书，抖音, 公众号'), ['小红书', '抖音', '公众号'])
  assert.deepEqual(splitAccountList(' 小红书 、 抖音 '), ['小红书', '抖音'])
  assert.deepEqual(splitAccountList(''), [])
  assert.deepEqual(splitAccountList(null), [])
  assert.deepEqual(splitAccountList(undefined), [])
})

test('送去创作收顿号串的账号清单：照样建版，写回作品上规范成空格分隔', () => {
  const root = hubRoot()
  try {
    const rel = 'content/Projects/作品/某个作品.md'
    article(root, rel, '# 某个作品\n\n- 状态：待创作\n- 来源：自有产品推广\n- 发布账号：\n')
    const r = promoteTopic(rel, '小红书、抖音-成长号', root)
    assert.equal(r.ok, true)
    assert.deepEqual(r.platforms, ['小红书', '抖音-成长号'])
    assert.match(readFileSync(join(root, rel), 'utf8'), /^- 发布账号：小红书 抖音-成长号$/m)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})



const WHOLE_DRAFT_FILES = [
  'content/Projects/发布排期/小红书/待发布/一桌子人.md',
  'content/Projects/发布排期/抖音-成长号/待发布/一桌子人.md',
  'content/Projects/发布排期/抖音-成长号/已排期/2026-11/2026-11-07-一桌子人.md',
  
  'content/Projects/发布排期/视频号-旧号/待发布/一桌子人.md',
]

test('删整份草稿：待发布 + 已排期、所有账号的同名稿一起删，作品归档，别条作品不动', () => {
  const root = hubRoot()
  try {
    for (const rel of WHOLE_DRAFT_FILES) article(root, rel, '# 一桌子人\n\n## 正文\n\n稿。\n')
    const cardRel = 'content/Projects/作品/一桌子人.md'
    article(root, cardRel, '# 一桌子人\n\n- 状态：创作中\n- 发布账号：小红书 抖音-成长号\n')
    const other = 'content/Projects/发布排期/小红书/待发布/另一条作品.md'
    article(root, other, '# 另一条作品\n')

    const out = deleteTopicDrafts('一桌子人', 'Projects/作品/一桌子人.md', root)
    assert.equal(out.ok, true)
    assert.equal(out.count, 4)
    for (const rel of WHOLE_DRAFT_FILES) assert.equal(existsSync(join(root, rel)), false, `${rel} 没删掉`)
    assert.equal(existsSync(join(root, other)), true, '别条作品被误删')
    assert.equal(existsSync(join(root, cardRel)), false)
    assert.equal(existsSync(join(root, 'content/Projects/作品/归档/一桌子人.md')), true)
    assert.match(out.archived, /归档\/一桌子人\.md$/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('删整份草稿：稿名越界、作品不存在时一个文件都不动', () => {
  const root = hubRoot()
  try {
    for (const rel of WHOLE_DRAFT_FILES) article(root, rel, '# 一桌子人\n')
    const cardRel = 'content/Projects/作品/一桌子人.md'
    article(root, cardRel, '# 一桌子人\n\n- 状态：创作中\n')
    assert.throws(() => deleteTopicDrafts('../别的作品', '', root), /稿名不对/)
    assert.throws(() => deleteTopicDrafts('一桌子人', 'Projects/作品/不存在的卡.md', root), /文件不存在/)
    for (const rel of WHOLE_DRAFT_FILES) assert.equal(existsSync(join(root, rel)), true)
    assert.equal(existsSync(join(root, cardRel)), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('稿上「- 配图模板：」随配图 sidecar 带出', () => {
  const root = scratch()
  try {
    const rel = 'content/Projects/发布排期/小红书/待发布/一桌子人.md'
    const abs = join(root, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    mkdirSync(join(root, 'content/Projects/配图'), { recursive: true })
    writeFileSync(join(root, 'content/Projects/配图/yizhuozi.json'), JSON.stringify({ slug: 'yizhuozi', pages: [{ layout: 'items' }] }))
    writeFileSync(abs, '# 一桌子人\n\n## 创作信息\n\n- 品牌：醒醒老己\n- 配图模板：clean-list\n\n配图数据：yizhuozi.json\n\n## 备忘录正文\n\n第一段。\n')
    const a = readCardSidecar(rel, root)
    assert.equal(a.data.slug, 'yizhuozi')
    assert.equal(a.declaredTemplate, 'clean-list')
    writeFileSync(abs, readFileSync(abs, 'utf8').replace(/^- 配图模板：.*\n/m, ''))
    assert.equal(readCardSidecar(rel, root).declaredTemplate, '')
    assert.equal(declaredCardTemplate('# 没写模板的稿\n'), '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('直接发布成功标记：写「就地已发-<账号>」一行本地时间，再标只换那一行，归档与缺文件如实拒绝', () => {
  const root = hubRoot()
  try {
    const rel = 'content/Projects/发布排期/小红书/待发布/忘掉收入.md'
    const abs = article(root, rel, XHS_MD)
    assert.deepEqual(markPublished(rel, '小红书', root), { ok: true })
    const md = readFileSync(abs, 'utf8')
    assert.match(md, /^- 就地已发-小红书：\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/m)
    assert.ok(md.includes('草稿已推-小红书: 2026-10-27 10:00'), '原草稿已推行不动')
    assert.deepEqual(markPublished(rel, '小红书', root), { ok: true })
    assert.equal((readFileSync(abs, 'utf8').match(/就地已发-小红书/g) || []).length, 1, '再标只换那一行')
    assert.deepEqual(markPublished('content/Projects/发布排期/小红书/待发布/没有这条.md', '小红书', root), { ok: false, error: '文件不存在' })
    assert.throws(() => markPublished('content/Archive/发布排期/小红书/x.md', '小红书', root), /R3 违规/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})



function copyRoot() {
  const root = scratch()
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
    { id: '公众号', platform: '公众号', key: 'mp' },
    { id: '小红书', platform: '小红书', key: 'xhs' },
  ]))
  article(root, 'content/Projects/作品/甲.md', '# 甲\n\n- 状态：创作中\n- 归属品牌：醒醒老己\n- 发布账号：公众号 小红书\n')
  return root
}

test('添加平台照原稿复制：图片与正文一起带过去，只换段名', () => {
  const root = copyRoot()
  try {
    const srcRel = 'content/Projects/发布排期/公众号/待发布/2026-12-13-甲.md'
    article(root, srcRel, `# 甲

## 创作信息

- 品牌：醒醒老己
- 发布账号：公众号
- 灵感来源：甲
- 配图数据：\`content/Projects/配图/甲.json\`
- 配图成品：\`public/cards/甲/01.png\`–\`07.png\`

## 贴图描述

第一段。

#活动话题

## 发布配置

- 挂链：\`#小程序://醒醒老己/abc\`
`)
    const r = promoteTopic('content/Projects/作品/甲.md', ['公众号', '小红书'], root, { copyFrom: srcRel })
    const draft = r.drafts.find((d) => d.platform === '小红书')
    const md = readFileSync(join(root, draft.rel), 'utf8')
    assert.match(md, /^# 甲$/m)
    assert.match(md, /^## 备忘录正文\n\n第一段。$/m, '正文原样搬进目标平台的段')
    assert.match(md, /^## 话题标签\n\n#活动话题$/m, '公众号写在描述末尾的话题，换到小红书要进话题栏')
    assert.match(md, /^- 配图数据：`content\/Projects\/配图\/甲\.json`$/m, '配图声明跟着走，图一落地就挂上')
    assert.match(md, /^- 配图成品：/m)
    assert.match(md, /^- 发布账号：小红书$/m)
    assert.doesNotMatch(md, /## 发布配置/, '小红书不挂小程序链接')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('添加平台复制到公众号：话题留在贴图描述里，公众号没有话题栏', () => {
  const root = copyRoot()
  try {
    const srcRel = 'content/Projects/发布排期/小红书/待发布/甲.md'
    article(root, srcRel, `# 甲

## 备忘录正文

第一段。

#活动话题
`)
    const r = promoteTopic('content/Projects/作品/甲.md', ['小红书', '公众号'], root, { copyFrom: srcRel })
    const md = readFileSync(join(root, r.drafts.find((d) => d.platform === '公众号').rel), 'utf8')
    assert.match(md, /^## 贴图描述\n\n第一段。\n\n#活动话题$/m, '公众号把话题写在描述里一起发')
    assert.match(md, /## 话题标签\n\n## 首评引导/, '公众号不另开话题栏')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('添加平台复制到公众号：正文落贴图描述，发布配置整段带过去', () => {
  const root = copyRoot()
  try {
    const srcRel = 'content/Projects/发布排期/小红书/待发布/甲.md'
    article(root, srcRel, `# 甲

## 创作信息

- 品牌：醒醒老己
- 发布账号：小红书
- 配图数据：content/Projects/配图/甲.json

## 备忘录正文

第一段。

## 话题标签

#活动话题

## 首评引导

评论区聊聊。
`)
    const r = promoteTopic('content/Projects/作品/甲.md', ['小红书', '公众号'], root, { copyFrom: srcRel })
    const draft = r.drafts.find((d) => d.platform === '公众号')
    const md = readFileSync(join(root, draft.rel), 'utf8')
    assert.match(md, /^## 贴图描述\n\n第一段。$/m)
    assert.match(md, /^## 话题标签\n\n#活动话题$/m)
    assert.match(md, /^## 首评引导\n\n评论区聊聊。$/m)
    assert.match(md, /^- 配图数据：content\/Projects\/配图\/甲\.json$/m)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('已有带日期前缀的稿时不再建一份同名空稿，别的平台照常复制', () => {
  const root = copyRoot()
  try {
    const srcRel = 'content/Projects/发布排期/公众号/待发布/2026-12-13-甲.md'
    article(root, srcRel, '# 甲\n\n## 贴图描述\n\n第一段。\n')
    const r = promoteTopic('content/Projects/作品/甲.md', ['公众号', '小红书'], root, { copyFrom: srcRel })
    const mp = r.drafts.find((d) => d.platform === '公众号')
    assert.equal(mp.rel, srcRel, '报回已有的那一份')
    assert.equal(mp.skipped, '已有稿')
    assert.ok(!existsSync(join(root, 'content/Projects/发布排期/公众号/待发布/甲.md')), '不许再落一份空稿')
    const xhs = r.drafts.find((d) => d.platform === '小红书')
    assert.ok(!xhs.skipped, '缺的那一版照常复制')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
