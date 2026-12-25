
import { localDay } from './day-core.mjs'


export const T_PLUS_DAYS = 3


export const LEDGER_REL = 'metrics/lessons.md'


export const LEDGER_INJECT_LIMIT = 40
export const LEDGER_INJECT_CHARS = 6000

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

const dayMs = 86400000


function toDay(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return null
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}


export function todayISO(d = new Date()) {
  return localDay(d)
}

const hasLesson = (a) => String(a?.lesson || '').trim().length > 10


export const LESSON_HEAD_RE = /^##\s*(?:复盘|这篇教会了我们什么)\s*$/m
export const LESSON_SECTION_RE = /^##\s*(?:复盘|这篇教会了我们什么)[^\n]*(?:\n(?!## ).*)*/m


export function nextActionOf(lesson = '') {
  const m = String(lesson || '').match(/^-?\s*下次[：:]\s*(.+)$/m)
  return m ? String(m[1]).trim() : ''
}


export function patternLabelOf(lesson = '') {
  const m = String(lesson || '').match(/^-?\s*形态[：:]\s*(.+)$/m)
  return m ? String(m[1]).trim() : ''
}


export function formatInsight({ pattern = '', summary = '', evidence = '', next = '' } = {}) {
  return [
    pattern ? `- 形态：${pattern}` : '',
    summary ? `- 一句话：${summary}` : '',
    evidence ? `- 证据：${evidence}` : '',
    next ? `- 下次：${next}` : '',
  ].filter(Boolean).join('\n')
}


export function applyLessonSection(md, body) {
  const text = String(md ?? '')
  const section = String(body || '').trim() ? `## 复盘\n\n${String(body).trim()}\n` : ''
  if (LESSON_SECTION_RE.test(text)) {
    let updated = text.replace(LESSON_SECTION_RE, () => section)
    if (!section) updated = updated.replace(/\s*$/, '\n')
    return updated
  }
  if (!section) return text
  return `${text.replace(/\s+$/, '')}\n\n${section}`
}


export function recentNextActions(lessons = [], { limit = 12 } = {}) {
  const out = []
  for (const l of lessons || []) {
    const next = nextActionOf(l.lesson)
    if (!next) continue
    const pattern = patternLabelOf(l.lesson)
    out.push({
      title: l.title,
      date: l.date,
      account: l.account,
      pattern,
      next,
      line: pattern ? `${pattern}｜${next}（${l.title}）` : `${next}（${l.title}）`,
    })
    if (out.length >= limit) break
  }
  return out
}


export function publishDayOf(a) {
  return String(a?.detected?.[a?.account]?.publishedAt || a?.date || '').slice(0, 10) || null
}


export function reviewDue(a, { today = todayISO(), tPlus = T_PLUS_DAYS } = {}) {
  if (a?.status !== 'published') return { due: false, reason: 'not_published', days: null }
  const day = toDay(publishDayOf(a))
  const now = toDay(today)
  if (day == null || now == null) return { due: false, reason: 'no_date', days: null }
  const days = Math.floor((now - day) / dayMs)
  if (hasLesson(a)) return { due: false, reason: 'already', days }
  
  if (days < tPlus) return { due: false, reason: 'too_soon', days }
  return { due: true, reason: 'due', days }
}


export function reviewQueue(articles, opts = {}) {
  return articles
    .map((a) => ({ article: a, ...reviewDue(a, opts) }))
    .filter((x) => x.due)
    .sort((x, y) => y.days - x.days || String(x.article.date).localeCompare(String(y.article.date)))
}


export function topicKeyOf(a) {
  const base = String(a?.file || '').split('/').pop() || ''
  const key = base.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, '').trim()
  return key || norm(a?.title)
}


export function topicSiblings(articles, article) {
  const key = topicKeyOf(article)
  if (!key) return []
  return (articles || []).filter((a) => a !== article && a?.status === 'published' && !hasLesson(a) && topicKeyOf(a) === key)
}


export function reviewTopics(articles, opts = {}) {
  return reviewQueue(articles, opts).map(({ article, days }) => ({
    title: article.title,
    date: publishDayOf(article),
    days,
    primary: article,
    files: [article.file],
    group: [article],
  }))
}

