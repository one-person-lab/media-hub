import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})


import {
  cardThemes,
  cardThemeByKey,
  cardTemplates,
  cardPacks,
  cardLayoutByName,
  selectableCardTemplates,
  type CardIntent,
  type CardTemplate,
} from '../data/store'
import { rankTemplates } from './templatePreferences'

export type CardPage = Record<string, any>
export interface CardData {
  slug?: string
  brand?: string
  title?: string
  intent?: CardIntent
  product?: string
  theme?: { id?: string; colors?: Record<string, string> }
  template?: string
  shape?: string
  pages?: CardPage[]
  [k: string]: any
}


export type Shape = '清单' | '观点' | '步骤' | '测评' | '金句' | '数据' | '产品' | ''

export interface ShapeCall {
  shape: Shape
  
  evidence: string
  uncertain: boolean
}

const textOf = (p: CardPage): string => {
  const out: string[] = []
  const walk = (v: any) => {
    if (typeof v === 'string') out.push(v)
    else if (Array.isArray(v)) v.forEach(walk)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  for (const k of ['title', 'head', 'echo', 'items', 'lines', 'quote', 'left', 'right', 'verdict', 'caption']) {
    if (p[k] != null) walk(p[k])
  }
  return out.join(' ')
}
const zhChars = (s: string) => (s.match(/[\u4e00-\u9fff]/g) || []).length
const bodyPages = (data: CardData) =>
  (data.pages || []).filter((page, index, pages) => pageRole(page, index, pages.length - 1) === 'body')
const hasShot = (data: CardData) => (data.pages || []).some((p) => p.img || p.img2)

const STEP_MARK = /[①②③⑤⑥⑦⑧⑨]|第[一二三四五六七八九十0-9]+[步招天]|\d+\s*[)）.、]/
const STEP_WORD = /(先.+再.+最后|第一步|按顺序|照着做)/
const SPLIT_MARK = /(还是|对比|区别|哪个|vs\.?|比起)/
const QUOTE_MARK = /[「」“”]/


function pageShape(p: CardPage): { shape: Shape; why: string } | null {
  if (p.img || p.img2) return null 
  if (p.quote) return { shape: '金句', why: tt('cardDesign.quotePage') }
  if (p.left || p.right) return { shape: '测评', why: tt('cardDesign.splitCols') }
  const items = Array.isArray(p.items) ? p.items : []
  const t = textOf(p)
  if (items.length >= 2 && (STEP_MARK.test(t) || STEP_WORD.test(t))) {
    return { shape: '步骤', why: tt('cardDesign.stepsN', { n: items.length }) }
  }
  if (items.length >= 2) {
    const per = items.reduce((n, i) => n + zhChars(String(i.zh || '')), 0) / items.length
    const hasSrc = items.some((i: any) => String(i.src || '').trim())
    return per <= 26 && !hasSrc
      ? { shape: '清单', why: tt('cardDesign.listShort', { n: items.length, per: Math.round(per) }) }
      : { shape: '观点', why: tt('cardDesign.viewN', { n: items.length, per: Math.round(per) }) + (hasSrc ? tt('cardDesign.viewSrcSuffix') : '') }
  }
  if (SPLIT_MARK.test(t)) return { shape: '测评', why: tt('cardDesign.splitAsk', { word: t.match(SPLIT_MARK)?.[0] }) }
  if (QUOTE_MARK.test(t) && zhChars(t) <= 40) return { shape: '金句', why: tt('cardDesign.quoteLine') }
  return null
}


export function detectShape(data: CardData): ShapeCall {
  const pages = data.pages || []
  if (!pages.length) return { shape: '', evidence: tt('cardDesign.noPages'), uncertain: true }

  if (data.shape) return { shape: data.shape as Shape, evidence: tt('cardDesign.shapeFromTemplate'), uncertain: false }

  const intent = data.intent || (data.product ? 'promo' : 'value')
  if (intent === 'promo' && hasShot(data)) {
    return { shape: '产品', evidence: tt('cardDesign.productShots'), uncertain: false }
  }

  const bodies = bodyPages(data)
  const votes = (bodies.length ? bodies : pages).map(pageShape).filter(Boolean) as { shape: Shape; why: string }[]
  if (!votes.length) return { shape: '', evidence: tt('cardDesign.noShape'), uncertain: true }

  const tally = new Map<Shape, number>()
  for (const v of votes) tally.set(v.shape, (tally.get(v.shape) || 0) + 1)
  const ranked = [...tally.entries()].sort((a, b) => b[1] - a[1])
  const [top, n] = ranked[0]
  const why = votes.filter((v) => v.shape === top)[0].why
  if (ranked.length > 1 && n / votes.length < 0.6) {
    return {
      shape: '',
      evidence: tt('cardDesign.mixedShapes', { detail: ranked.map(([s, c]) => tt('cardDesign.shapePages', { shape: s, n: c })).join('、') }),
      uncertain: true,
    }
  }
  return { shape: top, evidence: tt('cardDesign.verdict', { total: votes.length, n, shape: top, why }), uncertain: false }
}

export interface TemplateRec {
  
  template: CardTemplate | null
  shape: Shape
  reason: string
  uncertain: boolean
  
  alternatives: CardTemplate[]
}


