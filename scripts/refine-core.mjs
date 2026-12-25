#!/usr/bin/env node

import { readFileSync, existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'


const REFINE_SECTIONS = /^(正文|发布配文|话题标签|首评引导|.*文案|贴图描述)$/


const CARD_TEXT_KEYS = new Set([
  'zh', 'en', 'src', 'srcEn', 'echo', 'quote', 'hl', 'quoteEn', 'who', 'role', 'kicker', 'cta',
  'title', 'head', 'items', 'lines',
])


export function editableSections(md) {
  const lines = md.split('\n')
  const out = []
  let cur = null
  for (const l of lines) {
    const m = /^## (.+?)\s*$/.exec(l)
    if (m) {
      const name = m[1].trim()
      cur = REFINE_SECTIONS.test(name) ? { name, body: [] } : null
      if (cur) out.push(cur)
      continue
    }
    if (cur) cur.body.push(l)
  }
  return out.map((s) => ({ name: s.name, text: s.body.join('\n').trim() }))
}


export function swapSection(md, name, after) {
  const lines = md.split('\n')
  const start = lines.findIndex((l) => l.trim() === `## ${name}`)
  if (start < 0) return { ok: false, error: `稿件中没有「${name}」段` }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) if (/^## /.test(lines[i])) { end = i; break }
  
  const body = ['', after.trim(), ...(end < lines.length ? [''] : [])]
  const next = [...lines.slice(0, start + 1), ...body, ...lines.slice(end)].join('\n')
  return { ok: true, md: next.endsWith('\n') ? next : next + '\n' }
}


function eachCardText(data, cb) {
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return
    for (const [k, v] of Object.entries(node)) {
      if (!CARD_TEXT_KEYS.has(k)) continue
      const at = [...path, k]
      if (typeof v === 'string') cb(at, v)
      else if (Array.isArray(v)) v.forEach((row, i) => {
        if (typeof row === 'string') cb([...at, i], row)
        else if (Array.isArray(row)) { if (typeof row[0] === 'string') cb([...at, i, 0], row[0]) }
        else walk(row, [...at, i])
      })
    }
  }
  ;(data?.pages || []).forEach((p, i) => walk(p, ['pages', i]))
}


function cardUnits(data, rel) {
  const units = []
  eachCardText(data, (path, value) => {
    if (value.trim().length < 2) return
    const page = Number(path[1]) + 1
    units.push({
      kind: 'card', rel, path, text: value,
      where: `第${page}页 ${path.slice(2).join('.')}`,
    })
  })
  return units
}


export function refineTargets(root, targets) {
  const out = []
  for (const t of targets) {
    const rel = String(t.rel || '')
    if (!rel || rel.includes('..')) continue
    const abs = resolve(root, rel)
    if (!abs.startsWith(resolve(root) + sep) || !existsSync(abs)) continue
    if (t.kind === 'card') {
      let data
      try { data = JSON.parse(readFileSync(abs, 'utf8')) } catch { continue }
      out.push(...cardUnits(data, rel).map((u) => ({ ...u, label: t.label })))
      continue
    }
    for (const s of editableSections(readFileSync(abs, 'utf8'))) {
      if (s.text) out.push({ kind: 'md', rel, label: t.label, section: s.name, where: `${s.name}段`, text: s.text })
    }
  }
  return out.map((u, i) => ({ ...u, index: i + 1 }))
}


