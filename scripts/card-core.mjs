
import { readFile, writeFile, access, stat } from 'node:fs/promises'
import { resolve, join, extname } from 'node:path'
import { createHash } from 'node:crypto'

export const CARD_SIZE = { width: 1242, height: 1660 }


export function hydrateCards(raw) {
  const table = raw?.cards
  if (!table || !Array.isArray(raw.articles)) return raw
  for (const a of raw.articles) {
    if (!a.card && a.cardSlug && table[a.cardSlug]) a.card = table[a.cardSlug]
  }
  return raw
}

export const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v])
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')


export const em = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b class="em">$1</b>').replace(/\n/g, '<br>')


export const rowHtml = (it) => {
  const zhSrc = list(it.src).map((s) => `<span class="src">（${esc(s)}）</span>`).join('')
  const enSrc = list(it.srcEn).map((s) => ` (${esc(s)})`).join('')
  const en = it.en ? `<div class="en">${em(it.en)}${enSrc}</div>` : ''
  return `<div class="item"><div class="zh">${em(it.zh)}${zhSrc}</div>${en}</div>`
}

export const colHtml = (c) => {
  if (!c) return ''
  const en = c.nameEn ? `<span class="cen">${esc(c.nameEn)}</span>` : ''
  const tone = c.tone === 'hot' || c.tone === 'pale' ? ` ${c.tone}` : ''
  const items = (c.items || []).map(rowHtml).join('')
  return `<div class="col${tone}"><div class="cname">${esc(c.name)}${en}</div><div class="citems">${items}</div></div>`
}

export const titleHtml = (lines) =>
  lines.map((l) => {
    const [text, tone] = Array.isArray(l) ? l : [l, '']
    return `<span class="ln"><b${tone ? ` class="${tone}"` : ''}>${esc(text)}</b></span>`
  }).join('')


const SHOT_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
export async function shotDataUri(root, rel) {
  const abs = resolve(root, rel)
  let buf
  try {
    buf = await readFile(abs)
  } catch {
    throw new Error(`截图不存在：${rel}`)
  }
  const mime = SHOT_MIME[extname(abs).toLowerCase()] || 'image/png'
  return `data:${mime};base64,${buf.toString('base64')}`
}




