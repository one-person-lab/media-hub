/** 给已发布作品算分：A 段用真实读数按账号基线折算，B 段用模型只读稿件做内容盲评。
 *  用法：
 *    node scripts/score-works.mjs                    # 用已有结果重出报告，不调模型
 *    node scripts/score-works.mjs --with-model       # 补跑缺失的内容盲评
 *    node scripts/score-works.mjs --with-model --refresh   # 全部重评
 *    node scripts/score-works.mjs --with-model --limit 3   # 先试几篇
 *    node scripts/score-works.mjs --commit-predictions     # 创作完成后、发布前：给未发布稿写不可改的发前预测
 *    node scripts/score-works.mjs --commit-predictions --file <rel> --motive "收藏型：…"
 *
 *  产物：metrics/work-scores.json（结构化，build-data 会读进 generated.json）
 *        metrics/blind-scores.json（盲评原始结果，避免重复调模型）
 *        metrics/作品评分.md（给人看的报告）
 *
 *  边界（.agents/skills/cheat-on-content/ 三条原则）：
 *  盲评输入不含本篇任何真实数据；历史稿没有发前预测就标「回溯」，不反推、不进校准池。 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readLlmConfig, keyForBaseUrl } from './llm-core.mjs'
import { hydrateCards } from './card-core.mjs'
import {
  buildBaseline, scoreData, blindPrompt, parseBlindScore, combineScore,
  readPrediction, calibrationSignal, blindCacheKey, RUBRIC_VERSION,
  scorePercent, contentHashOf, commitPrediction,
} from './work-score-core.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const GEN = join(ROOT, 'src/data/generated.json')
const OUT = join(ROOT, 'metrics/work-scores.json')
const BLIND = join(ROOT, 'metrics/blind-scores.json')
const REPORT = join(ROOT, 'metrics/作品评分.md')

const args = process.argv.slice(2)
const flag = (s) => args.includes(s)
const valueOf = (s, d = 0) => {
  const i = args.indexOf(s)
  return i >= 0 ? Number(args[i + 1]) || d : d
}
const WITH_MODEL = flag('--with-model')
const REFRESH = flag('--refresh')
const LIMIT = valueOf('--limit', 0)
const strOf = (s, d = '') => {
  const i = args.indexOf(s)
  return i >= 0 ? String(args[i + 1] ?? d) : d
}

const readJson = (p, fallback) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback)
const mdOf = (a) => {
  const p = join(ROOT, 'content', a.file || '')
  return existsSync(p) ? readFileSync(p, 'utf8') : ''
}

/** 智谱 flash + low 档：默认档会把整份 token 预算花在思考上，实测 low 十几秒出正文 */
async function blindScore({ system, user }, cfg, model) {
  const key = keyForBaseUrl(cfg.baseUrl)
  if (!key) throw new Error('没有配置模型密钥，内容盲评跳过')
  const body = {
    model, temperature: 0.2, max_tokens: 1600, reasoning_effort: 'low',
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const resp = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    })
    const out = await resp.json().catch(() => ({}))
    if (!resp.ok) throw new Error(out.error?.message || `HTTP ${resp.status}`)
    const text = out.choices?.[0]?.message?.content?.trim() || ''
    const parsed = parseBlindScore(text)
    if (parsed) return parsed
    if (attempt === 1) throw new Error('模型返回的内容解析不出五维分数')
  }
  return null
}

