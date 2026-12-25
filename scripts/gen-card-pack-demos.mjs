
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readPacks, validatePacks, buildDraft } from './card-packs-core.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'examples/card-packs')
const CHECK_ONLY = process.argv.includes('--check')

const readJson = async (rel) => JSON.parse(await readFile(join(ROOT, rel), 'utf8'))
const packs = await readPacks(ROOT)
const layouts = await readJson('config/card-layouts.json')
const themes = await readJson('config/card-themes.json')

const { violations, warnings } = await validatePacks({
  root: ROOT, packs, layouts, themes, templatesDir: join(ROOT, 'templates/cards'),
})
if (warnings.length) for (const w of warnings) console.warn(`[packs] 提示：${w}`)
if (violations.length) {
  console.error(`[packs] ${violations.length} 处硬错，先修再展开：`)
  for (const v of violations) console.error(`  - ${v}`)
  process.exit(1)
}

if (!CHECK_ONLY) await mkdir(OUT, { recursive: true })

const rows = []
for (const pack of packs.packs) {
  const card = buildDraft(pack, { layouts, brand: '' })
  const needsImg = card.pages.map((p, i) => (p.layout === 'shot' || p.layout === 'product-hero' ? i + 1 : 0)).filter(Boolean)
  if (!CHECK_ONLY) {
    await writeFile(join(OUT, `${pack.key}.json`), `${JSON.stringify(card, null, 2)}\n`)
  }
  rows.push({ pack: pack.label, key: pack.key, pages: card.pages.length, needsImg, theme: card.theme.id })
}

console.log(`[packs] ${rows.length} 个内容类型包${CHECK_ONLY ? '校验通过（未落盘）' : `已展开到 examples/card-packs/`}`)
for (const r of rows) {
  const img = r.needsImg.length ? ` · 待填图：第 ${r.needsImg.join('、')} 页` : ''
  console.log(`  ${r.pack.padEnd(9)} ${String(r.pages).padStart(2)} 页 · ${r.theme}${img}`)
}
if (!CHECK_ONLY) {
  console.log('\n渲染其中一份：')
  console.log('  npm run render:card -- --args --card examples/card-packs/knowledge.json')
}
