import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  resolveTheme,
  brandKit,
  buildPageHtml,
  checkCard,
  pageTexts,
  themeLayoutWarnings,
  templateHalfWarnings,
  templateFingerprint,
} from './card-core.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const TDIR = join(ROOT, 'templates/cards')
const THEMES = JSON.parse(readFileSync(join(ROOT, 'config/card-themes.json'), 'utf8'))
const LAYOUTS = JSON.parse(readFileSync(join(ROOT, 'config/card-layouts.json'), 'utf8'))
const TPLS = JSON.parse(readFileSync(join(ROOT, 'config/card-templates.json'), 'utf8'))
const DEMO = JSON.parse(readFileSync(join(TDIR, '_demo.json'), 'utf8'))

/** 一份「改造前」的老卡片：没有 theme、没有 template，字段全是当年那套 */
const LEGACY = {
  layout: 'cover',
  title: [['忘掉自己的收入', 'hot'], ['像小学生一样花钱', 'pale']],
  echo: '**真正的放松，不是花钱。**',
  items: [{ zh: '**每天放学按时回家**', en: 'Go straight home after school' }],
}

test('老卡片不注入皮肤：没写 theme 就一个字都不加', async () => {
  const t = resolveTheme(THEMES, undefined)
  assert.equal(t.css, '')
  assert.deepEqual(t.warnings, [])
  const html = await buildPageHtml({ root: ROOT, templatesDir: TDIR, page: LEGACY, index: 0, total: 1, brand: 'x', themeCss: t.css })
  assert.ok(!html.includes(':root{'), '不写 theme 的卡片不许出现皮肤层，否则老稿子会跟着变样')
  assert.ok(html.includes('忘掉自己的收入'))
})

