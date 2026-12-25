
const fs = await import('node:fs/promises')
const path = await import('node:path')
const { pathToFileURL } = await import('node:url')


const flag = (name) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? '' : process.argv[i + 1]
}

const cardArg = flag('--card')

const params = cardArg ? {} : JSON.parse(await fs.readFile('/tmp/media-hub-render.json', 'utf8').catch(() => '{}'))
const ROOT = params.root || process.env.MEDIA_HUB_ROOT || process.cwd()
const DATA_ROOT = process.env.MEDIA_HUB_USER_WORKSPACE || ROOT
const CARD_JSON = cardArg ? path.resolve(DATA_ROOT, cardArg) : params.cardJson || (params.cardRel ? path.join(DATA_ROOT, params.cardRel) : '')
if (!CARD_JSON) {
  console.log(JSON.stringify({ ok: false, error: '缺少 --card <配图 json路径>（或 /tmp/media-hub-render.json 里的 cardJson/cardRel）' }))
  process.exit(1)
}

const ONLY = (flag('--only') || '').split(',').map((s) => Number(s.trim())).filter((n) => n >= 1)

const WATERMARK = flag('--watermark')

const C = await import(pathToFileURL(path.join(ROOT, 'scripts/card-core.mjs')).href)
const card = JSON.parse(await fs.readFile(CARD_JSON, 'utf8'))

const BRAND = card.brand || ''

const readJson = async (rel) => JSON.parse(await fs.readFile(path.join(ROOT, rel), 'utf8').catch(() => 'null'))
const THEMES = await readJson('config/card-themes.json')
const LAYOUTS = await readJson('config/card-layouts.json')
const TEMPLATES = await readJson('config/card-templates.json')


async function kitOf(name) {
  if (!name) return { colors: {}, font: '' }
  const { readProducts } = await import(pathToFileURL(path.join(ROOT, 'scripts/products-core.mjs')).href)
  return C.brandKit(readProducts(DATA_ROOT).products.find((p) => p.name === name) || readProducts(ROOT).products.find((p) => p.name === name), THEMES)
}


if (!card.template && !card.visualRemake) {
  const dft = (TEMPLATES?.templates || []).find((t) => t.key === TEMPLATES?.default)
  if (dft) {
    const n = (card.pages || []).length
    card.template = dft.key
    if (!card.theme) card.theme = { id: dft.theme }
    card.pages = (card.pages || []).map((p, i) => {
      const explicitTail = p.pageType === 'closing'
      const existingTail = p.pageType !== 'body' && TEMPLATES.templates.some((t) => (
        t.layouts?.closing === p.layout && t.layouts?.body !== p.layout
      ))
      const role = i === 0 ? 'cover' : i === n - 1 && (explicitTail || existingTail) ? 'closing' : 'body'
      return { ...p, layout: dft.layouts?.[role] || p.layout }
    })
  }
}

const pages = card.pages || null
const TEMPLATES_DIR = path.join(ROOT, 'templates/cards')


const savedTemplate = TEMPLATES.templates?.find((t) => t.key === card.template)
const brandStyle = card.theme?.brandStyle || savedTemplate?.brand
const THEME = C.resolveTheme(THEMES, card.theme, brandStyle ? C.brandKit(brandStyle, THEMES) : await kitOf(card.product))
const gate = pages
  ? (() => {
      const g = C.checkCard(card)
      g.warnings.push(
        ...THEME.warnings,
        ...C.themeLayoutWarnings(LAYOUTS, pages, THEME.id),
        ...C.templateHalfWarnings(TEMPLATES, LAYOUTS, card),
      )
      return g
    })()
  : { violations: [], warnings: [] }

const summarize = C.summarize


const outDir = path.join(DATA_ROOT, 'public/cards', card.slug)
await fs.mkdir(outDir, { recursive: true })

if (gate.violations.length) {
  console.log(JSON.stringify({ ok: false, phase: 'gate', slug: card.slug, violations: gate.violations, warnings: gate.warnings, error: summarize(gate.violations) }))
  process.exit(1)
}

const task = await taskSpace('media-hub 配图渲染')
const page = task.page('p1')
await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1242, height: 1660, deviceScaleFactor: 1, mobile: false })

const images = []
const rendered = []
const overflowViolations = []
const has = C.hasFile
if (pages) {
  for (let i = 0; i < pages.length; i++) {
    const png = path.join(outDir, `${String(i + 1).padStart(2, '0')}.png`)
    
    if (ONLY.length && !ONLY.includes(i + 1) && (await has(png))) {
      images.push(png)
      continue
    }
    const tmp = `/tmp/media-hub-card-${card.slug}-${i + 1}.html`
    await fs.writeFile(tmp, await C.buildPageHtml({
      root: DATA_ROOT, templatesDir: TEMPLATES_DIR, page: pages[i], index: i, total: pages.length, brand: BRAND, themeCss: THEME.css, watermark: WATERMARK,
    }))
    const ov = await C.shootPage(page, tmp, png, { checkOverflow: true })
    if (ov?.overflowY > 8 || ov?.overflowX > 8) {
      overflowViolations.push({
        page: i + 1,
        rule: '画面文字溢出',
        detail: `第 ${i + 1} 页内容超出画板${ov.overflowY > 8 ? `底部 ${ov.overflowY}px` : `右侧 ${ov.overflowX}px`}${ov.clippedEl ? `（「${ov.clippedEl}…」被截断）` : ''}——请精简本页条目数或字数后重渲`,
      })
    }
    images.push(png)
    rendered.push(i + 1)
  }
} else {
  
  const tpl = await fs.readFile(path.join(ROOT, 'templates/reverse-card.html'), 'utf8')
  const items = (card.lines || []).map((l, i) => `<li><span class="no">${i + 1}</span><span>${C.esc(l)}</span></li>`).join('\n')
  const q = C.esc(card.question || card.title || '')
  const hl = card.highlight ? C.esc(card.highlight) : ''
  const title = hl && q.includes(hl) ? q.replace(hl, `<span class="hl">${hl}</span>`) : q
  const html = tpl
    .replace('__TITLE__', title)
    .replace('__SERIES__', C.esc(card.series || ''))
    .replace('__ITEMS__', items)
    .replace('__FOOT__', C.esc(card.foot || BRAND))
  const tmp = `/tmp/media-hub-card-${card.slug}.html`
  await fs.writeFile(tmp, html)
  const png = path.join(outDir, `${card.slug}.png`)
  await C.shootPage(page, tmp, png)
  images.push(png)
  rendered.push(1)
}
await task.finish({ keep: [] })


const imgViolations = [...overflowViolations, ...(await C.verifyImages(images, pages ? pages.length : null))]

const cover1x1 = path.join(outDir, 'cover-1x1.png')
if (images[0]) {
  try {
    await C.writeCover1x1(images[0], cover1x1)
  } catch (e) {
    console.log(JSON.stringify({ ok: false, phase: 'cover1x1', slug: card.slug, error: String(e.message || e) }))
    process.exit(1)
  }
}
await fs.writeFile(path.join(outDir, 'manifest.json'), JSON.stringify({
  slug: card.slug,
  images,
  ...(images[0] ? { cover1x1 } : {}),
}, null, 2))
if (imgViolations.length) {
  console.log(JSON.stringify({ ok: false, phase: 'images', slug: card.slug, violations: imgViolations, warnings: gate.warnings, error: summarize(imgViolations) }))
  process.exit(1)
}
console.log(JSON.stringify({ ok: true, slug: card.slug, template: card.template || '', pages: images.length, rendered, images, cover1x1: images[0] ? cover1x1 : '', warnings: gate.warnings }))
