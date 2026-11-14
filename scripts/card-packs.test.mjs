/**
 * 内容类型模板包的守门测试：这八个包是「点了就能出一整稿」的承诺，
 * 任何一处版式缺失、示例违规、页序断头，都该在这里先炸，而不是等渲染器打回。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, access } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PACK_TYPES, readPacks, validatePacks, buildDraft, applyPack, layoutByName, previewPicks,
} from './card-packs-core.mjs'
import { checkCard, buildPageHtml } from './card-core.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const templatesDir = join(ROOT, 'templates/cards')
const readJson = async (rel) => JSON.parse(await readFile(join(ROOT, rel), 'utf8'))

const fixtures = async () => ({
  packs: await readPacks(ROOT),
  layouts: await readJson('config/card-layouts.json'),
  themes: await readJson('config/card-themes.json'),
})

test('正好是用户点名的 8 个内容类型，顺序与命名都不许漂', async () => {
  const { packs } = await fixtures()
  assert.deepEqual(packs.packs.map((p) => p.key), PACK_TYPES)
  const labels = packs.packs.map((p) => p.label)
  assert.deepEqual(labels, ['观点表达', '知识科普', '教程攻略', '清单合集', '测评对比', '种草推荐', '故事经历', '案例数据'])
  for (const p of packs.packs) {
    assert.ok(p.audience.length >= 3, `${p.key} 的适用账号写得太少`)
    assert.ok(p.roles.length >= 6, `${p.key} 的角色不够构成一个完整包`)
    assert.ok(p.sequence.length >= 6, `${p.key} 的标准一稿页数太少`)
  }
})

test('八套配色全部挂在已登记的视觉风格上，默认配色也在词表里', async () => {
  const { themes } = await fixtures()
  const styles = await readJson('config/card-styles.json')
  const keys = new Set(styles.styles.map((s) => s.key))
  assert.ok(keys.has(styles.default), `card-styles.json 的 default「${styles.default}」不在词表里`)
  assert.ok(keys.has('minimal'), '简约是默认风格，不许删')
  for (const t of themes.themes) {
    assert.ok(t.style, `配色「${t.label}」没写 style`)
    assert.ok(keys.has(t.style), `配色「${t.label}」挂到了不存在的风格「${t.style}」`)
  }
  assert.ok(new Set(themes.themes.map((t) => t.style)).size >= 5, '九种风格只用了一两种，等于没分')
})

test('八个包全部通过完整性校验：版式在、字段齐、示例过机械核查、HTML 没有填不上的占位符', async () => {
  const { packs, layouts, themes } = await fixtures()
  const { violations } = await validatePacks({ root: ROOT, packs, layouts, themes, templatesDir })
  assert.deepEqual(violations, [], violations.join('\n'))
})

test('每类都覆盖了用户列出的那组页面类型', async () => {
  const { packs } = await fixtures()
  const labelsOf = (key) => packs.packs.find((p) => p.key === key).roles.map((r) => r.label)
  const need = {
    view: ['观点封面', '论据', '一件真事', '反对与回应', '观点收束'],
    knowledge: ['主题标题封面', '数字标题封面', '问题标题封面', '知识点', '步骤', '解释', '案例', '总结', '行动建议'],
    tutorial: ['步骤说明', '流程图', '操作截图', '注意事项', '避坑总结'],
    listicle: ['Top N 封面', 'Top 10 / 榜单', '工具推荐', '资源合集', '多项内容卡片'],
    review: ['测评封面', '测评维度', '横向对比', '优缺点', '实测记录', '怎么选'],
    recommend: ['推荐封面', '为什么是它', '值得说的三点', '用下来的感受', '适合与别买', '下一步'],
    story: ['故事封面', '故事开场', '故事叙述', '情绪转折', '这件事的意味', '观点总结'],
    data: ['数据封面', '图表', '数据对比', '洞察', '结论'],
  }
  for (const [key, want] of Object.entries(need)) {
    const got = labelsOf(key)
    for (const w of want) assert.ok(got.includes(w), `${key} 缺页面类型「${w}」`)
  }
})

test('展开出来的 8 份样例稿能过内容核查，且每一页都能渲成完整 HTML', async () => {
  const { packs, layouts } = await fixtures()
  for (const pack of packs.packs) {
    const card = buildDraft(pack, { layouts })
    assert.equal(card.pages.length, pack.sequence.length)
    assert.equal(card.theme.id, pack.theme)
    assert.ok(!('template' in card), '包展开的稿子不该写 template，否则渲染器会拿它去查老模板表')
    const check = checkCard(card)
    assert.deepEqual(check.violations, [], `${pack.key}: ${check.violations.map((v) => v.rule).join('、')}`)
    for (const [i, page] of card.pages.entries()) {
      const html = await buildPageHtml({
        root: ROOT, templatesDir, page, index: i, total: card.pages.length, brand: card.brand, themeCss: '',
      })
      assert.ok(!/__[A-Z_0-9]+__/.test(html), `${pack.key} 第 ${i + 1} 页 ${page.layout} 有残留占位符`)
      assert.ok(html.includes('<html'), `${pack.key} 第 ${i + 1} 页没渲出 HTML`)
    }
  }
})

test('__CELLS__ 把 value 写进 --v 与 data-value，柱状图的条长才有唯一事实源', async () => {
  const html = await buildPageHtml({
    root: ROOT, templatesDir, index: 0, total: 1, brand: '', themeCss: '',
    page: { layout: 'chart-bars', title: [['测试']], cells: [{ name: '甲', meta: '单位', value: 14 }], caption: '口径', src: '来源' },
  })
  assert.ok(html.includes('--v:14'), 'value 没写进 --v')
  assert.ok(html.includes('data-value="14"'), 'value 没写进 data-value')
})

test('套用包不改原稿、装不下的页跳过并说明原因', async () => {
  const { packs, layouts } = await fixtures()
  const knowledge = packs.packs.find((p) => p.key === 'knowledge')
  const card = {
    slug: 'x', pages: [
      { layout: 'cover', title: [['标题']], echo: '副句', items: [{ zh: '一条' }] },
      { layout: 'items', title: [['判断']], items: [{ zh: '一条' }, { zh: '二条' }] },
      { layout: 'items', title: [['判断']], items: [{ zh: '一条' }] },
      { layout: 'closing', head: [['收尾']], lines: [{ zh: '一行' }] },
    ],
  }
  const before = JSON.stringify(card)
  const r = applyPack(card, knowledge, layouts)
  assert.equal(JSON.stringify(card), before, 'applyPack 不许原地改传入对象')
  assert.equal(r.data.pack, 'knowledge')
  assert.equal(r.data.theme.id, knowledge.theme)
  assert.equal(r.data.pages.length, card.pages.length, '套用包不改变页数')
  assert.ok(r.changed.length > 0)
  /* 第 2、3 页是纯 items，套到 split / case-study 这类必填字段不同的角色时该被跳过 */
  for (const s of r.skipped) assert.ok(s.why && s.page >= 1)

  const bad = { slug: 'y', pages: [{ layout: 'cover', title: [['只有标题']] }, { layout: 'items', items: [] }] }
  const r2 = applyPack(bad, knowledge, layouts)
  assert.ok(r2.skipped.length > 0, '字段装不下的页必须跳过')
})

