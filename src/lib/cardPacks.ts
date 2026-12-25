import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})


import { cardLayoutByName, type CardPack, type CardPackRole } from '../data/store'
import type { CardData, CardPage } from './cardDesign'

const hasField = (page: CardPage, f: string): boolean => {
  const v = page?.[f]
  if (Array.isArray(v)) return v.length > 0
  if (v && typeof v === 'object') return Object.keys(v).length > 0
  return v != null && v !== ''
}


export function fitsRole(role: CardPackRole, page: CardPage): boolean {
  const def = cardLayoutByName(role.layout)
  if (!def) return false
  const targetHoldsImg = (def.fields || []).includes('img')
  if ((page.img || page.img2) && !targetHoldsImg) return false
  return (def.requires || []).every((f) => (role.asset === 'img' && f === 'img') || hasField(page, f))
}

export interface PackApplyResult {
  data: CardData
  changed: number[]
  skipped: { page: number; why: string }[]
}


export function applyPack(data: CardData, pack: CardPack): PackApplyResult {
  const pages: CardPage[] = JSON.parse(JSON.stringify(data.pages || []))
  const changed: number[] = []
  const skipped: { page: number; why: string }[] = []
  if (!pages.length) return { data: { ...data, pages }, changed, skipped }

  const byId = new Map(pack.roles.map((r) => [r.id, r]))
  const pick = (group: CardPackRole['group']) =>
    pack.sequence.map((id) => byId.get(id)).filter((r): r is CardPackRole => r?.group === group)
  const covers = pick('cover')
  const bodies = pick('body')
  const closings = pick('closing')
  const last = pages.length - 1

  pages.forEach((page, i) => {
    const role =
      i === 0 ? covers[0] : i === last ? closings[closings.length - 1] : bodies[(i - 1) % Math.max(1, bodies.length)]
    if (!role) {
      skipped.push({ page: i + 1, why: tt('cardPack.noRole') })
      return
    }
    if (page.layout === role.layout) return
    if (!fitsRole(role, page)) {
      skipped.push({ page: i + 1, why: tt('cardPack.notFit', { role: role.label }) })
      return
    }
    pages[i] = { ...page, role: role.id, layout: role.layout }
    changed.push(i + 1)
  })

  return {
    data: {
      ...data,
      pages,
      theme: { ...(data.theme || {}), id: pack.theme },
      pack: pack.key,
    },
    changed,
    skipped,
  }
}


export function packMatches(data: CardData, pack: CardPack): boolean {
  if (data.pack !== pack.key) return false
  const pages = data.pages || []
  const seq = pack.sequence
  if (!pages.length || pages.length !== seq.length) return false
  const byId = new Map(pack.roles.map((r) => [r.id, r]))
  return pages.every((p, i) => {
    const role = byId.get(seq[i])
    return !!role && p.layout === role.layout
  })
}


export function packOutline(pack: CardPack): { page: number; role: CardPackRole }[] {
  const byId = new Map(pack.roles.map((r) => [r.id, r]))
  return pack.sequence
    .map((id, i) => ({ page: i + 1, role: byId.get(id) }))
    .filter((x): x is { page: number; role: CardPackRole } => !!x.role)
}
