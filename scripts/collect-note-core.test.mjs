import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadAiContext, markSaved, markTopicConverted, writeArticleText, setTopicForm, promoteTopic, deleteTopicDrafts, readCardSidecar, declaredCardTemplate, splitAccountList, markPublished } from './collect-note-core.mjs'

function scratch() {
  return mkdtempSync(join(tmpdir(), 'media-hub-topic-'))
}

test('AI 上下文按任务白名单读取，默认创作不混入定位、评分和未知规范', (t) => {
  const root = scratch()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'content/Knowledge')
  mkdirSync(dir, { recursive: true })
  const contents = {
    '创作规范.md': `创作正文${'完整规范'.repeat(2500)}末尾规则<!-- 隐藏注释 -->`,
    '语气样本.md': '语气参考', '视频创作.md': '视频规范',
    '爆款拆解.md': '拆解规则', '评分体系.md': '评分规则',
    '00-定位.md': '全局作者定位', '00-未知.md': '未知定位',
    '未来新增.md': '未知规则', '_私有.md': '私有规则', 'README.md': '目录说明',
  }
  for (const [file, body] of Object.entries(contents)) writeFileSync(join(dir, file), body)
  const create = loadAiContext(root)
  assert.ok(create.includes(contents['创作规范.md'].replace('<!-- 隐藏注释 -->', '')))
  assert.match(create, /语气参考/)
  assert.doesNotMatch(create, /隐藏注释|视频规范|拆解规则|评分规则|全局作者定位|未知|私有规则|目录说明/)
  for (const form of ['video', 'both']) {
    assert.match(loadAiContext(root, { form }), /视频规范/)
  }
  assert.equal(loadAiContext(root, { task: 'teardown', form: 'video' }), '【Knowledge/爆款拆解.md】\n拆解规则')
  assert.equal(loadAiContext(root, { task: 'review' }), '【Knowledge/评分体系.md】\n评分规则')
  assert.match(loadAiContext(root, { includePositioning: true }), /全局作者定位/)
  assert.doesNotMatch(loadAiContext(root, { includePositioning: 'true' }), /全局作者定位/)
  assert.equal(loadAiContext(root, { task: 'unknown' }), '')
  assert.equal(loadAiContext(join(root, 'empty')), '')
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
    // 重复打标记不报错、不重复写
    assert.deepEqual(markTopicConverted('content/Inbox/爆款采集/douyin/7663451783460703524.md', root), { ok: true, already: true })
    assert.equal(readFileSync(nested, 'utf8').match(/convertedToTopic:/g).length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

/* ==================== 收藏（「我的收藏」页的唯一标记） ==================== */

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
    // 平台子目录外的文件不存在时如实报错，不静默通过
    assert.throws(
      () => markTopicConverted('content/Inbox/爆款采集/douyin/不存在的卡.md', root),
      /文件不存在/,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

/* ==================== 手改一版稿（界面直接编辑正文） ==================== */

/** 账号注册表是 accounts.json；测试用一份假表，绝不碰真仓里那份 */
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

    // 已有段：整段换掉，不追加第二份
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

test('内容形式只认图文与视频：写进卡上独立一行，改第二次只换那一行', () => {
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

test('存量卡还是旧键名（内容形式／发布账号）时照样读得到，改完只留新键名那一行', () => {
  const root = scratch()
  const rel = 'content/Projects/作品/老卡.md'
  try {
    const abs = join(root, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, '# 老卡\n\n- 状态：创作中\n- 归属品牌：醒醒老己小程序\n- 产出形态：视频\n- 立项平台：小红书 抖音\n')
    assert.equal(setTopicForm(rel, 'image', root).ok, true)
    const md = readFileSync(abs, 'utf8')
    // 旧「内容形式」行被换成新「内容形式」行，不留下第二行
    assert.match(md, /^- 内容形式：图文$/m)
    assert.equal(/产出形态/.test(md), false)
    assert.equal(md.match(/^- 内容形式：/gm).length, 1)
    // 「发布账号」那一行还在原位，账号清单没丢
    assert.equal(/立项平台：小红书 抖音/.test(md), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('送去创作按卡上「品牌」那一行取数：品牌随立项写进每一版稿', () => {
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
    // 卡本身：状态翻成创作中、账号清单写回，品牌那一行不动
    const card = readFileSync(join(root, rel), 'utf8')
    assert.match(card, /^- 状态：创作中$/m)
    assert.match(card, /^- 发布账号：小红书 抖音-成长号$/m)
    assert.match(card, /^- (?:品牌|归属品牌)：醒醒老己小程序$/m)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('送去创作读旧键名「品牌」的卡：品牌仍然带进每一版稿', () => {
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
    // 写回卡上的账号行改用新键名
    assert.match(card, /^- 发布账号：小红书 抖音-成长号$/m)
    assert.match(card, /^- (?:品牌|归属品牌)：醒醒老己小程序$/m)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

/* ==================== 账号清单：空格是契约，外部 Agent 手写的顿号/逗号也认 ==================== */

test('发布账号清单切分：空格、顿号、逗号都切成账号 id，空串得空列表', () => {
  assert.deepEqual(splitAccountList('小红书 抖音 公众号'), ['小红书', '抖音', '公众号'])
  assert.deepEqual(splitAccountList('小红书、抖音、公众号、快手、视频号'), ['小红书', '抖音', '公众号', '快手', '视频号'])
  assert.deepEqual(splitAccountList('小红书，抖音, 公众号'), ['小红书', '抖音', '公众号'])
  assert.deepEqual(splitAccountList(' 小红书 、 抖音 '), ['小红书', '抖音'])
  assert.deepEqual(splitAccountList(''), [])
  assert.deepEqual(splitAccountList(null), [])
  assert.deepEqual(splitAccountList(undefined), [])
})

test('送去创作收顿号串的账号清单：照样建版，写回卡上规范成空格分隔', () => {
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

/* ==================== 删整份草稿：这条作品所有平台的稿一起删 ==================== */

const WHOLE_DRAFT_FILES = [
  'content/Projects/发布排期/小红书/待发布/一桌子人.md',
  'content/Projects/发布排期/抖音-成长号/待发布/一桌子人.md',
  'content/Projects/发布排期/抖音-成长号/已排期/2026-11/2026-11-07-一桌子人.md',
  // 已从账号注册表移除的旧号：它那一版也得跟着删
  'content/Projects/发布排期/视频号-旧号/待发布/一桌子人.md',
]

test('删整份草稿：待发布 + 已排期、所有账号的同名稿一起删，作品卡归档，别条作品不动', () => {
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

test('删整份草稿：稿名越界、作品卡不存在时一个文件都不动', () => {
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

test('稿上「- 图卡模板：」随卡片 sidecar 带出：一键同款选的模板不靠会话状态接力', () => {
  const root = scratch()
  try {
    const rel = 'content/Projects/发布排期/小红书/待发布/一桌子人.md'
    const abs = join(root, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    mkdirSync(join(root, 'content/Projects/卡片'), { recursive: true })
    writeFileSync(join(root, 'content/Projects/卡片/yizhuozi.json'), JSON.stringify({ slug: 'yizhuozi', pages: [{ layout: 'items' }] }))
    writeFileSync(abs, '# 一桌子人\n\n## 创作信息\n\n- 品牌：醒醒老己\n- 图卡模板：clean-list\n\n卡片数据：yizhuozi.json\n\n## 备忘录正文\n\n第一段。\n')
    const a = readCardSidecar(rel, root)
    assert.equal(a.data.slug, 'yizhuozi')
    assert.equal(a.declaredTemplate, 'clean-list')
    writeFileSync(abs, readFileSync(abs, 'utf8').replace(/^- 图卡模板：.*\n/m, ''))
    assert.equal(readCardSidecar(rel, root).declaredTemplate, '')
    assert.equal(declaredCardTemplate('# 没写模板的稿\n'), '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('就地发布成功标记：写「就地已发-<账号>」一行本地时间，再标只换那一行，归档与缺文件如实拒绝', () => {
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