export function recommendTemplate(data: CardData): TemplateRec {
  const call = detectShape(data)
  const pool = rankTemplates(selectableCardTemplates().filter((t) => t.kind !== 'reference' && (!t.brand || t.brand.name === data.product)))
  if (call.shape === '产品') {
    return { template: null, shape: call.shape, reason: tt('cardDesign.productNoTemplate'), uncertain: false, alternatives: [] }
  }
  if (call.uncertain || !call.shape) {
    return { template: null, shape: call.shape, reason: call.evidence, uncertain: true, alternatives: pool }
  }
  const intent = (data.intent || (data.product ? 'promo' : 'value')) as CardIntent
  const hits = pool.filter((t) => t.shape?.includes(call.shape) && (!t.intents || t.intents.includes(intent)))
  if (!hits.length) {
    return { template: null, shape: call.shape, reason: tt('cardDesign.noTemplateFor', { shape: call.shape }), uncertain: true, alternatives: pool }
  }
  return {
    template: hits[0],
    shape: call.shape,
    reason: `${call.evidence}；${hits[0].pick || hits[0].label}`,
    uncertain: false,
    alternatives: hits.slice(1),
  }
}




export function bodyLayoutForShape(shape: Shape): string {
  const hit = selectableCardTemplates().find((t) => t.shape?.includes(shape))
  return hit?.layouts?.body || 'items'
}


export const LAYOUT_SHAPE: Record<string, string> = {
  items: '清单',
  'checklist-mark': '清单',
  'sticky-note': '清单',
  'note-shot': '清单',
  points: '观点',
  steps: '步骤',
  split: '测评',
  quote: '金句',
  'stat-poster': '数据',
}


function fits(layout: string, page: CardPage): boolean {
  const def = cardLayoutByName(layout)
  if (!def) return false
  const need = (def.requires || []).concat(
    layout === 'items' || layout === 'points' || layout === 'steps' ? ['items']
      : layout === 'closing' ? ['lines']
      : layout === 'quote' ? ['quote']
      : layout === 'split' ? ['left', 'right']
      : [],
  )
  if (layout === 'split') return !!(page.left && page.right)
  return need.every((f) => {
    const v = (page as any)[f]
    if (f === 'items' || f === 'lines') return Array.isArray(v) && v.length > 0
    return v != null && v !== ''
  })
}

export interface ApplyResult {
  data: CardData
  
  changed: number[]
  
  skipped: { page: number; why: string }[]
}


function pageRole(page: CardPage, index: number, last: number): keyof CardTemplate['layouts'] {
  if (index === 0) return 'cover'
  if (index !== last) return 'body'
  if (page.pageType === 'closing') return 'closing'
  if (page.role && cardPacks.packs.some((pack) => pack.roles.some((role) => role.id === page.role && role.group === 'closing'))) return 'closing'
  if (page.pageType === 'body') return 'body'
  return cardTemplates.templates.some((t) => t.layouts.closing === page.layout && t.layouts.body !== page.layout)
    || page.layout === 'closing' ? 'closing' : 'body'
}

export function applyTemplate(data: CardData, tpl: CardTemplate): ApplyResult {
  const pages: CardPage[] = JSON.parse(JSON.stringify(data.pages || []))
  const changed: number[] = []
  const skipped: { page: number; why: string }[] = []
  const last = pages.length - 1

  pages.forEach((page, i) => {
    const role = pageRole(page, i, last)
    const target = tpl.layouts[role]
    const def = cardLayoutByName(page.layout)
    
    const targetHoldsImg = !!cardLayoutByName(target)?.fields?.includes('img')
    if ((page.img || page.img2) && !targetHoldsImg) {
      skipped.push({ page: i + 1, why: tt('cardDesign.skipImg') })
      return
    }
    if (def && def.family !== 'value') {
      skipped.push({ page: i + 1, why: tt('cardDesign.skipFamily', { kind: def.family === 'promo' ? tt('cardDesign.kindPromo') : tt('cardDesign.kindProduct') }) })
      return
    }
    if (!target) return
    const defaults = tpl.pageDefaults?.[target]
    const next = { ...defaults, ...page, layout: target, ...(role === 'closing' ? { pageType: 'closing' } : {}) }
    if (page.layout !== target && !fits(target, next)) {
      skipped.push({ page: i + 1, why: tt('cardDesign.skipFit', { layout: target }) })
      return
    }
    pages[i] = next
    if (page.layout !== target) changed.push(i + 1)
  })

  return {
    data: {
      ...JSON.parse(JSON.stringify(data)),
      pages,
      theme: {
        ...(tpl.theme ? { id: tpl.theme } : {}),
        ...(tpl.brand ? { brandStyle: { colors: tpl.brand.colors, font: tpl.brand.font } } : {}),
      },
      template: tpl.key,
      
      shape: tpl.shape?.[0] || data.shape || '',
    },
    changed,
    skipped,
  }
}



export interface DesignState {
  themeId: string
  themeLabel: string
  
  declared: string
  
  label: string
  
  matches: boolean
}


export function designState(data: CardData | null | undefined): DesignState {
  const key = String(data?.template || '')
  const tpl = selectableCardTemplates().find((t) => t.key === key) || cardTemplateAny(key)
  const themeId = data?.theme?.id || cardThemes.default
  const themeLabel = cardThemeByKey(themeId)?.label || themeId
  if (!tpl) {
    return { themeId, themeLabel, declared: key, label: key || tt('cardDesign.noTemplate'), matches: false }
  }
  const pages = data?.pages || []
  const last = pages.length - 1
  const matches =
    (!tpl.theme || themeId === tpl.theme) &&
    pages.every((p, i) => {
      const def = cardLayoutByName(p.layout)
      if (def && def.family !== 'value') return true 
      if (p.img || p.img2) return true
      const role = i === 0 ? 'cover' : i === last ? 'closing' : 'body'
      return !tpl.layouts[role] || p.layout === tpl.layouts[role]
    })
  return { themeId, themeLabel, declared: key, label: matches ? tpl.label : `${tpl.label}${tt('cardDesign.changedTag')}`, matches }
}


function cardTemplateAny(key: string): CardTemplate | undefined {
  return cardTemplates.templates.find((t) => t.key === key)
}
