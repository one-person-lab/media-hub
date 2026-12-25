

export const A_DIMS = [
  { key: 'views', label: '曝光表现', weight: 15 },
  { key: 'interact', label: '互动表现', weight: 15 },
  { key: 'collect', label: '收藏价值', weight: 10 },
  { key: 'follow', label: '用户转化', weight: 10 },
  { key: 'share', label: '传播表现', weight: 10 },
]


export const RUBRIC_VERSION = 'content-quality-v4'


export async function blindCacheKey({ system, user }, model, rubricVersion = RUBRIC_VERSION) {
  const input = JSON.stringify([rubricVersion, model, system, user])
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return `sha256:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`
}

export const B_DIMS = [
  { key: 'topic', label: '受众与题意', weight: 10, rule: '从稿件原文判断具体受众、所处场景和要解决的问题，标题与正文是否围绕同一题意；以读者能看到的句子为证，不按作者填写的自检答案打分；缺依据给 null' },
  { key: 'hook', label: '开头/钩子', weight: 10, rule: '标题和第一屏有没有真钩子（具体场景、人群、门槛、具体好处）；标题是编出来的动作或数字悬念封顶 4；只描述界面有什么不算钩子' },
  { key: 'structure', label: '内容结构', weight: 8, rule: '逐页/逐段都有存在理由吗，有让人想留住的一页吗；可跳过段 ≥2 封顶 5' },
  { key: 'value', label: '信息/情绪价值', weight: 7, rule: '稿件能解决具体问题，需要说明判断依据、适用条件或例外。抽象升华、换个题也成立的建议，或者可执行却解决不了开头问题的步骤，最高 2 分' },
  { key: 'finish', label: '表达完成度', weight: 5, rule: '只评可观察的文本：句意完整、指代清晰、段落衔接，有无影响理解的病句、重复或未完成内容；逐处引用证据；发布材料齐备不加分，视觉与音频未评估，不得宣称已验收' },
]

export const A_FULL = A_DIMS.reduce((s, d) => s + d.weight, 0)   
export const B_FULL = B_DIMS.reduce((s, d) => s + d.weight, 0)   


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


function metricValues(metrics = {}) {
  const likes = num(metrics.likes), comments = num(metrics.comments)
  return {
    views: num(metrics.views),
    interact: likes != null && comments != null ? ratio(likes + comments, metrics.views) : null,
    collect: ratio(metrics.collects, metrics.views),
    follow: ratio(metrics.follows, metrics.views),
    share: ratio(metrics.shares, metrics.views),
    comment: ratio(metrics.comments, metrics.views),
  }
}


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
    comment: median(values.map((v) => v.comment).filter((v) => v != null)),
  }
}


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


const LEAK_RE = /播放量|播放数|阅读量|阅读数|点赞数|点赞量|收藏数|涨粉|涨粉率|曝光量|完播率|完读率|实绩|实际表现|真实数据|复盘|万赞|\d+\s*[wW万](?:\s|$)|prediction|actual_/i
export function assertBlind(text) {
  const hit = text.match(LEAK_RE)
  if (hit) throw new Error(`潜力评输入里混进了数据词：${hit[0]}`)
  return true
}


function cardTextOf(card = {}) {
  const pages = card.data?.pages || []
  if (!Array.isArray(pages) || !pages.length) return ''
  return pages.slice(0, 12).map((p, i) => {
    const title = Array.isArray(p.title) ? p.title.map((t) => Array.isArray(t) ? t[0] : t).join('') : String(p.title || '')
    const items = (Array.isArray(p.items) ? p.items : []).map((it) => String(it?.zh || '')).filter(Boolean).join(' / ')
    return `${i + 1}. ${[title, p.echo, items].filter(Boolean).join('｜')}`.slice(0, 300)
  }).join('\n')
}