const numFmt = (v) => {
  
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  return n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}万` : String(n)
}


export function metricsLine(m = {}) {
  const label = [['views', '播放'], ['likes', '赞'], ['collects', '藏'], ['comments', '评'], ['shares', '享'], ['follows', '粉']]
  const parts = label
    .map(([k, cn]) => (numFmt(m[k]) != null ? `${cn} ${numFmt(m[k])}` : null))
    .filter(Boolean)
  if (m.completeRate) parts.push(`完读 ${m.completeRate}`)
  return parts.length ? parts.join(' · ') : '没数据'
}


export function commentsLine(metrics = {}, ev = null) {
  const count = numFmt(metrics?.comments)
  if (!ev) return count != null ? `评 ${count}` : '评论未采'
  if (ev.status === 'unavailable') {
    const at = String(ev.lastAttemptAt || '').slice(0, 10)
    return `评论还没有数据${at ? `（${at} 试过）` : ''}`
  }
  const items = (ev.items || []).map((i) => String(i?.text || '').trim()).filter(Boolean)
  const total = ev.total != null ? numFmt(ev.total) : count
  if (!items.length) {
    return (ev.total === 0 || ev.status === 'empty') ? '评 0（采到，确实没人评论）' : `评 ${total ?? '?'}（采到，未获取到原文）`
  }
  return `评 ${total ?? items.length}，原文：${items.slice(0, 3).map((t) => `「${t}」`).join('／')}`
}


export function lessonIndex(articles) {
  return articles
    .filter((a) => a?.status === 'published' && hasLesson(a))
    .map((a) => {
      const lesson = String(a.lesson).trim()
      return {
        rel: `content/${a.file}`,
        title: a.title,
        account: a.account,
        date: publishDayOf(a) || '',
        lesson,
        nextAction: nextActionOf(lesson),
        pattern: patternLabelOf(lesson),
        metrics: a.metrics || {},
        metricsText: metricsLine(a.metrics || {}),
        commentsText: a.commentEvidence ? commentsLine(a.metrics || {}, a.commentEvidence) : '',
      }
    })
    .sort((x, y) => String(y.date).localeCompare(String(x.date)))
}


export function renderLedger(lessons, { generatedAt = todayISO() } = {}) {
  const head = [
    '# 复盘结论（机器生成，勿手改）',
    '',
    `> 来源：各篇稿件的「## 复盘」段，共 ${lessons.length} 条，截至 ${generatedAt}。`,
    '> 单次发现留在这一份里；同向证据累计 ≥2 篇才升进 Knowledge 的规范页（准则见 forge/knowledge-base/Knowledge/产品/产品研究/内容传播研究.md「五、评分体系」）。',
    '> 创作时选一个和账号、题材或形式相近的动作，记下发布后要验证的指标。',
    '',
  ]
  if (!lessons.length) return [...head, '（还没有结论。发布满 3 天的稿会自动生成复盘。）\n'].join('\n')
  const body = lessons.map((l) => {
    const lines = [
      `## ${l.date || '未标日期'}｜${l.title}`,
      `- 出处：${l.rel}（${l.account}）`,
      `- 当时的读数：${l.metricsText}`,
    ]
    if (l.commentsText) lines.push(`- 评论：${l.commentsText}`)
    if (l.pattern) lines.push(`- 形态：${l.pattern}`)
    if (l.nextAction) lines.push(`- 下次动作：${l.nextAction}`)
    lines.push(`- 结论：${l.lesson.replace(/\n+/g, ' ').trim()}`)
    return lines.join('\n')
  }).join('\n\n')
  return `${head.join('\n')}\n${body}\n`
}


export function ledgerDigest(lessons, { limit = LEDGER_INJECT_LIMIT, maxChars = LEDGER_INJECT_CHARS } = {}) {
  const text = renderLedger(lessons.slice(0, limit))
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n…（结论记录过长，全文见 metrics/lessons.md）` : text
}


export function findTopic(topics, articleOrTitle) {
  const keys = [
    typeof articleOrTitle === 'string' ? norm(articleOrTitle) : norm(topicKeyOf(articleOrTitle)),
    typeof articleOrTitle === 'string' ? '' : norm(articleOrTitle?.title),
  ].filter(Boolean)
  const list = topics || []
  for (const k of keys) {
    const hit = list.find((t) => norm(t.title) === k)
      || list.find((t) => { const x = norm(t.title); return x && (x.startsWith(k) || k.startsWith(x)) })
    if (hit) return hit
  }
  return null
}


export function reviewEvidence({ article, topic, baseline, lessons, siblings } = {}) {
  if (!article) return ''
  const lines = [
    `【稿件】${article.title}`,
    `- 账号：${article.account || '—'}｜发布日：${publishDayOf(article) || '—'}`,
    `- 本篇读数：${metricsLine(article.metrics || {})}`,
    `- 评论证据：${commentsLine(article.metrics || {}, article.commentEvidence || null)}`,
  ]
  if (siblings?.length) {
    lines.push('【同一条作品其他平台的稿（仅供参考）】')
    for (const s of siblings) lines.push(`- ${s.account || '—'}（${s.date || '—'}）：${metricsLine(s.metrics || {})}`)
  }
  const conv = article.conversion && Object.keys(article.conversion).length
    ? Object.entries(article.conversion).map(([k, v]) => `${k} ${v}`).join(' · ')
    : ''
  if (conv) lines.push(`- 转化数据（手填）：${conv}`)
  lines.push(`- 账号基线（近 10 篇中位数）：${baseline?.text || '基线未成型，只就本篇说话'}`)
  if (topic?.judge) lines.push(`【当初写的选题自检】\n${topic.judge}`)
  if (topic?.basis) lines.push(`【当初写的参考经验】${topic.basis}`)
  if (article.source) lines.push(`【灵感来源（当初记的出处或爆款标题）】${article.source}`)
  const sameTopic = (lessons || []).filter((l) => l.rel !== `content/${article.file}`).slice(0, 8)
  if (sameTopic.length) {
    lines.push('【已有复盘结论（同账号或题面相近的优先参考）】')
    for (const l of sameTopic) lines.push(`- ${l.date}｜${l.title}：${l.lesson.replace(/\n+/g, ' ').trim()}`)
  }
  return lines.join('\n')
}