export function resolveTheme(themes, decl, kit) {
  const all = themes?.themes || []
  const id = String(decl?.id || '').trim()
  const base = all.find((t) => t.key === id)
  const warnings = []
  const kitColors = kit?.colors && typeof kit.colors === 'object' ? kit.colors : {}
  const kitFont = String(kit?.font || '').trim()
  const declColors = decl?.colors && typeof decl.colors === 'object' ? decl.colors : {}
  const hasKit = Object.keys(kitColors).length > 0 || !!kitFont
  if (!decl || typeof decl !== 'object') {
    if (!hasKit) return { id: '', css: '', warnings: [] }
  } else if (!base && id) {
    warnings.push({ page: 0, rule: '主题不存在', detail: `theme.id="${id}" 不在 config/card-themes.json 里，按默认主题渲` })
    if (!hasKit && !Object.keys(declColors).length) return { id: '', css: '', warnings }
  } else if (!base && !id && !hasKit && !Object.keys(declColors).length) {
    
    return { id: '', css: '', warnings: [] }
  }
  
  const known = base ? base.tokens : Object.fromEntries(all.flatMap((t) => Object.entries(t.tokens || {})))
  const tokens = { ...(base?.tokens || {}) }
  const put = (k, v, from) => {
    const val = String(v ?? '').trim()
    if (!(k in known)) warnings.push({ page: 0, rule: '未知颜色项', detail: `${from}.${k} 不是已添加的颜色项，忽略` })
    else if (!/^(#[0-9a-fA-F]{3,8}$|[a-z]+|[\d.]+px)$/.test(val)) warnings.push({ page: 0, rule: '颜色写法不对', detail: `${from}.${k}="${val}" 不像颜色或长度，忽略` })
    else tokens[k] = val
  }
  for (const [k, v] of Object.entries(kitColors)) put(k, v, '品牌颜色')
  if (kitFont) tokens['--font'] = kitFont
  for (const [k, v] of Object.entries(declColors)) put(k, v, 'theme.colors')
  const css = `:root{${Object.entries(tokens).map(([k, v]) => `${k}:${v}`).join(';')}}`
  return { id: base ? id : '', css, warnings }
}


export function brandKit(product, themes) {
  if (!product) return { colors: {}, font: '' }
  return {
    colors: product.colors && typeof product.colors === 'object' ? product.colors : {},
    font: (themes?.fonts || []).find((f) => f.key === product.font)?.stack || '',
  }
}


async function dataPageWithShots(root, page) {
  const cp = { ...page }
  for (const k of ['img', 'img2', 'logo', 'qr']) {
    if (cp[k]) cp[k] = await shotDataUri(root, cp[k])
  }
  if (Array.isArray(cp.bubbles)) {
    cp.bubbles = await Promise.all(
      cp.bubbles.map(async (b) => {
        if (!b || typeof b !== 'object') return b
        const out = { ...b }
        for (const k of ['img', 'icon', 'qr']) {
          if (out[k]) out[k] = await shotDataUri(root, out[k])
        }
        return out
      }),
    )
  }
  return cp
}


export function themeLayoutWarnings(layouts, pages, themeId) {
  if (!themeId || !Array.isArray(layouts?.layouts) || !Array.isArray(pages)) return []
  return pages
    .map((p, i) => ({ p, no: i + 1, l: layouts.layouts.find((x) => x.layout === p.layout) }))
    .filter(({ l }) => l && l.themeReady === false)
    .map(({ p, no }) => ({
      page: no,
      rule: '版式未接主题',
      detail: `${p.layout} 的颜色还没抽成变量，主题「${themeId}」对它不生效`,
    }))
}


export function templateHalfWarnings(templates, layouts, card) {
  const pages = Array.isArray(card?.pages) ? card.pages : []
  const key = String(card?.template || '').trim()
  if (!key || !pages.length) return []
  const def = (Array.isArray(templates?.templates) ? templates.templates : []).find((t) => t.key === key)
  if (!def) {
    return [{ page: 0, rule: '模板不存在', detail: `template="${key}" 不在 config/card-templates.json 里，版式按 json 写的渲` }]
  }
  const last = pages.length - 1
  return pages
    .map((p, i) => {
      const optionalTail = i === last && p.pageType !== 'body' && (p.pageType === 'closing'
        || (templates.templates || []).some((t) => t.layouts?.closing === p.layout && t.layouts?.body !== p.layout))
      const role = i === 0 ? 'cover' : optionalTail ? 'closing' : 'body'
      const target = def.layouts?.[role]
      if (!target || p.layout === target || p.img || p.img2) return null
      const def_ = (Array.isArray(layouts?.layouts) ? layouts.layouts : []).find((x) => x.layout === p.layout)
      if (def_?.offTemplate) return null
      return {
        page: i + 1,
        rule: '模板只套了一半',
        detail: `这一稿挂「${def.label}」，${role === 'cover' ? '封面' : role === 'closing' ? '收尾' : '正文'}该用「${target}」，这页写的却是「${p.layout || '无'}」`,
      }
    })
    .filter(Boolean)
}

export function layoutByName(layouts, name) {
  return (Array.isArray(layouts?.layouts) ? layouts.layouts : []).find((l) => l.layout === name)
}




export async function buildPageHtml({ root, templatesDir, page, index, total, brand, themeCss, watermark = '' }) {
  let html
  try {
    html = await readFile(join(templatesDir, `${page.layout}.html`), 'utf8')
  } catch {
    throw new Error(`版式不存在：templates/cards/${page.layout}.html`)
  }
  
  const wantLines = page.layout === 'closing' || (Array.isArray(page.lines) && page.lines.length > 0)
  const fill = {
    __TITLE__: titleHtml(page.title || []),
    
    __TITLEEN__: list(page.titleEn)
      .map((l) => `<span class="ln">${esc(Array.isArray(l) ? l[0] : l)}</span>`)
      .join(''),
    __ECHO__: em(page.echo || ''),
    __ROWS__: wantLines
      ? (page.lines || []).map((l) => `<div class="line">${em(l.zh)}${list(l.src).map((s) => `<span class="src">（${esc(s)}）</span>`).join('')}</div>${l.en ? `<div class="line-en">${em(l.en)}</div>` : ''}`).join('')
      : (page.items || []).map(rowHtml).join(''),
    __QUOTE__: page.quote ? esc(page.quote).replace(`「${page.hl}」`, `<span class="hl">${page.hl}</span>`) : '',
    __LEFT__: colHtml(page.left),
    __RIGHT__: colHtml(page.right),
    __VERDICT__: em(page.verdict || ''),
    __VERDSIZE__: page.verdictZh ? `${page.verdictZh}px` : '46px',
    __QUOTE_EN__: esc(page.quoteEn || ''),
    __QUOTE_MARK__: page.hideQuoteMark === true ? '' : '「',
    __WHO__: esc(page.who || ''),
    __ROLE__: page.role ? `<span class="role">${esc(page.role)}</span>` : '',
    __KICKER__: esc(page.kicker || ''),
    __SRC__: em(page.src || ''),
    __SRCEN__: esc(page.srcEn || ''),
    __HEAD__: titleHtml(page.head || []).replace(/<span class="ln">/g, '').replace(/<\/span>/g, ''),
    __CTA__: esc(page.cta || ''),
    __BRAND__: esc(page.brand || brand),
    __PAGE_BRAND__: esc(page.brand || ''),
    __PAGENO__: `${index + 1} / ${total}`,
    __ZH__: page.zh ? `${page.zh}px` : '46px',
    __EN__: page.en ? `${page.en}px` : '42px',
    __GAP__: page.gap ? `${page.gap}px` : '84px',
    
    __START__: String(Math.max(0, (Number(page.start) || 1) - 1)),
    __ECHOSIZE__: page.echoZh ? `${page.echoZh}px` : '40px',
    __TITLESIZE__: page.titleZh ? `${page.titleZh}px` : '112px',
    __IMG__: page.img ? await shotDataUri(root, page.img) : '',
    __ART_FIT__: page.artFit === 'contain' ? 'contain' : 'cover',
    __IMG2__: page.img2 ? await shotDataUri(root, page.img2) : '',
    __CAPTION__: em(page.caption || ''),
    __LABEL1__: esc(page.label1 || '微信小程序'),
    __LEAD1__: em(page.lead1 || ''),
    __LABEL2__: esc(page.label2 || '安卓 App'),
    __LEAD2__: em(page.lead2 || ''),
    __BADGE__: esc(page.badge || '已上架'),
    __TAG__: esc(page.tag || ''),
    __PROOF__: em(page.proof || ''),
    __NAMES__: em(page.names || ''),
    
    __CELLS__: (page.cells || []).map((c) =>
      `<div class="cell ${esc(c.tone || '')}" style="--v:${Number(c.value) || 0}" data-value="${esc(String(c.value ?? ''))}"><div class="emoji">${esc(c.emoji || '')}</div><div class="text"><div class="name">${esc(c.name || '')}</div><div class="meta">${em(c.meta || '')}</div></div></div>`
    ).join(''),
    
    __DATA__: JSON.stringify(await dataPageWithShots(root, page)).replace(/</g, '\\u003c'),
  }
  for (const [k, v] of Object.entries(fill)) html = html.split(k).join(v)
  
  if (watermark) {
    const wm = `<div style="position:fixed;right:20px;bottom:16px;font-size:20px;letter-spacing:.04em;color:rgba(110,110,110,.72);z-index:9999;pointer-events:none">${esc(watermark)}</div>`
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${wm}</body>`) : `${html}${wm}`
  }
  
  if (!page.src && !page.srcEn) html = html.replace(/<div class="cite">[\s\S]*?<\/div>/, '')
  
  if (themeCss) html = html.replace('<style>', `<style>\n  ${themeCss}`)
  return html
}




export const BANNED_WORDS = ['点赞', '关注我', '求关注', '记得关注', '点个关注', '加关注', '转发', '双击', '蹲一个', '蹲后续', '码住']

export const PLATFORM_NAMES = ['小红书', '抖音', '快手', '公众号', '视频号', 'B站', 'bilibili']

export const PRODUCT_WORDS = ['BuildHub', 'Build in Public', '一人公司']
export const INTENTS = ['value', 'mixed', 'promo']

export const AI_CLICHES = [
  '综上所述', '总而言之', '一言以蔽之', '不难发现', '值得注意的是', '值得一提的是',
  '众所周知', '让我们一起', '让我们来看看', '在当今社会', '在当今时代',
  '在这个快节奏的时代', '在这个信息爆炸的时代', '不可否认', '毋庸置疑', '不得不说',
  '从某种程度上说', '深度剖析',
]
export const AI_CLICHE_PATTERNS = [
  /不仅[^。；！？]{0,24}(而且|更是)/,
  /随着[^。；]{0,8}的(不断)?(发展|进步|普及)/,
]

export const INTERNAL_SELF_LABELS = [
  '界面实测', '题库实测', '题库规则', '玩法规则', '界面规则', '产品规则',
  '真机截图', '题库原文', '产品设计', '界面截图', '代码核对', '代码实测',
  'config/', 'packages/', 'src/', '.json', '.ts', '.js', '.mjs', '.vue',
]


export function pageTexts(p) {
  const out = []
  const push = (label, v) => { const s = String(v ?? '').trim(); if (s) out.push([label, s]) }
  const bare = (l) => (Array.isArray(l) ? l[0] : l)
  list(p.title).forEach((t, i) => push(`标题第${i + 1}行`, bare(t)))
  push('英文标题', list(p.titleEn).map(bare).join('\n'))
  push('echo', p.echo)
  push('quote', p.quote)
  push('quoteEn', p.quoteEn)
  push('who', p.who)
  push('role', p.role)
  push('kicker', p.kicker)
  push('src', p.src)
  push('caption', p.caption)
  push('label1', p.label1)
  push('lead1', p.lead1)
  push('label2', p.label2)
  push('lead2', p.lead2)
  push('badge', p.badge)
  push('tag', p.tag)
  push('proof', p.proof)
  push('names', p.names)
  push('cta', p.cta)
  list(p.items).forEach((it, i) => {
    push(`第${i + 1}条·中文`, it.zh)
    push(`第${i + 1}条·英文`, it.en)
    push(`第${i + 1}条·出处`, list(it.src).join('；'))
  })
  list(p.lines).forEach((l, i) => push(`收尾第${i + 1}行`, l.zh))
  push('结论', p.verdict)
  
  for (const [side, col] of [['左栏', p.left], ['右栏', p.right]]) {
    if (!col || typeof col !== 'object') continue
    push(`${side}名`, col.name)
    push(`${side}英文`, col.nameEn)
    list(col.items).forEach((it, i) => {
      push(`${side}第${i + 1}条`, it.zh)
      push(`${side}第${i + 1}条·英文`, it.en)
      push(`${side}第${i + 1}条·出处`, list(it.src).join('；'))
    })
  }
  list(p.cells).forEach((c, i) => {
    push(`第${i + 1}格·名称`, c.name)
    push(`第${i + 1}格·备注`, c.meta)
    push(`第${i + 1}格·数值`, c.value)
  })
  push('head', list(p.head).map(bare).join('\n'))
  
  list(p.bubbles).forEach((b, i) => {
    if (!b || typeof b !== 'object') return
    push(`气泡${i + 1}·发送者`, b.who)
    push(`气泡${i + 1}·内容`, b.text)
    push(`气泡${i + 1}·卡片名`, b.cardName)
    push(`气泡${i + 1}·卡片说明`, b.cardDesc)
    push(`气泡${i + 1}·便签`, b.note)
  })
  list(p.annotations).forEach((a, i) => push(`批注${i + 1}`, a && a.text))
  return out
}


export function summarize(violations) {
  const head = violations.slice(0, 5).map((x) => `第${x.page}页 ${x.rule}（${x.detail}）`).join('；')
  return `机械核查不过：${head}${violations.length > 5 ? `；等共 ${violations.length} 处` : ''}`
}


export function checkCard(card) {
  const violations = []
  const warnings = []
  
  const productShot = String(card.product || '').trim()
  const declared = String(card.intent || '').trim()
  const intent = INTENTS.includes(declared) ? declared : productShot ? 'promo' : 'value'
  if (declared && !INTENTS.includes(declared)) {
    warnings.push({ page: 0, rule: '意图不认识', detail: `intent="${declared}" 只认 ${INTENTS.join(' / ')}，按 ${intent} 处理` })
  }
  list(card.pages).forEach((p, i) => {
    const no = i + 1
    const items = list(p.items)
    
    const productWordsAllowed = intent === 'promo' || (intent === 'mixed' && p.commercial === true)
    if (p.layout !== 'closing' && items.length > 5) {
      violations.push({ page: no, rule: '每页 ≤5 条', detail: `本页 ${items.length} 条，拆页再来（正文别挤）` })
    }
    
    for (const [side, col] of [['左栏', p.left], ['右栏', p.right]]) {
      const n = list(col?.items).length
      if (n > 5) violations.push({ page: no, rule: '每页 ≤5 条', detail: `${side} ${n} 条，拆页再来（正文别挤）` })
    }
    items.forEach((it, j) => {
      
      const zh = String(it.zh || '').trim()
      if (zh.startsWith('**') && zh.endsWith('**') && zh.length > 4 && !zh.slice(2, -2).includes('**')) {
        violations.push({ page: no, rule: '整行加粗', detail: `第 ${j + 1} 条整行只有一处加粗：只加粗关键词（只加粗关键词）` })
      }
    })
    
    if (p.layout === 'cover') {
      if (!list(p.title).length) violations.push({ page: no, rule: '封面缺标题', detail: '封面至少包含标题（封面规则）' })
      if (!String(p.echo || '').trim()) warnings.push({ page: no, rule: '封面缺副句', detail: '封面只有标题：原帖有副句时补一句，没有就别硬造' })
      if (!items.length) warnings.push({ page: no, rule: '封面缺核心观点', detail: '封面没有要点：原帖封面就是一句大字时不用补（封面规则）' })
      
      if (i === 0 && card.visualRemake) {
        violations.push({ page: no, rule: '封面缺画面', detail: '这一稿要按原帖视觉复刻，封面不能做成纯字；改用插画封面并挂上按主题新出的画面' })
      }
    }
    
    if (p.layout === 'illustrated-cover') {
      if (!list(p.title).length) violations.push({ page: no, rule: '封面缺标题', detail: '封面至少包含标题（封面规则）' })
      if (!String(p.img || '').trim()) violations.push({ page: no, rule: '封面缺配图', detail: '这一版上半幅是插画，pages[].img 要填一张素材图路径（按 16:9 出）' })
      if (items.length > 2) violations.push({ page: no, rule: '插画封面 ≤2 条', detail: `本页 ${items.length} 条：这一版的字号按 2 条排，第 3 条起会顶出画面` })
    }
    if (p.layout === 'bilingual-mag-cover') {
      if (!list(p.title).length) violations.push({ page: no, rule: '封面缺标题', detail: '封面至少包含标题（封面规则）' })
      if (!String(p.img || '').trim()) violations.push({ page: no, rule: '封面缺配图', detail: '这一版上半幅是通栏插画，pages[].img 要填一张按本篇主题另配的素材图路径' })
      if (!list(p.titleEn).length) warnings.push({ page: no, rule: '封面缺英文题', detail: '双语杂志封面英文题在中文题上面：原稿有英文标题时补上 titleEn' })
    }
    if (p.layout === 'bilingual-mag-page' && items.length > 4) {
      violations.push({ page: no, rule: '双语杂志正文 ≤4 组', detail: `本页 ${items.length} 组中英段落：每组占一段中文加一段英文，超过 4 组会溢出，拆页再来` })
    }
    for (const [label, text] of pageTexts(p)) {
      for (const w of BANNED_WORDS) {
        if (text.includes(w)) violations.push({ page: no, rule: '互动引导词', detail: `${label}含「${w}」：收尾禁求赞求关` })
      }
      for (const w of AI_CLICHES) {
        if (text.includes(w)) violations.push({ page: no, rule: 'AI 套话', detail: `${label}含「${w}」：这句删除意思不变，换成具体的事` })
      }
      for (const re of AI_CLICHE_PATTERNS) {
        const m = text.match(re)
        if (m) violations.push({ page: no, rule: 'AI 套话', detail: `${label}含「${m[0]}」：这种句式是模型凑字数，直接说结论` })
      }
      for (const w of INTERNAL_SELF_LABELS) {
        if (text.includes(w)) violations.push({ page: no, rule: '内部标签外露', detail: `${label}含「${w}」：面向读者不印内部自证/工程标签，事实写进正文自然句` })
      }
      if (/读《[^》]+》/.test(text)) violations.push({ page: no, rule: '阅读动作当出处', detail: `${label}：别写「读了某书／某篇」，出处只写概念或书名` })
      if (/评论区[^。；，\n]{0,10}赞/.test(text)) violations.push({ page: no, rule: '平台互动数据', detail: `${label}：别把评论区点赞数写进成品` })
      for (const w of PLATFORM_NAMES) {
        if (text.includes(w)) violations.push({ page: no, rule: '平台名', detail: `${label}含「${w}」：来源走内部字段` })
      }
      if (!productWordsAllowed) {
        for (const w of PRODUCT_WORDS) {
          if (text.includes(w)) {
            violations.push({
              page: no,
              rule: '产品/品牌词',
              detail: intent === 'mixed'
                ? `${label}含「${w}」：mixed 稿只许在标了 "commercial": true 的页植入，这页没标（带货规则）`
                : `${label}含「${w}」：纯内容禁转化话术，水印走 kicker/brand 字段`,
            })
          }
        }
      }
    }
  })
  
  const pageZhs = list(card.pages).map((p, i) => ({
    page: i + 1,
    texts: list(p.items).map((it) => String(it?.zh || '').replace(/\s+/g, '').trim()).filter((z) => z.length >= 12),
  }))
  const seenExact = new Map()
  for (const { page, texts } of pageZhs) {
    for (const zh of texts) {
      const prev = seenExact.get(zh)
      if (prev) {
        violations.push({
          page,
          rule: '跨页复读',
          detail: `与第 ${prev} 页同一句中文：「${zh.slice(0, 24)}${zh.length > 24 ? '…' : ''}」——每页推进不同，别复读`,
        })
      } else seenExact.set(zh, page)
    }
  }
  for (let i = 0; i < pageZhs.length; i++) {
    for (let j = i + 1; j < pageZhs.length; j++) {
      for (const a of pageZhs[i].texts) {
        for (const b of pageZhs[j].texts) {
          if (a === b) continue
          const shorter = a.length <= b.length ? a : b
          const longer = a.length <= b.length ? b : a
          if (shorter.length < 16) continue
          if (longer.includes(shorter)) {
            violations.push({
              page: pageZhs[j].page,
              rule: '跨页复读',
              detail: `第 ${pageZhs[i].page} 页与第 ${pageZhs[j].page} 页复读「${shorter.slice(0, 24)}${shorter.length > 24 ? '…' : ''}」——收束句只留一处`,
            })
          }
        }
      }
    }
  }
  
  const bodyEns = list(card.pages).slice(1).map((p, i) => ({
    page: i + 2,
    en: list(p.titleEn).map((t) => String(t || '').trim()).filter(Boolean).join(' '),
  })).filter((x) => x.en)
  if (bodyEns.length >= 2) {
    const first = bodyEns[0].en
    if (bodyEns.every((x) => x.en === first)) {
      violations.push({
        page: bodyEns[0].page,
        rule: '英文题头重复',
        detail: `内页 titleEn 全是「${first.slice(0, 36)}${first.length > 36 ? '…' : ''}」——每页跟该页中文标题走，不要全篇复制同一句`,
      })
    }
  }
  
  const layouts = list(card.pages).map((p) => String(p?.layout || '').trim()).filter(Boolean)
  if (layouts.length >= 4) {
    const tally = {}
    for (const l of layouts) tally[l] = (tally[l] || 0) + 1
    const [topLayout, topCount] = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]
    if (topCount / layouts.length >= 0.7) {
      warnings.push({
        page: 0,
        rule: '版式单一',
        detail: `${topCount}/${layouts.length} 页都是「${topLayout}」：按每页在干什么换版式，别全篇一套模板`,
      })
    }
  }
  
  if (layouts.includes('chat')) {
    const marked = list(card.pages).some((p) => p?.note || p?.dramaNote || p?.coverNote)
      || card.note || card.dramaNote || card.disclaimer
    if (!marked) {
      warnings.push({
        page: 0,
        rule: '聊天体未标演绎',
        detail: '用了 chat 聊天体版式：虚构聊天要在稿件和封面可见处标注「情景演绎」，编造用户反馈/体验一律不行',
      })
    }
  }
  // 单页容量校验：双语多条或单页总字数过高在渲染前就拦截，避免切字
  for (const [i, p] of list(card.pages).entries()) {
    const items = list(p?.items)
    if (!items.length) continue
    const hasBilingual = items.some((it) => it && typeof it === 'object' && String(it.en || '').trim().length > 0)
    const zhChars = items.reduce((sum, it) => sum + String(typeof it === 'string' ? it : (it?.zh || it?.t || it?.title || it?.text || '')).trim().length, 0)
    const enChars = items.reduce((sum, it) => sum + String(typeof it === 'object' ? (it?.en || '') : '').trim().length, 0)
    if (hasBilingual && (items.length > 4 || zhChars > 220 || (zhChars + enChars > 520))) {
      violations.push({
        page: i + 1,
        rule: '单页内容过载',
        detail: `第 ${i + 1} 页双语条目 ${items.length} 条（中文 ${zhChars} 字），超出单页安全容量（双语页上限 4 条 / 中文 220 字），请拆页或精简`,
      })
    } else if (!hasBilingual && (items.length > 6 || zhChars > 340)) {
      violations.push({
        page: i + 1,
        rule: '单页内容过载',
        detail: `第 ${i + 1} 页条目 ${items.length} 条（共 ${zhChars} 字），超出单页安全容量（上限 6 条 / 340 字），请拆页或精简`,
      })
    }
  }
  return { violations, warnings }
}



export function templateDemo(template, demo, role) {
  return demo?.templates?.[template?.baseTemplate || template?.key]?.[role] ?? demo?.[template?.layouts?.[role]] ?? null
}


export async function templateFingerprint({ template, themes, demo, templatesDir }) {
  const names = [template?.layouts?.cover, template?.layouts?.body, template?.layouts?.closing].filter(Boolean)
  const htmls = []
  for (const n of names) {
    htmls.push(await readFile(join(templatesDir, `${n}.html`), 'utf8').catch(() => `缺失:${n}`))
  }
  const theme = (themes?.themes || []).find((x) => x.key === template?.theme)
  const hash = createHash('sha256')
  hash.update(JSON.stringify({
    template,
    theme,
    htmls,
    demo: ['cover', 'body', 'closing'].map((role) => templateDemo(template, demo, role)),
  }))
  return hash.digest('hex').slice(0, 16)
}



export const hasFile = (p) => access(p).then(() => true, () => false)


export async function measurePageOverflow(page) {
  try {
    const res = await page.cdp('Runtime.evaluate', {
      expression: `(() => {
        const H = ${CARD_SIZE.height};
        const W = ${CARD_SIZE.width};
        const docH = Math.max(document.documentElement.scrollHeight || 0, document.body?.scrollHeight || 0);
        const docW = Math.max(document.documentElement.scrollWidth || 0, document.body?.scrollWidth || 0);
        let maxBottom = 0;
        let clippedEl = '';
        for (const el of document.querySelectorAll('body *')) {
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || st.position === 'fixed') continue;
          const txt = (el.textContent || '').trim();
          if (!txt) continue;
          if (el.scrollHeight > el.clientHeight + 6 && el.clientHeight > 0 && (st.overflowY === 'hidden' || st.overflow === 'hidden' || st.overflowY === 'clip')) {
            const over = Math.ceil(el.scrollHeight - el.clientHeight);
            if (H + over > maxBottom) {
              maxBottom = H + over;
              clippedEl = txt.slice(0, 28);
            }
          }
          const r = el.getBoundingClientRect();
          if (r.height > 0 && r.bottom > maxBottom) {
            maxBottom = Math.ceil(r.bottom);
            if (r.bottom > H + 4) clippedEl = txt.slice(0, 28);
          }
        }
        const overflowY = Math.max(0, Math.ceil(Math.max(docH, maxBottom) - H));
        const overflowX = Math.max(0, Math.ceil(docW - W));
        return { overflowY, overflowX, docH, maxBottom, clippedEl };
      })()`,
      returnByValue: true,
    })
    return res?.result?.value || { overflowY: 0, overflowX: 0, clippedEl: '' }
  } catch {
    return { overflowY: 0, overflowX: 0, clippedEl: '' }
  }
}

export async function shootPage(page, htmlPath, png, { checkOverflow = false } = {}) {
  await page.goto(`file://${htmlPath}`)
  await page.waitForFunction(() => document.fonts.status === 'loaded', undefined, { timeout: 8000 })
  await page.waitForTimeout(260)
  const overflow = checkOverflow ? await measurePageOverflow(page) : { overflowY: 0, overflowX: 0, clippedEl: '' }
  const r = await page.cdp(
    'Page.captureScreenshot',
    { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: CARD_SIZE.width, height: CARD_SIZE.height, scale: 1 } },
    { timeout: 90000 },
  )
  await writeFile(png, Buffer.from(r.data, 'base64'))
  return overflow
}


export async function writeCover1x1(srcPng, destPng) {
  const { spawnSync } = await import('node:child_process')
  const py = `
from PIL import Image
import sys
src, dest = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
w, h = im.size
side = min(w, h)
# 顶部裁：封面钩子与插画都在上半幅；居中裁会切掉标题
out = im.crop((0, 0, side, side))
if out.size != (side, side):
    out = out.resize((side, side), Image.Resampling.LANCZOS)
out.save(dest, 'PNG')
print(side)
`
  const r = spawnSync('python3', ['-c', py, srcPng, destPng], { encoding: 'utf8' })
  if (r.status !== 0) {
    throw new Error(`裁 1:1 封面失败：${(r.stderr || r.stdout || '').trim() || 'python3/PIL 不可用'}`)
  }
  return destPng
}


export async function verifyImages(images, pageCount) {
  const violations = []
  for (const [i, png] of images.entries()) {
    if (!(await hasFile(png))) { violations.push({ page: i + 1, rule: '缺 PNG', detail: png }); continue }
    const st = await stat(png)
    if (st.size < 10_000) violations.push({ page: i + 1, rule: 'PNG 过小', detail: `${png.split('/').pop()} 仅 ${st.size} 字节，疑似空截图` })
  }
  if (pageCount != null && images.length !== pageCount) {
    violations.push({ page: 0, rule: '页数不齐', detail: `配图 ${pageCount} 页，产物 ${images.length} 张` })
  }
  return violations
}