export function readerText(article) {
  const card = article.card || {}
  const cardText = cardTextOf(card)
  const clean = (text) => String(text || '').replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^(?:配图数据|视频素材)[：:].*$/gm, '').trim()
  const copy = clean(article.copy)
  const body = clean(article.body)
  return [
    `标题：${String(article.title || '').trim()}`,
    body && (!copy || body === copy) ? `正文：\n${body.slice(0, 4000)}` : copy ? `配文：${copy.slice(0, 900)}` : '',
    cardText ? `配图文字：\n${cardText.slice(0, 2600)}` : '',
  ].filter(Boolean).join('\n\n')
}


export async function contentHashOf(article) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(readerText(article)))
  return `sha256:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`
}

const FORECAST_METRICS = { views: '播放量', collect: '收藏率', share: '分享率', follow: '涨粉率' }

export function blindPrompt(article) {
  const rubric = B_DIMS.map((d) => `- ${d.key}｜${d.label}｜满分 ${d.weight}：${d.rule}`).join('\n')
  const frame = `下面是待评的稿件。评分只看内容。\n\n评分维度（给 0 到满分的整数分；找不到稿件里的证据就给 null）：\n${rubric}\n\n严格输出 JSON，不要 Markdown 代码块：\n{"dims":[{"key":"topic","score":8,"evidence":"稿件里的一句话","revision":"低于七成时写一个具体改法"},...],"forecast":{"metric":"collect","direction":"above","evidence":"稿件原句"}}\n五维都要有，score 为 null 时 evidence 写「稿件里找不到依据」。evidence 逐字引用稿件里能支撑得分的一句话。低于七成时用 revision 写一个针对这句的改法。只有口号或泛泛评价的句子可以作为低分证据。\n\n如能引用稿件原句说明理由，再预测一项指标相对本账号历史中位数的方向。metric 用 views（观看）、collect（收藏率）、share（分享率）或 follow（新增关注比例），direction 用 above 或 below。证据不足时 forecast 写 null。\n\n稿件原文（正文里引用的第三方数字是内容本身，不是本篇的表现）：\n`
  assertBlind(frame + rubric)
  const manuscript = readerText(article)
  return {
    manuscript,
    system: '你是内容潜力评审。只读用户给的稿件，按给定维度逐项打分并引用稿件原文作证据。内容评分只评价稿件。按要求另外给一个可检验的发前预测，只输出严格 JSON。',
    user: frame + manuscript,
  }
}