export async function scoreWorks(articles, {
  model, cache = {}, evaluate, refresh = false, limit = 0,
  predictionTextOf = () => '', onError = () => {},
} = {}) {
  const entries = cache.version === 2 ? { ...cache.entries } : {}
  const next = { ...cache, version: 2, entries }
  const inputs = []
  for (const article of articles) {
    const prompt = blindPrompt(article)
    inputs.push({ article, prompt, key: await blindCacheKey(prompt, model) })
  }
  const valid = (key) => entries[key]?.model === model && entries[key]?.rubricVersion === RUBRIC_VERSION
  const visited = new Set()
  let attempts = 0
  if (evaluate) for (const { article, prompt, key } of inputs) {
    if (visited.has(key)) continue
    visited.add(key)
    if ((!refresh && valid(key)) || (limit > 0 && attempts >= limit)) continue
    attempts++
    try {
      const quality = await evaluate(prompt)
      if (quality) entries[key] = { model, rubricVersion: RUBRIC_VERSION, quality }
    } catch (e) {
      onError(e, article)
    }
  }
  const baselines = new Map()
  for (const account of new Set(articles.map((a) => a.account))) {
    baselines.set(account, buildBaseline(articles.filter((a) => a.account === account)))
  }
  let withPrediction = 0
  const rows = inputs.map(({ article: a, key }) => {
    const data = scoreData(a.metrics || {}, baselines.get(a.account))
    const quality = valid(key) ? entries[key].quality : null
    const prediction = readPrediction(predictionTextOf(a))
    if (prediction) withPrediction++
    return {
      id: a.id, title: a.title, account: a.account, date: a.date || '', file: a.file || '',
      ...combineScore({ data, quality }), prediction, reconstructed: !prediction, qualityKey: key,
    }
  })
  const calibration = calibrationSignal(rows.map((r) => ({
    date: r.date, reconstructed: r.reconstructed,
    predictedScore: r.prediction?.score ?? null, actualDataPercent: r.dataPercent,
  })))
  return { rows, cache: next, withPrediction, calibration }
}

/** 创作完成、发布之前：给还没发出去的稿盲评一次，把不可改的发前预测写进稿。
 *  已有该段的稿一律跳过（写完不可改）；盲评拿不到分就不写，不补假预测。 */
