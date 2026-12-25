import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})



export interface Reading {
  
  page: string
  surface: string
  surface2: string
  ink: string
  ink2: string
  accent: string
  accentInk: string
  rule: string
  ruleW: string
  
  density: number
  titleScale: number
  columns: number
  align: 'left' | 'center'
  
  spine: boolean
  
  bands: number
  avgBandH: number
  
  hasAccent: boolean
  hasSurface: boolean
  
  evidence: string[]
  
  warnings: string[]
}

type Rgb = [number, number, number]

const hex = (c: Rgb) =>
  '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase()

const toRgb = (h: string): Rgb | null => {
  const s = String(h || '').trim().replace('#', '')
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(s)) return null
  const x = s.length === 3 ? s.split('').map((c) => c + c).join('') : s
  return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)]
}
const lum = (c: Rgb) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255
const sat = (c: Rgb) => {
  const [r, g, b] = c.map((v) => v / 255) as Rgb
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  return mx === mn ? 0 : (mx - mn) / (mx > 0.5 ? 2 - mx - mn : mx + mn)
}
const mix = (c: Rgb, k: number, toward: Rgb): Rgb => c.map((v, i) => v + (toward[i] - v) * k) as Rgb

const hue = (c: Rgb) => {
  const [r, g, b] = c.map((v) => v / 255) as Rgb
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const d = mx - mn
  if (!d) return 0
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return h * 60
}
const far = (a: Rgb, b: Rgb) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
const dist = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

const GRID = 48

function scan(img: ImageData) {
  const { data, width, height } = img
  if (!width || !height) return null
  const step = Math.max(1, Math.ceil(Math.sqrt((width * height) / 60000)))
  const px: Rgb[] = []
  const gx: number[] = []
  const gy: number[] = []
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4
      if (data[i + 3] < 128) continue
      px.push([data[i], data[i + 1], data[i + 2]])
      gx.push(Math.min(GRID - 1, Math.floor((x / width) * GRID)))
      gy.push(Math.min(GRID - 1, Math.floor((y / height) * GRID)))
    }
  }
  return px.length ? { px, gx, gy, step } : null
}


function buckets(px: Rgb[], keep: (c: Rgb) => boolean) {
  const map = new Map<string, { c: Rgb; n: number }>()
  let total = 0
  for (const c of px) {
    if (!keep(c)) continue
    const k = `${Math.round(c[0] / 12)},${Math.round(c[1] / 12)},${Math.round(c[2] / 12)}`
    const hit = map.get(k)
    if (hit) {
      hit.c = [(hit.c[0] * hit.n + c[0]) / (hit.n + 1), (hit.c[1] * hit.n + c[1]) / (hit.n + 1), (hit.c[2] * hit.n + c[2]) / (hit.n + 1)]
      hit.n++
    } else map.set(k, { c, n: 1 })
    total++
  }
  return { list: [...map.values()].sort((a, b) => b.n - a.n), total }
}


