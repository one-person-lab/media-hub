
import { readFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import { checkCard, buildPageHtml, list } from './card-core.mjs'
import { readSkillHead } from './skills-core.mjs'


export const PACK_TYPES = ['view', 'knowledge', 'tutorial', 'listicle', 'review', 'recommend', 'story', 'data']
export const GROUPS = ['cover', 'body', 'closing']


export const stripMeta = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !k.startsWith('_')))

export async function readPacks(root) {
  return stripMeta(JSON.parse(await readFile(join(root, 'config/card-packs.json'), 'utf8')))
}

export const layoutByName = (layouts, name) =>
  (Array.isArray(layouts?.layouts) ? layouts.layouts : []).find((l) => l.layout === name)

const hasField = (page, f) => {
  const v = page?.[f]
  if (Array.isArray(v)) return v.length > 0
  if (v && typeof v === 'object') return Object.keys(v).length > 0
  return v != null && v !== ''
}


export async function validatePacks({ root, packs, layouts, themes, templatesDir }) {
  const violations = []
  const warnings = []
  const bad = (msg) => violations.push(msg)
  const packList = Array.isArray(packs?.packs) ? packs.packs : []
  const themeKeys = new Set((themes?.themes || []).map((t) => t.key))

  
  try {
    const styles = await readFile(join(root, 'config/card-styles.json'), 'utf8').then(JSON.parse)
    const styleKeys = new Set((styles.styles || []).map((s) => s.key))
    if (!styleKeys.has(styles.default)) bad(`config/card-styles.json 的 default="${styles.default}" 不在 styles 里`)
    for (const t of themes?.themes || []) {
      if (!t.style) bad(`配色「${t.label || t.key}」没写 style，按视觉风格筛不出来`)
      else if (!styleKeys.has(t.style)) bad(`配色「${t.label || t.key}」的 style="${t.style}" 不在 config/card-styles.json 里`)
    }
  } catch {
    bad('config/card-styles.json 读不到，界面上的视觉风格筛选会空掉')
  }

  if (packList.length !== PACK_TYPES.length) {
    bad(`应有 ${PACK_TYPES.length} 个内容类型包，实际 ${packList.length} 个`)
  }
  for (const key of PACK_TYPES) {
    if (!packList.some((p) => p.key === key)) bad(`缺少内容类型「${key}」`)
  }
  const seenKeys = new Set()
  for (const pack of packList) {
    const at = `包「${pack.label || pack.key}」`
    if (seenKeys.has(pack.key)) bad(`${at} key 重复：${pack.key}`)
    seenKeys.add(pack.key)
    if (!themeKeys.has(pack.theme)) bad(`${at} theme="${pack.theme}" 不在 config/card-themes.json 里`)
    if (!['value', 'mixed', 'promo'].includes(pack.intent)) bad(`${at} intent="${pack.intent}" 不合法`)
    if (!Array.isArray(pack.audience) || !pack.audience.length) bad(`${at} 没写适用账号`)
    if (!pack.rule || !pack.summary) bad(`${at} 缺 summary / rule，界面上无法解释这套包凭什么这么排`)

    
    if (!pack.design) bad(`${at} 没写 design，设计契约缺位`)
    else {
      try {
        const md = await readFile(join(root, pack.design), 'utf8')
        for (const sec of ['视觉哲学', '色彩角色', '字号层级', "Do / Don't", '自检清单']) {
          if (!md.includes(sec)) bad(`${at} 的设计契约缺「${sec}」一节：${pack.design}`)
        }
      } catch {
        bad(`${at} 的设计契约读不到：${pack.design}`)
      }
    }
    if (!pack.skill) bad(`${at} 没写 skill，AI 写这类内容时没有规矩可依`)
    else {
      try {
        const head = readSkillHead(await readFile(join(root, pack.skill), 'utf8'))
        if (!head.label) bad(`${at} 的 SKILL.md 没有一级标题：${pack.skill}`)
        if (!head.desc) bad(`${at} 的 SKILL.md 标题下缺一句话说明：${pack.skill}`)
        if (!head.label.includes(pack.label)) warnings.push(`${at} 的 SKILL.md 标题是「${head.label}」，与包名「${pack.label}」不一致`)
      } catch {
        bad(`${at} 的 SKILL.md 读不到：${pack.skill}`)
      }
    }

    const roles = Array.isArray(pack.roles) ? pack.roles : []
    const byId = new Map()
    for (const r of roles) {
      const rt = `${at}的角色「${r.label || r.id}」`
      if (byId.has(r.id)) bad(`${rt} id 重复：${r.id}`)
      byId.set(r.id, r)
      if (!GROUPS.includes(r.group)) bad(`${rt} group="${r.group}" 只认 ${GROUPS.join(' / ')}`)
      if (!r.brief) bad(`${rt} 缺写法说明`)
      const def = layoutByName(layouts, r.layout)
      if (!def) { bad(`${rt} 版式 ${r.layout} 没在 config/card-layouts.json 里登记`); continue }
      if (def.themeReady === false) bad(`${rt} 版式 ${r.layout} 没接主题层，换皮不会生效`)
      const declared = new Set(def.fields || [])
      for (const f of r.fields || []) {
        if (!declared.has(f)) bad(`${rt} 声明了字段 ${f}，但版式 ${r.layout} 的 fields 里没有`)
      }
      
      for (const f of def.requires || []) {
        if (r.asset === 'img' && f === 'img') continue
        if (!hasField(r.sample, f)) bad(`${rt} 的示例缺必填字段 ${f}（版式 ${r.layout} 的 requires）`)
      }
      if (!r.sample || typeof r.sample !== 'object') { bad(`${rt} 没有示例页`); continue }

      
      const isCommercial = def.family === 'commercial'
      const page = { ...r.sample, layout: r.layout, ...(isCommercial ? { commercial: true } : {}) }
      
      const check = checkCard({
        intent: pack.intent,
        pages: isCommercial ? [page] : [page, { commercial: true }],
      })
      for (const v of check.violations) bad(`${rt} 示例过不了机械核查：${v.rule}（${v.detail}）`)
      for (const w of check.warnings) warnings.push(`${rt} 示例提示：${w.rule}（${w.detail}）`)

      try {
        await access(join(templatesDir, `${r.layout}.html`))
        const html = await buildPageHtml({
          root: '', templatesDir, page: { ...r.sample, layout: r.layout },
          index: 0, total: 1, brand: '', themeCss: '',
        })
        const left = html.match(/__[A-Z_0-9]+__/g)
        if (left) bad(`${rt} 版式 ${r.layout}.html 有渲染器填不上的占位符：${[...new Set(left)].join('、')}`)
      } catch (e) {
        bad(`${rt} 版式 ${r.layout}.html 渲不了：${e.message}`)
      }
    }

    const seq = Array.isArray(pack.sequence) ? pack.sequence : []
    if (!seq.length) { bad(`${at} 没有标准页序`); continue }
    const seenInSeq = new Set()
    for (const id of seq) {
      if (!byId.has(id)) bad(`${at} 页序引用了不存在的角色 ${id}`)
      if (seenInSeq.has(id)) bad(`${at} 页序里角色 ${id} 重复：一稿里同一角色该换页就换数据，别把同一份示例排两遍`)
      seenInSeq.add(id)
    }
    const groups = seq.map((id) => byId.get(id)?.group).filter(Boolean)
    if (groups[0] !== 'cover') bad(`${at} 标准一稿第 1 页不是封面角色`)
    if (groups[groups.length - 1] !== 'closing') bad(`${at} 标准一稿最后一页不是收尾角色`)
    
    if (groups.slice(1).some((g) => g === 'cover')) bad(`${at} 封面角色只能出现在第 1 页`)
    const lastBody = groups.lastIndexOf('body')
    if (lastBody >= 0 && groups.slice(lastBody + 1).some((g) => g !== 'closing')) {
      bad(`${at} 正文段之后混进了非收尾角色，页序断了`)
    }
    if (groups.filter((g) => g === 'body').length < 3) bad(`${at} 正文角色少于 3 页，不构成一个完整模板包`)
    for (const g of GROUPS) {
      if (!roles.some((r) => r.group === g)) bad(`${at} 角色库里没有 ${g} 档的页面`)
    }
    
    for (const r of roles) {
      if (!seq.includes(r.id) && r.optional !== true) warnings.push(`${at} 的角色「${r.label}」不在标准页序里，也没标 optional`)
    }
  }
  return { violations, warnings }
}