test('每个新登记版式的 themeReady 都为 true，主题层不会静默失效', async () => {
  const { packs, layouts } = await fixtures()
  const used = new Set(packs.packs.flatMap((p) => p.roles.map((r) => r.layout)))
  for (const name of used) {
    const def = layoutByName(layouts, name)
    assert.ok(def, `${name} 没登记`)
    assert.notEqual(def.themeReady, false, `${name} 没接主题层`)
  }
})

test('选择器小样挑封面、第二页、收尾页，不取正中那页', () => {
  // 7 页：取 1 / 2 / 7。正中那页（4）可能是「操作截图位」这类空图占位，摆出来等于说这套包没内容
  assert.deepEqual(previewPicks(['01.png', '02.png', '03.png', '04.png', '05.png', '06.png', '07.png']),
    ['01.png', '02.png', '07.png'])
  // 只有两页时不许重复给同一张
  assert.deepEqual(previewPicks(['01.png', '02.png']), ['01.png', '02.png'])
  assert.deepEqual(previewPicks(['01.png']), ['01.png'])
  assert.deepEqual(previewPicks([]), [])
  // manifest.json 之类不是页图，不能被当成小样；乱序进来要按页号排好
  assert.deepEqual(previewPicks(['manifest.json', '03.png', '01.png', '02.png']), ['01.png', '02.png', '03.png'])
})

test('八个包都渲过小样，且三张代表页的文件真在盘上', async () => {
  for (const key of PACK_TYPES) {
    const dir = join(ROOT, 'public/cards', `pack-${key}`)
    const names = await readdir(dir).catch(() => null)
    assert.ok(names, `包「${key}」还没渲过小样：跑 npm run packs:demo 再 render:card`)
    const picks = previewPicks(names)
    assert.equal(picks.length, 3, `包「${key}」的代表页不足三张`)
    for (const n of picks) await access(join(dir, n))
  }
})