export function readImage(img: ImageData): Reading {
  const evidence: string[] = []
  const warnings: string[] = []
  const s = scan(img)
  const base: Reading = {
    page: '#FFFFFF', surface: '#F2F2F2', surface2: '#E8E8E8', ink: '#111111', ink2: '#5A5A5A',
    accent: '#111111', accentInk: '#FFFFFF', rule: '#111111', ruleW: '5px',
    density: 0, titleScale: 0, columns: 1, align: 'left', spine: false,
    bands: 0, avgBandH: 0, hasAccent: false, hasSurface: false, evidence, warnings,
  }
  if (!s || s.px.length < 3000) {
    warnings.push(tt('cardClone.tooSmall'))
    return base
  }
  const { px, gx, gy } = s
  const pct = (n: number) => Math.round(n * 100) + '%'

  
  const all = buckets(px, () => true)
  const page = all.list[0].c
  const pageL = lum(page)
  const dark = pageL < 0.45
  const share0 = all.list[0].n / all.total
  if (share0 < 0.18) warnings.push(tt('cardClone.noCleanBase', { pct: pct(share0) }))

  
  const contrastOf = (c: Rgb) => (dark ? lum(c) - pageL : pageL - lum(c))
  const strong = px.filter((c) => contrastOf(c) > 0.3).sort((a, b) => contrastOf(b) - contrastOf(a))
  let ink: Rgb | null = null
  let inkFrom = 0
  for (const frac of [0.3, 0.5, 1]) {
    const sub = strong.slice(0, Math.ceil(strong.length * frac))
    const f = buckets(sub, () => true)
    const top = f.list[0]
    if (top && top.n >= 60) {
      ink = top.c
      inkFrom = top.n / all.total
      break
    }
  }
  if (!ink) {
    ink = dark ? mix(page, 0.9, [255, 255, 255]) : mix(page, 0.9, [0, 0, 0])
    warnings.push(tt('cardClone.inkFallback'))
  }
  const inkL = lum(ink)

  
  const famN = new Map<number, number>()
  for (const c of px) {
    if (!(sat(c) > 0.24 && Math.abs(lum(c) - pageL) > 0.15 && far(c, ink) > 40 && dist(c, page) > 24)) continue
    const h = Math.round(hue(c) / 15) % 24
    famN.set(h, (famN.get(h) || 0) + 1)
  }
  let acc: { c: Rgb; n: number } | null = null
  for (const [h, n] of [...famN.entries()].sort((a, b) => b[1] - a[1])) {
    if (n / all.total <= 0.001) break
    const deep = buckets(px, (c) => sat(c) > 0.42 && Math.round(hue(c) / 15) % 24 === h && Math.abs(lum(c) - pageL) > 0.15 && far(c, ink) > 40 && dist(c, page) > 24).list[0]
    if (deep && Math.max(...deep.c) - Math.min(...deep.c) > 40) {
      acc = { c: deep.c, n }
      break
    }
  }
  const accent = acc ? acc.c : ink
  
  const surf = buckets(px, (c) => dist(c, page) > 6 && Math.abs(lum(c) - pageL) < 0.16 && Math.abs(lum(c) - inkL) > 0.2 && far(c, accent) > 40)
    .list.filter((b) => b.n / all.total > 0.02)[0]
  const surface = surf ? surf.c : mix(page, 0.08, ink)
  
  const surface2 = page.map((v, i) => v + 2 * (surface[i] - v)) as Rgb

  evidence.push(tt('cardClone.baseColor', { color: hex(page), pct: pct(share0) }))
  evidence.push(tt('cardClone.inkColor', { color: hex(ink), diff: Math.abs(pageL - inkL).toFixed(2), pct: pct(inkFrom || 0) }))
  evidence.push(acc ? tt('cardClone.accentColor', { color: hex(accent), sat: sat(accent).toFixed(2), pct: (acc.n / all.total * 100).toFixed(1) }) : tt('cardClone.noAccent', { color: hex(ink) }))
  if (surf) evidence.push(tt('cardClone.softBase', { color: hex(surface), pct: pct(surf.n / all.total) }))

  
  const N = GRID * GRID
  const cnt = new Int32Array(N)
  const inkCnt = new Int32Array(N)
  for (let i = 0; i < px.length; i++) {
    const id = gy[i] * GRID + gx[i]
    cnt[id]++
    if ((dark ? lum(px[i]) - pageL : pageL - lum(px[i])) > 0.24) inkCnt[id]++
  }
  const cellInk: boolean[] = []
  for (let id = 0; id < N; id++) cellInk.push(cnt[id] > 0 && inkCnt[id] >= Math.max(2, cnt[id] * 0.2))
  const density = cellInk.filter(Boolean).length / N

  const rowInk: number[] = []
  for (let y = 0; y < GRID; y++) {
    let n = 0
    for (let x = 0; x < GRID; x++) if (cellInk[y * GRID + x]) n++
    rowInk.push(n / GRID)
  }
  
  let run = 0, best = 0
  for (const r of rowInk) {
    run = r > 0.15 ? run + 1 : 0
    if (run > best) best = run
  }
  const titleScale = best / GRID

  
  const colSpan: number[] = []
  for (let x = 0; x < GRID; x++) {
    let n = 0
    for (let y = 0; y < GRID; y++) if (cellInk[y * GRID + x]) n++
    colSpan.push(n)
  }
  const isRuleCol = colSpan.map((n) => n / GRID >= 0.5)
  const WIN = 12
  const clustersIn = (top: number) => {
    const prof: number[] = []
    for (let x = 0; x < GRID; x++) {
      if (isRuleCol[x]) { prof.push(0); continue }
      let n = 0
      for (let y = top; y < top + WIN; y++) if (cellInk[y * GRID + x]) n++
      prof.push(n)
    }
    const cs: { a: number; b: number }[] = []
    let start = -1
    for (let x = 0; x <= GRID; x++) {
      if (x < GRID && prof[x] > 0) { if (start < 0) start = x }
      else if (start >= 0) {
        if (x - start >= GRID * 0.2) cs.push({ a: start, b: x - 1 })
        start = -1
      }
    }
    return cs.map((c) => ({ ...c, w: c.b - c.a + 1, avg: prof.slice(c.a, c.b + 1).reduce((s, v) => s + v, 0) / (c.b - c.a + 1) }))
  }
  const clusters: { a: number; b: number; w: number; avg: number }[] = []
  for (let top = 0; top + WIN <= GRID; top++) {
    if (rowInk.slice(top, top + WIN).filter((v) => v > 0.06).length < 4) continue
    const cs = clustersIn(top).filter((c) => c.avg >= 2.5)
    const wide = cs.reduce((n, c) => n + c.w, 0) >= GRID * 0.6
    if (cs.length >= 2 && wide && cs.length > clusters.length) clusters.splice(0, clusters.length, ...cs)
  }
  
  const columns = clusters.length >= 2 ? 2 : 1

  
  let spineX = -1
  for (let x = 2; x < GRID * 0.35; x++) {
    if (colSpan[x] / GRID < 0.55) continue
    if (colSpan[x - 1] / GRID > 0.5 || (colSpan[x + 1] || 0) / GRID > 0.5) continue
    let right = 0
    for (let y = 0; y < GRID; y++) for (let xx = x + 2; xx < Math.min(GRID, x + 20); xx++) if (cellInk[y * GRID + xx]) right++
    if (right >= 30) { spineX = x; break }
  }
  const spine = spineX >= 0

  
  let sx = 0, sn = 0
  cellInk.forEach((v, id) => { if (v) { sx += id % GRID; sn++ } })
  const centroid = sn ? sx / sn / (GRID - 1) : 0
  const align: 'left' | 'center' = Math.abs(centroid - 0.5) < 0.07 ? 'center' : 'left'

  
  const bands: { top: number; bottom: number }[] = []
  {
    let start = -1
    for (let y = 0; y <= GRID; y++) {
      const on = y < GRID && rowInk[y] > 0.06
      if (on && start < 0) start = y
      else if (!on && start >= 0) { bands.push({ top: start, bottom: y - 1 }); start = -1 }
    }
  }
  const avgBandH = bands.length ? bands.reduce((n, b) => n + (b.bottom - b.top + 1), 0) / bands.length : 0

  
  let hair = 0
  {
    let r = 0
    for (const v of rowInk) {
      r = v > 0.9 ? r + 1 : 0
      if (r > hair) hair = r
    }
  }
  const hairline = hair > 0 && hair <= 2
  const ruleW = hairline ? (hair === 1 ? '2px' : '3px') : '5px'

  evidence.push(tt('cardClone.densityLine', { density: pct(density), bands: bands.length, avg: avgBandH.toFixed(1), title: pct(titleScale) }))
  evidence.push(columns === 2 ? tt('cardClone.colsSplit', { n: clusters.length, pct: pct(clusters.reduce((n, c) => n + c.w, 0) / GRID) }) : tt('cardClone.colsFull'))
  evidence.push(tt('cardClone.alignPos', { pos: align === 'center' ? tt('cardClone.posCenter') : tt('cardClone.posLeft'), pct: pct(centroid) }))
  if (spine) evidence.push(tt('cardClone.spineLine', { pct: pct(spineX / GRID), span: pct(colSpan[spineX] / GRID) }))
  if (hairline) evidence.push(tt('cardClone.hairline', { n: hair }))
  if (density > 0.5) warnings.push(tt('cardClone.warnDense'))
  if (titleScale > 0.5) warnings.push(tt('cardClone.warnTitle'))

  
  const accentInk = Math.abs(lum(accent) - 0.07) > Math.abs(lum(accent) - 0.97) ? '#111111' : '#FFFFFF'

  return {
    ...base,
    page: hex(page),
    surface: hex(surface),
    surface2: hex(surface2),
    ink: hex(ink),
    ink2: hex(mix(ink, 0.42, page)),
    accent: hex(accent),
    accentInk,
    rule: hex(ink),
    ruleW,
    density,
    titleScale,
    columns,
    align,
    spine,
    bands: bands.length,
    avgBandH,
    hasAccent: !!acc,
    hasSurface: !!surf,
  }
}


