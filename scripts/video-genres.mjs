
import { join } from 'node:path'
import { VIDEO_TPLS_REL, readJson, writeJson } from './video-harvest-core.mjs'


export const VIDEO_GENRES = [
  { code: '01', label: '干货分享', batch: 8, hint: '方法技巧、经验总结、实用知识、资源分享', aliases: ['干货', '方法', '技巧', '经验', '总结', '秘籍', '公式', '模板', '高效', '思路', '建议', '实用'] },
  { code: '02', label: '观点输出', batch: 5, hint: '个人观点、反常识、行业洞察、热点评论', aliases: ['观点', '看法', '我认为', '反常识', '洞察', '评论', '别再', '你有没有', '真相', '说实话', '清醒', '立场', '观点口播'] },
  { code: '03', label: '知识科普', batch: 5, hint: '概念解释、原理分析、知识讲解', aliases: ['科普', '知识', '是什么', '原理', '为什么', '讲解', '概念', '冷知识', '百科', '知识讲解'] },
  { code: '04', label: '教程教学', batch: 5, hint: '操作演示、软件教程、步骤教学', aliases: ['教程', '教学', '怎么', '如何', '步骤', '操作', '使用', '上手', '保姆级', '手把手', '做法', '攻略', '教程演示'] },
  { code: '05', label: '清单合集', batch: 4, hint: '工具盘点、资源合集、排行榜、推荐清单', aliases: ['清单', '合集', '盘点', '排行', '推荐', '有哪些', '大全', '必备', '合辑', '资源合集'] },
  { code: '06', label: '测评对比', batch: 0, hint: '产品测评、横向对比、真实体验', aliases: ['测评', '评测', '对比', '横评', '实测', '体验', '开箱', '真实体验'] },
  { code: '07', label: '经验故事', batch: 0, hint: '个人经历、创业故事、成长复盘', aliases: ['故事', '经历', '复盘', '创业', '成长', '踩坑', '过来人'] },
  { code: '08', label: '生活Vlog', batch: 0, hint: '日常记录、旅行探店、生活方式', aliases: ['vlog', '日常', '旅行', '探店', '生活', '打卡', '周末'] },
  { code: '09', label: '效果展示', batch: 0, hint: '前后对比、成果展示、过程记录', aliases: ['效果', '前后对比', '成果', '过程记录', '对比', '蜕变'] },
  { code: '10', label: '产品营销', batch: 0, hint: '产品介绍、功能演示、场景种草、商业转化', aliases: ['种草', '功能', '产品', '介绍', '购买', '优惠', '好物', '安利', '商业', '转化', '场景种草'] },
]
export const GENRE_BY_CODE = Object.fromEntries(VIDEO_GENRES.map((g) => [g.code, g]))
export const genreLabel = (code) => GENRE_BY_CODE[code]?.label || code


const SPECIFICITY = ['06', '04', '05', '08', '07', '09', '10', '03', '02', '01']
export function guessGenre(title = '', hookText = '') {
  const text = `${title} ${hookText}`.toLowerCase()
  let best = '01'
  let bestScore = -1
  for (const g of VIDEO_GENRES) {
    let score = 0
    for (const kw of g.aliases) if (text.includes(kw.toLowerCase())) score++
    
    if (score > bestScore) {
      best = g.code
      bestScore = score
    } else if (score > 0 && score === bestScore && SPECIFICITY.indexOf(g.code) < SPECIFICITY.indexOf(best)) {
      best = g.code
    }
  }
  return best
}


export function classifyGenrePrompt(title = '', hookText = '') {
  const lines = VIDEO_GENRES.map((g) => `${g.code} ${g.label}（${g.hint}）`).join('\n')
  return {
    system:
      '你是短视频题材分类器。把一条视频归到下面 10 类中的唯一一类，只回复两位数字代码，不要任何其他文字。\n' + lines,
    user: `标题：${title}\n钩子文稿：${hookText}`,
  }
}


export function backfillVideoGenres(root, opt = {}) {
  const j = readJson(root, VIDEO_TPLS_REL)
  const changed = []
  for (const t of j.templates) {
    if (!t.source?.noteId || !t.structure) continue
    if (t.genre && GENRE_BY_CODE[t.genre]) continue
    const g = guessGenre(t.source.title || '', t.structure.hookText || '')
    t.genre = g
    changed.push({ key: t.key, genre: g, label: genreLabel(g) })
  }
  if (opt.write && changed.length) writeJson(root, VIDEO_TPLS_REL, j)
  return { changed, total: j.templates.length }
}


if (import.meta.url === `file://${process.argv[1]}`) {
  const doWrite = process.argv.includes('--write')
  const { changed, total } = backfillVideoGenres(join(import.meta.dirname, '..'), { write: doWrite })
  console.log(`题材回填：${changed.length} 条需补 / 目录共 ${total} 条${doWrite ? '（已写入）' : '（dry-run）'}`)
  for (const c of changed) console.log(`  ${c.key} → ${c.genre} ${c.label}`)
}
