#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readProducts } from './products-core.mjs'
import { targetByFile, weappForProduct } from './target-registry.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
export const CARD_DIR_REL = 'content/Projects/配图'
const PENDING_DIR_REL = 'content/Projects/发布排期/公众号/待发布'


export const LAYOUTS = {
  'promo-hook': { shots: 1 },
  'promo-shot': { shots: 1 },
  'promo-grid': { shots: 0 },
  'promo-duo': { shots: 2 },
  'promo-cta': { shots: 0, auto: ['cta', 'proof'] },
}

const lines = (v) => String(v ?? '').split('\n').map((s) => s.trim()).filter(Boolean)


function toTitle(v) {
  const ls = lines(v).slice(0, 2)
  if (!ls.length) return []
  return ls.length === 1 ? [[ls[0], 'hot']] : [[ls[0], 'hot'], [ls[1], 'pale']]
}
const toList = (v) => lines(v).map((zh) => ({ zh }))

function toCells(v) {
  return lines(v).map((l) => {
    const emo = l.match(/^(\p{Extended_Pictographic}[^\s]*)\s+(.*)$/u)
    const [head, emoji] = emo ? [emo[2], emo[1]] : [l, '']
    const [name, ...rest] = head.split('·').map((s) => s.trim())
    return { ...(emoji ? { emoji } : {}), name, ...(rest.length ? { meta: rest.join(' · ') } : {}) }
  })
}


const SLOT = { title: toTitle, items: toList, cells: toCells, echo: (v) => String(v ?? '').trim(), names: (v) => String(v ?? '').trim(), caption: (v) => String(v ?? '').trim() }

function readPlaybooks(root) {
  try {
    const j = JSON.parse(readFileSync(join(root, 'config/playbooks.json'), 'utf8'))
    return Array.isArray(j.playbooks) ? j.playbooks : []
  } catch {
    return []
  }
}

