/** 作品评分的纯逻辑：A 段（数据表现 60 分）按账号基线折算，B 段（内容质量 40 分）只凭稿件盲评。
 *  规则来自 content/Knowledge/评分体系.md §二；A 段算法与 src/data/store.ts 的 works 同一套，
 *  挪到这里是为了能被脚本和测试直接调用，界面与报告不会各算一套。
 *
 *  闭环判据借自 cheat-on-content（.agents/skills/cheat-on-content/）：
 *  发前预测不可改、盲评输入不得含真实数据、事后补的分数只记「回溯」不进校准池、
 *  连续三次同向偏差才提示调整评分标准。 */

export const A_DIMS = [
  { key: 'views', label: '曝光表现', weight: 15 },
  { key: 'interact', label: '互动表现', weight: 15 },
  { key: 'collect', label: '收藏价值', weight: 10 },
  { key: 'follow', label: '用户转化', weight: 10 },
  { key: 'share', label: '传播表现', weight: 10 },
]

/** 评分规则与盲评输入契约变更时升级，旧内容分不可直接复用。 */
export const RUBRIC_VERSION = 'content-quality-v2'

/** Web Crypto 保持 core 可在浏览器导入；序列化的就是实际发给模型的两段文本。 */
export async function blindCacheKey({ system, user }, model, rubricVersion = RUBRIC_VERSION) {
  const input = JSON.stringify([rubricVersion, model, system, user])
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return `sha256:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`
}

export const B_DIMS = [
  { key: 'topic', label: '受众与题意', weight: 10, rule: '从稿件原文判断具体受众、所处场景和要解决的问题，标题与正文是否围绕同一题意；以读者能看到的句子为证，不按作者填写的自检答案打分；缺依据给 null' },
  { key: 'hook', label: '开头/钩子', weight: 10, rule: '标题和第一屏有没有真钩子（具体场景、人群、门槛、具体好处）；标题是编出来的动作或数字悬念封顶 4；只描述界面有什么不算钩子' },
  { key: 'structure', label: '内容结构', weight: 8, rule: '逐页/逐段都有存在理由吗，有让人想留住的一页吗；可跳过段 ≥2 封顶 5' },
  { key: 'value', label: '信息/情绪价值', weight: 7, rule: '读者能指得出一个带得走的具体收获或动作；只有抽象升华记 ≤4' },
  { key: 'finish', label: '表达完成度', weight: 5, rule: '只评可观察的文本：句意完整、指代清晰、段落衔接，有无影响理解的病句、重复或未完成内容；逐处引用证据；发布材料齐备不加分，视觉与音频未评估，不得宣称已验收' },
]

export const A_FULL = A_DIMS.reduce((s, d) => s + d.weight, 0)   // 60
export const B_FULL = B_DIMS.reduce((s, d) => s + d.weight, 0)   // 40

/** 相对表现 → 维度得分比例，评分体系 §二 A 的折算表 */
export const FOLD = [[1.5, 1], [1.2, 0.85], [0.8, 0.65], [0.5, 0.47], [0, 0.3]]
export const fold = (r) => FOLD.find(([lo]) => r >= lo)?.[1] ?? 0.3

export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  if (!s.length) return null
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
const ratio = (value, denominator) => num(value) != null && num(denominator) > 0
  ? num(value / denominator) : null

/** 互动必须同时有点赞和评论读数，不能把缺失的一项当 0。 */
function metricValues(metrics = {}) {
  const likes = num(metrics.likes), comments = num(metrics.comments)
  return {
    views: num(metrics.views),
    interact: likes != null && comments != null ? ratio(likes + comments, metrics.views) : null,
    collect: ratio(metrics.collects, metrics.views),
    follow: ratio(metrics.follows, metrics.views),
    share: ratio(metrics.shares, metrics.views),
  }
}

