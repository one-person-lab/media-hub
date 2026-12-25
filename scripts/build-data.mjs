#!/usr/bin/env node
import { readCreationSnapshot, stripCreationSnapshot } from './creation/creation-context.mjs'

import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, renameSync, statSync } from 'node:fs'
import { join, dirname, relative, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { activeTarget } from '../config/active-target.mjs'
import { withUtm, targetUi } from '../config/promotion-target.mjs'
import { BRAND_COLOR_SLOTS } from './products-core.mjs'
import { pickWeappForMp, weappForProduct } from './target-registry.mjs'
import { normalizeProduct } from './products-core.mjs'
import { platformTemplates, publishModesOf } from './accounts-core.mjs'
import { readRuns, humanizeRun } from './collect-runs.mjs'
import { localDay, shiftDay } from './day-core.mjs'
import { matchPost, mergeNoteRows, mergeCommentEvidence } from './raw-snapshot-core.mjs'
import { propagateUsedTopics } from './note-identity.mjs'
import { downloadItems } from './download-core.mjs'
import { contentHashOf, RUBRIC_VERSION } from './work-score-core.mjs'
import { lessonIndex, reviewTopics, renderLedger, commentsLine, LEDGER_REL } from './lesson-core.mjs'
import { LLM_BASE_URL, LLM_MODEL, LLM_KEY_PATH, notePublishedAt, douyinPublishedAt, readCardSidecar, SHORT_COPY_SECTION, publishTextFor, stripAssetDeclarations, PUBLISH_MUSIC, publishMusic, splitAccountList } from './collect-note-core.mjs'
import { readIfThere } from './snapshot-read.mjs'
import { heatScore } from './viral-heat-core.mjs'
import { scriptDurationSec } from './video-harvest-core.mjs'
import { VIDEO_GENRES } from './video-genres.mjs'
import { templateDemo, templateFingerprint } from './card-core.mjs'
import { previewPicks } from './card-packs-core.mjs'
import { resolveContentRoot } from './data-root.mjs'
import { listCreationKnowledgePages, creationKnowledgeRel } from './knowledge-paths.mjs'

import { SYNC_TASKS } from './server-core.mjs'
import { pushPathOf } from './env/publish-map.mjs'
import { collectBaseKey } from './collect-targets.mjs'
import { egoProfileBinding, egoProfileLabel } from './ego-profiles.mjs'


function landingFor(campaign = '') {
  const L = activeTarget.landing || {}
  const enabled = L.utm !== false && !!campaign
  const byPlatform = {}
  for (const [pf, v] of Object.entries(L.byPlatform || {})) {
    byPlatform[pf] = { url: withUtm(v.url, pf, campaign, enabled), placement: v.placement || '' }
  }
  return {
    primary: withUtm(L.primary, 'direct', campaign, enabled),
    byPlatform,
    utm: L.utm !== false,
    campaign,
  }
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const USER_WS = String(process.env.MEDIA_HUB_USER_WORKSPACE || '').trim()
const CONTENT = USER_WS ? join(USER_WS, 'content') : resolveContentRoot(ROOT)
const OUT = USER_WS ? join(USER_WS, 'generated.json') : join(ROOT, 'src/data/generated.json')
const METRICS_ROOT = USER_WS ? join(USER_WS, 'metrics') : join(ROOT, 'metrics')

const DATA_CONFIG_ROOT = USER_WS || ROOT


function keyConfigured() {
  if (process.env.DASHSCOPE_API_KEY) return true
  try {
    return readFileSync(join(process.env.HOME || '', '.config/media-hub/dashscope.key'), 'utf8').trim().length > 0
  } catch {
    return false
  }
}

const today = new Date()
today.setHours(0, 0, 0, 0)


function walk(dir, filter) {
  const out = []
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(p, filter))
    else if (e.name.endsWith('.md') && filter(p)) out.push(p)
  }
  return out
}


function sections(md) {
  const map = {}
  const parts = md.split(/^## (.+)$/m)
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i].replace(/[（(].*$/, '').trim()
    map[name] = (parts[i + 1] || '').trim()
  }
  return map
}


