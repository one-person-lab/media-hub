#!/usr/bin/env node
/**
 * 无头浏览器配图渲染器（当 Ego Lite 未启动或 IPC 不可达时的本地配图渲染兜底）：
 * - 复用 scripts/card-core.mjs 全套排版规则、主题变量、HTML 拼装与 1:1 封面裁切，不重复实现渲染逻辑。
 * - 严格无头运行，不弹出任何可见窗口，仅渲染本地生成的配图卡片 HTML。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import {
  brandKit,
  buildPageHtml,
  CARD_SIZE,
  checkCard,
  resolveTheme,
  summarize,
  templateHalfWarnings,
  themeLayoutWarnings,
  verifyImages,
  writeCover1x1,
} from '../card-core.mjs'
import { readProducts } from '../products-core.mjs'

function flag(name) {
  const i = process.argv.indexOf(name)
  return i < 0 ? '' : process.argv[i + 1] || ''
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ].filter(Boolean)
  return candidates.find((p) => existsSync(p)) || undefined
}

async function main() {
  const ROOT = resolve(process.env.MEDIA_HUB_ROOT || process.cwd())
  const cardArg = flag('--card')
  if (!cardArg) {
    console.log(JSON.stringify({ ok: false, error: '缺少 --card <配图 json 路径>' }))
    process.exit(1)
  }

  const cardJsonAbs = resolve(ROOT, cardArg)
  const card = JSON.parse(readFileSync(cardJsonAbs, 'utf8'))
  const readJson = (rel) => {
    try { return JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) } catch { return null }
  }

  const THEMES = readJson('config/card-themes.json') || {}
  const LAYOUTS = readJson('config/card-layouts.json') || {}
  const TEMPLATES = readJson('config/card-templates.json') || {}
  const WATERMARK = flag('--watermark')

  const productObj = card.product ? readProducts(ROOT).products.find((p) => p.name === card.product) : null
  const savedTemplate = TEMPLATES.templates?.find((t) => t.key === card.template)
  const brandStyle = card.theme?.brandStyle || savedTemplate?.brand
  const kit = brandStyle ? brandKit(brandStyle, THEMES) : brandKit(productObj, THEMES)
  const THEME = resolveTheme(THEMES, card.theme, kit)

  const pages = Array.isArray(card.pages) ? card.pages : []
  const gate = pages.length
    ? (() => {
        const g = checkCard(card)
        g.warnings.push(
          ...THEME.warnings,
          ...themeLayoutWarnings(LAYOUTS, pages, THEME.id),
          ...templateHalfWarnings(TEMPLATES, LAYOUTS, card),
        )
        return g
      })()
    : { violations: [], warnings: [] }

  const outDir = join(ROOT, 'public/cards', card.slug)
  mkdirSync(outDir, { recursive: true })

  if (gate.violations.length) {
    console.log(JSON.stringify({ ok: false, phase: 'gate', slug: card.slug, violations: gate.violations, error: summarize(gate.violations) }))
    process.exit(1)
  }

  const executablePath = findChromeExecutable()
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
  const images = []
  const rendered = []

  try {
    const context = await browser.newContext({ viewport: { width: CARD_SIZE.width, height: CARD_SIZE.height }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    const TEMPLATES_DIR = join(ROOT, 'templates/cards')

    for (let i = 0; i < pages.length; i++) {
      const png = join(outDir, `${String(i + 1).padStart(2, '0')}.png`)
      const html = await buildPageHtml({
        root: ROOT,
        templatesDir: TEMPLATES_DIR,
        page: pages[i],
        index: i,
        total: pages.length,
        brand: card.brand || '',
        themeCss: THEME.css,
        watermark: WATERMARK,
      })
      const tmpHtml = `/tmp/media-hub-headless-${card.slug}-${i + 1}.html`
      writeFileSync(tmpHtml, html)
      try {
        await page.goto(`file://${tmpHtml}`, { waitUntil: 'load' })
        await page.evaluate(() => document.fonts?.ready).catch(() => {})
        await page.waitForTimeout(260)
        await page.screenshot({ path: png, type: 'png' })
      } finally {
        rmSync(tmpHtml, { force: true })
      }
      images.push(png)
      rendered.push(i + 1)
    }
  } finally {
    await browser.close()
  }

  const imgViolations = await verifyImages(images, pages.length)
  const cover1x1 = join(outDir, 'cover-1x1.png')
  if (images[0]) {
    await writeCover1x1(images[0], cover1x1)
  }
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify({
    slug: card.slug,
    images,
    ...(images[0] ? { cover1x1 } : {}),
  }, null, 2))

  if (imgViolations.length) {
    console.log(JSON.stringify({ ok: false, phase: 'images', slug: card.slug, violations: imgViolations, error: summarize(imgViolations) }))
    process.exit(1)
  }

  console.log(JSON.stringify({
    ok: true,
    slug: card.slug,
    template: card.template || '',
    pages: images.length,
    rendered,
    images: images.map((p) => `public/cards/${card.slug}/${basename(p)}`),
    cover1x1: images[0] ? `public/cards/${card.slug}/cover-1x1.png` : '',
    warnings: gate.warnings,
  }))
}

main().catch((e) => {
  console.log(JSON.stringify({ ok: false, error: String(e?.message || e) }))
  process.exit(1)
})
