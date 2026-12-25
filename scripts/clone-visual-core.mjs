
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const THEMES_REL = 'config/card-themes.json'
const TPLS_REL = 'config/card-templates.json'
const THUMB_DIR_REL = 'public/cards/_templates'
const MANIFEST_REL = `${THUMB_DIR_REL}/manifest.json`


const TOKEN_VAL = /^(#[0-9a-fA-F]{3,8}$|[a-z]+|[\d.]+px)$/

const FONT_VAL = /^[A-Za-z0-9 ,.'"()-]+$/

const readJson = (root, rel, fallback = null) => {
  try {
    return JSON.parse(readFileSync(join(root, rel), 'utf8'))
  } catch {
    return fallback
  }
}


function writeJson(root, rel, obj) {
  const abs = join(root, rel)
  const tmp = `${abs}.${process.pid}.tmp`
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n')
  renameSync(tmp, abs)
}


export function registeredTokenKeys(themesCfg) {
  const keys = new Set()
  for (const t of themesCfg?.themes || []) Object.keys(t.tokens || {}).forEach((k) => keys.add(k))
  return keys
}


export function sanitizeTokens(tokens, themesCfg) {
  const allowed = registeredTokenKeys(themesCfg)
  const clean = {}
  const rejected = []
  for (const [k, raw] of Object.entries(tokens || {})) {
    const v = String(raw ?? '').trim()
    if (!allowed.has(k)) rejected.push(`${k}（名单外的颜色项）`)
    else if (!(k === '--font' ? FONT_VAL : TOKEN_VAL).test(v)) rejected.push(`${k}="${v}"（${k === '--font' ? '不像字体栈' : '不像颜色或长度'}）`)
    else clean[k] = v
  }
  return { tokens: clean, rejected }
}


export function cloneThemeKey(tokens) {
  const s = Object.keys(tokens).sort().map((k) => `${k}:${tokens[k]}`).join(';')
  return 'clone-' + createHash('sha1').update(s).digest('hex').slice(8, 16)
}

const LAYOUT_CN = {
  cover: '封面', items: '清单', points: '观点', steps: '步骤', split: '对照', quote: '金句', closing: '收尾',
}

const SHAPE_CN = {
  items: '清单', 'checklist-mark': '清单', 'sticky-note': '清单', 'note-shot': '清单',
  points: '观点', steps: '步骤', split: '测评', quote: '金句', 'stat-poster': '数据',
}


export function saveClone(input, opt = {}) {
  const root = opt.root || ROOT
  const themes = readJson(root, THEMES_REL)
  const tpls = readJson(root, TPLS_REL)
  if (!themes?.themes || !tpls?.templates) throw new Error(`${THEMES_REL} 或 ${TPLS_REL} 读取失败，无法继续`)

  const name = String(input.name || '').trim().slice(0, 24)
  if (!name) throw new Error('请先填写模板名称')
  const layouts = input.layouts || {}
  const body = String(layouts.body || '').trim()
  if (!body) throw new Error('未指定正文使用的版式')

  let themeKey = String(input.baseTheme || '').trim()
  let reusedTheme = !!themeKey
  if (themeKey && !themes.themes.some((t) => t.key === themeKey)) throw new Error(`现有配色中没有「${themeKey}」`)

  if (!themeKey) {
    const { tokens, rejected } = sanitizeTokens(input.tokens, themes)
    if (rejected.length) throw new Error(`以下颜色项无效：${rejected.join('；')}`)
    if (!Object.keys(tokens).length) throw new Error('未提取到任何颜色，无法保存该模板')
    themeKey = cloneThemeKey(tokens)
    if (!themes.themes.some((t) => t.key === themeKey)) {
      themes.themes.push({
        key: themeKey,
        label: name,
        tag: '复刻候选',
        why: `从参考图像素提取的配色${input.source?.title ? `（来源：${input.source.title}）` : ''}`,
        fit: [],
        order: 900 + themes.themes.length,
        status: 'candidate',
        cloned: true,
        tokens,
      })
    }
  }

  const tplKey = `${themeKey}-${body}`
  const cover = String(layouts.cover || 'cover').trim() || 'cover'
  const closing = String(layouts.closing || 'closing').trim() || 'closing'
  const entry = {
    key: tplKey,
    label: `${name}·${SHAPE_CN[body] || LAYOUT_CN[body] || body}`,
    theme: themeKey,
    layouts: { cover, body, closing },
    shape: Array.isArray(input.shape) && input.shape.length ? input.shape.slice(0, 3) : ['清单'],
    intents: ['value', 'mixed'],
    pick: reusedTheme
      ? `参考图的配色跟现有配色是同一条，只把版式搬过来（${LAYOUT_CN[cover] || cover} / ${LAYOUT_CN[body] || body} / ${LAYOUT_CN[closing] || closing}）`
      : `配色从参考图取：底色 ${input.swatches?.page || '?'}、字 ${input.swatches?.ink || '?'}、强调 ${input.swatches?.accent || '?'}`,
    order: 900 + tpls.templates.length,
    status: 'candidate',
    source: input.source || {},
  }
  const at = tpls.templates.findIndex((t) => t.key === tplKey)
  
  const prevNote = String(tpls.templates[at]?.source?.noteId || '')
  const nextNote = String(entry.source?.noteId || '')
  if (at >= 0 && prevNote && nextNote && prevNote !== nextNote) {
    return { themeKey, templateKey: tplKey, reusedTheme, duplicate: true, duplicateLabel: tpls.templates[at].label }
  }
  if (at >= 0) tpls.templates[at] = entry
  else tpls.templates.push(entry)

  writeJson(root, THEMES_REL, themes)
  writeJson(root, TPLS_REL, tpls)
  return { themeKey, templateKey: tplKey, reusedTheme }
}


export function promoteClone(input, opt = {}) {
  const root = opt.root || ROOT
  const themes = readJson(root, THEMES_REL)
  const tpls = readJson(root, TPLS_REL)
  const t = tpls?.templates?.find((x) => x.key === String(input.template || ''))
  if (!t) throw new Error(`模板目录中没有「${input.template}」`)
  if (t.status !== 'candidate') throw new Error(`「${t.label}」不在候选中，无需加入模板库`)
  const active = tpls.templates.filter((x) => !x.status || x.status === 'active').length
  const cap = Number(tpls.maxActive) || 24
  if (active >= cap) throw new Error(`模板库已达上限（${active}/${cap} 条），请先下线一条再添加`)
  t.status = 'active'
  t.order = Math.max(...tpls.templates.map((x) => Number(x.order) || 0)) + 1
  const th = (themes?.themes || []).find((x) => x.key === t.theme)
  if (th && th.status === 'candidate') delete th.status
  writeJson(root, THEMES_REL, themes)
  writeJson(root, TPLS_REL, tpls)
  return { templateKey: t.key, label: t.label, themeKey: th?.key || '' }
}


export function dropClone(input, opt = {}) {
  const root = opt.root || ROOT
  const themes = readJson(root, THEMES_REL)
  const tpls = readJson(root, TPLS_REL)
  const at = tpls?.templates?.findIndex((x) => x.key === String(input.template || '')) ?? -1
  if (at < 0) throw new Error(`模板目录中没有「${input.template}」`)
  const [gone] = tpls.templates.splice(at, 1)
  let droppedTheme = ''
  const stillUsed = tpls.templates.some((x) => x.theme === gone.theme)
  const th = (themes?.themes || []).find((x) => x.key === gone.theme)
  if (!stillUsed && th?.cloned) {
    themes.themes.splice(themes.themes.indexOf(th), 1)
    droppedTheme = th.key
  }
  if (tpls.default === gone.key) tpls.default = tpls.templates[0]?.key || ''
  writeJson(root, THEMES_REL, themes)
  writeJson(root, TPLS_REL, tpls)
  const thumb = join(root, THUMB_DIR_REL, `${gone.key}.png`)
  if (existsSync(thumb)) rmSync(thumb)
  const mf = readJson(root, MANIFEST_REL)
  if (mf?.items && gone.key in mf.items) {
    delete mf.items[gone.key]
    writeJson(root, MANIFEST_REL, mf)
  }
  return { templateKey: gone.key, droppedTheme }
}