const safeName = (s) => String(s || '').replace(/[/\\:*?"<>|\s]/g, '').slice(0, 24)
const mdOf = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`


function gateErrors({ playbook, product, shots, needShots }) {
  const errs = []
  if (!playbook) errs.push('方案不在方案库中，请重新选择')
  if (!product) errs.push('品牌详情不存在：先去「品牌」页添加')
  if (product) {
    if (!product.entry) errs.push(`「${product.name}」还没有填写获取方式：结尾的行动引导只能取自品牌详情，不得虚构`)
    if (!product.facts?.length) errs.push(`「${product.name}」还没有可用的事实：配图上没有能引用的数字和出处`)
  }
  if (needShots && shots.length < needShots) {
    errs.push(`该方案需要 ${needShots} 张实拍素材，当前仅勾选 ${shots.length} 张；素材不足时不生成配图`)
  }
  const owned = new Set((product?.screens || []).map((s) => s.path))
  for (const s of shots) if (!owned.has(s)) errs.push(`这张图片不在「${product?.name}」的品牌详情中：${s}`)
  return errs
}


export async function planSameStyle({ playbookSlug, product: productName, shots = [], copy = {}, kicker = '', title = '', date = new Date() }, { root = ROOT } = {}) {
  const playbook = readPlaybooks(root).find((p) => p.slug === playbookSlug)
  const { products } = readProducts(root)
  const product = products.find((p) => p.name === productName)
  const needShots = playbook?.pages?.reduce((n, pg) => n + (LAYOUTS[pg.layout]?.shots ?? pg.shots ?? 0), 0) ?? 0
  const errors = gateErrors({ playbook, product, shots, needShots })

  
  const target = product ? targetByFile(product.target, { root }) : null
  const slug = `p-${safeName(playbookSlug)}-${mdOf(date)}`
  const draftTitle = String(title || '').trim() || `${product?.name || ''}：${playbook?.name || ''}`

  const pages = []
  let cursor = 0
  for (const [i, pg] of (playbook?.pages || []).entries()) {
    const need = LAYOUTS[pg.layout]?.shots ?? pg.shots ?? 0
    const mine = shots.slice(cursor, cursor + need)
    cursor += need
    const page = { layout: pg.layout, kicker: String(kicker || '').trim() || product.name, ...(pg.preset || {}) }
    for (const key of pg.edit || []) {
      const fn = SLOT[key]
      if (!fn) continue
      const v = copy[`${i + 1}.${key}`]
      if (v !== undefined) page[key] = fn(v)
    }
    if (pg.layout === 'promo-cta') {
      page.cta = product.entry
      page.proof = (product.facts || []).join(' · ')
    }
    
    
    if (copy[`${i + 1}.tag`] !== undefined) {
      const t = String(copy[`${i + 1}.tag`]).trim()
      if (t) page.tag = t
      else delete page.tag
    }
    mine.forEach((path, n) => (page[n === 0 ? 'img' : 'img2'] = path))
    pages.push(page)
    
    if ((pg.edit || []).includes('title') && !page.title?.length) {
      errors.push(`第 ${i + 1} 页「${pg.role || pg.layout}」的大字还空着`)
    }
  }

  const card = {
    slug,
    brand: target?.signature || `@${product?.name || ''}`,
    product: product?.name || '',
    title: draftTitle,
    pages,
  }

  const shotCount = pages.filter((p) => p.img || p.img2).length
  const md = draftMd({ playbook, product, card, draftTitle, shotCount, pages, root })
  const gates = [
    { ok: true, text: `事实只取自品牌详情：${(product?.facts || []).join(' · ') || '（没填）'}` },
    { ok: true, text: `素材全部是这个品牌的真截图：${shots.length} 张，落在 ${shotCount} 页上` },
    { ok: true, text: `行动指令只出现 1 次：第 ${pages.findIndex((p) => p.layout === 'promo-cta') + 1} 页（获取方式取自详情「${product?.entry || '没填'}」）` },
    { ok: true, text: '违禁词、平台名和话题标签由渲染前的自动核查把关，不通过则不生成配图' },
  ]

  return {
    ok: !errors.length,
    errors,
    gates,
    slug,
    cardRel: `${CARD_DIR_REL}/${slug}.json`,
    card,
    draftTitle,
    mdRel: `${PENDING_DIR_REL}/${safeName(draftTitle)}.md`,
    md,
    playbook,
    product,
    pages,
  }
}


function draftMd({ playbook, product, card, draftTitle, shotCount, pages, root }) {
  const src = playbook.source || {}
  const landing = weappForProduct(product?.name, { root })
  const desc = pages.map((p, i) => {
    const big = (p.title || []).map((t) => t[0]).join(' / ')
    const bits = [
      p.img ? '带真实界面截图' : '',
      p.items?.length ? `${p.items.length} 条：${p.items.map((x) => x.zh).join('、')}` : '',
      p.cells?.length ? `${p.cells.length} 格：${p.cells.map((c) => c.name).join('、')}` : '',
      p.echo ? `小字：${p.echo.replace(/\n/g, ' ')}` : '',
      p.caption ? `收尾：${p.caption.replace(/\n/g, ' ')}` : '',
      p.cta ? `按钮：${p.cta}` : '',
      p.proof ? `佐证：${p.proof}` : '',
    ].filter(Boolean)
    return `${i + 1}. ${playbook.pages[i].role}（${p.layout}）${big || bits.length ? `：${[big, ...bits].filter(Boolean).join('；')}` : ''}`
  }).join('\n')

  return `# ${draftTitle}

## 创作信息

- 身份主题：${product.oneLiner || ''}
- 创作意图：推广${product.name}（一稿一品牌，获取方式与 CTA 全部取自品牌详情）
- 灵感来源：方案库「${playbook.name}」｜拆自《${src.title || ''}》（${src.author || ''}，${src.likes || 0} 赞）
- 开头类型：${playbook.structure}
- 品牌：${product.name}
- 渠道标记：${card.slug}

## 正文

## 贴图描述

${pages.length} 张竖版贴图，${shotCount} 张带真实界面截图。顺序按「${playbook.structure}」走，不按功能罗列；全组只出现一次行动指令。

${desc}

发布时只存草稿，不点发表。

## 话题标签

（公众号贴图没有话题机制，留空）

## 发布配文

## 首评引导

## 转化数据

（发布后补齐：小程序打开数 / 下载量，一行一个「指标：数值」。）

## 素材

配图数据：${card.slug}.json
${landing ? `\n小程序获取方式（存草稿时自动挂进「链接 → 小程序」）：${landing}\n` : ''}`
}

function writeFileAtomic(abs, body) {
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(`${abs}.tmp`, body)
  renameSync(`${abs}.tmp`, abs)
}


export function writeSameStyle(plan, { root = ROOT } = {}) {
  if (!plan.ok) throw new Error(plan.errors.join('；'))
  const cardAbs = join(root, plan.cardRel)
  const mdAbs = join(root, plan.mdRel)
  if (existsSync(cardAbs)) throw new Error(`配图数据已存在：${plan.cardRel}（同一天同方案重跑，先改标题或删除旧的）`)
  if (existsSync(mdAbs)) throw new Error(`草稿已存在：${plan.mdRel}`)
  writeFileAtomic(cardAbs, `${JSON.stringify(plan.card, null, 2)}\n`)
  writeFileAtomic(mdAbs, plan.md)
  return { cardRel: plan.cardRel, mdRel: plan.mdRel, slug: plan.slug, pageCount: plan.pages.length }
}
