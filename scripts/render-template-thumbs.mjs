
const fs = await import('node:fs/promises')
const path = await import('node:path')
const { pathToFileURL } = await import('node:url')

const flag = (name) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? '' : process.argv[i + 1]
}
const ALL = process.argv.includes('--all')
const WANT = (flag('--templates') || '').split(',').map((s) => s.trim()).filter(Boolean)

const ROOT = process.cwd()
const C = await import(pathToFileURL(path.join(ROOT, 'scripts/card-core.mjs')).href)
const readJson = async (rel) => JSON.parse(await fs.readFile(path.join(ROOT, rel), 'utf8'))

const TPLS = await readJson('config/card-templates.json')
const THEMES = await readJson('config/card-themes.json')
const LAYOUTS = await readJson('config/card-layouts.json')
const DEMO = await readJson('templates/cards/_demo.json')
const OUT_DIR = path.join(ROOT, 'public/cards/_templates')
const MANIFEST = path.join(OUT_DIR, 'manifest.json')

const pick = (key) => (TPLS.templates || []).find((t) => t.key === key)
const targets = ALL ? (TPLS.templates || []).filter((t) => t.status !== 'archived' && t.kind !== 'reference') : WANT.map(pick).filter(Boolean)
const unknown = WANT.filter((k) => !pick(k))
if (!targets.length) {
  console.log(JSON.stringify({ ok: false, error: unknown.length ? `模板目录里没有：${unknown.join('、')}` : '没指定要渲的模板（--all 或 --templates key,key）' }))
  process.exit(1)
}


const fingerprint = (t) =>
  C.templateFingerprint({ template: t, themes: THEMES, demo: DEMO, templatesDir: path.join(ROOT, 'templates/cards') })

const shotsFor = (t) => {
  const out = []
  const body = C.templateDemo(t, DEMO, 'body')
  if (body) out.push({ index: 1, page: body, file: `${t.key}.png` })
  const cover = C.templateDemo(t, DEMO, 'cover')
  const closing = C.templateDemo(t, DEMO, 'closing')
  if (cover) out.push({ index: 0, page: cover, file: `${t.key}-cover.png` })
  if (closing) out.push({ index: 2, page: closing, file: `${t.key}-closing.png` })
  return out
}

await fs.mkdir(OUT_DIR, { recursive: true })
const prev = JSON.parse(await fs.readFile(MANIFEST, 'utf8').catch(() => '{"items":{}}'))
const task = await taskSpace('media-hub 模板预览图')
const page = await task.page('p1')
await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1242, height: 1660, deviceScaleFactor: 1, mobile: false })

const items = { ...prev.items }
const rendered = []
const failed = []
const warnings = []
for (const t of targets) {
  const shots = shotsFor(t)
  if (shots.length !== 3) {
    failed.push({ key: t.key, error: `缺少封面、正文或尾页的示例` })
    continue
  }
  const theme = C.resolveTheme(THEMES, t.theme ? { id: t.theme } : undefined, C.brandKit(t.brand, THEMES))
  if (t.theme && !theme.css) {
    failed.push({ key: t.key, error: `配色「${t.theme}」不在配色库里` })
    continue
  }
  warnings.push(...C.themeLayoutWarnings(LAYOUTS, shots.map((s) => s.page), theme.id).map((w) => ({ template: t.key, ...w })))
  const sizes = {}
  try {
    for (const s of shots) {
      const html = await C.buildPageHtml({
        root: ROOT,
        templatesDir: path.join(ROOT, 'templates/cards'),
        page: s.page,
        index: s.index,
        total: shots.length,
        brand: t.brand?.name || '',
        themeCss: theme.css,
      })
      const tmp = `/tmp/media-hub-template-${s.file.replace(/\.png$/, '')}.html`
      await fs.writeFile(tmp, html)
      const png = path.join(OUT_DIR, s.file)
      await C.shootPage(page, tmp, png)
      const bad = await C.verifyImages([png], 1)
      if (bad.length) throw new Error(bad.map((v) => v.detail).join('；'))
      sizes[s.file] = (await fs.stat(png)).size
    }
    items[t.key] = {
      fingerprint: await fingerprint(t),
      bytes: sizes[`${t.key}.png`] || 0,
      coverBytes: sizes[`${t.key}-cover.png`] || 0,
    }
    rendered.push(t.key)
  } catch (e) {
    failed.push({ key: t.key, error: String(e?.message || e) })
  }
}
await task.finish({ keep: [] })

await fs.writeFile(MANIFEST, JSON.stringify({ generatedAt: new Date().toISOString(), items }, null, 2) + '\n')
console.log(JSON.stringify({
  ok: !failed.length && rendered.length > 0,
  rendered,
  failed,
  unknown,
  warnings,
  manifest: path.relative(ROOT, MANIFEST),
}))