function namedSubsection(md, name) {
  const out = []
  let on = false
  for (const l of String(md || '').split('\n')) {
    if (/^#{2,3}\s/.test(l)) {
      if (on) break
      on = l.replace(/^#+\s*/, '').replace(/[（(].*$/, '').trim() === name
      continue
    }
    if (on) out.push(l)
  }
  return out.join('\n').trim()
}


function kvList(text) {
  const o = {}
  for (const line of (text || '').split('\n')) {
    const m = line.match(/^-\s*([^：:]+)[：:]\s*(.*)$/)
    if (m) o[m[1].trim()] = m[2].trim()
  }
  return o
}


function toNumber(s) {
  if (!s) return null
  const m = String(s).replace(/,/g, '').match(/^([\d.]+)\s*([wW万千]?)$/)
  if (!m) return null
  const v = parseFloat(m[1])
  if (Number.isNaN(v)) return null
  return ['w', 'W', '万'].includes(m[2]) ? Math.round(v * 10000)
    : m[2] === '千' ? Math.round(v * 1000) : Math.round(v)
}


const platformOf = (account) => accounts.find((a) => a.id === account)?.platform ?? account


const articleMtime = (p) => {
  try {
    return statSync(p).mtime.toISOString()
  } catch {
    return ''
  }
}

function parseArticle(path) {
  const rel = relative(CONTENT, path).replaceAll('\\', '/')
  const markdown = readIfThere(path)
  if (markdown === null) return null
  const md = stripCreationSnapshot(markdown)
  const sec = sections(md)
  const info = kvList(sec['创作信息'])
  const metricsRaw = kvList(sec['发布后数据'])
  const h1 = md.match(/^#\s+(.+)$/m)
  const fname = basename(path, '.md')
  const dateM = rel.match(/(\d{4}-\d{2}-\d{2})/)
  const date = dateM ? dateM[1] : null
  const am = rel.match(/(?:^|\/)发布排期\/([^/]+)\/(待发布|已排期)(?:\/|$)/)
  
  
  const pm = am ? null : rel.match(/(?:^|\/)发布排期\/([^/]+)\/已发布\/\d{4}-\d{2}\/稿件\/[^/]+$/)
  if (!am && !pm) throw new Error(`R4 违规：${rel} 不在 发布排期/<账号>/(待发布|已排期)/ 或 已发布/<账号>/<月>/稿件/ 结构内`)
  const account = (am || pm)[1]
  const stage = am ? (am[2] === '待发布' ? 'pending' : 'scheduled') : 'published'
  
  
  const filled = Object.entries(metricsRaw).some(
    ([k, v]) => v !== '' && !/^(草稿已推|发布链接|发布日|就地已发)/.test(k),
  )
  const unfence = (s) => (s || '').replace(/^```[a-z]*\n?/gm, '').replace(/```\s*$/gm, '').trim()
  
  const body = stripAssetDeclarations(unfence(sec['备忘录正文'] || sec['正文']))
  
  
  
  const platform = platformOf(account)
  const shortSec = SHORT_COPY_SECTION[platform]
  const shortCopy = shortSec ? (sec[shortSec] || '').replace(/<!--[\s\S]*?-->/g, '').trim() : ''
  const copy = unfence(publishTextFor(platform, body, shortCopy))
  const copyLabel = !shortSec ? '正文' : shortSec === '贴图描述' ? '贴图描述' : '文案'

  
  
  const voiceLines = [namedSubsection(md, '口播全文'), namedSubsection(md, '结尾引导')]
    .map((s) => stripAssetDeclarations(unfence(s)).trim())
    .filter(Boolean)
  const voiceover = voiceLines.length
    ? voiceLines.join('\n\n')
    : namedSubsection(md, '分镜')
        .split('\n')
        .filter((l) => /[｜|]/.test(l))
        .map((l) => l.split(/[｜|]/).pop().trim())
        .filter(Boolean)
        .join('\n')

  
  const publishLinks = {}
  for (const [k, v] of Object.entries(metricsRaw)) {
    const m = k.match(/^发布链接-(.+)$/)
    if (m && v) publishLinks[m[1]] = v
  }
  const publishedPlatforms = Object.keys(publishLinks)
  const draftPushed = {}
  for (const [k, v] of Object.entries(metricsRaw)) {
    const m = k.match(/^草稿已推-(.+)$/)
    if (m && v) draftPushed[m[1]] = v
  }
  
  const scheduledAt = {}
  for (const [key, value] of Object.entries(metricsRaw)) {
    const match = key.match(/^平台定时发布-(.+)$/)
    if (match && value) scheduledAt[match[1]] = value
  }
  const inPlacePublished = {}
  for (const [k, v] of Object.entries(metricsRaw)) {
    const m = k.match(/^就地已发-(.+)$/)
    if (m && v) inPlacePublished[m[1]] = v
  }

  let status
  
  
  
  
  
  const voided = /^(是|true|1|已作废)$/i.test(String(info['作废'] || '').trim())
  if (stage === 'published') status = 'published'
  else if (metricsRaw['发布链接'] || publishedPlatforms.length || Object.keys(inPlacePublished).length) status = 'published'
  else if (voided) status = 'void'
  else if (stage === 'pending') status = body || copy ? 'creating' : 'not_start'
  else status = 'ready'

  
  
  const detected = {}
  for (const [acct, at] of Object.entries(inPlacePublished)) detected[acct] = { postId: '', publishedAt: at, url: '' }

  return {
    id: fname,
    title: sec['标题'] || (h1 ? h1[1].trim() : fname.replace(/^\d{4}-\d{2}-\d{2}-/, '')),
    file: rel,
    date,
    
    touchedAt: articleMtime(path),
    stage,
    account,
    creation: readCreationSnapshot(markdown),
    status,
    identity: info['身份主题'] || '',
    intent: info['创作意图'] || '',
    source: info['灵感来源'] || '',
    openingType: info['开头类型'] || '',
    
    campaign: info['活动标识'] || info['渠道标记'] || '',
    
    product: normalizeProduct(info['归属品牌'] || info['品牌']),
    body,
    
    copy,
    copyLabel,
    
    voiceover,
    caption: stripAssetDeclarations(unfence(sec['发布配文'])),
    tags: sec['话题标签'] || sec['话题'] || '',
    firstComment: stripAssetDeclarations(unfence(sec['首评引导'])),
    explicitWeapp: (sec['小程序链接'] || '').trim(),
    
    music: PUBLISH_MUSIC[platform] ? publishMusic(ROOT)?.title || '' : '',
    
    
    card: readCardSidecar(`content/${rel}`, DATA_CONFIG_ROOT),
    assetPending: info['素材状态'] === '待生成',
    metrics: {
      link: metricsRaw['发布链接'] || Object.values(publishLinks)[0] || '',
      views: toNumber(metricsRaw['播放量']),
      likes: toNumber(metricsRaw['点赞']),
      collects: toNumber(metricsRaw['收藏']),
      comments: toNumber(metricsRaw['评论数']),
      shares: toNumber(metricsRaw['分享数'] || metricsRaw['分享']),
      follows: toNumber(metricsRaw['关注转化']),
      completeRate: metricsRaw['完播率'] || metricsRaw['完读率'] || '',
      bounce: metricsRaw['划走率'] || '',
    },
    metricsFilled: filled,
    
    dataState: filled ? 'filled' : 'not_collected',
    
    lesson: sec['复盘'] || sec['这篇教会了我们什么'] || '',
    
    potentialScore: (() => {
      const kv = kvList(sec['预测分'] || sec['发前预测'] || '')
      const raw = String(kv['预测分'] || kv['预期总分'] || '').trim()
      if (!raw) return null
      const n = Number(raw)
      return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null
    })(),
    potentialFingerprint: kvList(sec['预测分'] || '')['内容指纹'] || '',
    potentialVersion: kvList(sec['预测分'] || '')['评分版本'] || '',
    potentialDetails: (sec['预测分'] || '').split('\n')
      .filter((line) => /^- (?:置信度|受众与题意|开头\/钩子|内容结构|信息\/情绪价值|表达完成度)：/.test(line))
      .join('\n'),
    publishedPlatforms,
    publishLinks,
    draftPushed,
    scheduledAt,
    
    detected,
    
    
    conversion: kvList(sec['转化数据']),
  }
}


function parseQuotes() {
  const path = join(CONTENT, 'Resources/金句摘录.md')
  if (!existsSync(path)) return []
  const md = readFileSync(path, 'utf8')
  const quotes = []
  let category = ''
  let block = []
  const flush = () => {
    if (!block.length) return
    const textLines = []
    let source = ''
    for (const line of block) {
      const t = line.replace(/^>\s?/, '').trim()
      if (/^(——|—|--)/.test(t)) source = t.replace(/^(——|—|--)\s*/, '')
      else if (t && !t.startsWith('说明') && !t.startsWith('筛选')) textLines.push(t)
    }
    if (textLines.length) {
      quotes.push({
        id: `Q${quotes.length + 1}`,
        category,
        text: textLines.join('\n'),
        source,
      })
    }
    block = []
  }
  for (const line of md.split('\n')) {
    const h = line.match(/^##\s+(.+)$/)
    if (h) {
      flush()
      category = h[1].replace(/^[一二三四五六七八九十]+、\s*/, '')
      continue
    }
    if (/^>/.test(line)) block.push(line)
    else if (line.trim() === '') { if (block.length && block.some((b) => !/^>\s*$/.test(b))) flush() }
    else flush()
  }
  flush()
  
  return quotes.filter((q) => q.category && q.text.length > 4)
}


function unquote(s) {
  const t = s.trim()
  if (t.length >= 2 && ((t[0] === '"' && t.at(-1) === '"') || (t[0] === "'" && t.at(-1) === "'"))) {
    return t.slice(1, -1)
  }
  return t
}

function parseFrontmatter(md) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  if (!m) return { attrs: {}, body: md }
  const attrs = {}
  let current = null
  for (const line of m[1].split(/\r?\n/)) {
    const nested = line.match(/^ {2}([A-Za-z_][\w-]*):\s*(.*)$/)
    if (current && nested) {
      attrs[current][nested[1]] = unquote(nested[2])
      continue
    }
    const top = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
    if (top) {
      current = top[1]
      attrs[current] = top[2].trim() ? unquote(top[2]) : {}
    }
  }
  
  
  for (const k of Object.keys(attrs)) {
    if (attrs[k] && typeof attrs[k] === 'object' && !Object.keys(attrs[k]).length) attrs[k] = ''
  }
  return { attrs, body: md.slice(m[0].length) }
}


const ANALYSIS_KEYS = ['subject', 'hook', 'structure', 'emotion', 'mechanism']


function noteImages(dirName, cover) {
  if (!dirName) return [cover]
  const rel = String(dirName).includes('/') ? String(dirName) : `inspiration/${dirName}`
  try {
    return readdirSync(join(DATA_CONFIG_ROOT, 'public', rel))
      .filter((f) => /\.(webp|jpe?g|png)$/i.test(f))
      .sort()
      .map((f) => `/${rel}/${f}`)
  } catch {
    return [cover]
  }
}


function inferFormat(attrs, md = '') {
  if (attrs.videoFile || attrs.videoSrc) return 'video'
  const f = String(attrs.format || '')
  if (f === 'video' || f === 'image') return f
  const url = String(attrs.url || '')
  if (/\/video\//.test(url) || /^>[^\n]*视频笔记/m.test(md)) return 'video'
  return 'image'
}


function noteDateOf(noteId, attrs) {
  if (attrs.source !== 'favorite') return ''
  return attrs.platform === '抖音' ? douyinPublishedAt(noteId) : notePublishedAt(noteId)
}


function parseReadings() {
  const dir = join(CONTENT, 'Inbox/采集笔记')
  return walk(dir, (p) => basename(p) !== 'README.md' && !p.includes('归档')).map((p) => {
      const md = readIfThere(p)
      if (md === null) return null
      const { attrs, body } = parseFrontmatter(md)
      const coverImage = typeof attrs.coverImage === 'string' ? attrs.coverImage : ''
      if (!coverImage) return null
      const analysis = attrs.analysis && typeof attrs.analysis === 'object'
        ? Object.fromEntries(ANALYSIS_KEYS.filter((k) => attrs.analysis[k]).map((k) => [k, attrs.analysis[k]]))
        : null
      const analyzedAt = analysis && attrs.analyzedAt ? attrs.analyzedAt : null
      const h1 = body.match(/^#\s+(.+)$/m)
      const text = body
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/^---$/gm, '')
        .replace(/^#.*$/m, '')
        .replace(/^>.*$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
      const firstPara = text.split(/\n\s*\n/).find((s) => s.trim().length > 20) || ''
      return {
        id: basename(p, '.md'),
        title: h1 ? h1[1].trim() : basename(p, '.md'),
        file: relative(CONTENT, p).replaceAll('\\', '/'),
        chars: text.length,
        format: inferFormat(attrs, md),
        excerpt: firstPara.replace(/[*#>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120),
        analysis,
        analyzedAt,
        tags: typeof attrs.tags === 'string' ? attrs.tags : '',
        source: typeof attrs.source === 'string' ? attrs.source : '',
        platform: typeof attrs.platform === 'string' ? attrs.platform : '',
        author: typeof attrs.author === 'string' ? attrs.author : '',
        url: typeof attrs.url === 'string' ? attrs.url : '',
        
        desc: typeof attrs.desc === 'string' ? attrs.desc : '',
        coverImage,
        images: noteImages(attrs.sourceImages, coverImage),
        
        videoUrl: typeof attrs.videoFile === 'string' && attrs.videoFile ? `/${attrs.videoFile}` : '',
        likes: attrs.noteData?.likes ?? null,
        collects: attrs.noteData?.collects ?? null,
        comments: attrs.noteData?.comments ?? null,
        postedAt: attrs.publishedAt || attrs.noteData?.postedAt || noteDateOf(basename(p, '.md'), attrs) || null,
        
        collectedAt: typeof attrs.collected === 'string' ? attrs.collected : '',
        
        favOrder: attrs.favOrder === undefined || attrs.favOrder === '' ? null : Number(attrs.favOrder),
        converted: String(attrs.convertedToTopic || ''),
        convertedTopic: '',
        
        savedAt: String(attrs.savedAt || ''),
        script: cardScript(body),
        body: text,
      }
    })
    .filter(Boolean)
}


function toNum(v) {
  if (v == null || v === '') return null
  const t = String(v).replace(/,/g, '')
  const m = t.match(/-?\d+(?:\.\d+)?/)
  if (!m) return null
  const n = Number(m[0])
  return /万/.test(t) ? Math.round(n * 10000) : n
}


function parseSnapshots() {
  const dir = join(METRICS_ROOT, 'raw')
  if (!existsSync(dir)) return []

  const DAILY_KEYS = ['views', 'exposure', 'likes', 'collects', 'comments', 'shares', 'new_followers']

  const METRIC_KEYS = {
    xiaohongshu: ['曝光数', '观看数', '封面点击率', '视频完播率', '点赞数', '评论数', '收藏数', '分享数', '净涨粉', '新增关注', '取消关注', '主页访客'],
    douyin: ['播放量', '互动率', '完播率', '作品数', '粉丝净增', '总播放量', '总点赞量', '总分享量', '总评论量', '5秒完播率', '2秒跳出率', '封面点击率', '平均播放时长', '总粉丝量', '吸粉量', '脱粉量', '回访粉丝量'],
    kuaishou: ['播放量', '点赞量', '评论量', '分享量', '净增粉丝量', '完播率'],
    sph: ['净增粉丝量'],
  }

  
  const mapNotes = (notes = [], collectedAt = null) =>
    notes
      .map((row) => {
        const info = row['笔记基础信息'] || ''
        const v = (en, cn) => (row[en] !== undefined ? row[en] : row[cn])
        return {
          postId: row.postId == null || row.postId === '' ? '' : String(row.postId),
          title: row.title != null
            ? String(row.title).replace(/^未通过\s*/, '').trim()
            : info.replace(/\s*发布于.*$/, '').replace(/^未通过\s*/, '').trim(),
          published: row.published ?? ((info.match(/发布于\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2})/) || [])[1] || null),
          rejected: row.rejected ?? /^未通过/.test(info),
          url: row.url || '',
          exposure: toNum(v('exposure', '曝光')),
          views: toNum(v('views', '观看')),
          ctr: toNum(v('ctr', '封面点击率')),
          likes: toNum(v('likes', '点赞')),
          comments: toNum(v('comments', '评论')),
          collects: toNum(v('collects', '收藏')),
          follows: toNum(v('follows', '涨粉')),
          shares: toNum(v('shares', '分享')),
          avgWatch: row.avgWatch ?? row['人均观看时长'] ?? null,
          commentEvidence: row.commentEvidence ?? null,
          metricsCollectedAt: collectedAt,
        }
      })
      .filter((n) => n.title)

  
  const accountBase = {}
  try {
    for (const a of JSON.parse(readFileSync(join(DATA_CONFIG_ROOT, 'config/accounts.json'), 'utf8'))) {
      if (a?.key) accountBase[a.key] = collectBaseKey(a)
    }
  } catch {  }

  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        return JSON.parse(readFileSync(join(dir, f), 'utf8'))
      } catch {
        console.warn(`[gen:data] 跳过无法解析的数据: metrics/raw/${f}`)
        return null
      }
    })
    .filter((raw) => raw && raw.date && raw.platforms)
    .map((raw) => {
      const platforms = {}
      
      for (const [name, p] of Object.entries(raw.platforms)) {
        if (!p) continue
        const metrics = {}
        const metricBase = accountBase[name] || String(name).split('-')[0]
        for (const k of METRIC_KEYS[metricBase] || []) {
          const v = p.metrics?.[k]
          if (v != null && v !== '') metrics[k] = toNum(v)
        }
        platforms[name] = {
          nickname: p.nickname || '',
          followers: p.followers ?? null,
          following: p.following ?? null,
          likesCollects: p.likesCollects ?? null,
          likes: p.likes ?? null,
          period: p.period || null,
          metrics,
          
          publishedList: Array.isArray(p.publishedList)
            ? p.publishedList
                .filter((n) => n && n.title)
                .map((n) => ({ postId: n.postId == null || n.postId === '' ? '' : String(n.postId), title: String(n.title), publishedAt: n.publishedAt || null, url: n.url || '' }))
            : [],
          daily: Array.isArray(p.daily)
            ? p.daily
                .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d?.date)))
                .map((d) => {
                  const o = { date: d.date }
                  for (const k of DAILY_KEYS) o[k] = d[k] ?? null
                  return o
                })
            : [],
          notes: mapNotes(p.notes, raw.collectedAt || null),
        }
      }
      return { date: raw.date, collectedAt: raw.collectedAt || null, publishedListAt: raw.publishedListAt || null, platforms }
    })
    .sort((a, b) => a.date.localeCompare(b.date))
}