export function candidateTheme(r: Reading, name: string, fontStack: string) {
  const ink = toRgb(r.ink)!
  const page = toRgb(r.page)!
  const accent = toRgb(r.accent)!
  
  const deep0 = mix(accent, 0.45, ink)
  const deep = Math.abs(lum(deep0) - lum(page)) > 0.28 ? deep0 : mix(accent, 0.7, ink)
  return {
    key: 'clone-' + Math.abs(hash(r.page + r.ink + r.accent + r.ruleW)).toString(36),
    label: name,
    status: 'candidate' as const,
    cloned: true,
    tokens: {
      '--page': r.page,
      '--surface': r.surface,
      '--surface-2': r.surface2,
      '--ink': r.ink,
      '--ink-2': r.ink2,
      '--ink-2b': hex(mix(ink, 0.2, page)),
      '--ink-3': hex(mix(ink, 0.6, page)),
      '--ink-4': hex(mix(ink, 0.5, page)),
      '--accent': r.accent,
      '--accent-ink': r.accentInk,
      '--accent-deep': hex(deep),
      '--accent-soft': hex(mix(deep, 0.4, page)),
      '--rule': r.rule,
      '--rule-w': r.ruleW,
      '--font': fontStack,
    } as Record<string, string>,
  }
}

function hash(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0
  return h
}

