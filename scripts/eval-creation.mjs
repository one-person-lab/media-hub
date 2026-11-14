/** 创作评测：拿固定真实案子跑一遍创作管线，用同一把盲评尺打分，留出集防过拟合。
 *  存在的理由：创作「每次都要调很久」缺一个可重复的尺。这里把案子定死（config/eval-cases.json），
 *  把「换模型 / 换上下文 / 带不带复盘结论」做成对照，让效果有读数，而不是凭感觉说这版更好。
 *
 *  用法：
 *    node scripts/eval-creation.mjs --dry-run            # 只看切分与配置，不调模型
 *    node scripts/eval-creation.mjs                      # 开发集，基线配置（当前模型 + 带复盘结论）
 *    node scripts/eval-creation.mjs --preset lessons     # 对照：带 / 不带复盘结论
 *    node scripts/eval-creation.mjs --preset fidelity    # 对照：贴原稿 / 重做
 *    node scripts/eval-creation.mjs --model X --base-url Y --label 换模型   # 单配置换模型
 *    node scripts/eval-creation.mjs --model glm-5.3-flash --reasoning low   # flash 低推理档，跑得快
 *    node scripts/eval-creation.mjs --judge-model glm-5.3-flash             # 当前模型没余额时钉一个能用的裁判
 *    node scripts/eval-creation.mjs --split holdout      # 留出集（定稿后验一次）
 *    node scripts/eval-creation.mjs --limit 2            # 先试两条
 *
 *  产物：metrics/eval/<时间>-<split>.json（原始结果）+ 同名 .md（给人看的对照报告）
 *
 *  边界：评分复用 work-score-core 的盲评 rubric，不另起标准；裁判模型固定（不随创作配置换），
 *  否则分差分不清是创作变好还是裁判变松。生成稿没有真实数据，只评内容质量段，不编表现分。 */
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

/** 裁判在一次运行里固定（不随创作配置换），分差才归得到创作头上；默认用当前配置模型，
 *  当前模型没余额时用 --judge-model 钉一个能用的。低推理档与 score-works 的盲评一致。 */
const judge = (prompt) => chatCompletion({ ...prompt, temperature: 0.2, reasoningEffort: 'low', model: JUDGE_MODEL, baseUrl: JUDGE_BASE })

async function scoreArticle(article) {
  const prompt = blindPrompt(article)
  for (let attempt = 0; attempt < 2; attempt++) {
    const parsed = parseBlindScore(await judge(prompt))
    if (parsed) return qualityRow(parsed)
  }
  return qualityRow(null)
}

async function runCase(c, cfg) {
  // 创作 chat：模型/端点可按配置覆盖，空值落回当前配置（与生产 planClone一致）。
  // 推理档只在 --reasoning 显式给值时覆盖；不给就保留调用点自己钉的档（生产创作钉 low），否则评测会把它抹成 null 又跑回超时。
  // 裁判不在这条链上——它固定低推理，创作怎么换都不动裁判。
  const chat = (p) => chatCompletion({ ...p, model: cfg.model, baseUrl: cfg.baseUrl, ...(REASONING ? { reasoningEffort: REASONING } : {}) })
  const plan = await planClone(
    { file: c.file, form: c.form, fidelity: cfg.fidelity, noBrand: cfg.noBrand, template: cfg.template, skipLessons: cfg.skipLessons },
    { root: ROOT, chat, log: () => {} },
  )
  if (!plan.ok) return [{ caseId: c.id, config: cfg.id, form: c.form, ok: false, score: null, dims: {}, error: plan.error || plan.errors?.join('；') || '创作失败' }]
  const rows = []
  for (const form of formsOf(c.form)) {
    const article = articleFromVersions(plan.versions, form)
    if (!article) { rows.push({ caseId: c.id, config: cfg.id, form, ok: false, score: null, dims: {}, error: '没有可评的成品' }); continue }
    try {
      const { score, dims } = await scoreArticle(article)
      rows.push({ caseId: c.id, config: cfg.id, form, ok: score != null, score, dims, title: article.title, error: score == null ? '盲评没给出分' : '' })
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