
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planClone } from './clone-viral-core.mjs'
import { chatCompletion, readLlmConfig } from './llm-core.mjs'
import { blindPrompt, parseBlindScore, RUBRIC_VERSION } from './work-score-core.mjs'
import { holdoutSplit, summarizeRun, compareConfigs, articleFromVersions, qualityRow, formsOf, evalConfigs } from './eval-core.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MANIFEST = join(ROOT, 'config/eval-cases.json')
const OUT_DIR = join(ROOT, 'metrics/eval')

const args = process.argv.slice(2)
const flag = (s) => args.includes(s)
const strOf = (s, d = '') => { const i = args.indexOf(s); return i >= 0 ? String(args[i + 1] ?? d) : d }
const numOr = (s, d) => { const i = args.indexOf(s); return i >= 0 ? Number(args[i + 1]) || d : d }
const say = (m) => process.stdout.write(m + '\n')

const SPLIT = strOf('--split', 'dev')
const LIMIT = numOr('--limit', 0)
const CASE_ID = strOf('--case')
const DRY = flag('--dry-run')
const REASONING = strOf('--reasoning')
const JUDGE_MODEL = strOf('--judge-model')
const JUDGE_BASE = strOf('--judge-base-url')

function selectCases(manifest) {
  const { dev, holdout } = holdoutSplit(manifest.cases, { ratio: manifest.holdoutRatio ?? 0.3 })
  if (SPLIT === 'all') return [...dev, ...holdout]
  if (SPLIT === 'holdout') return holdout
  return dev
}


const judge = (prompt) => chatCompletion({ ...prompt, temperature: 0.2, reasoningEffort: 'low', model: JUDGE_MODEL, baseUrl: JUDGE_BASE })

async function scoreArticle(article) {
  const prompt = blindPrompt(article)
  for (let attempt = 0; attempt < 2; attempt++) {
    const parsed = parseBlindScore(await judge(prompt), prompt.manuscript)
    if (parsed) return qualityRow(parsed)
  }
  return qualityRow(null)
}

async function runCase(c, cfg) {
  
  
  
  const chat = (p) => chatCompletion({ ...p, model: cfg.model, baseUrl: cfg.baseUrl, ...(REASONING ? { reasoningEffort: REASONING } : {}) })
  const plan = await planClone(
    { file: c.file, form: c.form, fidelity: cfg.fidelity, noBrand: cfg.noBrand, template: cfg.template, skipLessons: cfg.skipLessons },
    { root: ROOT, chat, log: () => {} },
  )
  if (!plan.ok) return [{ caseId: c.id, config: cfg.id, form: c.form, ok: false, score: null, dims: {}, error: plan.error || plan.errors?.join('；') || '创作失败' }]
  const rows = []
  for (const form of formsOf(c.form)) {
    const article = articleFromVersions(plan.versions, form)
    if (!article) { rows.push({ caseId: c.id, config: cfg.id, form, ok: false, score: null, dims: {}, error: '暂无可评估的成品' }); continue }
    try {
      const { score, dims } = await scoreArticle(article)
      rows.push({ caseId: c.id, config: cfg.id, form, ok: score != null, score, dims, title: article.title, error: score == null ? '盲评未提供出分' : '' })
    } catch (e) {
      rows.push({ caseId: c.id, config: cfg.id, form, ok: false, score: null, dims: {}, error: String(e?.message || e) })
    }
  }
  return rows
}