export async function runRefinePlan({ instruction, targets, basis, knowledge, chat }) {
  if (!instruction?.trim()) return { ok: false, error: '先说一句怎么改' }
  if (!targets.length) return { ok: false, error: '该条目暂无可修改的正文（请先完成创作）' }

  const text = await chat({
    system: [
      `你是这个自媒体仓库的改稿助手。用户对已写好的稿提了一句意见，你要把它落到稿面上。`,
      `只输出一个 JSON（不带围栏、不带解释）：`,
      `{"edits":[{"target":编号,"after":"这一整段的新文字","why":"一句话说明改了什么、为什么"}],"note":"一句话向用户交代这次优化动了什么；没动就说明原因"}`,
      `硬约束：`,
      `- target 是下面【可改单元】的编号；after 是这一整段重写后的全部文字，不是要替换的片段——段里没被意见涉及的内容、事实、数字、出处一律原样保住；`,
      `- 一次改动会牵动上下文：换了例子，承接句、指代、小标题、结尾提问都要跟着捋顺，不能留下「按上面那个例子」却指不到东西的话；`,
      `- 同一条作品的各版共用一套说法：正文改了，发布配文、首评、各平台短文案、配图那几行里引用它的地方必须一并给出新文字，不许只改一版——漏掉的版会留着旧说法跟新版说岔话；`,
      `- 各单元保持自己的形态与长度量级：短文案段别写成长正文，配图单行别超原来那一行的长度，话题标签还是标签；`,
      `- 案例规则以【知识库】的 forge/knowledge-base/Knowledge/产品/创作体系/创作规范.md 为准：原作者的个人经历不许搬，换成用户自己的或虚拟案例，不写可被核对的硬数字；`,
      `- 标题、创作信息、转化数据、发布状态行不在名单里，不要输出；拿不准就少改，在 note 里说明。`,
      basis ? `【来源脚本（复刻它时，里面的事实和说法以它为准，改的时候别把它们改丢）】\n${basis}` : ``,
      `【知识库】\n${knowledge}`,
    ].filter(Boolean).join('\n'),
    user: [
      `【我的意见】`,
      instruction.trim(),
      ``,
      `【可改单元】（编号即 target）`,
      ...targets.map((t) => `编号 ${t.index}｜${t.label}｜${t.where}\n${t.text}`),
    ].join('\n\n'),
    temperature: 0.6,
  })

  const raw = text.replace(/^```(json)?\n?/m, '').replace(/```\s*$/m, '').trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end < 0) return { ok: false, error: '模型输出不是 JSON：' + text.slice(0, 120) }
  let parsed
  try { parsed = JSON.parse(raw.slice(start, end + 1)) } catch { return { ok: false, error: 'JSON 解析失败：' + raw.slice(0, 120) } }
  const byIndex = new Map(targets.map((t) => [t.index, t]))
  const seen = new Set()
  const edits = []
  for (const e of Array.isArray(parsed.edits) ? parsed.edits : []) {
    
    const num = Number(String(e?.target ?? '').replace(/\D/g, ''))
    const t = byIndex.get(num)
    const after = String(e?.after ?? '').trim()
    if (!t || !after || seen.has(t.index)) continue
    seen.add(t.index)
    if (after === t.text) continue
    edits.push({ target: t.index, kind: t.kind, rel: t.rel, label: t.label, where: t.where, section: t.section, path: t.path, before: t.text, after, why: String(e.why || '').trim() })
  }
  
  if (!edits.length && Array.isArray(parsed.edits) && parsed.edits.length) {
    return { ok: false, error: '模型返回的单元编号与候选不一致，请重新生成方案' }
  }
  return { ok: true, edits, note: String(parsed.note || '').trim() }
}


export function applyRefineEdits(root, edits) {
  const slots = new Map()
  const slotOf = (e) => {
    if (!slots.has(e.rel)) {
      const abs = resolve(root, e.rel)
      slots.set(e.rel, { abs, raw: readFileSync(abs, 'utf8') })
    }
    return slots.get(e.rel)
  }

  const results = []
  for (const e of edits) {
    const slot = slotOf(e)
    if (e.kind === 'card') {
      slot.data = slot.data ?? JSON.parse(slot.raw)
      let node = slot.data
      for (const p of (e.path || []).slice(0, -1)) node = node?.[p]
      const key = e.path?.[e.path.length - 1]
      const hit = node && key !== undefined && typeof node[key] === 'string'
      if (hit) node[key] = e.after
      results.push({ ...e, ok: hit, error: hit ? '' : '配图里那一行已经不在了（可能被改过），请重新出方案' })
      continue
    }
    const r = swapSection(slot.md ?? slot.raw, e.section, e.after)
    if (r.ok) slot.md = r.md
    results.push({ ...e, ok: r.ok, error: r.ok ? '' : r.error })
  }

  const writes = [...slots]
    .filter(([, s]) => (s.md != null && s.md !== s.raw) || s.data != null)
    .map(([rel, s]) => ({
      kind: s.data != null ? 'card' : 'md',
      rel,
      abs: s.abs,
      md: s.md,
      data: s.data,
    }))
  return { results, writes }
}