export interface StructureHint {
  
  layout: 'split' | 'steps' | null
  why: string
}

export function structureHint(r: Reading): StructureHint {
  if (r.columns === 2) return { layout: 'split', why: tt('cardClone.hintSplit') }
  if (r.spine) return { layout: 'steps', why: tt('cardClone.hintSteps') }
  return { layout: null, why: tt('cardClone.hintNone', { bands: r.bands, avg: r.avgBandH.toFixed(1) }) }
}


export function themeDistance(a: Record<string, string>, b: Record<string, string>) {
  const keys = Object.keys(a).filter((k) => k in b && toRgb(a[k]) && toRgb(b[k]))
  if (!keys.length) return 1
  let sum = 0
  for (const k of keys) {
    const pa = toRgb(a[k])!
    const pb = toRgb(b[k])!
    sum += far(pa, pb) / 255
  }
  return sum / keys.length
}

export interface DupHit {
  key: string
  label: string
  distance: number
}


function coreKeys(r: Reading) {
  return ['--page', '--ink', ...(r.hasSurface ? ['--surface'] : []), ...(r.hasAccent ? ['--accent'] : [])]
}


export function nearestExisting(
  r: Reading,
  tokens: Record<string, string>,
  themes: { key: string; label?: string; tokens: Record<string, string> }[],
  threshold = 0.03,
) {
  const core = Object.fromEntries(coreKeys(r).filter((k) => k in tokens).map((k) => [k, tokens[k]]))
  const hits: DupHit[] = themes
    .map((t) => ({ key: t.key, label: t.label || t.key, distance: themeDistance(core, t.tokens) }))
    .sort((a, b) => a.distance - b.distance)
  return { top: hits[0] || null, duplicate: !!hits[0] && hits[0].distance < threshold, hits: hits.slice(0, 3) }
}
