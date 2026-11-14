/**
 * 内容类型包的前端套用层。
 *
 * 判据与 scripts/card-packs-core.mjs 的 applyPack 保持一致：首 cover / 末 closing /
 * 中间按包的正文角色轮转；目标版式装不下这页现有字段就跳过并说明原因，不硬换。
 * 两边各写一份是有意的——Node 侧要能脱离浏览器跑测试与生成样例，前端要能读 reactive store；
 * 但规则只有这一套，改判定时两处一起改（测试会盯 Node 侧，界面会立刻暴露前端侧）。
 */
import { cardLayoutByName, type CardPack, type CardPackRole } from '../data/store'
import type { CardData, CardPage } from './cardDesign'

const hasField = (page: CardPage, f: string): boolean => {
  const v = page?.[f]
  if (Array.isArray(v)) return v.length > 0
  if (v && typeof v === 'object') return Object.keys(v).length > 0
  return v != null && v !== ''
}

/** 目标版式能不能吃下这页：带了图但目标没有图位、或必填字段缺失，都算装不下 */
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

/** 把包套到现有稿子上：页数不变，逐页换 layout + 写回 pack 与 theme */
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
      skipped.push({ page: i + 1, why: '这套包没有对应位置的页面角色' })
      return
    }
    if (page.layout === role.layout) return
    if (!fitsRole(role, page)) {
      skipped.push({ page: i + 1, why: `这一页的内容装不进「${role.label}」，缺字段就不硬换` })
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

/** 这一稿现在挂的是不是这套包：逐页 role 对得上才算，手改过一页就显示「已改过」 */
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

/** 标准页序展开成「第几页 · 什么角色 · 用哪个版式」，界面直接列，不用自己算 */
export function packOutline(pack: CardPack): { page: number; role: CardPackRole }[] {
  const byId = new Map(pack.roles.map((r) => [r.id, r]))
  return pack.sequence
    .map((id, i) => ({ page: i + 1, role: byId.get(id) }))
    .filter((x): x is { page: number; role: CardPackRole } => !!x.role)
}
