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


const LEGACY = {
  layout: 'cover',
  title: [['忘掉自己的收入', 'hot'], ['像小学生一样花钱', 'pale']],
  echo: '**真正的放松，不是花钱。**',
  items: [{ zh: '**每天放学按时回家**', en: 'Go straight home after school' }],
}

test('旧配图不注入皮肤：没写 theme 就一个字都不加', async () => {
  const t = resolveTheme(THEMES, undefined)
  assert.equal(t.css, '')
  assert.deepEqual(t.warnings, [])
  const html = await buildPageHtml({ root: ROOT, templatesDir: TDIR, page: LEGACY, index: 0, total: 1, brand: 'x', themeCss: t.css })
  assert.ok(!html.includes(':root{'), '不写 theme 的条目不许出现皮肤层，否则老稿子会跟着变样')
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

test('品牌套件压在主题之上、配图手改之下；没选主题时只注入品牌那几格', () => {
  const product = { name: 'X', colors: { '--accent': '#123456', '--page': '#000000' }, font: 'serif' }
  const kit = brandKit(product, THEMES)
  assert.equal(kit.font, THEMES.fonts.find((f) => f.key === 'serif').stack)

  const over = resolveTheme(THEMES, { id: 'mono-hard', colors: { '--accent': '#abcdef' } }, kit)
  assert.match(over.css, /--page:#000000/, '品牌填的底色要盖过主题')
  assert.match(over.css, /--accent:#abcdef/, '配图上手改过的颜色最大')
  assert.match(over.css, /--ink:#000000/, '品牌没填的那几格照旧走主题')
  assert.ok(over.css.includes('--font:Georgia'), '字体 key 要换成真字体栈')

  const bare = resolveTheme(THEMES, undefined, kit)
  assert.equal(bare.id, '')
  assert.deepEqual(bare.css.match(/--[\w-]+:/g).sort(), ['--accent:', '--font:', '--page:'], '没选主题就不许把整套默认皮塞进来')

  
  assert.equal(resolveTheme(THEMES, undefined, brandKit({ name: 'X' }, THEMES)).css, '')
  assert.equal(resolveTheme(THEMES, undefined, brandKit(undefined, THEMES)).css, '')
  
  const dirty = resolveTheme(THEMES, undefined, { colors: { '--nope': '#fff', '--ink': 'javascript:x' } })
  assert.ok(!dirty.css.includes('--nope'))
  assert.ok(!dirty.css.includes('javascript'))
  assert.equal(dirty.warnings.length, 2)
})

test('预览图指纹：皮肤 token、版式 HTML、示例文案任一变化都要变', async () => {
  const tpl = TPLS.templates.find((t) => t.key === 'bilingual-magazine')
  const base = await templateFingerprint({ template: tpl, themes: THEMES, demo: DEMO, templatesDir: TDIR })

  const themes2 = JSON.parse(JSON.stringify(THEMES))
  themes2.themes.find((t) => t.key === tpl.theme).tokens['--ink'] = '#000001'
  assert.notEqual(await templateFingerprint({ template: tpl, themes: themes2, demo: DEMO, templatesDir: TDIR }), base,
    '改一个颜色项还沿用旧预览图，等于拿旧图冒充新皮')

  const demo2 = JSON.parse(JSON.stringify(DEMO))
  demo2.templates['bilingual-magazine'].body.items[0].zh = '换了个说法'
  assert.notEqual(await templateFingerprint({ template: tpl, themes: THEMES, demo: demo2, templatesDir: TDIR }), base)

  const dir = join(tmpdir(), `card-core-fp-${process.pid}`)
  mkdirSync(dir, { recursive: true })
  try {
    for (const n of new Set(Object.values(tpl.layouts))) writeFileSync(join(dir, `${n}.html`), readFileSync(join(TDIR, `${n}.html`), 'utf8'))
    assert.equal(await templateFingerprint({ template: tpl, themes: THEMES, demo: DEMO, templatesDir: dir }), base,
      '同样内容换目录算出来的指纹必须一致')
    writeFileSync(join(dir, 'bilingual-mag-page.html'), readFileSync(join(dir, 'bilingual-mag-page.html'), 'utf8') + '\n/* 改了行距 */\n')
    assert.notEqual(await templateFingerprint({ template: tpl, themes: THEMES, demo: DEMO, templatesDir: dir }), base,
      '版式 HTML 改了必须重渲预览图')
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
  
  assert.equal(resolveTheme(THEMES, { colors: { '--nope': '#fff' } }).warnings[0].rule, '未知颜色项')
  assert.equal(resolveTheme(THEMES, {}).css, '')
})

test('封面只硬求标题：原帖是一句大字时缺副句和要点只提示，不拦渲染', () => {
  const card = {
    slug: 't', intent: 'value',
    pages: [
      { layout: 'cover', title: [['把事情做小']] },
      { layout: 'closing', kicker: '写在最后', head: [['先做起来']], lines: [{ zh: '能上线的东西比计划值钱' }] },
    ],
  }
  const { violations, warnings } = checkCard(card)
  assert.ok(!violations.some((v) => v.rule === '封面缺副句' || v.rule === '封面缺核心观点'))
  assert.ok(warnings.some((w) => w.rule === '封面缺副句'))
  assert.ok(warnings.some((w) => w.rule === '封面缺核心观点'))
  
  const noTitle = { slug: 't', intent: 'value', pages: [{ layout: 'cover', echo: '一句话' }] }
  assert.ok(checkCard(noTitle).violations.some((v) => v.rule === '封面缺标题'))
})

test('跨页复读同一句中文会打回', () => {
  const line = '把普通日子，慢慢过成真正属于你的人生。'
  const card = {
    slug: 't', intent: 'value',
    pages: [
      { layout: 'points', title: [['a']], items: [{ zh: line }] },
      { layout: 'points', title: [['b']], items: [{ zh: `前面一句。${line}` }] },
    ],
  }
  assert.ok(checkCard(card).violations.some((v) => v.rule === '跨页复读'))
})

test('内页英文题头全篇同一句会打回', () => {
  const card = {
    slug: 't', intent: 'value',
    pages: [
      { layout: 'illustrated-cover', title: [['钩子']], img: 'x.png', titleEn: ['Series Title'], items: [{ zh: '封面一句足够长了吧' }] },
      { layout: 'points', title: [['一']], titleEn: ['Same Everywhere'], items: [{ zh: '第一页正文足够长了' }] },
      { layout: 'points', title: [['二']], titleEn: ['Same Everywhere'], items: [{ zh: '第二页正文足够长了' }] },
    ],
  }
  assert.ok(checkCard(card).violations.some((v) => v.rule === '英文题头重复'))
})

test('高度复刻声明后纯字封面直接不过', () => {
  const plain = {
    slug: 't', intent: 'value', visualRemake: true,
    pages: [
      { layout: 'cover', title: [['钩子']] },
      { layout: 'closing', kicker: '写在最后', head: [['收']], lines: [{ zh: '一句' }] },
    ],
  }
  assert.ok(checkCard(plain).violations.some((v) => v.rule === '封面缺画面'))
  const withArt = {
    slug: 't', intent: 'value', visualRemake: true,
    pages: [
      { layout: 'illustrated-cover', title: [['钩子']], img: 'public/materials/x.png', items: [{ zh: '一句' }] },
      { layout: 'closing', kicker: '写在最后', head: [['收']], lines: [{ zh: '一句' }] },
    ],
  }
  assert.ok(!checkCard(withArt).violations.some((v) => v.rule === '封面缺画面'))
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
  
  for (const good of ['这套闭环我们自己在跑', '随着你用得越来越多，它就顺手了', '不是花钱，是买时间']) {
    assert.ok(!checkCard(card(good)).violations.some((v) => v.rule === 'AI 套话'), `误伤：${good}`)
  }
})

test('内部自证/工程标签印上图会打回，正常出处不误伤', () => {
  const card = (src) => ({
    slug: 't', intent: 'value',
    pages: [
      { layout: 'cover', title: [['开不开第三个账号', 'hot']], echo: '先说结论', items: [{ zh: '一句话', src }] },
      { layout: 'closing', kicker: '写在最后', head: [['先把一个账号打透']], lines: [{ zh: '能上线的东西比计划值钱' }] },
    ],
  })
  for (const bad of ['界面实测', '题库规则', '玩法规则', '真机截图与题库原文', 'config/products.json', 'packages/core/src/games.ts']) {
    assert.ok(checkCard(card(bad)).violations.some((v) => v.rule === '内部标签外露'), `没拦住：${bad}`)
  }
  for (const good of ['真心话 · 轻松 · 朋友', '读书笔记', '五次计划复盘记录', '题库共 747 道题']) {
    assert.ok(!checkCard(card(good)).violations.some((v) => v.rule === '内部标签外露'), `误伤：${good}`)
  }
  const pageSrc = {
    slug: 't', intent: 'promo',
    pages: [
      { layout: 'cover', title: [['开局']], echo: '一句话', items: [{ zh: '一句话' }] },
      { layout: 'prod-closing', title: [['收']], src: '真机截图与题库原文；末页小程序码扫码即开。', items: [{ zh: '一句话' }] },
    ],
  }
  assert.ok(checkCard(pageSrc).violations.some((v) => v.rule === '内部标签外露' && v.page === 2))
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
  
  const active = TPLS.templates.filter((t) => (!t.status || t.status === 'active') && t.kind !== 'reference')
  assert.ok(active.length <= TPLS.maxActive, `可选模板 ${active.length} 条，超过 maxActive=${TPLS.maxActive}`)
  for (const t of active) {
    assert.ok(!seen.has(t.key), `模板 key 重复：${t.key}`)
    seen.add(t.key)
    assert.ok(!t.theme || THEMES.themes.some((x) => x.key === t.theme), `${t.key} 的配色 ${t.theme} 没添加`)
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

test('单页内容过载与默认模板：双语页超 4 条打回，默认模板为 bilingual-magazine', () => {
  assert.equal(TPLS.default, 'bilingual-magazine')
  const overloaded = {
    slug: 't-overload',
    intent: 'value',
    pages: [
      { layout: 'bilingual-mag-cover', title: [['开局']], items: [{ zh: '一句开场', en: 'Opening line' }] },
      {
        layout: 'bilingual-mag-page',
        title: [['一页塞太多']],
        items: [
          { zh: '第一条长内容说明为什么会溢出画板底部', en: 'First long explanation line that pushes layout height down' },
          { zh: '第二条长内容说明为什么会溢出画板底部', en: 'Second long explanation line that pushes layout height down' },
          { zh: '第三条长内容说明为什么会溢出画板底部', en: 'Third long explanation line that pushes layout height down' },
          { zh: '第四条长内容说明为什么会溢出画板底部', en: 'Fourth long explanation line that pushes layout height down' },
          { zh: '第五条长内容直接被切掉一半', en: 'Fifth item gets clipped off the bottom of the canvas' },
        ],
      },
    ],
  }
  const { violations } = checkCard(overloaded)
  assert.ok(violations.some((v) => v.rule === '单页内容过载' && v.page === 2))
})