/** 一个账号的基线：近 10 篇有读数稿的指标中位数；<5 篇不成型，宁可不给分也不给假分 */
export function buildBaseline(rows) {
  const mine = rows
    .filter((r) => num(r.metrics?.views) != null)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 10)
  if (mine.length < 5) return null
  const values = mine.map((r) => metricValues(r.metrics))
  return {
    sampleCount: mine.length,
    ...Object.fromEntries(A_DIMS.map(({ key }) => [key, median(values.map((v) => v[key]).filter((v) => v != null))])),
  }
}

/** 逐篇 A 段：缺数据的维度不计入，满分随已评权重缩水，不拿部分维度放大成 60 */
export function scoreData(metrics = {}, base) {
  if (!base) return null
  const values = metricValues(metrics)
  const dims = A_DIMS.map(({ key, label, weight }) => [label, weight, ratio(values[key], base[key])])
  const got = dims.filter(([, , r]) => r != null)
  if (!got.length) return null
  const weight = got.reduce((s, [, w]) => s + w, 0)
  const point = got.reduce((s, [, w, r]) => s + w * fold(r), 0)
  const missing = dims.filter(([, , r]) => r == null).map(([n]) => n)
  return {
    point: Math.round(point * 10) / 10,
    weight,
    missing,
    baselineSamples: base.sampleCount,
    note: `${got.length}/5 维${missing.length ? `，缺${missing.join('/')}` : ''} · 满分 ${weight} · 基线 ${base.sampleCount} 篇`,
  }
}

/** 盲评输入里不许出现任何真实数据或「事后」暗示——盲度是这套循环唯一的信号源 */
const LEAK_RE = /播放量|播放数|阅读量|阅读数|点赞数|点赞量|收藏数|涨粉|涨粉率|曝光量|完播率|完读率|实绩|实际表现|真实数据|复盘|万赞|\d+\s*[wW万](?:\s|$)|prediction|actual_/i
export function assertBlind(text) {
  const hit = text.match(LEAK_RE)
  if (hit) throw new Error(`盲评输入里混进了数据词：${hit[0]}`)
  return true
}

/** 图卡逐页文字：标题、回响句、条目的中文面，都是判断结构与钩子的证据 */
function cardTextOf(card = {}) {
  const pages = card.data?.pages || []
  if (!Array.isArray(pages) || !pages.length) return ''
  return pages.slice(0, 12).map((p, i) => {
    const title = Array.isArray(p.title) ? p.title.map((t) => Array.isArray(t) ? t[0] : t).join('') : String(p.title || '')
    const items = (Array.isArray(p.items) ? p.items : []).map((it) => String(it?.zh || '')).filter(Boolean).join(' / ')
    return `${i + 1}. ${[title, p.echo, items].filter(Boolean).join('｜')}`.slice(0, 300)
  }).join('\n')
}

/** 只取读者看到的文本；读数、发布材料齐备情况与作者自检不进入盲评。 */
export function readerText(article) {
  const card = article.card || {}
  const cardText = cardTextOf(card)
  return [
    `标题：${String(article.title || '').trim()}`,
    article.copy ? `配文：${String(article.copy).trim().slice(0, 900)}` : '',
    article.body ? `正文：\n${String(article.body).trim().slice(0, 4000)}` : '',
    cardText ? `图卡文字：\n${cardText.slice(0, 2600)}` : '',
  ].filter(Boolean).join('\n\n')
}

/** 内容指纹：读者可见文本的哈希。发前预测记下它，复盘才能核对「当初评的是不是这一版」。 */
export async function contentHashOf(article) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(readerText(article)))
  return `sha256:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`
}

