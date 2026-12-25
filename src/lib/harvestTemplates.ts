import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})


import { cardThemes, candidateCardTemplates, holdSelfWrite, selectableCardTemplates, type ViralItem } from '../data/store'
import { candidateTheme, nearestExisting, readImage, structureHint, type Reading } from './cardClone'
import { LAYOUT_SHAPE } from './cardDesign'


export function harvestedNoteIds(): Set<string> {
  return new Set(
    [...selectableCardTemplates(), ...candidateCardTemplates()]
      .map((t) => t.source?.noteId || '')
      .filter(Boolean),
  )
}


export function harvestPool(items: ViralItem[]): ViralItem[] {
  const done = harvestedNoteIds()
  return items
    .filter((v) => v.format === 'image' && v.images.length > 0 && !done.has(v.id))
    .slice()
    .sort((a, b) => (b.heat || 0) - (a.heat || 0) || b.publishedAt.localeCompare(a.publishedAt))
}

const toRgb = (h: string): [number, number, number] => {
  const s = String(h || '').replace('#', '')
  const x = s.length === 3 ? s.split('').map((c) => c + c).join('') : s
  return [parseInt(x.slice(0, 2), 16) || 0, parseInt(x.slice(2, 4), 16) || 0, parseInt(x.slice(4, 6), 16) || 0]
}


const colorWord = (r: Reading): string => {
  const [rr, rg, rb] = toRgb(r.accent)
  const max = Math.max(rr, rg, rb)
  const min = Math.min(rr, rg, rb)
  if (max - min < 28) return ''
  let h = 0
  if (max === rr) h = ((rg - rb) / (max - min)) * 60
  else if (max === rg) h = 60 + (2 + (rb - rr) / (max - min)) * 60
  else h = 240 + (4 + (rr - rg) / (max - min)) * 60
  if (h < 0) h += 360
  if (h >= 345 || h < 12) return tt('harvestTpl.colors.red')
  if (h < 40) return tt('harvestTpl.colors.orange')
  if (h < 70) return tt('harvestTpl.colors.yellow')
  if (h < 160) return tt('harvestTpl.colors.green')
  if (h < 200) return tt('harvestTpl.colors.cyan')
  if (h < 255) return tt('harvestTpl.colors.blue')
  if (h < 290) return tt('harvestTpl.colors.purple')
  return tt('harvestTpl.colors.pink')
}


export function nameSkin(r: Reading): string {
  const [rr, rg, rb] = toRgb(r.page)
  const lum = (0.2126 * rr + 0.7152 * rg + 0.0722 * rb) / 255
  const sat = (Math.max(rr, rg, rb) - Math.min(rr, rg, rb)) / (255 * (lum > 0.5 ? 2 - lum : lum) || 1)
  const tone = lum < 0.42 ? tt('harvestTpl.tones.dark') : sat > 0.1 ? tt('harvestTpl.tones.vivid') : sat > 0.04 ? tt('harvestTpl.tones.cream') : tt('harvestTpl.tones.offwhite')
  const color = colorWord(r)
  if (!color) return tone === tt('harvestTpl.tones.dark') ? tt('harvestTpl.toneDark') : tone === tt('harvestTpl.tones.cream') ? tt('harvestTpl.toneCream') : tone
  return `${tone}${color}`
}


async function readPage(url: string): Promise<Reading> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(tt('harvestTpl.errFetch', { file: url.split('/').pop() }))
  const blob = await res.blob()
  const src = URL.createObjectURL(blob)
  try {
    const im = new Image()
    im.src = src
    await new Promise((r, j) => {
      im.onload = () => r(1)
      im.onerror = () => j(new Error(tt('harvestTpl.errOpen')))
    })
    const scale = Math.min(1, 1000 / Math.max(im.naturalWidth, im.naturalHeight))
    const w = Math.max(1, Math.round(im.naturalWidth * scale))
    const h = Math.max(1, Math.round(im.naturalHeight * scale))
    const cv = document.createElement('canvas')
    cv.width = w
    cv.height = h
    const ctx = cv.getContext('2d')
    if (!ctx) throw new Error(tt('harvestTpl.errCanvas'))
    ctx.drawImage(im, 0, 0, w, h)
    return readImage(ctx.getImageData(0, 0, w, h))
  } finally {
    URL.revokeObjectURL(src)
  }
}

export interface HarvestedOne {
  templateKey: string
  label: string
  
  reusedTheme: boolean
  
  duplicate: boolean
}


export async function harvestOne(item: ViralItem, labelOf: (p: string) => string): Promise<HarvestedOne> {
  const cover = await readPage(item.images[0])
  const bodyReading = item.images[1] ? await readPage(item.images[1]) : cover
  const name = nameSkin(cover)
  const cand = candidateTheme(cover, name, cardThemes.fontStack)
  const dup = nearestExisting(cover, cand.tokens, cardThemes.themes)
  const hint = structureHint(bodyReading)
  const body = hint.layout || 'items'

  
  const taken = new Set([...selectableCardTemplates(), ...candidateCardTemplates()].map((t) => t.label))
  const shapeWord = LAYOUT_SHAPE[body] || '清单'
  let label = `${name}·${shapeWord}`
  for (let n = 2; taken.has(label) && n < 20; n++) label = `${name}·${shapeWord} ${n}`

  holdSelfWrite()
  const r = await fetch('/__clone-visual', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'save',
      name,
      tokens: cand.tokens,
      baseTheme: dup.duplicate ? dup.top?.key || '' : '',
      layouts: { cover: 'cover', body, closing: 'closing' },
      shape: [shapeWord],
      source: {
        platform: labelOf(item.platform),
        noteId: item.id,
        title: item.title,
        url: item.url,
        likes: item.likes,
        collects: item.collects,
        comments: item.comments,
        heat: item.heat || 0,
      },
      swatches: { page: cover.page, ink: cover.ink, accent: cover.accent },
    }),
  }).then((x) => x.json())
  if (!r.ok) throw new Error(r.error || tt('harvestTpl.errSave'))
  
  if (r.duplicate) {
    return { templateKey: String(r.templateKey), label: String(r.duplicateLabel || ''), reusedTheme: !!r.reusedTheme, duplicate: true }
  }

  holdSelfWrite()
  await fetch('/__template-thumb', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ templates: [r.templateKey] }),
  }).catch(() => null)

  return { templateKey: String(r.templateKey), label, reusedTheme: !!r.reusedTheme, duplicate: false }
}