export function parseBlindScore(text, manuscript) {
  const raw = String(text || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed
  try { parsed = JSON.parse(raw.slice(start, end + 1)) } catch { return null }
  if (!Array.isArray(parsed?.dims)) return null
  const byKey = new Map(parsed.dims.map((d) => [d?.key, d]))
  const dims = B_DIMS.map((d) => {
    const got = byKey.get(d.key)
    const s = got?.score
    const evidence = typeof got?.evidence === 'string' ? got.evidence.trim() : ''
    const ok = Number.isInteger(s) && s >= 0 && s <= d.weight && evidence
      && (manuscript == null || manuscript.includes(evidence))
    return {
      ...d,
      score: ok ? s : null,
      evidence: ok ? evidence.slice(0, 180) : '稿件里找不到依据',
      revision: ok && s < d.weight * 0.7 && typeof got.revision === 'string' ? got.revision.trim().slice(0, 180) : '',
    }
  })
  const got = dims.filter((d) => d.score != null)
  if (!got.length) return null
  return {
    dims,
    forecast: parseForecast(parsed.forecast, manuscript),
    point: Math.round(got.reduce((s, d) => s + d.score, 0) * 10) / 10,
    weight: got.reduce((s, d) => s + d.weight, 0),
    missing: dims.filter((d) => d.score == null).map((d) => d.label),
  }
}

function parseForecast(value, manuscript) {
  if (!value || !Object.hasOwn(FORECAST_METRICS, value.metric)
    || !['above', 'below'].includes(value.direction)) return null
  const evidence = typeof value.evidence === 'string' ? value.evidence.trim() : ''
  if (!evidence || (manuscript != null && !manuscript.includes(evidence))) return null
  return { metric: value.metric, direction: value.direction, evidence: evidence.replace(/\s+/g, ' ').slice(0, 180) }
}


export function compareForecast(potential, article, earlier, publishedAt) {
  const forecast = potential?.forecast
  const start = scoreTimestamp(potential?.scoredAt)
  if (scoreTimestamp(publishedAt) == null) return ''
  const end = Date.parse(publishedAt.length === 10 ? `${publishedAt}T00:00:00` : publishedAt)
  if (!forecast || start == null || !Number.isFinite(end) || start >= end) return ''
  const { metric, direction, evidence } = forecast
  const baseline = earlier.map((a) => metricValues(a.metrics)[metric]).filter((n) => n != null)
  const actual = metricValues(article.metrics)[metric]
  const label = FORECAST_METRICS[metric]
  const expected = `${label}${direction === 'above' ? '高于' : '低于'}本账号历史中位数`
  if (baseline.length < 5 || actual == null) return `发布前预测${expected}。有效历史样本或本篇读数不足，暂无法验证。`
  const middle = median(baseline)
  const hit = direction === 'above' ? actual > middle : actual < middle
  const format = (n) => metric === 'views' ? String(n) : `${(n * 100).toFixed(3)}%`
  return `预测${expected}。稿件依据「${evidence}」。截至本次复盘，本篇${format(actual)}，同账号此前${baseline.length}篇中位数${format(middle)}，${hit ? '方向一致' : '方向未验证通过'}。`
}


export function scorePercent(segment) {
  const r = ratio(segment?.point, segment?.weight)
  return r != null && r <= 1 ? Math.round(r * 1000) / 10 : null
}


export function combineScore({ data = null, quality = null } = {}) {
  const point = (data?.point ?? 0) + (quality?.point ?? 0)
  const weight = (data?.weight ?? 0) + (quality?.weight ?? 0)
  const missingCount = (data ? data.missing.length : 5) + (quality ? quality.missing.length : 5)
  const confidence = missingCount === 0 ? '高' : missingCount <= 2 ? '中' : '低'
  const performanceScore = scorePercent(data)
  const potentialScore = scorePercent(quality)
  return {
    total: weight ? Math.round((point / weight) * 1000) / 10 : null,
    performanceScore,
    potentialScore,
    
    dataPercent: performanceScore,
    
    qualityPercent: potentialScore,
    a: data ? { point: data.point, weight: data.weight, note: data.note, missing: data.missing, baselineSamples: data.baselineSamples } : null,
    b: quality ? { point: quality.point, weight: quality.weight, missing: quality.missing, dims: quality.dims } : null,
    confidence,
    missingCount,
    usable: weight > 0 && missingCount <= 2,
  }
}

const HI = 1.2
const LO = 0.8


export function patternOf(metrics = {}, base = null) {
  if (!base) return []
  const values = metricValues(metrics)
  const rel = (key) => ratio(values[key], base[key])
  const viewsR = rel('views')
  const interactR = rel('interact')
  const collectR = rel('collect')
  const shareR = rel('share')
  const followR = rel('follow')
  const commentR = ratio(values.comment, base.comment)
  const out = []
  const push = (key, label) => { if (!out.some((x) => x.key === key)) out.push({ key, label }) }

  if (viewsR != null && viewsR >= HI && interactR != null && interactR < LO) {
    push('high_views_low_interact', '曝光高互动低')
  }
  if (collectR != null && collectR >= HI && shareR != null && shareR < LO) {
    push('high_collect_low_share', '收藏高分享低')
  }
  if (commentR != null && commentR >= HI && collectR != null && collectR < LO) {
    push('high_comment_low_collect', '评论高收藏低')
  }
  if (viewsR != null && viewsR >= HI && followR != null && followR < LO) {
    push('high_views_low_follow', '观看高涨粉低')
  }
  if (followR != null && followR < LO) push('weak_follow', '涨粉弱')
  if (collectR != null && collectR >= HI) push('collect_works', '收藏型成立')
  if (shareR != null && shareR >= HI) push('share_works', '传播型成立')
  if (interactR != null && interactR >= HI) push('interact_works', '互动型成立')

  const likes = num(metrics.likes), collects = num(metrics.collects)
  if (likes != null && collects != null && collects > likes) push('collect_over_like', '藏大于赞')

  const complete = metrics.completeRate
  if (typeof complete === 'number' && Number.isFinite(complete) && complete > 0 && complete < 0.3) {
    push('low_complete', '完播低')
  } else if (typeof complete === 'string' && /%/.test(complete)) {
    const pct = Number(complete.replace(/%/g, ''))
    if (Number.isFinite(pct) && pct > 0 && pct < 30) push('low_complete', '完播低')
  }

  return out
}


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

const POTENTIAL_HEAD = /^##\s*(?:预测分|发前预测)\s*$/m


export function potentialSection({ score, scoredAt, contentHash, rubricVersion, quality }) {
  return [
    '## 预测分',
    `- 预测分：${score ?? ''}`,
    `- 评于：${scoredAt}`,
    `- 内容指纹：${contentHash || ''}`,
    ...(quality?.forecast ? [`- 发布前预测：${JSON.stringify(quality.forecast)}`] : []),
    ...(rubricVersion ? [`- 评分版本：${rubricVersion}`] : []),
    ...(quality?.dims?.length ? [
      `- 置信度：${quality.missing.length === 0 ? '高' : quality.missing.length <= 2 ? '中' : '低'}`,
      ...quality.dims.map((d) => d.score == null
        ? `- ${d.label}：数据不足`
        : `- ${d.label}：${d.score}/${d.weight}。证据「${d.evidence.replace(/\s+/g, ' ')}」${d.revision ? `。建议：${d.revision.replace(/\s+/g, ' ')}` : ''}`),
    ] : []),
    '',
  ].join('\n')
}


export function upsertPotential(md, fields) {
  const text = String(md ?? '')
  const section = potentialSection(fields)
  if (POTENTIAL_HEAD.test(text)) {
    const existing = readPotential(text)
    if (existing?.fingerprint && fields.contentHash && existing.fingerprint === fields.contentHash
      && existing.score != null && fields.score != null && existing.score === fields.score && (existing.rubricVersion || '') === (fields.rubricVersion || '')) {
      return { md: text, written: false, reason: 'unchanged' }
    }
    const updated = text.replace(/^##\s*(?:预测分|发前预测)[^\n]*(?:\n(?!## ).*)*/m, () => section.trimEnd())
    return { md: updated.replace(/\n{3,}/g, '\n\n'), written: true, reason: 'updated' }
  }
  return { md: `${text.replace(/\s+$/, '')}\n\n${section}`, written: true, reason: 'created' }
}


export function readPotential(md = '') {
  const lines = String(md).split('\n')
  const at = lines.findIndex((l) => /^##\s*(?:预测分|发前预测)\s*$/.test(l))
  if (at < 0) return null
  const body = []
  for (let i = at + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) body.push(lines[i])
  const text = body.join('\n')
  const grab = (k) => (text.match(new RegExp(`^-[ \\t]*${k}[ \\t]*[:：][ \\t]*([^\\r\\n]*)$`, 'm')) || [, ''])[1].trim()
  const scoredAt = grab('评于') || grab('写下时间')
  if (scoreTimestamp(scoredAt) == null) return null
  let forecast = null
  try { forecast = parseForecast(JSON.parse(grab('发布前预测'))) } catch {}
  const scoreRaw = grab('预测分') || grab('预期总分')
  const score = scoreRaw ? percent(Number(scoreRaw)) : null
  return {
    score: scoreRaw ? score : null,
    scoredAt,
    fingerprint: grab('内容指纹'),
    ...(forecast ? { forecast } : {}),
    ...(grab('评分版本') ? { rubricVersion: grab('评分版本') } : {}),
  }
}


export const readPrediction = readPotential


export function commitPrediction(md, fields) {
  return upsertPotential(md, {
    score: fields.score,
    scoredAt: fields.committedAt || fields.scoredAt,
    contentHash: fields.contentHash,
  })
}
