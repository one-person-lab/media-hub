/**
 * 创作评测的纯逻辑：固定案子的留出切分、按配置汇总、配置间对比。
 *
 * 存在的理由：创作「每次都要调很久」缺一个可重复的尺。这里把「哪些案子当开发集、哪些当留出集」
 * 定死（按 id 散列，不随运行顺序变），把同一批产出按配置汇总成可比的读数，
 * 让「换模型 / 换上下文 / 换技能」的效果有对照，而不是凭感觉说这版更好。
 *
 * 只吃算好的结果，不调模型、不读盘：模型调用与落盘在 eval-creation.mjs。
 * 评分口径复用 work-score-core 的盲评 rubric，不另起一套标准。
 */

import { scorePercent } from './work-score-core.mjs'

/** 只由 id 决定的短散列：同一条案子天天算出来同一个值，切分才可重复。
 *  djb2 低位对连续 id 会聚堆，末尾做一次 avalanche 混匀，mod 100 落桶才均匀。 */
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

/** 留出切分：按内容形式分层，每层内按 id 散列排名取前 ratio 部分当留出。
 *  分层是为了小集子不偏科——图文和视频各留得出，调优才能在两种形式上都_out-of-sample_验。
 *  散列只由 id 决定，排名与传入顺序无关；dev 调配置，holdout 只在定稿后验一次，防过拟合。 */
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

/** 把复刻成品转成盲评吃的稿：图文取标题/配文/正文，视频取整段口播（没有才退到分镜台词）。
 *  图卡置空——评的是文字内容本身，版式另算。没有成品就返回 null，评分那边按缺分处理，不造空稿。 */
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

/** 按配置汇总：n=跑了几个案子，scored=几个拿到分，mean 只算有分的；维度均分同理，缺分不冒充 0 */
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

/** 配置对比：以基线为准报均分差值；基线自己差 0；任一方没分就报 null，不编差值 */
export function compareConfigs(summaries, baseline) {
  const base = (summaries || []).find((s) => s.config === baseline)
  return (summaries || []).map((s) => ({
    config: s.config,
    mean: s.mean,
    delta: base?.mean != null && s.mean != null ? Math.round((s.mean - base.mean) * 10) / 10 : null,
  }))
}

/** 盲评结果（parseBlindScore 的输出）转成汇总行：score 按已评权重折百分比，dims 只留有分的维度。
 *  没有结果就是缺分行（score null），不冒充 0——与 summarizeRun 的「缺分不拉低」口径一致。 */
export function qualityRow(parsed) {
  if (!parsed) return { score: null, dims: {} }
  const dims = {}
  for (const d of parsed.dims || []) if (d?.score != null) dims[d.key] = d.score
  return { score: scorePercent(parsed), dims }
}

/** 一条案子要评哪几种成品：both 拆成图文与视频各评一次，单形式只评自己 */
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

/** 评测配置：预设给一组对照（同案子同时间，只变一个轴），没预设就是单条基线。
 *  模型/端点是运行级设置，预设的每条配置都继承——换模型跑对照时整组一起换。
 *  对照轴之外的选项保持缺省（贴原稿、带结论、关联品牌），免得一次变两处说不清是谁的功。 */
export function evalConfigs({ preset = '', label = '', model = '', baseUrl = '', fidelity = '', noBrand = false, skipLessons = false, template = '' } = {}) {
  if (preset) {
    const p = PRESETS[preset]
    if (!p) throw new Error(`不认识的评测预设「${preset}」，可选：${Object.keys(PRESETS).join('、')}`)
    return p.map((c) => ({ model, baseUrl, fidelity: 'align', noBrand: false, skipLessons: false, template: '', ...c }))
  }
  return [{ id: label || 'baseline', label: label || '当前配置', model, baseUrl, fidelity: fidelity || 'align', noBrand: !!noBrand, skipLessons: !!skipLessons, template }]
}