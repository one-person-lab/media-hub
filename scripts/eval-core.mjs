

import { scorePercent } from './work-score-core.mjs'


function stableHash(str) {
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}


export function holdoutSplit(cases, { ratio = 0.3 } = {}) {
  const groups = new Map()
  for (const c of cases || []) {
    const form = c?.form || ''
    if (!groups.has(form)) groups.set(form, [])
    groups.get(form).push(c)
  }
  const dev = [], holdout = []
  for (const group of groups.values()) {
    const ranked = [...group].sort((a, b) => {
      const ba = stableHash(String(a?.id ?? '')) % 100
      const bb = stableHash(String(b?.id ?? '')) % 100
      return ba - bb || String(a?.id ?? '').localeCompare(String(b?.id ?? ''))
    })
    const take = Math.round(ratio * ranked.length)
    holdout.push(...ranked.slice(0, take))
    dev.push(...ranked.slice(take))
  }
  return { dev, holdout }
}

const mean = (xs) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null)


export function articleFromVersions(versions, form) {
  if (!versions) return null
  if (form === 'video') {
    const v = versions.video
    if (!v?.title) return null
    const body = String(v.voiceover || '').trim() || (v.shots || []).map((s) => s?.voice).filter(Boolean).join('\n')
    return body ? { title: v.title, copy: '', body, card: null } : null
  }
  const img = versions.image
  if (!img?.title || !(img.body || []).length) return null
  return { title: img.title, copy: String(img.shortCopy || ''), body: img.body.join('\n'), card: null }
}


export function summarizeRun(results) {
  const byConfig = new Map()
  for (const r of results || []) {
    if (!byConfig.has(r.config)) byConfig.set(r.config, [])
    byConfig.get(r.config).push(r)
  }
  return [...byConfig.entries()].map(([config, rows]) => {
    const scored = rows.filter((r) => r.score != null)
    const dimKeys = [...new Set(rows.flatMap((r) => Object.keys(r.dims || {})))]
    const dims = {}
    for (const k of dimKeys) {
      const vals = rows.map((r) => r.dims?.[k]).filter((v) => v != null)
      if (vals.length) dims[k] = mean(vals)
    }
    return { config, n: rows.length, scored: scored.length, mean: mean(scored.map((r) => r.score)), dims }
  })
}


export function compareConfigs(summaries, baseline) {
  const base = (summaries || []).find((s) => s.config === baseline)
  return (summaries || []).map((s) => ({
    config: s.config,
    mean: s.mean,
    delta: base?.mean != null && s.mean != null ? Math.round((s.mean - base.mean) * 10) / 10 : null,
  }))
}


export function qualityRow(parsed) {
  if (!parsed) return { score: null, dims: {} }
  const dims = {}
  for (const d of parsed.dims || []) if (d?.score != null) dims[d.key] = d.score
  return { score: scorePercent(parsed), dims }
}


export function formsOf(form) {
  return form === 'both' ? ['image', 'video'] : [form]
}

const PRESETS = {
  lessons: [
    { id: 'no-lessons', label: '不带复盘结论', skipLessons: true },
    { id: 'with-lessons', label: '带复盘结论', skipLessons: false },
  ],
  fidelity: [
    { id: 'align', label: '贴原稿', fidelity: 'align' },
    { id: 'rework', label: '重做', fidelity: 'rework' },
  ],
}


export function evalConfigs({ preset = '', label = '', model = '', baseUrl = '', fidelity = '', noBrand = false, skipLessons = false, template = '' } = {}) {
  if (preset) {
    const p = PRESETS[preset]
    if (!p) throw new Error(`不认识的评测预设「${preset}」，可选：${Object.keys(PRESETS).join('、')}`)
    return p.map((c) => ({ model, baseUrl, fidelity: 'align', noBrand: false, skipLessons: false, template: '', ...c }))
  }
  return [{ id: label || 'baseline', label: label || '当前配置', model, baseUrl, fidelity: fidelity || 'align', noBrand: !!noBrand, skipLessons: !!skipLessons, template }]
}