const SCRIPT_SECTION = /^脚本$|^脚本[（(]|^全文$|逐字|逐帧/

const SCRIPT_SUB = /^#{3,4}\s*(完整脚本|口播逐字稿|逐字稿|视频转录|逐字转录)/
function cardScript(body) {
  const src = body || ''
  const sec = sections(src)
  const key = Object.keys(sec).find((k) => SCRIPT_SECTION.test(k))
  const text = key
    ? sec[key]
        .split('\n')
        .filter((l) => !/^>/.test(l))
        .join('\n')
        .trim()
    : ''
  if (text) return text
  
  const lines = src.split('\n')
  const start = lines.findIndex((l) => SCRIPT_SUB.test(l))
  if (start < 0) return ''
  const level = (lines[start].match(/^#+/) || [''])[0].length
  const out = []
  for (let i = start + 1; i < lines.length; i++) {
    const h = lines[i].match(/^(#+)\s/)
    if (h && h[1].length <= level) break
    out.push(lines[i])
  }
  return out.join('\n').trim()
}


function parseViral() {
  const dir = join(CONTENT, 'Inbox/爆款采集')
  return walk(dir, (p) => basename(p) !== 'README.md' && !p.includes('归档'))
    .map((p) => {
      const md = readIfThere(p)
      if (md === null) return null
      const { attrs, body } = parseFrontmatter(md)
      const coverImage = typeof attrs.coverImage === 'string' ? attrs.coverImage : ''
      if (!coverImage) return null
      const analysis = attrs.analysis && typeof attrs.analysis === 'object'
        ? Object.fromEntries(ANALYSIS_KEYS.filter((k) => attrs.analysis[k]).map((k) => [k, attrs.analysis[k]]))
        : null
      const analyzedAt = analysis && attrs.analyzedAt ? attrs.analyzedAt : null
      return {
        id: basename(p, '.md'),
        platform: String(attrs.platform || 'xiaohongshu'),
        format: inferFormat(attrs, md),
        
        publishedAt: String(attrs.publishedAt || '') || notePublishedAt(basename(p, '.md')),
        title: String(attrs.title || basename(p, '.md')),
        
        desc: String(attrs.desc || ''),
        
        tags: String(attrs.tags || ''),
        author: String(attrs.author || ''),
        likes: String(attrs.likes || ''),
        collects: String(attrs.collects || ''),
        comments: String(attrs.comments || ''),
        
        heat: heatScore(attrs),
        
        durationSec: Number(attrs.durationSec || 0) || scriptDurationSec(cardScript(body)),
        coverImage,
        url: String(attrs.url || ''),
        
        images: noteImages(attrs.sourceImages, coverImage),
        videoFile: String(attrs.videoFile || ''),
        keyword: String(attrs.keyword || ''),
        capturedAt: String(attrs.capturedAt || ''),
        converted: String(attrs.convertedToTopic || ''),
        convertedTopic: '',
        savedAt: String(attrs.savedAt || ''),
        analysis: analysis && Object.keys(analysis).length ? analysis : null,
        analyzedAt,
        script: cardScript(body),
        researchScore: attrs.researchScore != null && attrs.researchScore !== '' ? Number(attrs.researchScore) : null,
        file: relative(CONTENT, p).replaceAll('\\', '/'),
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt) || a.title.localeCompare(b.title))
}


const PLATFORM_BY_LABEL = { 小红书: 'xiaohongshu', 抖音: 'douyin' }

const numOr = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
function parseBenchmarks() {
  const dir = join(CONTENT, 'Resources/对标账号')
  
  return walk(dir, (p) => basename(p) !== 'README.md' && !p.includes('归档')).map((p) => {
    const md = readIfThere(p)
    if (md === null) return null
    const { attrs, body } = parseFrontmatter(md)
    const sec = sections(body)
    const snapshots = (sec['数据快照'] || '')
      .split('\n')
      .map((l) => l.match(/^-\s*(.+)$/)?.[1]?.trim())
      .filter(Boolean)
    const patterns = (sec['值得偷的模式'] || '')
      .split('\n')
      .map((l) => l.match(/^-\s*(.+)$/)?.[1]?.trim())
      .filter(Boolean)
    
    const platform = PLATFORM_BY_LABEL[String(attrs.platform || '').trim()] || String(attrs.platform || '').trim()
    return {
      
      id: `${platform}:${basename(p, '.md')}`,
      nickname: attrs.nickname || basename(p, '.md'),
      platform,
      url: attrs.url || '',
      position: attrs.position || '',
      
      desc: String(attrs.desc || ''),
      why: attrs.why || '',
      
      avatar: String(attrs.avatar || ''),
      
      score: Number(attrs.score) || 0,
      
      followers: numOr(attrs.followers),
      likesCollects: numOr(attrs.likesCollects),
      works: numOr(attrs.works),
      recentSample: numOr(attrs.recentSample),
      recentTopLikes: numOr(attrs.recentTopLikes),
      recentMedianLikes: numOr(attrs.recentMedianLikes),
      lastPublishDays: numOr(attrs.lastPublishDays),
      ipLocation: String(attrs.ipLocation || '').trim(),
      capturedAt: String(attrs.capturedAt || '').trim(),
      keywords: String(attrs.matchedKeywords || '')
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter(Boolean),
      snapshots,
      patterns,
      
      file: relative(CONTENT, p).replaceAll('\\', '/'),
    }
  })
    .filter(Boolean)
}


function parseKnowledge() {
  const blocks = (text) => {
    const out = []
    const lines = text.split('\n')
    const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
    const isSep = (l) => /^\|[\s:|-]+\|$/.test(l.trim()) && l.includes('-')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.trim() || /^# /.test(line)) continue
      if (line.startsWith('```')) {
        const code = []
        while (i + 1 < lines.length && !lines[i + 1].startsWith('```')) code.push(lines[++i])
        i++
        out.push({ t: 'code', text: code.join('\n') })
      } else if (line.startsWith('### ')) {
        out.push({ t: 'h', text: line.slice(4).trim() })
      } else if (/^(- |\d+\. )/.test(line)) {
        
        const ordered = /^\d+\. /.test(line)
        const items = []
        while (i < lines.length && (/^(- |\d+\. )/.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
          if (/^(- |\d+\. )/.test(lines[i])) items.push(lines[i].replace(/^(- |\d+\. )/, '').trim())
          else if (items.length) items[items.length - 1] += ' ' + lines[i].trim()
          i++
        }
        i--
        out.push({ t: 'ul', items, ordered })
      } else if (line.startsWith('> ')) {
        const q = []
        while (i < lines.length && lines[i].startsWith('> ')) q.push(lines[i++].slice(2).trim())
        i--
        
        out.push({ t: 'quote', text: q.join('\n') })
      } else if (/^-{3,}$/.test(line.trim())) {
        out.push({ t: 'hr' })
      } else if (line.trim().startsWith('|') && isSep(lines[i + 1] || '')) {
        const head = cells(line)
        const rows = []
        i += 2
        while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]))
        i--
        out.push({ t: 'table', head, rows })
      } else {
        const p = [line.trim()]
        while (i + 1 < lines.length && lines[i + 1].trim() && !/^(```|# |- |\d+\. |> |-{3,}\s*$|\|)/.test(lines[i + 1])) p.push(lines[++i].trim())
        out.push({ t: 'p', text: p.join(' ') })
      }
    }
    return out
  }

  return listCreationKnowledgePages()
    .map((page) => {
      const abs = join(USER_WS || ROOT, page.rel)
      const raw = readIfThere(abs)
      if (raw === null) return null
      const md = raw.replace(/<!--[\s\S]*?-->/g, '')
      const title = (md.match(/^# (.+)$/m) || [, page.file.replace(/\.md$/, '')])[1].trim()
      const parts = md.split(/^## (.+)$/m)
      const sections = []
      for (let i = 1; i < parts.length; i += 2) {
        sections.push({ name: parts[i].replace(/[（(].*$/, '').trim(), blocks: blocks(parts[i + 1] || '') })
      }
      
      const mtime = statSync(abs).mtime
      const updated = `${mtime.getFullYear()}-${String(mtime.getMonth() + 1).padStart(2, '0')}-${String(mtime.getDate()).padStart(2, '0')}`
      return { file: page.file, title, ai: page.ai, updated, intro: blocks(parts[0] || ''), sections }
    })
    .filter(Boolean)
}


function parseCapabilities() {
  let reg
  try {
    reg = JSON.parse(readFileSync(join(ROOT, 'config/capabilities.json'), 'utf8'))
  } catch {
    console.warn('[gen:data] config/capabilities.json 缺失或不是合法 JSON，跳过能力面板')
    return null
  }
  const npmScripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts || {}
  const skills = new Set()
  const runs = new Set()
  const stages = (reg.stages || []).map((s) => ({
    stage: s.stage,
    items: (s.items || []).map((it) => {
      const broken = []
      
      const home = it.home || (it.kind === 'skill' ? `.agents/skills/${it.ref}/SKILL.md` : '')
      if (it.kind === 'skill') {
        skills.add(it.ref)
        if (!existsSync(join(ROOT, '.agents/skills', it.ref, 'SKILL.md'))) {
          broken.push(`技能文件在本机找不到：.agents/skills/${it.ref}/SKILL.md`)
        }
      } else if (it.kind === 'script') {
        if (!npmScripts[it.ref]) broken.push(`这条 npm 命令不存在：npm run ${it.ref}`)
      }
      if (home && !existsSync(join(ROOT, home))) broken.push(`实现文件在本机找不到：${home}`)
      if (it.run) {
        runs.add(it.run)
        const task = SYNC_TASKS[it.run]
        if (!task) broken.push(`任务队列不包含该任务名：${it.run}`)
        else if (task.argRequired) broken.push(`这个任务要带参数才能跑，不给「立即运行」：${it.run}`)
      }
      if (it.actor !== 'ai' && it.actor !== 'auto') broken.push('没写这一条归哪个界面（actor 只有 ai / auto）')
      if (!it.desc) broken.push('没有一句话说明它干什么')
      return { ...it, home, status: broken.length ? 'missing' : 'ok', broken }
    }),
  }))
  const skillsDir = join(ROOT, '.agents/skills')
  let scheduleTasks = []
  try {
    scheduleTasks = (JSON.parse(readFileSync(join(ROOT, 'config/auto-run.json'), 'utf8')).jobs || []).map((j) => j?.task).filter(Boolean)
  } catch {
    console.warn('[gen:data] config/auto-run.json 读不动，定时那几项不查有没有进记录')
  }
  
  
  const packSkills = new Set()
  try {
    const packs = JSON.parse(readFileSync(join(ROOT, 'config/card-packs.json'), 'utf8')).packs || []
    for (const p of packs) {
      const m = /^\.agents\/skills\/([^/]+)\/SKILL\.md$/.exec(p.skill || '')
      if (m) packSkills.add(m[1])
    }
  } catch {
    console.warn('[gen:data] config/card-packs.json 读不动，内容类型包的技能文件无法识别，会照旧曝进没登记')
  }
  const unregistered = {
    skill: existsSync(skillsDir)
      ? readdirSync(skillsDir, { withFileTypes: true })
          .filter((e) => e.isDirectory() && !skills.has(e.name) && !packSkills.has(e.name) && existsSync(join(skillsDir, e.name, 'SKILL.md')))
          .map((e) => e.name)
      : [],
    task: [...new Set([...Object.keys(SYNC_TASKS).filter((k) => !SYNC_TASKS[k].argRequired), ...scheduleTasks])].filter(
      (t) => !runs.has(t),
    ),
  }
  return { stages, external: reg.external || [], unregistered }
}


function parseAccounts() {
  try {
    const list = JSON.parse(readFileSync(join(DATA_CONFIG_ROOT, 'config/accounts.json'), 'utf8'))
    const rows = (Array.isArray(list) ? list : []).map((a) => ({
      ...a,
      id: a.id || a.platform,
      group: a.group || 'default',
      publishMode: a.publishMode || 'draft',
      hasScript: !!(a.script && existsSync(join(ROOT, a.script))),
    }))
    return rows.map((a) => {
      const key = a.key || ''
      const profile = egoProfileBinding(key, DATA_CONFIG_ROOT)
      const profileReady = !!profile?.profileId
      
      const pushPath = pushPathOf({ platform: a.platform, hasScript: a.hasScript, root: ROOT })
      return {
        ...a,
        envReady: profileReady,
        envIsolated: true,
        pushPath,
        profileReady,
        profileLabel: egoProfileLabel(key, DATA_CONFIG_ROOT),
      }
    })
  } catch {
    console.warn('[gen:data] config/accounts.json 缺失或不是合法 JSON，跳过账号页签')
    return []
  }
}


function parsePlatformPublishModes() {
  try {
    return Object.fromEntries(platformTemplates(ROOT).map((t) => [t.platform, publishModesOf(t.platform, ROOT)]))
  } catch {
    return {}
  }
}

function parseVideoDraftPlatforms() {
  try {
    return platformTemplates(ROOT).filter((t) => t.videoDraftScript).map((t) => t.platform)
  } catch {
    return []
  }
}

function parseVideoDirectPlatforms() {
  try {
    return platformTemplates(ROOT).filter((t) => t.videoDirectPublish === true).map((t) => t.platform)
  } catch {
    return []
  }
}


function parseAccountGroups() {
  const fallback = [{ id: 'default', name: '默认分组' }]
  let list
  try {
    const j = JSON.parse(readFileSync(join(DATA_CONFIG_ROOT, 'config/account-groups.json'), 'utf8'))
    list = (Array.isArray(j) ? j : Array.isArray(j?.groups) ? j.groups : []).filter((g) => g && g.id && !g.archivedAt).map(({ id, name }) => ({ id, name }))
  } catch {
    return fallback
  }
  if (!list.some((g) => g.id === 'default')) return [...fallback, ...list]
  return list
}


function parseProductProfiles() {
  try {
    const j = JSON.parse(readFileSync(join(DATA_CONFIG_ROOT, 'config/products.json'), 'utf8'))
    return (Array.isArray(j.products) ? j.products : [])
      .map((p) => (typeof p === 'string' ? { name: p } : p))
      .filter((p) => p && p.name).map(({ references, ...product }) => product)
  } catch {
    return []
  }
}
const productProfiles = parseProductProfiles()
const productNames = productProfiles.map((p) => p.name)


const targetTypes = targetUi()


const SLOT_TEXT = {
  title: (p) => (p.title || []).map((t) => (Array.isArray(t) ? t[0] : t)).join('\n'),
  echo: (p) => p.echo || '',
  items: (p) => (p.items || []).map((x) => x.zh).join('\n'),
  cells: (p) =>
    (p.cells || [])
      .map((c) => [c.emoji, c.name].filter(Boolean).join(' ') + (c.meta ? ` · ${c.meta}` : ''))
      .join('\n'),
  names: (p) => p.names || '',
  caption: (p) => p.caption || '',
}
function parsePlaybooks() {
  try {
    const j = JSON.parse(readFileSync(join(ROOT, 'config/playbooks.json'), 'utf8'))
    return (Array.isArray(j.playbooks) ? j.playbooks : []).map((p) => {
      const slug = p?.sample?.slug || ''
      const pageNos = p?.sample?.pages || []
      const urls = slug
        ? pageNos
            .filter((n) => existsSync(join(DATA_CONFIG_ROOT, 'public/cards', slug, `${String(n).padStart(2, '0')}.png`)))
            .map((n) => `cards/${slug}/${String(n).padStart(2, '0')}.png`)
        : []
      let card = null
      try {
        card = JSON.parse(readFileSync(join(CONTENT, 'Projects/配图', `${slug}.json`), 'utf8'))
      } catch {
        card = null
      }
      const texts = pageNos.map((n) => {
        const page = card?.pages?.[n - 1]
        if (!page) return {}
        const out = {}
        for (const [k, pick] of Object.entries(SLOT_TEXT)) {
          const v = pick(page)
          if (v) out[k] = v
        }
        return out
      })
      return { ...p, sample: { slug, urls, product: card?.product || '', texts } }
    })
  } catch {
    return []
  }
}


function parseCardThemes() {
  const strip = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !k.startsWith('_')))
  const read = (rel) => {
    try {
      return JSON.parse(readFileSync(join(ROOT, rel), 'utf8'))
    } catch {
      console.warn(`[gen:data] ${rel} 缺失或不是合法 JSON，主题选择器无法获取数据`)
      return null
    }
  }
  const t = strip(read('config/card-themes.json'))
  const l = strip(read('config/card-layouts.json'))
  const s = strip(read('config/card-styles.json'))
  const pf = strip(read('config/card-platforms.json'))
  return {
    themes: Array.isArray(t?.themes) ? t.themes : [],
    default: t?.default || '',
    fontStack: t?.fontStack || '',
    fonts: Array.isArray(t?.fonts) ? t.fonts : [],
    layouts: Array.isArray(l?.layouts) ? l.layouts : [],
    
    styles: Array.isArray(s?.styles) ? s.styles : [],
    styleDefault: s?.default || '',
    
    platforms: Array.isArray(pf?.platforms) ? pf.platforms : [],
    size: pf?.size || null,
  }
}


async function parseCardTemplates() {
  const strip = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !k.startsWith('_')))
  const read = (rel, quiet = false) => {
    try {
      return JSON.parse(readFileSync(join(ROOT, rel), 'utf8'))
    } catch {
      if (!quiet) console.warn(`[gen:data] ${rel} 缺失或不是合法 JSON，模板选择器无法获取数据`)
      return null
    }
  }
  const j = strip(read('config/card-templates.json'))
  const themes = read('config/card-themes.json', true)
  const demo = read('templates/cards/_demo.json', true)
  const manifest = read('public/cards/_templates/manifest.json', true)
  const items = manifest?.items || {}
  const templatesDir = join(ROOT, 'templates/cards')
  const templates = []
  for (const t of Array.isArray(j?.templates) ? j.templates : []) {
    
    
    if (t.kind === 'reference') {
      const file = String(t.cover || '')
      templates.push({
        theme: '',
        layouts: { cover: '', body: '', closing: '' },
        shape: [],
        ...t,
        thumb: { url: file ? `/${file.replace(/^\//, '')}` : '', status: file && existsSync(join(ROOT, 'public', file)) ? 'ready' : 'missing' },
        coverThumb: '',
      })
      continue
    }
    const png = join(ROOT, 'public/cards/_templates', `${t.key}.png`)
    const hasExamples = ['cover', 'body', 'closing'].every((role) => templateDemo(t, demo, role))
    const coverPng = join(ROOT, 'public/cards/_templates', `${t.key}-cover.png`)
    const closingPng = join(ROOT, 'public/cards/_templates', `${t.key}-closing.png`)
    let status = 'missing'
    try {
      const fp = await templateFingerprint({ template: t, themes, demo, templatesDir })
      const bytes = existsSync(png) ? statSync(png).size : 0
      const coverBytes = existsSync(coverPng) ? statSync(coverPng).size : 0
      const closingBytes = existsSync(closingPng) ? statSync(closingPng).size : 0
      const fresh = items[t.key]?.fingerprint === fp && hasExamples && Math.min(bytes, coverBytes, closingBytes) >= 10_000
      if (fresh) status = 'ready'
      
      else status = bytes > 0 ? 'stale' : 'missing'
    } catch {
      status = 'missing'
    }
    templates.push({
      ...t,
      thumb: { url: `/cards/_templates/${t.key}.png`, status },
      coverThumb: `/cards/_templates/${t.key}-cover.png`,
      closingThumb: `/cards/_templates/${t.key}-closing.png`,
    })
  }
  return { default: j?.default || '', templates }
}



function packPreview(key) {
  let names = []
  try {
    names = readdirSync(join(ROOT, 'public/cards', `pack-${key}`))
  } catch {
    return []
  }
  return previewPicks(names).map((n) => ({ page: Number(n.slice(0, -4)), url: `/cards/pack-${key}/${n}` }))
}

function parseCardPacks() {
  const strip = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !k.startsWith('_')))
  try {
    const j = strip(JSON.parse(readFileSync(join(ROOT, 'config/card-packs.json'), 'utf8')))
    const packs = (Array.isArray(j.packs) ? j.packs : []).map((p) => ({ ...p, preview: packPreview(p.key) }))
    return { version: j.version || 1, packs }
  } catch {
    console.warn('[gen:data] config/card-packs.json 缺失或不是合法 JSON，创作台的内容类型选择器无法获取数据')
    return { version: 0, packs: [] }
  }
}


function parseVideoTemplates() {
  const strip = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !k.startsWith('_')))
  let j = null
  try {
    j = strip(JSON.parse(readFileSync(join(ROOT, 'config/video-templates.json'), 'utf8')))
  } catch {
    console.warn('[gen:data] config/video-templates.json 缺失或不是合法 JSON，素材库视频分区无法获取数据')
    return { default: '', templates: [] }
  }
  const exists = (rel) => {
    if (!rel) return false
    
    const p = join(ROOT, rel.startsWith('/') ? `public${rel}` : rel)
    try {
      return statSync(p).size > 0
    } catch {
      return false
    }
  }
  const templates = (Array.isArray(j?.templates) ? j.templates : []).map((t) => ({
    ...t,
    posterReady: exists(t.poster),
    previewReady: exists(t.preview),
    filmReady: exists(t.film),
    projectReady: exists(`${t.project}/src/Root.tsx`),
  }))
  return { default: j?.default || '', templates }
}


function parseVideoCovers() {
  const strip = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !k.startsWith('_')))
  try {
    const j = strip(JSON.parse(readFileSync(join(ROOT, 'config/video-cover-templates.json'), 'utf8')))
    const covers = (Array.isArray(j?.covers) ? j.covers : []).map((c) => {
      let ready = false
      try {
        ready = !!c.cover && statSync(join(ROOT, 'public', String(c.cover))).size > 0
      } catch {
        ready = false
      }
      return { ...c, ready }
    })
    return {
      covers,
      ratio: j?.ratio || '',
      platforms: Array.isArray(j?.platforms) ? j.platforms : [],
    }
  } catch {
    console.warn('[gen:data] config/video-cover-templates.json 缺失或不是合法 JSON，素材库视频封面分区无法获取数据')
    return { covers: [] }
  }
}