export function blindPrompt(article) {
  const rubric = B_DIMS.map((d) => `- ${d.key}｜${d.label}｜满分 ${d.weight}：${d.rule}`).join('\n')
  const frame = `下面是待评的稿件。只评内容本身，不要推测它发出去之后会怎样。\n\n评分维度（给 0 到满分的整数分；拿不出稿件里的证据就给 null）：\n${rubric}\n\n严格输出 JSON，不要 Markdown 代码块：\n{"dims":[{"key":"topic","score":8,"evidence":"稿件里的一句话"},...]}\n五维都要有，score 为 null 时 evidence 写「稿件里找不到依据」。evidence 必须引用稿件里的具体句子或指出具体缺项，不要写评价套话。\n\n稿件原文（正文里引用的第三方数字是内容本身，不是本篇的表现）：\n`
  // 只查我们拼进去的框架与字段，稿件正文里引用的第三方数字属于内容，不因它判盲度失败
  assertBlind(frame + rubric)
  return {
    system: '你是内容质量评审。只读用户给的稿件，按给定维度逐项打分并引用稿件原文作证据。不推测传播结果，不写评语，只输出严格 JSON。',
    user: frame + readerText(article),
  }
}

/** 解析模型回传的盲评结果：越界、缺维、非整数一律按「该维没证据」处理，不猜分 */
export function parseBlindScore(text) {
  const raw = String(text || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed
  try { parsed = JSON.parse(raw.slice(start, end + 1)) } catch { return null }
  if (!Array.isArray(parsed?.dims)) return null
  const byKey = new Map(parsed.dims.map((d) => [d?.key, d]))
  const dims = B_DIMS.map((d) => {
    const got = byKey.get(d.key)
    const s = Number(got?.score)
    const ok = Number.isFinite(s) && s >= 0 && s <= d.weight && got?.score !== null
    return {
      ...d,
      score: ok ? Math.round(s * 10) / 10 : null,
      evidence: ok ? String(got?.evidence || '').trim().slice(0, 180) : '稿件里找不到依据',
    }
  })
  const got = dims.filter((d) => d.score != null)
  if (!got.length) return null
  return {
    dims,
    point: Math.round(got.reduce((s, d) => s + d.score, 0) * 10) / 10,
    weight: got.reduce((s, d) => s + d.weight, 0),
    missing: dims.filter((d) => d.score == null).map((d) => d.label),
  }
}

/** 已评维度的百分比；缺数保留 null，不能从未知分数生成 0。 */
export function scorePercent(segment) {
  const r = ratio(segment?.point, segment?.weight)
  return r != null && r <= 1 ? Math.round(r * 1000) / 10 : null
}

/** total 仅兼容旧结构；报告、排序和校准使用分列百分比，不把 A+B 当真实表现。 */
export function combineScore({ data = null, quality = null } = {}) {
  const point = (data?.point ?? 0) + (quality?.point ?? 0)
  const weight = (data?.weight ?? 0) + (quality?.weight ?? 0)
  const missingCount = (data ? data.missing.length : 5) + (quality ? quality.missing.length : 5)
  const confidence = missingCount === 0 ? '高' : missingCount <= 2 ? '中' : '低'
  return {
    total: weight ? Math.round((point / weight) * 1000) / 10 : null,
    dataPercent: scorePercent(data),
    qualityPercent: scorePercent(quality),
    a: data ? { point: data.point, weight: data.weight, note: data.note, missing: data.missing, baselineSamples: data.baselineSamples } : null,
    b: quality ? { point: quality.point, weight: quality.weight, missing: quality.missing, dims: quality.dims } : null,
    confidence,
    missingCount,
    usable: weight > 0 && missingCount <= 2,
  }
}

/** 只接受明确的日历日期/时间；无时区按 UTC 排序，避免运行机器时区改变顺序。 */
function scoreTimestamp(value) {
  if (typeof value !== 'string') return null
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/)
  if (!m) return null
  const [, y, month, day, h = '00', min = '00', sec = '00', ms = '', zone = 'Z'] = m
  const calendar = new Date(`${y}-${month}-${day}T00:00:00Z`)
  if (!Number.isFinite(calendar.getTime()) || calendar.getUTCFullYear() !== Number(y)
    || calendar.getUTCMonth() + 1 !== Number(month) || calendar.getUTCDate() !== Number(day)
    || Number(h) > 23 || Number(min) > 59 || Number(sec) > 59) return null
  const time = Date.parse(`${y}-${month}-${day}T${h}:${min}:${sec}${ms}${zone}`)
  return Number.isFinite(time) ? time : null
}

