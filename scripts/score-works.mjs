
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readAccounts } from './accounts-core.mjs'
import { readCardSidecar, SHORT_COPY_SECTION, publishTextFor, platformOf } from './collect-note-core.mjs'
import { readLlmConfig, keyForBaseUrl } from './llm-core.mjs'
import { hydrateCards } from './card-core.mjs'
import {
  buildBaseline, scoreData, blindPrompt, parseBlindScore, combineScore,
  readPotential, blindCacheKey, RUBRIC_VERSION,
  scorePercent, contentHashOf, upsertPotential, patternOf,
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


async function blindScore({ system, user, manuscript }, cfg, model) {
  const key = keyForBaseUrl(cfg.baseUrl)
  if (!key) throw new Error('没有配置模型密钥，预测分跳过')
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
    const parsed = parseBlindScore(text, manuscript)
    if (parsed) return parsed
    if (attempt === 1) throw new Error('模型返回的内容解析不出五维分数')
  }
  return null
}

export async function scoreWorks(articles, {
  model, cache = {}, evaluate, refresh = false, limit = 0,
  potentialTextOf = () => '', onError = () => {},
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
  let withPotential = 0
  const rows = inputs.map(({ article: a, key }) => {
    const base = baselines.get(a.account)
    const data = scoreData(a.metrics || {}, base)
    const quality = valid(key) ? entries[key].quality : null
    const fromMd = readPotential(potentialTextOf(a))
    const combined = combineScore({ data, quality })
    
    const potentialScore = combined.potentialScore ?? fromMd?.score ?? null
    if (potentialScore != null) withPotential++
    const patterns = patternOf(a.metrics || {}, base)
    return {
      id: a.id, title: a.title, account: a.account, date: a.date || '', file: a.file || '',
      ...combined,
      potentialScore,
      qualityPercent: potentialScore,
      patterns,
      pattern: patterns[0]?.label || '',
      potential: fromMd,
      qualityKey: key,
    }
  })
  return { rows, cache: next, withPotential }
}


export async function scorePotentials(articles, {
  mdOf, writeMd, evaluate, now, limit = 0, stillCurrent = async () => true,
}) {
  const out = []
  let done = 0
  for (const a of articles) {
    if (a.status === 'published') continue
    if (!(a.body || a.copy || a.card?.data?.pages?.length)) continue
    if (limit > 0 && done >= limit) break
    const md = mdOf(a)
    const contentHash = await contentHashOf(a)
    const existing = readPotential(md)
    if (existing?.rubricVersion === RUBRIC_VERSION && existing.fingerprint === contentHash && existing.score != null) {
      out.push({ file: a.file, written: false, reason: 'unchanged', score: existing.score })
      continue
    }
    const quality = await evaluate(blindPrompt(a))
    const score = scorePercent(quality)
    if (score == null) { out.push({ file: a.file, written: false, reason: 'no_score' }); continue }
    if (!await stillCurrent(a, contentHash) || mdOf(a) !== md) {
      out.push({ file: a.file, written: false, reason: '稿件在评分期间有改动' })
      continue
    }
    const r = upsertPotential(md, { score, scoredAt: now, contentHash, rubricVersion: RUBRIC_VERSION, quality })
    if (r.written) { writeMd(a, r.md); done++ }
    out.push({ file: a.file, written: r.written, reason: r.reason, score })
  }
  return out
}


export function potentialFileOf(rel = '') {
  const s = String(rel || '').replace(/\\/g, '/').replace(/^\.?\//, '')
  if (!s || s.includes('..')) return ''
  return s.startsWith('content/') ? s.slice('content/'.length) : s
}


function sectionOf(md, names) {
  const lines = String(md || '').split('\n')
  for (const name of names) {
    const at = lines.findIndex((line) => line.startsWith('## ') && line.slice(3).replace(/[（(].*$/, '').trim() === name)
    if (at < 0) continue
    const body = []
    for (let i = at + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) body.push(lines[i])
    const text = body.join('\n').replace(/^```[a-z]*[ \t]*$/gm, '').replace(/<!--[\s\S]*?-->/g, '').trim()
    if (text) return text
  }
  return ''
}


export function articleForPotential(file, root = ROOT, publishedFiles = null) {
  const rel = potentialFileOf(file)
  if (!rel) return null
  if (!publishedFiles) {
    const gen = readJson(join(root, 'src/data/generated.json'), null)
    publishedFiles = new Set((gen?.articles || []).filter((a) => a.status === 'published').map((a) => a.file))
  }
  if (publishedFiles.has(rel)) return null
  const path = join(root, 'content', rel)
  if (!existsSync(path)) return null
  const md = readFileSync(path, 'utf8')
  const metrics = sectionOf(md, ['发布后数据'])
  if (/^\s*-?\s*(?:发布链接(?:-[^：:\n]+)?|就地已发-[^：:\n]+)[：:][ \t]*\S/m.test(metrics)) return null
  const title = sectionOf(md, ['标题']) || (md.match(/^#\s+(.+)$/m) || [, ''])[1].trim()
  const body = sectionOf(md, ['备忘录正文', '正文'])
  const account = rel.match(/^Projects\/发布排期\/([^/]+)\//)?.[1] || ''
  const platform = existsSync(join(root, 'config/accounts.json')) ? platformOf(readAccounts(root), account) : account
  const shortSection = SHORT_COPY_SECTION[platform]
  const copy = publishTextFor(platform, body, shortSection ? sectionOf(md, [shortSection]) : '')
  const card = readCardSidecar(`content/${rel}`, root)
  if (!(body || copy || card?.data?.pages?.length)) return null
  return {
    file: rel, status: 'creating', title, body, copy, card, firstComment: sectionOf(md, ['首评引导']),
  }
}


export async function ensurePotentialScores(files, {
  root = ROOT,
  logger = console,
  evaluate,
  now = new Date().toISOString(),
} = {}) {
  const rels = [...new Set((files || []).map(potentialFileOf).filter(Boolean))]
  const gen = readJson(join(root, 'src/data/generated.json'), null)
  const publishedFiles = new Set((gen?.articles || []).filter((a) => a.status === 'published').map((a) => a.file))
  const articles = rels.map((f) => articleForPotential(f, root, publishedFiles)).filter(Boolean)
  if (!articles.length) return []
  
  if (!evaluate && process.env.NODE_TEST) return []
  const cfg = readLlmConfig()
  const model = (cfg.models || []).find((m) => m === 'glm-5.3-flash') || cfg.model
  if (!evaluate && !keyForBaseUrl(cfg.baseUrl)) {
    logger.info?.('[score-potential] 没有配置模型密钥，跳过')
    return []
  }
  const evalFn = evaluate || (async (prompt) => {
    try { return await blindScore(prompt, cfg, model) } catch (e) {
      logger.info?.(`[score-potential] 失败：${e.message}`)
      return null
    }
  })
  const res = await scorePotentials(articles, {
    mdOf: (a) => {
      const p = join(root, 'content', a.file || '')
      return existsSync(p) ? readFileSync(p, 'utf8') : ''
    },
    writeMd: (a, md) => writeFileSync(join(root, 'content', a.file), md),
    evaluate: evalFn,
    stillCurrent: async (a, hash) => {
      const current = articleForPotential(a.file, root)
      return current && await contentHashOf(current) === hash
    },
    now,
  })
  for (const r of res) {
    logger.info?.(`[score-potential] ${r.file} ${r.written ? `已写预测分 ${r.score}` : `跳过（${r.reason}）`}`)
  }
  return res
}


export const commitPredictions = async (articles, opts) => {
  const res = await scorePotentials(articles, opts)
  return res.map((r) => ({
    file: r.file,
    committed: !!r.written,
    reason: r.reason,
    score: r.score,
  }))
}

export function renderReport(rows, meta) {
  const data = rows.filter((r) => r.performanceScore != null || r.dataPercent != null)
  const quality = rows.filter((r) => r.potentialScore != null || r.qualityPercent != null)
  const perf = (r) => r.performanceScore ?? r.dataPercent
  const pot = (r) => r.potentialScore ?? r.qualityPercent
  const avg = (xs, pick) => xs.length ? Math.round(xs.reduce((s, r) => s + pick(r), 0) / xs.length * 10) / 10 : '—'
  const lowDims = rows.flatMap((r) => (r.b?.dims || [])
    .filter((d) => d.score != null && d.score / d.weight < 0.7)
    .map((d) => ({ title: r.title, ...d })))
  const lines = [
    '# 已发布作品评分', '',
    `> 生成于 ${meta.at}｜已发布 ${rows.length} 篇｜有表现分 ${data.length} 篇｜有预测分 ${quality.length} 篇`, '',
    '## 摘要', '',
    `- 表现分平均 ${avg(data, perf)}%。按账号近 10 篇基线折算，缺维度不补分。`,
    `- 预测分平均 ${avg(quality, pot)}%。只看读者看到的文字，按已评维度折算。`,
    '- 视觉与音频未评估，预测分不代表成品已验收。',
    `- 有预测分 ${meta.withPotential ?? meta.withPrediction ?? 0} 篇。`, '',
    '## 逐篇', '',
    '| 作品 | 账号 | 发布日 | 表现分 | 预测分 | 形态 | 置信度 | 缺什么 |',
    '|---|---|---|---|---|---|---|---|',
  ]
  const cell = (s) => String(s ?? '—').replace(/\|/g, '／').replace(/\r?\n/g, ' ')
  const sorted = [...rows].sort((a, b) => (perf(b) ?? -1) - (perf(a) ?? -1))
  for (const r of sorted) {
    const missing = [...(r.a?.missing || []), ...(r.b?.missing || [])]
    if (!r.a) missing.unshift('没有表现分')
    if (!r.b && pot(r) == null) missing.unshift('预测分未评')
    const pattern = r.pattern || (r.patterns || []).map((p) => p.label).join('、') || '—'
    lines.push(`| ${cell(r.title).slice(0, 46)} | ${cell(r.account)} | ${cell(r.date)} | ${perf(r) ?? '—'} | ${pot(r) ?? '—'} | ${cell(pattern)} | ${cell(r.confidence)} | ${cell(missing.join('、') || '—')} |`)
  }
  lines.push('', '## 低分维度', '')
  if (!lowDims.length) lines.push('暂无。')
  for (const d of lowDims) lines.push(`- **${d.label} ${d.score}/${d.weight}**｜${cell(d.title)}｜${cell(d.evidence || '稿件里找不到依据')}`)
  return lines.join('\n') + '\n'
}

async function main() {
  const raw = readJson(GEN, null)
  if (!raw) throw new Error('先跑 npm run gen:data 生成 src/data/generated.json')
  hydrateCards(raw)
  const published = (raw.articles || []).filter((a) => a.status === 'published')
  const cfg = readLlmConfig()
  const model = (cfg.models || []).find((m) => m === 'glm-5.3-flash') || cfg.model
  if (flag('--score-potential') || flag('--commit-predictions')) {
    const only = strOf('--file')
    const now = new Date().toISOString()
    const targets = (raw.articles || [])
      .filter((a) => a.status !== 'published' && (!only || a.file === potentialFileOf(only)))
      .map((a) => articleForPotential(a.file, ROOT, new Set())).filter(Boolean)
    const res = await scorePotentials(targets, {
      mdOf,
      writeMd: (a, md) => writeFileSync(join(ROOT, 'content', a.file), md),
      evaluate: async (prompt) => {
        try { return await blindScore(prompt, cfg, model) } catch (e) { console.warn(`[score-potential] 失败：${e.message}`); return null }
      },
      now, limit: LIMIT,
    })
    for (const r of res) {
      console.log(`[score-potential] ${r.file} ${r.written ? `已写预测分 ${r.score}` : `跳过（${r.reason}）`}`)
    }
    if (!res.length) console.log('[score-potential] 没有待评预测分的稿')
    return
  }
  const result = await scoreWorks(published, {
    model, limit: LIMIT, refresh: REFRESH, cache: readJson(BLIND, {}),
    evaluate: WITH_MODEL ? (prompt) => blindScore(prompt, cfg, model) : undefined,
    potentialTextOf: mdOf,
    onError: (e, a) => console.warn(`[score-works] ${a.title} 预测分失败：${e.message}`),
  })
  const { rows, withPotential } = result
  const at = new Date().toISOString()
  mkdirSync(dirname(OUT), { recursive: true })
  if (WITH_MODEL) writeFileSync(BLIND, JSON.stringify(result.cache, null, 2) + '\n')
  writeFileSync(OUT, JSON.stringify({ generatedAt: at, rows }, null, 2) + '\n')
  writeFileSync(REPORT, renderReport(rows, { at, withPotential }))
  console.log(`[score-works] ${rows.length} 篇｜表现分 ${rows.filter((r) => r.a).length}｜预测分 ${rows.filter((r) => r.potentialScore != null).length}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('[score-works] 失败：', e.message); process.exitCode = 1 })
}