function parseViralConfig() {
  try {
    const j = JSON.parse(readFileSync(join(DATA_CONFIG_ROOT, 'config/viral.json'), 'utf8'))
    return {
      keywords: Array.isArray(j.keywords) ? j.keywords : [],
      platforms: Array.isArray(j.platforms) ? j.platforms : [],
      minLikes: j.minLikes ?? 0,
      minComments: j.minComments ?? 0,
      withinDays: j.withinDays ?? 0,
      dailyLimitPerPlatform: j.dailyLimitPerPlatform ?? 0,
      scrollRounds: j.scrollRounds ?? 0,
    }
  } catch {
    console.warn('[gen:data] config/viral.json 缺失或不是合法 JSON，采集条件不展示')
    return null
  }
}


function parseGoals() {
  try {
    const j = JSON.parse(readFileSync(join(DATA_CONFIG_ROOT, 'config/goals.json'), 'utf8'))
    return Array.isArray(j.goals) ? j.goals : []
  } catch {
    console.warn('[gen:data] config/goals.json 缺失或不是合法 JSON，跳过今日目标')
    return []
  }
}


function parseRevenue() {
  try {
    const j = JSON.parse(readFileSync(join(METRICS_ROOT, 'revenue.json'), 'utf8'))
    return j.months && typeof j.months === 'object' ? j.months : {}
  } catch {
    return {}
  }
}