const percent = (v) => num(v) != null && v <= 100 ? v : null

/** 发前预测段（评分体系 §二）：写完不可改，复盘只往后追加。 */
export function predictionSection({ score, motive, committedAt, contentHash }) {
  return [
    '## 发前预测',
    `- 预期总分：${score ?? ''}`,
    `- 预期互动动机：${motive || ''}`,
    `- 写下时间：${committedAt}`,
    `- 内容指纹：${contentHash || ''}`,
    '',
  ].join('\n')
}

/** 追加发前预测；稿里已有该段（哪怕写坏）一律原样返回——不可改是这套循环的地基。 */
export function commitPrediction(md, fields) {
  const text = String(md ?? '')
  if (/^##\s*发前预测/m.test(text)) return { md: text, committed: false }
  return { md: `${text.replace(/\s+$/, '')}\n\n${predictionSection(fields)}`, committed: true }
}

/** 发前预测写在稿的「## 发前预测」段里；历史稿没有或日期无效就返回 null，不补写。 */
export function readPrediction(md = '') {
  const lines = String(md).split('\n')
  const at = lines.findIndex((l) => /^##\s*发前预测/.test(l))
  if (at < 0) return null
  const body = []
  for (let i = at + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) body.push(lines[i])
  const text = body.join('\n')
  const grab = (k) => (text.match(new RegExp(`^-[ \\t]*${k}[ \\t]*[:：][ \\t]*([^\\r\\n]*)$`, 'm')) || [, ''])[1].trim()
  const committedAt = grab('写下时间')
  if (scoreTimestamp(committedAt) == null) return null
  const score = Number(grab('预期总分'))
  return {
    score: grab('预期总分') ? percent(score) : null,
    motive: grab('预期互动动机'),
    committedAt,
    fingerprint: grab('内容指纹'),
  }
}

/** samples: { date, reconstructed, predictedScore, actualDataPercent }。
 *  只接受数据表现百分比，不读取旧 actualScore 合分字段。按有效日期从早到晚，
 *  连续三次相对预期偏差至少 25% 才提示；缺实际值/小偏差打断，回溯不计入。
 *  预期为 0 时，实际也为 0 不算偏差，实际为正算高于预期。 */
export function calibrationSignal(samples = []) {
  const timeline = samples.filter((s) => s && !s.reconstructed)
    .map((s) => ({ ...s, time: scoreTimestamp(s.date) }))
    .filter((s) => s.time != null)
    .sort((a, b) => a.time - b.time)
  let pool = 0, run = 0, direction = ''
  for (const s of timeline) {
    const predicted = percent(s.predictedScore), actual = percent(s.actualDataPercent)
    if (predicted == null || actual == null) { run = 0; direction = ''; continue }
    pool++
    const delta = actual - predicted
    if (delta === 0 || Math.abs(delta) < predicted * 0.25) { run = 0; direction = ''; continue }
    const d = delta > 0 ? 'high' : 'low'
    run = d === direction ? run + 1 : 1
    direction = d
  }
  return {
    pool,
    streak: run,
    direction: direction || null,
    suggestBump: run >= 3,
    note: run >= 3
      ? `连续 ${run} 次都${direction === 'high' ? '高于' : '低于'}预期至少 25%，可以用全部样本重打分，排序一致才调整评分标准`
      : pool ? '还没有连续三次同向偏差达到 25%' : '没有有效的发布前预测与数据表现，不计入校准',
  }
}