export async function commitPredictions(articles, {
  mdOf, writeMd, evaluate, motiveOf = () => '', now, limit = 0,
}) {
  const out = []
  let done = 0
  for (const a of articles) {
    if (a.status === 'published') continue
    if (!(a.body || a.copy)) continue
    if (limit > 0 && done >= limit) break
    const md = mdOf(a)
    if (/^##\s*发前预测/m.test(md)) { out.push({ file: a.file, committed: false, reason: 'already' }); continue }
    const score = scorePercent(await evaluate(blindPrompt(a)))
    if (score == null) { out.push({ file: a.file, committed: false, reason: 'no_score' }); continue }
    const contentHash = await contentHashOf(a)
    const r = commitPrediction(md, { score, motive: motiveOf(a), committedAt: now, contentHash })
    if (r.committed) { writeMd(a, r.md); done++ }
    out.push({ file: a.file, committed: r.committed, score })
  }
  return out
}

export function renderReport(rows, meta) {
  const data = rows.filter((r) => r.dataPercent != null)
  const quality = rows.filter((r) => r.qualityPercent != null)
  const avg = (xs, key) => xs.length ? Math.round(xs.reduce((s, r) => s + r[key], 0) / xs.length * 10) / 10 : '—'
  const lowDims = rows.flatMap((r) => (r.b?.dims || [])
    .filter((d) => d.score != null && d.score / d.weight < 0.7)
    .map((d) => ({ title: r.title, ...d })))
  const lines = [
    '# 已发布作品评分', '',
    `> 生成于 ${meta.at}｜已发布 ${rows.length} 篇｜有数据表现 ${data.length} 篇｜完成文本盲评 ${quality.length} 篇`, '',
    '## 摘要', '',
    `- 数据表现平均 ${avg(data, 'dataPercent')}%。按账号近 10 篇基线折算，缺维度不补分。`,
    `- 内容质量平均 ${avg(quality, 'qualityPercent')}%。只看读者看到的文字，按已评维度折算。`,
    '- 视觉与音频未评估，文本分不代表成品已验收。',
    `- 发前预测 ${meta.withPrediction} 篇；没有发前记录的为回溯，不计入校准。`,
    `- 校准提示：${meta.calibration.note}`, '',
    '## 逐篇', '',
    '| 作品 | 账号 | 发布日 | 数据表现 % | 内容质量 % | 置信度 | 缺什么 |',
    '|---|---|---|---|---|---|---|',
  ]
  const cell = (s) => String(s ?? '—').replace(/\|/g, '／').replace(/\r?\n/g, ' ')
  const sorted = [...rows].sort((a, b) => (b.dataPercent ?? -1) - (a.dataPercent ?? -1))
  for (const r of sorted) {
    const missing = [...(r.a?.missing || []), ...(r.b?.missing || [])]
    if (!r.a) missing.unshift('没有数据分')
    if (!r.b) missing.unshift('文本未评')
    lines.push(`| ${cell(r.title).slice(0, 46)} | ${cell(r.account)} | ${cell(r.date)} | ${r.dataPercent ?? '—'} | ${r.qualityPercent ?? '—'} | ${cell(r.confidence)} | ${cell(missing.join('、') || '—')} |`)
  }
  lines.push('', '## 低分维度', '')
  if (!lowDims.length) lines.push('暂无。')
  for (const d of lowDims) lines.push(`- **${d.label} ${d.score}/${d.weight}**｜${cell(d.title)}｜${cell(d.evidence || '稿件里找不到依据')}`)
  return lines.join('\n') + '\n'
}

async function main() {
  const raw = readJson(GEN, null)
  if (!raw) throw new Error('先跑 npm run gen:data 生成 src/data/generated.json')
  hydrateCards(raw) // 图卡是单独一张表，按 cardSlug 补回稿上，盲评才看得到逐页文字
  const published = (raw.articles || []).filter((a) => a.status === 'published')
  const cfg = readLlmConfig()
  const model = (cfg.models || []).find((m) => m === 'glm-5.3-flash') || cfg.model
  if (flag('--commit-predictions')) {
    const only = strOf('--file')
    const motive = strOf('--motive')
    const now = new Date().toLocaleString('sv-SE', { hour12: false }).slice(0, 16)
    const targets = (raw.articles || []).filter((a) => a.status !== 'published' && (!only || a.file === only))
    const res = await commitPredictions(targets, {
      mdOf,
      writeMd: (a, md) => writeFileSync(join(ROOT, 'content', a.file), md),
      evaluate: async (prompt) => {
        try { return await blindScore(prompt, cfg, model) } catch (e) { console.warn(`[commit-prediction] 盲评失败：${e.message}`); return null }
      },
      motiveOf: () => motive, now, limit: LIMIT,
    })
    for (const r of res) console.log(`[commit-prediction] ${r.file} ${r.committed ? `已写发前预测 预期${r.score}` : `跳过（${r.reason}）`}`)
    if (!res.length) console.log('[commit-prediction] 没有待写发前预测的稿（都已发布或已有预测）')
    return
  }
  const result = await scoreWorks(published, {
    model, limit: LIMIT, refresh: REFRESH, cache: readJson(BLIND, {}),
    evaluate: WITH_MODEL ? (prompt) => blindScore(prompt, cfg, model) : undefined,
    predictionTextOf: mdOf,
    onError: (e, a) => console.warn(`[score-works] ${a.title} 盲评失败：${e.message}`),
  })
  const { rows, withPrediction, calibration } = result
  const at = new Date().toLocaleString('sv-SE', { hour12: false }).slice(0, 16)
  mkdirSync(dirname(OUT), { recursive: true })
  if (WITH_MODEL) writeFileSync(BLIND, JSON.stringify(result.cache, null, 2) + '\n')
  writeFileSync(OUT, JSON.stringify({ generatedAt: at, calibration, rows }, null, 2) + '\n')
  writeFileSync(REPORT, renderReport(rows, { at, withPrediction, calibration }))
  console.log(`[score-works] ${rows.length} 篇｜数据分 ${rows.filter((r) => r.a).length}｜文本分 ${rows.filter((r) => r.b).length}｜${calibration.note}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('[score-works] 失败：', e.message); process.exitCode = 1 })
}