function parseLoginState() {
  try {
    const j = JSON.parse(readFileSync(join(METRICS_ROOT, 'login-state.json'), 'utf8'))
    return j.platforms && typeof j.platforms === 'object' ? j : null
  } catch {
    return null
  }
}


function parseTopics() {
  const dir = join(CONTENT, 'Projects/作品')
  return walk(dir, (p) => basename(p) !== 'README.md' && !p.includes('归档')).map((p) => {
    const md = readIfThere(p)
    if (md === null) return null
    const h1 = md.match(/^#\s+(.+)$/m)
    const kv = kvList(md.replace(/^#.*$/m, ''))
    
    
    
    
    const sourceFile = (String(kv['来源文件'] || '').match(/[^\s（(]+\.md/) || [''])[0]
    let analysis = null
    let analyzedAt = null
    let sourceTitle = ''
    let sourceUrl = ''
    let likes = ''
    let collects = ''
    let comments = ''
    let format = ''
    
    
    let script = ''
    
    const srcMd = sourceFile ? readIfThere(join(DATA_CONFIG_ROOT, sourceFile)) : null
    if (srcMd !== null) {
      const { attrs, body } = parseFrontmatter(srcMd)
      script = cardScript(body)
      if (attrs.analysis && typeof attrs.analysis === 'object') {
        const got = Object.fromEntries(ANALYSIS_KEYS.filter((k) => attrs.analysis[k]).map((k) => [k, attrs.analysis[k]]))
        analysis = Object.keys(got).length ? got : null
      }
      analyzedAt = analysis && attrs.analyzedAt ? String(attrs.analyzedAt) : null
      sourceTitle = typeof attrs.title === 'string' ? attrs.title : ''
      sourceUrl = String(attrs.url || '')
      const noteData = attrs.noteData && typeof attrs.noteData === 'object' ? attrs.noteData : {}
      likes = String(noteData.likes || attrs.likes || '')
      collects = String(noteData.collects || attrs.collects || '')
      comments = String(noteData.comments || attrs.comments || '')
      format = inferFormat(attrs, srcMd)
    }
    return {
      id: basename(p, '.md'),
      draftText: stripCreationSnapshot(sections(md)['备忘录正文'] || '').trim(),
      creation: readCreationSnapshot(md),
      touchedAt: articleMtime(p),
      title: h1 ? h1[1].trim() : basename(p, '.md'),
      status: kv['状态'] || '创作中',
      source: kv['来源信号'] || kv['来源'] || '',
      judge: kv['判据自评'] || kv['选题自检'] || '',
      basis: kv['依据经验'] || kv['参考经验'] || '',
      sourceFile,
      sourceTitle,
      sourceUrl,
      analysis,
      analyzedAt,
      script,
      likes,
      collects,
      comments,
      format,
      
      
      form:
        (kv['产出形态'] || kv['内容形式']) === '视频'
          ? 'video'
          : (kv['产出形态'] || kv['内容形式']) === '图文'
            ? 'image'
            : format === 'video'
              ? 'video'
              : format === 'image'
                ? 'image'
                : '',
      
      platforms: splitAccountList(kv['立项平台'] || kv['发布账号']),
      
      product: normalizeProduct(kv['归属品牌'] || kv['品牌']),
      template: kv['图文模板'] || '',
      goal: kv['内容目标'] || '',
      fidelity: kv['复刻程度'] || '',
      file: relative(CONTENT, p).replaceAll('\\', '/'),
    }
  }).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title))
}

const snapshots = parseSnapshots()
const accounts = parseAccounts()
const accountGroups = parseAccountGroups()
const goals = parseGoals()
const revenue = parseRevenue()


const articles = walk(join(CONTENT, 'Projects/发布排期'), (p) => {
  const rel = relative(CONTENT, p).replaceAll('\\', '/')
  if (basename(p) === 'README.md') return false
  if (rel.includes('/已发布/')) return /\/已发布\/\d{4}-\d{2}\/稿件\/[^/]+\.md$/.test(rel)
  return true
})
  .map(parseArticle)
  .filter(Boolean)
  .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))