test('写了对应主题才换皮，主题名不认识时按默认渲并如实报', async () => {
  const mono = resolveTheme(THEMES, { id: 'mono-hard' })
  assert.equal(mono.id, 'mono-hard')
  assert.match(mono.css, /--page:#FFFFFF/)
  const html = await buildPageHtml({ root: ROOT, templatesDir: TDIR, page: LEGACY, index: 0, total: 1, brand: 'x', themeCss: mono.css })
  assert.ok(html.includes(':root{--page:#FFFFFF'), '皮肤要真的进 HTML，不能只是算出来')

  const bogus = resolveTheme(THEMES, { id: '不存在的皮' })
  assert.equal(bogus.css, '')
  assert.equal(bogus.warnings[0].rule, '主题不存在')

  const over = resolveTheme(THEMES, { id: 'mono-hard', colors: { '--ink': '#123456', '--nope': '#fff', '--rule-w': '9px' } })
  assert.match(over.css, /--ink:#123456/)
  assert.match(over.css, /--rule-w:9px/)
  assert.ok(!over.css.includes('--nope'), '未添加的颜色项不许进 CSS')
  assert.equal(over.warnings.length, 1)
})

test('品牌套件压在主题之上、卡片手改之下；没选主题时只注入品牌那几格', () => {
  const product = { name: 'X', colors: { '--accent': '#123456', '--page': '#000000' }, font: 'serif' }
  const kit = brandKit(product, THEMES)
  assert.equal(kit.font, THEMES.fonts.find((f) => f.key === 'serif').stack)

  const over = resolveTheme(THEMES, { id: 'mono-hard', colors: { '--accent': '#abcdef' } }, kit)
  assert.match(over.css, /--page:#000000/, '品牌填的底色要盖过主题')
  assert.match(over.css, /--accent:#abcdef/, '卡片上手改过的颜色最大')
  assert.match(over.css, /--ink:#000000/, '品牌没填的那几格照旧走主题')
  assert.ok(over.css.includes('--font:Georgia'), '字体 key 要换成真字体栈')

  const bare = resolveTheme(THEMES, undefined, kit)
  assert.equal(bare.id, '')
  assert.deepEqual(bare.css.match(/--[\w-]+:/g).sort(), ['--accent:', '--font:', '--page:'], '没选主题就不许把整套默认皮塞进来')

  // 品牌什么都没填 = 与改造前逐像素一致
  assert.equal(resolveTheme(THEMES, undefined, brandKit({ name: 'X' }, THEMES)).css, '')
  assert.equal(resolveTheme(THEMES, undefined, brandKit(undefined, THEMES)).css, '')
  // 手改过的 products.json 里塞了脏值：忽略并如实报，不许静默进 CSS
  const dirty = resolveTheme(THEMES, undefined, { colors: { '--nope': '#fff', '--ink': 'javascript:x' } })
  assert.ok(!dirty.css.includes('--nope'))
  assert.ok(!dirty.css.includes('javascript'))
  assert.equal(dirty.warnings.length, 2)
})

test('小样指纹：皮肤 token、版式 HTML、示例文案任一变化都要变', async () => {
  const tpl = TPLS.templates.find((t) => t.key === 'n-view')
  const base = await templateFingerprint({ template: tpl, themes: THEMES, demo: DEMO, templatesDir: TDIR })

  const themes2 = JSON.parse(JSON.stringify(THEMES))
  themes2.themes.find((t) => t.key === tpl.theme).tokens['--ink'] = '#000001'
  assert.notEqual(await templateFingerprint({ template: tpl, themes: themes2, demo: DEMO, templatesDir: TDIR }), base,
    '改一个颜色项还沿用旧小样，等于拿旧图冒充新皮')

  const demo2 = JSON.parse(JSON.stringify(DEMO))
  demo2.points.title[0][0] = '换了个说法'
  assert.notEqual(await templateFingerprint({ template: tpl, themes: THEMES, demo: demo2, templatesDir: TDIR }), base)

  const dir = join(tmpdir(), `card-core-fp-${process.pid}`)
  mkdirSync(dir, { recursive: true })
  try {
    for (const n of new Set(Object.values(tpl.layouts))) writeFileSync(join(dir, `${n}.html`), readFileSync(join(TDIR, `${n}.html`), 'utf8'))
    assert.equal(await templateFingerprint({ template: tpl, themes: THEMES, demo: DEMO, templatesDir: dir }), base,
      '同样内容换目录算出来的指纹必须一致')
    writeFileSync(join(dir, 'points.html'), readFileSync(join(dir, 'points.html'), 'utf8') + '\n/* 改了行距 */\n')
    assert.notEqual(await templateFingerprint({ template: tpl, themes: THEMES, demo: DEMO, templatesDir: dir }), base,
      '版式 HTML 改了必须重渲小样')
    assert.equal(await templateFingerprint({ template: tpl, themes: THEMES, demo: DEMO, templatesDir: dir }),
      await templateFingerprint({ template: tpl, themes: THEMES, demo: DEMO, templatesDir: dir }),
      '同样输入两次算出来的指纹要稳定，否则每次 gen:data 都会判成过期')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('只带颜色的皮也生效：复刻原帖不用先添加一套新皮', () => {
  const t = resolveTheme(THEMES, { colors: { '--page': '#F6F1E7', '--ink': '#1C1A17' } })
  assert.match(t.css, /--page:#F6F1E7/)
  assert.match(t.css, /--ink:#1C1A17/)
  assert.deepEqual(t.warnings, [])
  assert.equal(t.id, '')
  // 野颜色项照样拦，不能借「只写颜色」绕过清单
  assert.equal(resolveTheme(THEMES, { colors: { '--nope': '#fff' } }).warnings[0].rule, '未知颜色项')
  assert.equal(resolveTheme(THEMES, {}).css, '')
})

test('封面只硬求标题：原帖是一句大字时缺 echo 和要点只提示，不拦渲染', () => {
  const card = {
    slug: 't', intent: 'value',
    pages: [
      { layout: 'cover', title: [['把事情做小']] },
      { layout: 'closing', kicker: '写在最后', head: [['先做起来']], lines: [{ zh: '能上线的东西比计划值钱' }] },
    ],
  }
  const { violations, warnings } = checkCard(card)
  assert.ok(!violations.some((v) => v.rule === '封面缺 echo' || v.rule === '封面缺核心观点'))
  assert.ok(warnings.some((w) => w.rule === '封面缺 echo'))
  assert.ok(warnings.some((w) => w.rule === '封面缺核心观点'))
  // 标题还是硬的
  const noTitle = { slug: 't', intent: 'value', pages: [{ layout: 'cover', echo: '一句话' }] }
  assert.ok(checkCard(noTitle).violations.some((v) => v.rule === '封面缺标题'))
})

test('AI 套话在渲染前就被拦下，正常口语不误伤', () => {
  const card = (zh) => ({
    slug: 't', intent: 'value',
    pages: [
      { layout: 'cover', title: [['开不开第三个账号', 'hot']], echo: '先说结论', items: [{ zh }] },
      { layout: 'closing', kicker: '写在最后', head: [['先把一个账号打透']], lines: [{ zh: '能上线的东西比计划值钱' }] },
    ],
  })
  for (const bad of ['综上所述，先发满六十篇', '值得注意的是，封面决定收藏', '让我们一起看看这条路', '不仅更快，而且更稳', '随着 AI 工具的普及，门槛没了']) {
    assert.ok(checkCard(card(bad)).violations.some((v) => v.rule === 'AI 套话'), `没拦住：${bad}`)
  }
  // 口语与正经概念不算：不能把「闭环」「随着用得越来越多」这种正常句子打回
  for (const good of ['这套闭环我们自己在跑', '随着你用得越来越多，它就顺手了', '不是花钱，是买时间']) {
    assert.ok(!checkCard(card(good)).violations.some((v) => v.rule === 'AI 套话'), `误伤：${good}`)
  }
})

test('分栏页的文案进核查与编辑名单：漏了左右栏等于没核', () => {
  const page = DEMO.split
  const labels = pageTexts(page).map(([l]) => l)
  for (const l of ['左栏名', '右栏名', '左栏第1条', '右栏第3条', '结论']) assert.ok(labels.includes(l), `pageTexts 漏了 ${l}`)

  const bad = {
    slug: 't',
    intent: 'value',
    pages: [
      { layout: 'cover', title: [['开不开第三个账号', 'hot']], items: [{ zh: '一句话', en: 'One line' }] },
      {
        layout: 'split',
        title: [['开三个账号，还是把一个打透']],
        left: { name: '三个账号', items: [{ zh: '小红书上看不到' }, { zh: 'B' }, { zh: 'C' }, { zh: 'D' }, { zh: 'E' }, { zh: 'F' }] },
        right: { name: '一个账号', items: [{ zh: '每天上线' }] },
        verdict: '先发满 60 篇',
      },
      { layout: 'closing', kicker: '写在最后', head: [['先把一个账号打透']], lines: [{ zh: '能上线的东西比计划值钱' }] },
    ],
  }
  const { violations } = checkCard(bad)
  assert.ok(violations.some((v) => v.rule === '每页 ≤5 条' && v.page === 2), '左栏 6 条要按分栏规则拦下来')
  assert.ok(violations.some((v) => v.rule === '平台名' && v.page === 2), '左栏里的小红书要被抓到')
})

test('皮肤与版式的搭配添加自洽：模板引用的东西必须真存在且能吃皮', () => {
  const seen = new Set()
  const shapes = new Set(['清单', '观点', '步骤', '测评', '金句', '数据', '知识', '种草', '故事'])
  // 参考模板（kind=reference）只有一个封面图，没有皮也没有版式，不参与这条自洽校验
  const active = TPLS.templates.filter((t) => (!t.status || t.status === 'active') && t.kind !== 'reference')
  assert.ok(active.length <= TPLS.maxActive, `可选模板 ${active.length} 条，超过 maxActive=${TPLS.maxActive}`)
  for (const t of active) {
    assert.ok(!seen.has(t.key), `模板 key 重复：${t.key}`)
    seen.add(t.key)
    assert.ok(THEMES.themes.some((x) => x.key === t.theme), `${t.key} 的皮肤 ${t.theme} 没添加`)
    for (const [role, name] of Object.entries(t.layouts)) {
      const def = LAYOUTS.layouts.find((l) => l.layout === name)
      assert.ok(def, `${t.key} 的 ${role} 版式 ${name} 没添加`)
      assert.equal(def.themeReady, true, `${t.key} 的 ${role} 版式 ${name} 还没接皮肤层，不能进模板目录`)
      assert.equal(def.family, 'value', `${t.key} 用了 ${name}：产品/宣传版式自带皮，不进模板目录`)
    }
    assert.ok(Array.isArray(t.shape) && t.shape.length, `${t.key} 没写适用形态`)
    for (const s of t.shape) assert.ok(shapes.has(s), `${t.key} 的形态「${s}」不在受控词表里`)
    assert.ok(String(t.pick || '').length > 8, `${t.key} 缺 pick：推荐理由不能空`)
  }
  assert.ok(TPLS.templates.some((t) => t.key === TPLS.default), 'default 指向的模板不在目录里')
})

test('没接主题的版式要说是哪一页；prod/promo 现在跟着换皮，不再报', () => {
  const layouts = { layouts: [{ layout: '还没抽变量', themeReady: false }] }
  const warn = themeLayoutWarnings(layouts, [{ layout: '还没抽变量' }], 'mono-hard')
  assert.equal(warn.length, 1)
  assert.match(warn[0].detail, /对它不生效/, '要说清是这一页不吃皮，不是整稿没换成功')
  assert.deepEqual(themeLayoutWarnings(LAYOUTS, [{ layout: 'promo-shot' }, { layout: 'prod-cover' }], 'mono-hard'), [])
  assert.deepEqual(themeLayoutWarnings(LAYOUTS, [{ layout: 'items' }], 'mono-hard'), [])
  assert.deepEqual(themeLayoutWarnings(LAYOUTS, [{ layout: 'items' }], ''), [], '没选主题就不该有提示')
})

test('模板只套了一半要当场说：写了 template 就得逐页版式跟着换', () => {
  const tpl = TPLS.templates.find((t) => t.status !== 'draft' && t.kind !== 'reference')
  const L = tpl.layouts
  const full = { template: tpl.key, pages: [{ layout: L.cover }, { layout: L.body }, { layout: L.closing }] }
  assert.deepEqual(templateHalfWarnings(TPLS, LAYOUTS, full), [], '整套都对，不该有提示')

  // 故意拿一个「存在但不是这条模板要的那个」版式，避免碰上 body 恰好就是 items
  const other = LAYOUTS.layouts.find((x) => x.themeReady && x.family === 'value' && x.layout !== L.body && x.layout !== L.cover && x.layout !== L.closing).layout
  const half = { template: tpl.key, pages: [{ layout: L.cover }, { layout: other }, { layout: L.closing }] }
  const warn = templateHalfWarnings(TPLS, LAYOUTS, half)
  assert.equal(warn.length, 1)
  assert.equal(warn[0].rule, '模板只套了一半')
  assert.equal(warn[0].page, 2, '要点名是哪一页')
  assert.match(warn[0].detail, new RegExp(L.body), '要说清这一页该换成哪个版式')

  const shot = { template: tpl.key, pages: [{ layout: L.cover }, { layout: other, img: 'x.png' }, { layout: L.closing }] }
  assert.deepEqual(templateHalfWarnings(TPLS, LAYOUTS, shot), [], '放真机截图的页本来就不跟随模板')

  assert.equal(templateHalfWarnings(TPLS, LAYOUTS, { template: 'no-such-tpl', pages: [{ layout: 'cover' }] })[0].rule, '模板不存在')
  assert.deepEqual(templateHalfWarnings(TPLS, LAYOUTS, { pages: [{ layout: 'cover' }] }), [], '老稿子没写 template = 没选过，不催')
})