export function buildDraft(pack, { layouts, slug, brand } = {}) {
  const byId = new Map((pack.roles || []).map((r) => [r.id, r]))
  const pages = (pack.sequence || []).map((id) => {
    const role = byId.get(id)
    if (!role) throw new Error(`包 ${pack.key} 的页序引用了不存在的角色 ${id}`)
    const page = { role: role.id, layout: role.layout, ...JSON.parse(JSON.stringify(role.sample || {})) }
    
    if (layoutByName(layouts, role.layout)?.family === 'commercial') page.commercial = true
    return page
  })
  const first = pages[0] || {}
  const title = list(first.title).map((l) => (Array.isArray(l) ? l[0] : l)).join('')
  return {
    slug: slug || `pack-${pack.key}`,
    brand: brand || '',
    title,
    pack: pack.key,
    intent: pack.intent,
    theme: { id: pack.theme },
    pages,
  }
}


export function fitsRole(layouts, role, page) {
  const def = layoutByName(layouts, role.layout)
  if (!def) return false
  const targetHoldsImg = (def.fields || []).includes('img')
  if ((page.img || page.img2) && !targetHoldsImg) return false
  const need = def.requires || []
  return need.every((f) => (role.asset === 'img' && f === 'img') || hasField(page, f))
}


export function applyPack(card, pack, layouts) {
  const pages = JSON.parse(JSON.stringify(card?.pages || []))
  const changed = []
  const skipped = []
  if (!pages.length) return { data: { ...JSON.parse(JSON.stringify(card || {})), pages }, changed, skipped }

  const byId = new Map((pack.roles || []).map((r) => [r.id, r]))
  const covers = (pack.sequence || []).map((id) => byId.get(id)).filter((r) => r?.group === 'cover')
  const bodies = (pack.sequence || []).map((id) => byId.get(id)).filter((r) => r?.group === 'body')
  const closings = (pack.sequence || []).map((id) => byId.get(id)).filter((r) => r?.group === 'closing')
  const last = pages.length - 1

  pages.forEach((page, i) => {
    let role = null
    if (i === 0) role = covers[0]
    else if (i === last) role = closings[closings.length - 1]
    else role = bodies[(i - 1) % Math.max(1, bodies.length)]
    if (!role) { skipped.push({ page: i + 1, why: '这个包没有对应位置的页面角色' }); return }
    if (page.layout === role.layout) return
    if (!fitsRole(layouts, role, page)) {
      skipped.push({ page: i + 1, why: `这一页的内容装不进「${role.label}」，缺字段就不硬换` })
      return
    }
    pages[i] = { ...page, role: role.id, layout: role.layout }
    changed.push(i + 1)
  })

  return {
    data: {
      ...JSON.parse(JSON.stringify(card)),
      pages,
      theme: { ...(card.theme || {}), id: pack.theme },
      pack: pack.key,
    },
    changed,
    skipped,
  }
}


export function previewPicks(names) {
  const pngs = (names || []).filter((n) => /^\d+\.png$/.test(n)).sort()
  if (!pngs.length) return []
  return [...new Set([0, 1, pngs.length - 1])].filter((i) => i < pngs.length).map((i) => pngs[i])
}