for (const a of articles) {
  if (!accounts.some((x) => x.id === a.account)) {
    throw new Error(`R4 违规：${a.file} 的账号目录「${a.account}」未在 config/accounts.json 添加`)
  }
}



for (const a of articles) {
  a.landing = landingFor(a.campaign || a.id)
  if (a.explicitWeapp) {
    a.weapp = a.explicitWeapp === '无' ? '' : a.explicitWeapp
  } else {
    a.weapp = a.account === '公众号'
      ? (() => { try { return pickWeappForMp({ product: a.product, seed: a.file, root: DATA_CONFIG_ROOT }) } catch { return '' } })()
      : weappForProduct(a.product, { root: DATA_CONFIG_ROOT })
  }
  delete a.explicitWeapp
}


const normTitle = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')


function titleAliases(a) {
  const out = []
  const push = (s) => {
    const nt = normTitle(s)
    
    if (nt.length >= 6 && !out.includes(nt)) out.push(nt)
  }
  push(a.title)
  const first = String(a.copy || '').split('\n').find((l) => l.trim())
  if (first) push(first)
  return out
}


function publicationLinkKey(value) {
  if (!value) return ''
  let link
  try { link = new URL(value) } catch { return value }
  const path = link.pathname.replace(/\/$/, '')
  switch (link.hostname) {
    case 'mp.weixin.qq.com':
      if (path.startsWith('/s/')) return `${link.hostname}${path}`
      if (path === '/s') {
        const ids = ['__biz', 'mid', 'idx', 'sn'].map((name) => link.searchParams.get(name))
        if (ids.every(Boolean)) return `${link.hostname}${path}|${ids.join('|')}`
      }
      break
    case 'www.xiaohongshu.com':
      if (/^\/(?:explore|discovery\/item)\//.test(path)) return `${link.hostname}/${path.split('/').at(-1)}`
      break
    case 'www.douyin.com':
      if (/^\/(?:video|note)\//.test(path)) return `${link.hostname}/${path.split('/').at(-1)}`
      break
    case 'www.kuaishou.com':
      if (path.startsWith('/short-video/')) return `${link.hostname}${path}`
      break
  }
  link.hash = ''
  return link.href
}


function publishedPosts(acct) {
  const byId = new Map()
  const byEvidence = new Map()
  const byDateTitle = new Map()
  const posts = []
  const add = (e) => {
    const nt = normTitle(e.title)
    if (!nt) return
    const dateTitle = `${nt}|${e.publishedAt || ''}`
    const dated = e.publishedAt && byDateTitle.get(dateTitle)
    const evidence = publicationLinkKey(e.url) || dateTitle
    const known = byEvidence.get(evidence) || (dated && (!e.url || !dated.url) ? dated : null)
    let post = e.postId ? byId.get(String(e.postId)) : known
    if (!post && known && !known.postId) post = known
    if (!post) {
      post = { postId: '', nts: [], title: e.title, publishedAt: null, url: '' }
      posts.push(post)
    }
    if (e.postId) { post.postId = String(e.postId); byId.set(post.postId, post) }
    if (!post.nts.includes(nt)) post.nts.push(nt)
    if (!post.publishedAt && e.publishedAt) post.publishedAt = e.publishedAt
    if (!post.url && e.url) post.url = e.url
    if (!byEvidence.has(evidence)) byEvidence.set(evidence, post)
    if (e.publishedAt && !byDateTitle.has(dateTitle)) byDateTitle.set(dateTitle, post)
  }
  for (const snap of snapshots) {
    const p = snap.platforms[acct.key]
    if (!p) continue
    for (const n of p.notes || []) add({ postId: n.postId, title: n.title, publishedAt: n.published, url: n.url })
    for (const n of p.publishedList || []) add({ postId: n.postId, title: n.title, publishedAt: n.publishedAt, url: n.url })
  }
  return posts
}


function uniqueMatch(items, { knownId = '', url = '', aliases = [], allowPrefix = true }) {
  if (knownId) return items.find((n) => String(n.postId || '') === String(knownId)) || null
  if (url) {
    const key = publicationLinkKey(url)
    return items.find((n) => n.url && publicationLinkKey(n.url) === key) || null
  }
  if (!aliases.length) return null
  const ntsOf = (n) => n.nts || [normTitle(n.title)]
  const identity = (n) => n.postId || n.url || `${ntsOf(n)[0]}|${n.publishedAt || n.published || ''}`
  const unique = (cands) => (new Set(cands.map(identity)).size === 1 ? cands[0] : null)
  const exact = items.filter((n) => ntsOf(n).some((t) => aliases.includes(t)))
  if (exact.length) return unique(exact)
  if (!allowPrefix) return null
  const prefix = items.filter((n) => ntsOf(n).some((t) => aliases.some((s) => t.startsWith(s) || s.startsWith(t))))
  return prefix.length ? unique(prefix) : null
}

function detectPublished() {
  const postsByAccount = new Map()
  for (const acct of accounts) postsByAccount.set(acct.id, publishedPosts(acct))
  const today = localDay()
  for (const a of articles) {
    const posts = postsByAccount.get(a.account)
    if (!posts?.length) continue
    const knownId = a.detected?.[a.account]?.postId || ''
    const url = a.publishLinks?.[a.account] || ''
    const platform = accounts.find((account) => account.id === a.account)?.platform
    const savedAt = a.draftPushed?.[a.account] || a.draftPushed?.[platform]
    const recent = !knownId && !url && savedAt && a.status !== 'published'
      ? posts.filter((post) => post.publishedAt && post.publishedAt.slice(0, 16) >= savedAt.slice(0, 16))
      : posts
    const hit = uniqueMatch(recent, {
      knownId, url,
      aliases: titleAliases(a),
      allowPrefix: !savedAt,
    })
    if (!hit) continue
    const pubDay = String(hit.publishedAt || '').slice(0, 10)
    if (!knownId && !url && a.date && (pubDay ? pubDay < shiftDay(a.date, -7) : a.date > today)) continue
    a.detected[a.account] = { postId: hit.postId || '', publishedAt: hit.publishedAt || null, url: hit.url || '' }
    if (a.status !== 'published') a.status = 'published'
  }
}
detectPublished()


function backfillMetrics() {
  const notesByAccount = new Map()
  for (const acct of accounts) {
    let merged = []
    for (const snap of snapshots) merged = mergeNoteRows(merged, snap.platforms[acct.key]?.notes || [])
    notesByAccount.set(acct.id, merged)
  }
  const numKeys = ['views', 'likes', 'collects', 'comments', 'shares', 'follows']
  for (const a of articles) {
    if (a.status !== 'published') continue
    const note = uniqueMatch(notesByAccount.get(a.account) || [], {
      knownId: a.detected?.[a.account]?.postId || '',
      url: a.publishLinks?.[a.account] || '',
      aliases: titleAliases(a),
    })
    
    
    if (note) {
      for (const k of numKeys) if (a.metrics[k] == null && note[k] != null) a.metrics[k] = note[k]
      if (!a.metrics.completeRate && note.avgWatch) a.metrics.completeRate = note.avgWatch
      if (note.metricsCollectedAt) a.metricsCollectedAt = note.metricsCollectedAt
      const ev = mergeCommentEvidence(a.commentEvidence, note.commentEvidence)
      if (ev) a.commentEvidence = ev
      const got = numKeys.some((k) => a.metrics[k] != null) || !!a.metrics.completeRate
      a.metricsFilled = got
      a.dataState = got ? 'filled' : 'platform_gap'
    } else {
      a.metricsFilled = numKeys.some((k) => a.metrics[k] != null) || !!a.metrics.completeRate
      a.dataState = a.metricsFilled ? 'filled' : 'not_collected'
    }
    
    a.commentsText = commentsLine(a.metrics, a.commentEvidence || null)
  }
}
backfillMetrics()

const quotes = parseQuotes()
const readings = parseReadings()
const viral = parseViral()
const benchmarks = parseBenchmarks()
const capabilities = parseCapabilities()
const knowledge = USER_WS ? [] : parseKnowledge()
const topics = parseTopics()





{
  const bySource = new Map(topics.filter((t) => t.sourceFile).map((t) => [t.sourceFile, t.id]))
  for (const c of [...readings, ...viral]) {
    c.convertedTopic = bySource.get(`content/${c.file}`) || ''
    if (!c.convertedTopic) c.converted = ''
  }
  
  
  propagateUsedTopics([...readings, ...viral])
  
  
  for (const c of [...readings, ...viral]) c.saved = !!c.savedAt || !!c.convertedTopic
}


const lessons = lessonIndex(articles)
const reviewDueList = reviewTopics(articles).map(({ title, date, days, files, primary }) => ({
  title,
  date,
  days,
  files,
  primary: primary.file,
}))
const ledgerAbs = join(METRICS_ROOT, basename(LEDGER_REL))
mkdirSync(dirname(ledgerAbs), { recursive: true })

const ledgerText = renderLedger(lessons)
if (!existsSync(ledgerAbs) || readFileSync(ledgerAbs, 'utf8') !== ledgerText) writeFileSync(ledgerAbs, ledgerText)


await Promise.all(articles.map(async (a) => {
  if (a.potentialVersion === RUBRIC_VERSION && a.potentialFingerprint
    && a.potentialFingerprint !== await contentHashOf(a)) {
    a.potentialScore = null
    a.potentialDetails = ''
  }
  delete a.potentialVersion
  delete a.potentialFingerprint
}))
const cardTable = {}
for (const a of articles) {
  const c = a.card
  if (!c) continue
  const slug = c.slug || c.jsonRel
  if (!slug) continue
  const held = cardTable[slug]
  if (held && JSON.stringify(held) !== JSON.stringify(c)) continue
  cardTable[slug] = c
  a.cardSlug = slug
  delete a.card
}


const scoreFile = join(METRICS_ROOT, 'work-scores.json')
const workScores = existsSync(scoreFile) ? JSON.parse(readFileSync(scoreFile, 'utf8')) : null

const data = {
  generatedAt: new Date().toISOString(),  
  
  target: {
    type: activeTarget.type,
    brandName: activeTarget.brandName,
    productPerspective: activeTarget.productPerspective,
    signature: activeTarget.signature,
    brandTag: activeTarget.brandTag,
    
    positioning: (() => {
      const rel = creationKnowledgeRel('positioning')
      const p = rel ? join(DATA_CONFIG_ROOT, rel) : ''
      return p && existsSync(p) ? readFileSync(p, 'utf8') : ''
    })(),
    
    landing: landingFor(''),
  },
  
  site: {
    contentRoot: ROOT,
    contentDir: CONTENT,
    fileCount: {
      articles: articles.length,
      topics: topics.length,
      readings: readings.length,
      viral: viral.length,
      quotes: quotes.length,
      snapshots: snapshots.length,
      benchmarks: benchmarks.length,
      knowledge: knowledge.length,
    },
    llm: {
      baseUrl: LLM_BASE_URL,
      model: LLM_MODEL,
      keyPath: LLM_KEY_PATH,
      keyConfigured: keyConfigured(),
    },
  },
  articles,
  
  workScores,
  
  cards: cardTable,
  topics,
  
  lessons,
  
  reviewDue: reviewDueList,
  quotes,
  readings,
  viral,
  snapshots,
  
  goals,
  
  revenue,
  benchmarks,
  
  capabilities,
  
  knowledge,
  
  accounts,
  
  accountGroups,
  
  platformPublishModes: parsePlatformPublishModes(),
  videoDraftPlatforms: parseVideoDraftPlatforms(),
  videoDirectPlatforms: parseVideoDirectPlatforms(),
  
  products: productNames,
  
  productProfiles,
  
  brandColorSlots: BRAND_COLOR_SLOTS,
  
  targetTypes,
  
  playbooks: parsePlaybooks(),
  
  cardThemes: parseCardThemes(),
  
  cardTemplates: await parseCardTemplates(),
  
  cardPacks: parseCardPacks(),
  
  videoTemplates: parseVideoTemplates(),
  
  videoGenres: VIDEO_GENRES.map(({ code, label, hint }) => ({ code, label, hint })),
  
  videoCoverTemplates: parseVideoCovers(),
  
  viralConfig: parseViralConfig(),
  
  loginState: parseLoginState(),
  
  
  collectRuns: readRuns(USER_WS || ROOT).slice(-40).map(humanizeRun),
  
  
  downloads: downloadItems(ROOT),
}

mkdirSync(join(ROOT, 'src/data'), { recursive: true })



const tmpOut = `${OUT}.${process.pid}.tmp`

writeFileSync(tmpOut, JSON.stringify(data))
renameSync(tmpOut, OUT)
console.log(
  `[gen:data] ${articles.length} 篇排期文章 · ${topics.length} 条作品 · ${data.quotes.length} 条金句 · ${data.readings.length} 篇灵感库 · ${data.viral.length} 条爆款采集 · ${snapshots.length} 个平台数据 · ${data.benchmarks.length} 个对标账号 · ${knowledge.length} 篇知识 · ${lessons.length} 条复盘结论（待复盘 ${reviewDueList.length} 题）→ src/data/generated.json`,
)