function report({ ranAt, split, judgeModel, configs, results, cases }) {
  const summaries = summarizeRun(results)
  const cmp = compareConfigs(summaries, configs[0].id)
  const labelOf = (id) => configs.find((c) => c.id === id)?.label || id
  const lines = [
    '# 创作评测对照',
    '',
    `- 运行时间：${ranAt}`,
    `- 集子：${split}（${cases.length} 条案子）`,
    `- 评分规则：${RUBRIC_VERSION}｜裁判模型：${judgeModel}（固定，不随创作配置换）`,
    `- 分数口径：内容质量段百分比（生成稿没有真实数据，不评表现段）`,
    '',
    '## 配置均分对照',
    '',
    '| 配置 | 案子数 | 拿到分 | 均分 | 相对基线 |',
    '| --- | --- | --- | --- | --- |',
  ]
  for (const s of summaries) {
    const delta = cmp.find((c) => c.config === s.config)?.delta
    lines.push(`| ${labelOf(s.config)} | ${s.n} | ${s.scored} | ${s.mean ?? '—'} | ${delta == null ? '—' : (delta > 0 ? '+' : '') + delta} |`)
  }
  const dimKeys = [...new Set(summaries.flatMap((s) => Object.keys(s.dims)))]
  if (dimKeys.length) {
    lines.push('', '## 各维度均分', '', '| 配置 | ' + dimKeys.join(' | ') + ' |', '| --- | ' + dimKeys.map(() => '---').join(' | ') + ' |')
    for (const s of summaries) lines.push(`| ${labelOf(s.config)} | ` + dimKeys.map((k) => s.dims[k] ?? '—').join(' | ') + ' |')
  }
  lines.push('', '## 逐条结果', '', '| 案子 | 形式 | 配置 | 分 | 备注 |', '| --- | --- | --- | --- | --- |')
  for (const r of results) lines.push(`| ${r.caseId} | ${r.form} | ${labelOf(r.config)} | ${r.score ?? '—'} | ${r.error || r.title || ''} |`)
  lines.push('')
  return lines.join('\n')
}

async function main() {
  if (!existsSync(MANIFEST)) { say(`没有评测案子清单：${MANIFEST}`); process.exit(1) }
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
  let cases = CASE_ID ? manifest.cases.filter((c) => c.id === CASE_ID) : selectCases(manifest)
  if (LIMIT > 0) cases = cases.slice(0, LIMIT)
  const configs = evalConfigs({
    preset: strOf('--preset'), label: strOf('--label'), model: strOf('--model'), baseUrl: strOf('--base-url'),
    fidelity: strOf('--fidelity'), noBrand: flag('--no-brand'), skipLessons: flag('--skip-lessons'), template: strOf('--template'),
  })
  const liveModel = readLlmConfig().model
  const judgeModel = JUDGE_MODEL || liveModel

  say(`评测集：${SPLIT}｜${cases.length} 条案子｜${configs.length} 个配置`)
  for (const c of cases) say(`  案子 ${c.id}（${c.form}）${c.label || ''}`)
  for (const cfg of configs) say(`  配置 ${cfg.id}：${cfg.label}｜模型 ${cfg.model || liveModel}${cfg.skipLessons ? '｜不带复盘结论' : ''}｜${cfg.fidelity}`)
  if (DRY) { say('（--dry-run：不调模型）'); return }
  if (!cases.length) { say('这个集子没有案子，换个 --split 看看'); return }

  const results = []
  for (const cfg of configs) {
    for (const c of cases) {
      const rows = await runCase(c, cfg)
      results.push(...rows)
      for (const r of rows) say(`  [${cfg.id}] ${c.id}/${r.form} → ${r.score ?? '缺分'}${r.error ? '（' + r.error + '）' : ''}`)
    }
  }

  const ranAt = new Date().toISOString()
  const stamp = ranAt.replace(/[:.]/g, '-')
  mkdirSync(OUT_DIR, { recursive: true })
  const payload = { ranAt, split: SPLIT, rubricVersion: RUBRIC_VERSION, judgeModel, configs, cases: cases.map((c) => c.id), results }
  const jsonPath = join(OUT_DIR, `${stamp}-${SPLIT}.json`)
  const mdPath = join(OUT_DIR, `${stamp}-${SPLIT}.md`)
  writeFileSync(jsonPath, JSON.stringify(payload, null, 2) + '\n')
  writeFileSync(mdPath, report({ ranAt, split: SPLIT, judgeModel, configs, results, cases }))
  say('')
  say(report({ ranAt, split: SPLIT, judgeModel, configs, results, cases }))
  say(`结果：${jsonPath}`)
  say(`报告：${mdPath}`)
}

main().catch((e) => { say(`评测中断：${e?.message || e}`); process.exit(1) })