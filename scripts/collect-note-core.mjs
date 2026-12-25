
import { writeFileSync, mkdirSync, readFileSync, existsSync, unlinkSync, renameSync, realpathSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, basename, resolve, sep, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { activeTarget } from '../config/active-target.mjs'
import { pickWeappForMp, targetForDraft } from './target-registry.mjs'
import { normalizeProduct } from './products-core.mjs'
import { swapSection } from './refine-core.mjs'
import { localDay } from './day-core.mjs'
import { activeWorkspace } from './user-workspace.mjs'
import { platformTemplates } from './accounts-core.mjs'
import { loadCreationKnowledge } from './knowledge-paths.mjs'
import { storePublishParams } from './publish/draft-params.mjs'
import { randomUUID } from 'node:crypto'
export { publishParamPath } from './publish/draft-params.mjs'


export const MEDIA_HUB_ROOT =
  process.env.MEDIA_HUB_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..')


export function contentDataRoot() {
  const ws = activeWorkspace()
  if (ws?.isolated && ws.workspaceRoot) return ws.workspaceRoot
  if (process.env.MEDIA_HUB_USER_WORKSPACE) return process.env.MEDIA_HUB_USER_WORKSPACE
  return MEDIA_HUB_ROOT
}

const DEFAULT_SYSTEM_DIRS = ['/opt/homebrew/bin', '/usr/local/bin']


export function vendorBinDir({ root = MEDIA_HUB_ROOT, arch = process.arch, resourcesPath = process.resourcesPath } = {}) {
  const base = resourcesPath ? join(resourcesPath, 'bin') : join(root, 'bin')
  return join(base, `darwin-${arch}`)
}


export function toolBin(name, { root = MEDIA_HUB_ROOT, arch = process.arch, systemDirs = DEFAULT_SYSTEM_DIRS } = {}) {
  const inPackage = join(vendorBinDir({ root, arch }), name)
  if (existsSync(inPackage)) return inPackage
  for (const dir of systemDirs) {
    const p = join(dir, name)
    if (existsSync(p)) return p
  }
  return name
}


export async function hasAudioStream(file) {
  try {
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const { stdout } = await promisify(execFile)(
      toolBin('ffprobe'),
      ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file],
    )
    return stdout.trim().length > 0
  } catch {
    return false
  }
}


export function notePublishedAt(noteId) {
  const hex = String(noteId || '').slice(0, 8)
  if (!/^[0-9a-f]{8}$/.test(hex)) return ''
  const ts = parseInt(hex, 16)
  
  const now = Math.floor(Date.now() / 1000)
  if (ts < 946684800 || ts > now + 86400) return ''
  const d = new Date(ts * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}


export function douyinPublishedAt(awemeId) {
  const s = String(awemeId || '')
  if (!/^\d{15,20}$/.test(s)) return ''
  const ts = Number(BigInt(s) >> 32n)
  const now = Math.floor(Date.now() / 1000)
  if (ts < 946684800 || ts > now + 86400) return ''
  const d = new Date(ts * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}


export function safeNoteName(title) {
  return (title || '未命名笔记')
    .replace(/[/\\:*?"<>|\n\r\t]/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/gu, '')
    .trim()
    .slice(0, 40)
}


const normTitle = (s) => String(s || '').replace(/[^\p{L}\p{N}]/gu, '')


export function sanitizeTitle(data) {
  const t = String(data.title || '').trim()
  const author = String(data.author || '').trim()
  const own = [activeTarget.signature, activeTarget.brandName, ...(activeTarget.accountNames || [])]
    .map(normTitle)
    .filter(Boolean)
  const bad =
    !t ||
    (!!author && normTitle(t) === normTitle(author)) ||
    /(的)?(抖音|小红书|快手|视频号|微博)$/.test(t) ||
    own.includes(normTitle(t))
  if (!bad) return t
  const head = String(data.desc || '')
    .replace(/#[^\s#]+/g, '')
    .trim()
  return (head.match(/^[^。！？!?]{2,}?[。！？!?]/) || [head.slice(0, 30)])[0].trim() || t
}


export async function downloadImage(imageUrl, noteId, root = MEDIA_HUB_ROOT) {
  if (!imageUrl) return ''
  try {
    const res = await fetch(imageUrl)
    if (!res.ok) return ''
    const buf = Buffer.from(await res.arrayBuffer())
    mkdirSync(join(root, 'public/inspiration'), { recursive: true })
    const file = join(root, 'public/inspiration', `${noteId}.jpg`)
    writeFileSync(file, buf)
    return `/inspiration/${noteId}.jpg`
  } catch {
    return ''
  }
}


export async function downloadSourceImages(imageUrls, noteId, root = MEDIA_HUB_ROOT) {
  const urls = (imageUrls || []).filter(Boolean)
  if (!urls.length) return { dir: '', count: 0 }
  mkdirSync(join(root, 'public/inspiration', noteId), { recursive: true })
  let count = 0
  for (let i = 0; i < urls.length; i++) {
    try {
      const res = await fetch(urls[i])
      if (!res.ok) continue
      const type = res.headers.get('content-type') || ''
      const ext = type.includes('jpeg') || type.includes('jpg') ? 'jpg' : type.includes('png') ? 'png' : 'webp'
      const file = `page-${String(i + 1).padStart(2, '0')}.${ext}`
      writeFileSync(join(root, 'public/inspiration', noteId, file), Buffer.from(await res.arrayBuffer()))
      count++
    } catch {  }
  }
  return { dir: count ? noteId : '', count }
}


export async function downloadSourceVideo(videoSrc, noteId, referer = '', root = MEDIA_HUB_ROOT, expectDur = 0) {
  if (!videoSrc) return ''
  const rel = `inspiration/${noteId}/source.mp4`
  if (existsSync(join(root, 'public', rel))) return rel
  try {
    const res = await fetch(videoSrc, {
      headers: { 'User-Agent': 'Mozilla/5.0', Referer: referer },
      redirect: 'follow',
      signal: AbortSignal.timeout(60_000),
    })
    if (!res.ok) return ''
    const buf = Buffer.from(await res.arrayBuffer())
    
    if (buf.length < 100_000) return ''
    
    
    if (expectDur) {
      const got = await probeDuration(join(root, 'public', rel), buf)
      if (got && Math.abs(got - expectDur) > 2) return ''
    }
    mkdirSync(join(root, 'public/inspiration', noteId), { recursive: true })
    writeFileSync(join(root, 'public', rel), buf)
    return rel
  } catch {
    return ''
  }
}


async function probeDuration(target, buf) {
  const tmp = `${target}.probe-${Date.now()}.mp4`
  try {
    mkdirSync(dirname(tmp), { recursive: true })
    writeFileSync(tmp, buf)
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const { stdout } = await promisify(execFile)(
      toolBin('ffprobe'),
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', tmp],
    )
    return Number(stdout.trim()) || 0
  } catch {
    return 0
  } finally {
    try { unlinkSync(tmp) } catch {}
  }
}


export function writeNoteMd(data, url, imagePath, root = contentDataRoot()) {
  const today = localDay()
  const safeName = safeNoteName(data.title)
  const file = join(root, 'content/Inbox/采集笔记', `${safeName}.md`)
  const platform = data.platform || '小红书'

  
  let keepAnalysis = ''
  let keepConverted = ''
  let keepVideoFile = ''
  try {
    const old = readFileSync(file, 'utf8')
    const m = old.match(/\n(analysis:\n(?:  .*\n)+analyzedAt: [^\n]+\n)/)
    if (m) keepAnalysis = m[1]
    const c = old.match(/^convertedToTopic: .*$\n/m)
    if (c) keepConverted = c[0]
    const vf = old.match(/^videoFile: .*$\n/m)
    if (vf) keepVideoFile = vf[0]
  } catch {}

  const videoFile = data.videoFile || keepVideoFile.replace(/^videoFile:\s*/, '').trim()
  const videoFileLine = videoFile ? `videoFile: ${videoFile}\n` : ''

  const md = `---
source: ${data.source || `${platform} @${data.author || '未知'}`}
url: ${url}
collected: ${today}
platform: ${platform}
${data.videoSrc ? `videoSrc: ${data.videoSrc}\n` : ''}${data.format === 'video' ? 'format: video\n' : ''}noteData:
  likes: ${data.likes || ''}
  collects: ${data.collects || ''}
  comments: ${data.comments || ''}
  postedAt: ${data.postedAt || ''}
tags: ${Array.isArray(data.tags) ? data.tags.join(' ') : data.tags || ''}
coverImage: ${imagePath}
sourceImages: ${data.sourceImages?.dir || ''}
${videoFileLine}${keepConverted}${keepAnalysis}---

# ${data.title || safeName}

> ${data.author || ''} · ${data.postedAt || ''} · 赞 ${data.likes || '-'} / 藏 ${data.collects || '-'} / 评 ${data.comments || '-'}
> 原文：${url}
${data.sourceImages?.count ? `> 原图：\`public/inspiration/${data.sourceImages.dir}/\`（${data.sourceImages.count} 页，按滑动顺序）——复刻前先翻原版排版，别凭印象排版；详情页逐页可看\n` : ''}${videoFile ? `> 原视频：\`public/${videoFile}\`——详情页就地播，复刻时对着原版看节奏\n` : ''}

${data.desc}`

  writeFileSync(file, md)
  return { file, rel: `content/Inbox/采集笔记/${safeName}.md`, videoFile, keptAnalysis: !!keepAnalysis, converted: keepConverted.match(/:\s*(.+)$/)?.[1]?.trim() || '' }
}


export function saveDataImage(dataUrl, noteId, root = MEDIA_HUB_ROOT) {
  const m = String(dataUrl || '').match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)/)
  if (!m) return ''
  try {
    mkdirSync(join(root, 'public/inspiration'), { recursive: true })
    const file = join(root, 'public/inspiration', `${noteId}.jpg`)
    writeFileSync(file, Buffer.from(m[2], 'base64'))
    return `/inspiration/${noteId}.jpg`
  } catch {
    return ''
  }
}


export async function handleCollect(payload) {
  let { url, imageData, ...data } = payload || {}
  if (!url || (!data.title && !data.desc)) {
    throw new Error('payload 需要至少包含 url + (title|desc)')
  }
  data.title = sanitizeTitle(data)
  
  
  let dy = url.match(/douyin\.com\/(video|note)\/(\d{15,20})/)
  if (!dy && /douyin\.com/.test(url)) {
    const mid = url.match(/[?&]modal_id=(\d{15,20})/)
    if (mid) dy = [mid[0], data.format === 'image' ? 'note' : 'video', mid[1]]
  }
  if (dy) {
    url = `https://www.douyin.com/${dy[1]}/${dy[2]}`
    data.platform = '抖音'
    if (!data.postedAt) data.postedAt = douyinPublishedAt(dy[2])
  }
  const noteId = dy ? dy[2] : (url.match(/\/explore\/([0-9a-f]+)/) || [])[1] || `note-${Date.now()}`
  
  const imageUrls = data.format === 'video' ? [] : data.images?.length ? data.images : data.image ? [data.image] : []
  data.sourceImages = await downloadSourceImages(imageUrls, noteId)
  const imagePath = saveDataImage(imageData, noteId) || await downloadImage(data.image || imageUrls[0], noteId)
  if (!imagePath) throw new Error('采集失败：未获取到任何图片——无封面的笔记不进入灵感库')
  
  data.videoFile = data.format === 'video' && data.videoSrc
    ? await downloadSourceVideo(data.videoSrc, noteId, url, MEDIA_HUB_ROOT, Number(data.videoDuration) || 0)
    : ''
  const { rel, keptAnalysis, videoFile } = writeNoteMd(data, url, imagePath)
  return { ok: true, file: rel, image: imagePath, sourceImages: data.sourceImages, videoFile, keptAnalysis, converted: topicOfSourceCard(rel) }
}





export const LLM_BASE_URL =
  process.env.LLM_BASE_URL || 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'
export const LLM_MODEL = process.env.LLM_MODEL || 'qwen3.7-plus'
export const LLM_KEY_PATH = '~/.config/media-hub/dashscope.key'

const LLM_KEY_FILE = join(process.env.HOME || '', '.config/media-hub/dashscope.key')

function readApiKey() {
  if (process.env.DASHSCOPE_API_KEY) return process.env.DASHSCOPE_API_KEY
  try {
    return readFileSync(LLM_KEY_FILE, 'utf8').trim()
  } catch {
    return ''
  }
}
export { readApiKey }


export const SHORT_COPY_SECTION = {
  抖音: '抖音文案',
  快手: '快手文案',
  公众号: '贴图描述',
  视频号: '视频号文案',
}


export function stripAssetDeclarations(text = '') {
  return text.replace(/^[ \t]*(?:配图数据[：:][ \t]*[^\r\n]+\.json|视频素材[：:][ \t]*[^\r\n]+\.mp4)[ \t]*(?:\r?\n|$)/gim, '').trim()
}


export function publishTextFor(platform, bodyText, shortText) {
  const body = stripAssetDeclarations(bodyText || '')
  if (!SHORT_COPY_SECTION[platform]) return body
  return stripAssetDeclarations(shortText || '')
    || body.split('\n').map((s) => s.trim()).find(Boolean) || ''
}


export function publishMusic(root = MEDIA_HUB_ROOT) {
  const userPath = join(root, 'config/publish-music.json')
  const p = existsSync(userPath) ? userPath : join(MEDIA_HUB_ROOT, 'config/publish-music.json')
  if (!existsSync(p)) return null
  let cfg
  try {
    cfg = JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
  if (!cfg.enabled || !cfg.query || !cfg.title) return null
  return { query: cfg.query, title: cfg.title, author: cfg.author || '' }
}


export const PUBLISH_TITLE_LIMIT = { 小红书: 20, 抖音: 20, 公众号: 20, 视频号: 22 }


export const PUBLISH_TAGS_PUSHED = { 小红书: true, 抖音: true, 快手: true, 视频号: true, 公众号: false }


export const PUBLISH_TAG_LIMIT = { 快手: 4 }


export const PUBLISH_MUSIC = { 抖音: true, 快手: true, 视频号: true, 公众号: false, 小红书: false }


export function buildPublishPayload(rel, root = contentDataRoot(), account = '小红书') {
  return buildAccountPublishPayload(rel, root, account)
}

function buildAccountPublishPayload(rel, root, account, videoDraft = false) {
  guardNotArchive(rel)
  const acct = accountFromRel(rel)
  if (!videoDraft && acct && account && acct !== account) throw new Error(`账号不匹配：稿在 ${acct}/ 目录，不能推给「${account}」`)
  const registry = listAccounts(root)
  const entry = videoDraft ? videoDraftTarget(rel, account, registry) : registry.find((a) => a.id === account)
  const platform = entry?.platform ?? account
  const file = join(root, rel)
  let md
  try {
    md = readFileSync(file, 'utf8')
  } catch {
    throw new Error('文件不存在')
  }

  const section = (name) => {
    const m = md.match(new RegExp('## ' + name + '\\n([\\s\\S]*?)(?=\\n## |\\n---|$)'))
    return (m ? m[1] : '').trim()
  }
  const title = (md.match(/^# (.+)$/m) || [])[1] || ''
  
  const bodyText = section('备忘录正文') || section('正文')
  const shortSection = SHORT_COPY_SECTION[platform]
  
  if (!bodyText && !shortSection) throw new Error('正文（备忘录正文/正文段）为空——先完成创作再发布')
  const allTags = (section('话题标签') || section('话题')).split(/\s+/).filter((s) => s.startsWith('#'))
  const cover = (md.match(/^coverImage:\s*(\S+)$/m) || [])[1]
  let coverAbs = cover ? join(root, 'public', cover) : ''
  let imagesAbs = []
  if (coverAbs) {
    imagesAbs = [coverAbs]
  } else {
    
    const side = readCardSidecar(rel, root)
    imagesAbs = side?.images || []
    coverAbs = imagesAbs[0] || ''
    
    if (platform === '公众号' && side?.cover1x1 && existsSync(side.cover1x1)) {
      coverAbs = side.cover1x1
    }
  }

  const shortText = shortSection ? stripAssetDeclarations(section(shortSection).replace(/<!--[\s\S]*?-->/g, '')) : ''
  const warnings = []
  
  const tagLimit = PUBLISH_TAG_LIMIT[platform] || 0
  const tags = tagLimit ? allTags.slice(0, tagLimit) : allTags
  if (tagLimit && allTags.length > tagLimit) {
    warnings.push(`${platform}话题上限 ${tagLimit} 个，只带前 ${tagLimit} 个（多出的 ${allTags.length - tagLimit} 个不进草稿）`)
  }
  if (shortSection && !shortText) {
    warnings.push(`缺「## ${shortSection}」段，取正文首行当钩子`)
  }
  
  let text = publishTextFor(platform, bodyText, shortText).replace(/\*\*(.+?)\*\*/g, '$1')
  if (!text) throw new Error(`要发出去的文字为空——${shortSection ? `补「## ${shortSection}」段` : '先完成创作'}`)
  
  if (platform === '小红书') {
    const n = [...text].length
    if (n > 1000) throw new Error(`小红书正文 ${n} 字 > 1000 字上限——回创作台精简「## 正文」，发布环节不截断`)
  }

  
  
  
  const { product: draftProduct } = targetForDraft(md, { root })
  const explicitWeapp = section('小程序链接').trim()
  const weapp = platform === '公众号'
    ? (explicitWeapp ? (explicitWeapp === '无' ? '' : explicitWeapp) : pickWeappForMp({ product: draftProduct, seed: rel, root }))
    : ''
  
  const music = PUBLISH_MUSIC[platform] ? publishMusic(root) : null

  
  
  let lines = text.split(/\n/).map((s) => s.trim())
  if (PUBLISH_TITLE_LIMIT[platform] && title) {
    const norm = (s) => s.replace(/\s+/g, '')
    const t = norm(title)
    while (lines[0] === '') lines.shift()
    if (lines[0] && norm(lines[0]) === t) lines.shift()
  }

  const payload = {
    title,
    lines,
    tags,
    coverAbs,
    imagesAbs,
    rel,
    account,
    platform,
    accountKey: entry?.key || '',
    platformUid: entry?.platformUid || '',
    backend: entry?.backend || '',
    profileName: entry?.nickname ? `${platform}·${entry.nickname}` : '',
    author: (md.match(/^作者：(.+)$/m) || [])[1]?.trim() || '',
    digest: stripAssetDeclarations(section('摘要')),
    
    product: draftProduct,
    weapp,
    
    ...(music ? { music } : {}),
  }
  return { payload, warnings, tagLimit, tagsAll: allTags }
}


export function prepareXhsPublish(rel, root = contentDataRoot(), account = '小红书') {
  if (draftVideoOf(rel, root)) throw new Error('请使用视频草稿入口')
  return writePublishPayload(buildPublishPayload(rel, root, account))
}

export function prepareVideoPublish(rel, root = contentDataRoot(), account = '抖音') {
  return writePublishPayload(videoPublishPayload(rel, root, account, true))
}

export function buildVideoPublishPayload(rel, root = contentDataRoot(), account = '抖音', { allowSharedVideo = false } = {}) {
  return videoPublishPayload(rel, root, account, allowSharedVideo)
}

function videoPublishPayload(rel, root, account, videoDraft = false) {
  const video = draftVideoOf(rel, root)
  if (!video?.videoAbs) throw new Error('作品缺少成片')
  const data = buildAccountPublishPayload(rel, root, account, videoDraft)
  const { title, lines, tags, accountKey, platformUid, platform, backend, profileName } = data.payload
  const limit = PUBLISH_TITLE_LIMIT[platform]
  data.payload = {
    title: limit ? [...title].slice(0, limit).join('') : title,
    lines, tags, account, accountKey, platformUid, platform, backend, profileName,
    videoAbs: video.videoAbs, coverAbs: video.coverAbs, imagesAbs: [],
  }
  return data
}


function writePublishPayload({ payload }) {
  const keyed = storePublishParams(payload)
  return {
    title: payload.title,
    lines: payload.lines.length,
    tags: payload.tags.length,
    coverAbs: payload.coverAbs,
    images: payload.imagesAbs.length,
    music: payload.music?.title || '',
    product: payload.product,
    weapp: payload.weapp,
    paramPath: keyed,
  }
}


export function buildPublishPreview(rel, root = contentDataRoot(), account = '小红书') {
  const { payload, warnings, tagLimit, tagsAll } = buildPublishPayload(rel, root, account)
  const { platform } = payload
  const titleChars = [...payload.title]
  const limit = PUBLISH_TITLE_LIMIT[platform] || 0
  const publicDir = join(root, 'public')
  const images = payload.imagesAbs.map((abs) => {
    const relPath = relative(publicDir, abs)
    return {
      url: relPath.startsWith('..') ? '' : '/' + relPath.split(sep).join('/'),
      exists: existsSync(abs),
    }
  })
  return {
    platform,
    account,
    title: limit ? titleChars.slice(0, limit).join('') : payload.title,
    titleChars: titleChars.length,
    titleLimit: limit,
    titlePushed: limit > 0,
    body: payload.lines.join('\n'),
    bodyChars: [...payload.lines.join('\n')].length,
    tags: payload.tags,
    tagsPushed: PUBLISH_TAGS_PUSHED[platform] !== false,
    images,
    music: PUBLISH_MUSIC[platform] && payload.music ? payload.music : null,
    weapp: payload.weapp || '',
    warnings,
  }
}


export function markDraftPushed(rel, account, root = contentDataRoot()) {
  guardNotArchive(rel)
  const file = join(root, rel)
  let md
  try {
    md = readFileSync(file, 'utf8')
  } catch {
    return { ok: false, error: '文件不存在' }
  }
  
  md = upsertPublishMetric(md, `草稿已推-${account}`, new Date().toLocaleString('sv-SE', { hour12: false }).slice(0, 16))
  writePublishStatus(file, md)
  return { ok: true }
}


export function markPublished(rel, account, root = contentDataRoot()) {
  return savePublishStatus(rel, `就地已发-${account}`, new Date().toLocaleString('sv-SE', { hour12: false }).slice(0, 16), root)
}

export function markScheduled(rel, account, scheduledAt, root = contentDataRoot()) {
  return savePublishStatus(rel, `平台定时发布-${account}`, scheduledAt, root)
}

function savePublishStatus(rel, key, value, root) {
  guardNotArchive(rel)
  const file = insideRoot(rel, root)
  let md
  try {
    md = readFileSync(file, 'utf8')
  } catch {
    return { ok: false, error: '文件不存在' }
  }

  writePublishStatus(file, upsertPublishMetric(md, key, value))
  return { ok: true }
}


const publishedLinkPaths = {
  公众号: { 'mp.weixin.qq.com': /^\/s(?:\/[\w-]+)?$/ },
  小红书: { 'www.xiaohongshu.com': /^\/(?:explore|discovery\/item)\/[\da-f]+\/?$/i, 'xhslink.com': /^\/(?:a\/)?[\w-]+\/?$/ },
  抖音: { 'www.douyin.com': /^\/(?:video|note)\/\d+\/?$/, 'v.douyin.com': /^\/[\w-]+\/?$/ },
  快手: { 'www.kuaishou.com': /^\/short-video\/[\w-]+\/?$/, 'v.kuaishou.com': /^\/[\w-]+\/?$/ },
  视频号: { 'channels.weixin.qq.com': /^\/(?:web\/pages\/feed|[av]\/[\w-]+)\/?$/, 'weixin.qq.com': /^\/sph\/[\w-]+\/?$/ },
}

function resolvePendingArticleFile(rel, account, root = contentDataRoot()) {
  if (typeof rel !== 'string' || !/^content\/Projects\/发布排期\/[^/]+\/(?:待发布|已排期)\/.+\.md$/.test(rel)
    || rel.includes('\\') || rel.split('/').some((part) => part === '.' || part === '..') || accountFromRel(rel) !== account) {
    return null
  }
  const file = insideRoot(rel, root)
  try {
    if (realpathSync(file) !== join(realpathSync(root), rel)) return null
    return { file, md: readFileSync(file, 'utf8') }
  } catch {
    return null
  }
}

function normalizePublishedLink(account, url, root = contentDataRoot()) {
  const entry = listAccounts(root).find((item) => item.id === account)
  let link
  try { link = new URL(typeof url === 'string' ? url.trim() : '') } catch { return null }
  const path = entry && Object.hasOwn(publishedLinkPaths, entry.platform) && publishedLinkPaths[entry.platform][link.hostname]
  if (link.protocol !== 'https:' || link.username || link.password || link.port || !(path instanceof RegExp) || !path.test(link.pathname)
    || (entry.platform === '公众号' && link.pathname === '/s' && !link.searchParams.get('__biz'))
    || (link.pathname.includes('/web/pages/feed') && !link.searchParams.get('exportid'))) {
    return null
  }
  link.hash = ''
  return link.href
}

export function linkPublishedArticle({ rel, account, url }, root = contentDataRoot()) {
  const found = resolvePendingArticleFile(rel, account, root)
  if (!found) return { ok: false, code: 'articleUnavailable' }
  const href = normalizePublishedLink(account, url, root)
  if (!href) return { ok: false, code: 'invalidLink' }
  const next = upsertPublishMetric(found.md, `发布链接-${account}`, href)
  if (next !== found.md) writePublishStatus(found.file, next)
  return { ok: true }
}

function localMinuteNow(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function upsertCreationField(md, key, value) {
  const literal = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const lineRe = new RegExp(`^- ${literal}：.*\\r?\\n?`, 'm')
  if (!value) return md.replace(lineRe, '')
  const line = `- ${key}：${value}`
  if (lineRe.test(md)) return md.replace(new RegExp(`^(- ${literal}：).*$`, 'm'), (_m, p1) => p1 + value)
  if (/^## 创作信息$/m.test(md)) {
    return md.replace(/(## 创作信息(?:\r?\n|$))/, (_m, p1) => p1 + '\n' + line)
  }
  return md.replace(/^(# .*(?:\r?\n|$))/, (_m, p1) => `${p1}\n## 创作信息\n\n${line}\n`)
}

export function markArticlePublished({ rel, account, url = '' }, root = contentDataRoot()) {
  const found = resolvePendingArticleFile(rel, account, root)
  if (!found) return { ok: false, code: 'articleUnavailable' }
  const rawUrl = typeof url === 'string' ? url.trim() : ''
  let next = upsertCreationField(found.md, '作废', '')
  if (rawUrl) {
    const href = normalizePublishedLink(account, rawUrl, root)
    if (!href) return { ok: false, code: 'invalidLink' }
    next = upsertPublishMetric(next, `发布链接-${account}`, href)
  } else {
    next = upsertPublishMetric(next, `就地已发-${account}`, localMinuteNow())
  }
  if (next !== found.md) writePublishStatus(found.file, next)
  return { ok: true }
}

export function setArticleSkipped({ rel, account, skipped = true }, root = contentDataRoot()) {
  const found = resolvePendingArticleFile(rel, account, root)
  if (!found) return { ok: false, code: 'articleUnavailable' }
  const next = upsertCreationField(found.md, '作废', skipped ? '是' : '')
  if (next !== found.md) writePublishStatus(found.file, next)
  return { ok: true }
}


function writePublishStatus(file, md) {
  const tmp = join(dirname(file), `.${randomUUID()}.tmp`)
  try {
    writeFileSync(tmp, md, { flag: 'wx', mode: 0o600 })
    renameSync(tmp, file)
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}

function upsertPublishMetric(md, key, value) {
  const line = `- ${key}：${value}`
  if (!/^## 发布后数据$/m.test(md)) {
    return md.replace(/\s*$/, '') + `\n\n## 发布后数据\n\n${line}\n`
  }
  const literal = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp('^(- ' + literal + '：).*$', 'm')
  
  if (re.test(md)) return md.replace(re, (_m, p1) => p1 + value)
  return md.replace(/(## 发布后数据(?:\r?\n|$))/, (_m, p1) => p1 + '\n' + line)
}


export function loadAiContext(root = contentDataRoot(), opts = {}) {
  return loadCreationKnowledge(root, opts)
}


export function guardNotArchive(rel) {
  if (String(rel).replaceAll('\\', '/').includes('content/Archive/')) {
    throw new Error('R3 违规：content/Archive/ 禁止脚本读写 → ' + rel)
  }
}


function insideRoot(rel, root = contentDataRoot()) {
  const abs = resolve(root, rel)
  const base = resolve(root)
  if (abs !== base && !abs.startsWith(base + sep)) {
    throw new Error('路径越界（必须位于仓库根目录内）→ ' + rel)
  }
  return abs
}



export function replaceSection(md, name, content) {
  const re = new RegExp('(## ' + name + '\\n)[\\s\\S]*?(?=\\n## |\\n---|$)')
  if (!re.test(md)) return md
  return md.replace(re, '$1' + content + '\n\n')
}

const ACCOUNT_RE = /^content\/Projects\/发布排期\/([^/]+)\/(待发布|已排期)(\/|$)/
const ACCOUNT_RE_SHORT = /^Projects\/发布排期\/([^/]+)\/(待发布|已排期)(\/|$)/


export function listAccounts(root = contentDataRoot()) {
  const p = join(root, 'config/accounts.json')
  if (!existsSync(p)) throw new Error('缺少 config/accounts.json（账号注册表）')
  const list = JSON.parse(readFileSync(p, 'utf8')).map((a) => ({ ...a, id: a.id || a.platform }))
  for (const a of list) {
    if (!a.platform || !a.key) throw new Error(`accounts.json 条目缺 platform/key：${JSON.stringify(a)}`)
    const dupKey = list.filter((x) => x.key === a.key).length > 1
    const dupId = list.filter((x) => x.id === a.id).length > 1
    if (dupKey) throw new Error(`accounts.json 数据键重复：${a.key}（同平台多号要各写一个 key/id）`)
    if (dupId) throw new Error(`accounts.json 账号 id 重复：${a.id}`)
  }
  return list
}


export const platformOf = (accounts, id) => accounts.find((a) => a.id === id)?.platform ?? id

export function accountFromRel(rel) {
  const m = rel.match(ACCOUNT_RE) || rel.match(ACCOUNT_RE_SHORT) || rel.match(/(?:^|\/)发布排期\/([^/]+)\/(待发布|已排期)(?:\/|$)/)
  return m ? m[1] : null
}

export const pendingDirFor = (account) => `content/Projects/发布排期/${account}/待发布`
export const scheduledDirFor = (account, month) => `content/Projects/发布排期/${account}/已排期/${month}`


export function writeArticleText(rel, { title = null, copy = null, weapp = undefined } = {}, root = contentDataRoot()) {
  guardNotArchive(rel)
  const clean = String(rel).startsWith('content/') ? rel : `content/${rel}`
  const file = insideRoot(clean, root)
  let md
  try {
    md = readFileSync(file, 'utf8')
  } catch {
    throw new Error('文件不存在')
  }
  const acct = accountFromRel(clean)
  const platform = acct ? platformOf(listAccounts(root), acct) : ''
  const changed = []
  let next = md
  const curTitle = (next.match(/^# (.+)$/m) || [])[1] || ''
  if (typeof title === 'string' && title.trim() && title.trim() !== curTitle) {
    next = next.replace(/^# .+$/m, () => `# ${title.trim()}`)
    changed.push('标题')
  }
  if (typeof copy === 'string' && copy.trim()) {
    const name = SHORT_COPY_SECTION[platform] || (/^## 备忘录正文\s*$/m.test(next) ? '备忘录正文' : '正文')
    const sw = swapSection(next, name, copy)
    
    const cand = sw.ok ? sw.md : `${next.replace(/\s+$/, '')}\n\n## ${name}\n\n${copy.trim()}\n`
    if (cand !== next) {
      next = cand
      changed.push(name)
    }
  }
  if (typeof weapp === 'string') {
    const val = weapp.trim()
    if (val && !val.startsWith('#小程序://')) {
      throw new Error('小程序链接需以 #小程序:// 开头')
    }
    const stored = val || '无'
    const sw = swapSection(next, '小程序链接', stored)
    const cand = sw.ok ? sw.md : `${next.replace(/\s+$/, '')}\n\n## 小程序链接\n\n${stored}\n`
    if (cand !== next) {
      next = cand
      changed.push('小程序链接')
    }
  }
  if (changed.length) writeFileSync(file, next.endsWith('\n') ? next : next + '\n')
  return { rel: clean, changed }
}


export function scheduleNote(rel, date, root = contentDataRoot()) {
  guardNotArchive(rel)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('日期格式应为 YYYY-MM-DD')
  const m = (rel.match(ACCOUNT_RE) || rel.match(/(?:^|\/)发布排期\/([^/]+)\/(待发布|已排期)(\/|$)/))
  if (!m) throw new Error('只能排期 发布排期/<账号>/待发布/ 下的文件')
  if (m[2] !== '待发布') throw new Error('只能排期 待发布/ 下的文件')
  const account = m[1]
  if (!listAccounts(root).some((a) => a.id === account)) throw new Error(`未知账号「${account}」，不在 config/accounts.json 注册表内`)
  const src = join(root, rel.startsWith('content/') ? rel : `content/${rel}`)
  if (!existsSync(src)) throw new Error('文件不存在')
  const base = rel.split('/').pop() || ''
  const name = base.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, '')
  const month = date.slice(0, 7)
  const destRel = `${scheduledDirFor(account, month)}/${date}-${name}.md`
  const dest = join(root, destRel)
  if (existsSync(dest)) throw new Error('目标文件已存在：' + dest)
  mkdirSync(join(root, scheduledDirFor(account, month)), { recursive: true })
  renameSync(src, dest)
  return { ok: true, rel: destRel }
}


function declaredCardName(md) {
  return (md.match(/配图数据：[^\n]*?([^\n]*?\.json)/) || [])[1] || ''
}


function declaredVideo(md) {
  return (md.match(/视频素材：[^\n]*?([^\n]*?\.mp4)/) || [])[1] || ''
}


export function declaredCardTemplate(md) {
  return (String(md || '').match(/^- (?:图文模板|配图模板)：\s*([^\s]+)\s*$/m) || [])[1] || ''
}


export function safeTitleName(title) {
  return (title || '未命名草稿')
    .replace(/[/\\:*?"<>|\n\r\t]/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/gu, '')
    .trim()
    .slice(0, 40)
}


export function topicTitleName(title) {
  const cleaned = String(title || '')
    .replace(/#[^\s#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const short = cleaned.length > 24 ? `${cleaned.slice(0, 24).trim()}…` : cleaned
  return safeTitleName(short)
}


export const CARD_DIR_REL = 'content/Projects/配图'


function findCardJson(names, root) {
  for (const n of names.filter(Boolean)) {
    const p = join(root, CARD_DIR_REL, n)
    if (existsSync(p)) return p
  }
  return ''
}


function videoCoverOf(videoRel, root = contentDataRoot()) {
  if (!videoRel) return ''
  const slug = basename(videoRel, '.mp4')
  return existsSync(join(root, 'public/videos/films', slug, '01.png')) ? `/videos/films/${slug}/01.png` : ''
}


function videoAsset(videoRel, slug, root) {
  return {
    slug,
    title: '',
    jsonRel: '',
    data: null,
    pageCount: 0,
    video: videoRel,
    videoUrl: videoRel.startsWith('public/') ? `/${videoRel.replace(/^public\//, '')}` : '',
    videoCover: videoCoverOf(videoRel, root),
    images: [],
    urls: [],
  }
}


export function readCardSidecar(mdRel, root = contentDataRoot()) {
  const norm = mdRel.startsWith('content/') ? mdRel : `content/${mdRel}`
  const slugFromMd = basename(norm, '.md').replace(/^\d{4}-\d{2}-\d{2}-/, '')
  let md = ''
  let cardPath = ''
  try {
    md = readFileSync(join(root, norm), 'utf8')
    const named = declaredCardName(md)
    const pending = /^- 素材状态：待生成[ \t]*$/m.test(md)
    cardPath = findCardJson([named && basename(named), !pending && `${slugFromMd}.json`], root)
  } catch {
    return null
  }
  const videoRel = declaredVideo(md)
  const declaredTemplate = declaredCardTemplate(md)
  if (!cardPath || !existsSync(cardPath)) return videoRel ? videoAsset(videoRel, slugFromMd, root) : null
  let card
  try {
    card = JSON.parse(readFileSync(cardPath, 'utf8'))
  } catch {
    
    return videoRel ? videoAsset(videoRel, slugFromMd, root) : null
  }
  const outDir = join(root, 'public/cards', String(card.slug || ''))
  const manifest = join(outDir, 'manifest.json')
  // manifest 里可能保留了旧工作区的绝对路径，优先定位当前工作区 public/cards 下的同名文件
  const resolveLocal = (p) => {
    const raw = String(p || '')
    if (!raw) return ''
    const local = join(outDir, basename(raw))
    return existsSync(local) ? local : raw
  }
  let images = []
  let cover1x1 = ''
  if (existsSync(manifest)) {
    try {
      const man = JSON.parse(readFileSync(manifest, 'utf8'))
      images = (man.images || []).map(resolveLocal).filter(Boolean)
      cover1x1 = resolveLocal(man.cover1x1)
    } catch {
      images = []
    }
  } else if (existsSync(join(outDir, `${card.slug}.png`))) {
    images = [join(outDir, `${card.slug}.png`)]
  }
  if (!cover1x1 && existsSync(join(outDir, 'cover-1x1.png'))) cover1x1 = join(outDir, 'cover-1x1.png')
  
  const video = String(card.video || videoRel || '')
  return {
    slug: String(card.slug || ''),
    title: String(card.title || ''),
    
    jsonRel: relative(root, cardPath),
    
    data: card,
    
    declaredTemplate,
    
    pageCount: (card.pages || []).length || images.length,
    video,
    
    videoUrl: video.startsWith('public/') ? `/${video.replace(/^public\//, '')}` : '',
    videoCover: videoCoverOf(video, root),
    images,
    
    cover1x1,
    urls: images.map((p) => `/cards/${card.slug}/${basename(String(p))}`),
  }
}


export function writeCardJson(jsonRel, data, root = contentDataRoot()) {
  const norm = jsonRel.startsWith('content/') || jsonRel.startsWith('public/')
    ? jsonRel
    : `content/${jsonRel}`
  const abs = resolve(root, norm)
  if (!norm.endsWith('.json') || norm.includes('..') || !abs.startsWith(join(root, 'content') + sep)) {
    throw new Error('只能写 content/ 下的配图 json')
  }
  if (!existsSync(abs)) throw new Error(`配图 json 不存在：${norm}`)
  const old = JSON.parse(readFileSync(abs, 'utf8'))
  const pages = Array.isArray(data?.pages) ? data.pages : null
  if (!pages?.length) throw new Error('配图数据缺少 pages[]')
  for (const [i, p] of pages.entries()) {
    if (typeof p?.layout !== 'string' || !/^[a-z][a-z0-9-]*$/.test(p.layout)) {
      throw new Error(`第 ${i + 1} 页缺少合法 layout`)
    }
  }
  const next = { ...old, ...data, slug: old.slug, pages }
  const body = JSON.stringify(next, null, 2) + '\n'
  if (body === readFileSync(abs, 'utf8')) return { ok: true, rel: norm, changedPages: [] }
  
  writeFileSync(`${abs}.tmp`, body)
  renameSync(`${abs}.tmp`, abs)
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const changed = old.pages?.length === pages.length
    ? pages.map((p, i) => (same(p, old.pages[i]) ? -1 : i)).filter((i) => i >= 0)
    : pages.map((_, i) => i)
  return { ok: true, rel: norm, changedPages: changed }
}


function sectionsOf(md) {
  const out = {}
  let name = ''
  let buf = []
  const flush = () => {
    if (name && !(name in out)) out[name] = buf.join('\n').trim()
  }
  for (const line of String(md || '').split('\n')) {
    const m = /^##\s+(.+?)\s*$/.exec(line)
    if (m) {
      flush()
      name = m[1]
      buf = []
      continue
    }
    if (name) buf.push(line)
  }
  flush()
  return out
}


function assetLinesOf(md) {
  return String(md || '')
    .split('\n')
    .filter((l) => /^[ \t]*-?[ \t]*(?:配图数据|配图成品|视频素材|图文模板|素材状态)[：:]/.test(l))
    .map((l) => l.trim())
}


function publishSectionOf(sec, platform) {
  const short = SHORT_COPY_SECTION[platform]
  return ((short ? sec[short] : '') || sec['备忘录正文'] || sec['正文'] || sec['发布配文'] || '').trim()
}


function splitTrailingTags(text) {
  const lines = String(text || '').split('\n')
  const tags = []
  while (lines.length) {
    const last = lines[lines.length - 1].trim()
    if (!last) { lines.pop(); continue }
    if (!/^(#[^\s#]+[ \t]*)+$/.test(last)) break
    tags.unshift(...last.split(/[ \t]+/).filter(Boolean))
    lines.pop()
  }
  return { body: lines.join('\n').trim(), tags }
}


function copiedDraftMd(srcRel, { name, account, product, root }) {
  const rel = String(srcRel).startsWith('content/') ? String(srcRel) : `content/${srcRel}`
  if (!rel.startsWith('content/')) throw new Error('只能照 content/ 下的稿复制')
  const srcAbs = insideRoot(rel, root)
  if (!existsSync(srcAbs)) throw new Error(`原稿不存在：${rel}`)
  const srcMd = readFileSync(srcAbs, 'utf8')
  const sec = sectionsOf(srcMd)
  const accounts = listAccounts(root)
  const srcPlatform = platformOf(accounts, accountFromRel(rel) || '')
  const targetPlatform = platformOf(accounts, account)
  let body = publishSectionOf(sec, srcPlatform)
  let tags = (sec['话题标签'] || '').trim()
  
  if (targetPlatform !== '公众号' && !tags) {
    const split = splitTrailingTags(body)
    body = split.body
    tags = split.tags.join(' ')
  }
  const first = (sec['首评引导'] || '').trim()
  
  const publish = targetPlatform === '公众号' ? (sec['发布配置'] || '').trim() : ''
  const brand = (srcMd.match(/^-\s*(?:品牌|归属品牌)：\s*(.*)$/m) || [, ''])[1].trim() || normalizeProduct(product)
  const origin = (srcMd.match(/^-\s*灵感来源：\s*(.*)$/m) || [, ''])[1].trim() || name
  const assets = assetLinesOf(srcMd)
  const sec2 = (title, text) => [`## ${title}`, '', ...(text ? [text, ''] : [])]
  return [
    `# ${name}`,
    '',
    '## 创作信息',
    '',
    `- 灵感来源：${origin}`,
    `- 品牌：${brand}`,
    `- 发布账号：${account}`,
    ...assets,
    '',
    ...sec2(SHORT_COPY_SECTION[targetPlatform] || '备忘录正文', body),
    ...sec2('发布配文', ''),
    ...sec2('话题标签', tags),
    ...sec2('首评引导', first),
    ...(publish ? sec2('发布配置', publish) : []),
    '## 转化数据',
    '',
    '（发布后补齐：落地链接访问 / 下载 / Stars 等，一行一个「指标：数值」。',
    '  内容数据说明传播，转化数据才说明值不值。）',
    '',
  ].join('\n')
}


export function writeDraftMd({ title, fromKind, from, account, product = '', copyFrom = '' }, root = contentDataRoot()) {
  if (!account) throw new Error('缺少 account（发布账号，见 config/accounts.json）')
  const known = listAccounts(root).map((a) => a.id)
  if (!known.includes(account)) throw new Error(`未知账号「${account}」，已添加：${known.join('、')}`)
  const name = safeTitleName(title)
  if (!name) throw new Error('标题为空')
  const fromLine =
    fromKind === 'quote' ? `${from}（金句）`
    : fromKind === 'reading' ? `${from}（参考资料）`
    : fromKind === 'benchmark' ? `${from}（对标账号）`
    : from || '原创'

  const dirRel = pendingDirFor(account)
  const file = join(root, dirRel, `${name}.md`)
  if (existsSync(file)) throw new Error(`草稿已存在：${name}.md`)

  const md = copyFrom
    ? copiedDraftMd(copyFrom, { name, account, product, root })
    : `# ${name}

## 创作信息

- 身份主题：
- 创作意图：
- 灵感来源：${fromLine}
- 开头类型：
- 渠道标记：（转化归因用，建议填短 ASCII，如 xxs-0901；留空则用文件名）
- 品牌：${normalizeProduct(product)}

## 备忘录正文

## 发布配文

## 话题标签

## 首评引导

## 转化数据

（发布后补齐：落地链接访问 / 下载 / Stars 等，一行一个「指标：数值」。
  内容数据说明传播，转化数据才说明值不值。）
`
  mkdirSync(join(root, dirRel), { recursive: true })
  writeFileSync(file, md)
  return { file, rel: `${dirRel}/${name}.md` }
}


export function deleteDraftMd(rel, root = contentDataRoot()) {
  guardNotArchive(rel)
  const m = (rel.match(ACCOUNT_RE) || rel.match(ACCOUNT_RE_SHORT) || rel.match(/(?:^|\/)发布排期\/([^/]+)\/(待发布|已排期)(?:\/|$)/))
  if (!m || m[2] !== '待发布') throw new Error('只能删除 发布排期/<账号>/待发布/ 下的文件')
  const acct = m[1]
  if (!listAccounts(root).some((a) => a.id === acct)) throw new Error(`未知账号「${acct}」，不在 config/accounts.json 注册表内`)
  const dir = join(root, pendingDirFor(acct))
  const file = insideRoot(join(root, rel), root)
  if (!file.startsWith(dir + '/')) throw new Error('路径越界')
  if (!existsSync(file)) throw new Error('文件不存在')
  unlinkSync(file)
  return { ok: true }
}


export function deleteTopicDrafts(key, topicRel = '', root = contentDataRoot()) {
  const name = String(key || '').trim().replace(/\.md$/, '')
  if (!name || name === '.' || name === '..' || /[/\\]/.test(name)) throw new Error('稿名不对')
  guardNotArchive(name)
  const schedule = join(root, 'content/Projects/发布排期')
  
  const accounts = existsSync(schedule)
    ? readdirSync(schedule).filter((a) => statSync(join(schedule, a)).isDirectory() && !a.includes('归档'))
    : []
  const files = []
  for (const account of accounts) {
    const pending = join(schedule, account, '待发布')
    const scheduled = join(schedule, account, '已排期')
    const dirs = existsSync(pending) ? [pending] : []
    if (existsSync(scheduled)) {
      for (const month of readdirSync(scheduled)) {
        const d = join(scheduled, month)
        if (statSync(d).isDirectory()) dirs.push(d)
      }
    }
    for (const dir of dirs) {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.md')) continue
        if (f.replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '') !== name) continue
        files.push(insideRoot(join(dir, f), root))
      }
    }
  }
  if (!files.length) throw new Error('未找到这条作品的稿件')
  
  let archived = ''
  if (topicRel) {
    const rel = topicRel.startsWith('content/') ? topicRel : `content/${topicRel}`
    archived = archiveTopicMd(rel, root).archived
  }
  for (const f of files) unlinkSync(f)
  return {
    ok: true,
    count: files.length,
    files: files.map((f) => relative(root, f).replaceAll('\\', '/')),
    archived,
  }
}



const TOPIC_DIR = 'content/Projects/作品'

const TOPIC_RE = /^(?:content\/)?Projects\/作品\/[^/]+\.md$/


export function draftVideoOf(rel, root = contentDataRoot()) {
  guardNotArchive(rel)
  insideRoot(rel, root)
  const name = basename(rel, '.md').replace(/^\d{4}-\d{2}-\d{2}-/, '')
  const topic = join(root, TOPIC_DIR, `${name}.md`)
  const format = existsSync(topic)
    ? readFileSync(topic, 'utf8').match(/^-\s*(?:产出形态|内容形式)：\s*(图文|视频)\s*$/m)?.[1]
    : undefined
  const media = readCardSidecar(rel, root)
  if (format !== '视频' && (format === '图文' || !media?.video)) return null
  const path = media?.video ? insideRoot(media.video, root) : ''
  const cover = media?.videoCover ? insideRoot(`public${media.videoCover}`, root) : ''
  return { videoAbs: path && existsSync(path) ? path : '', coverAbs: cover && existsSync(cover) ? cover : '' }
}

export function videoDraftTarget(rel, account, registry) {
  const sourceId = accountFromRel(rel)
  const source = registry.find((row) => row.id === sourceId)
  const target = registry.find((row) => row.id === account)
  if (!target) throw new Error('找不到保存账号，请重新选择账号')
  if (sourceId !== account && source?.platform !== target.platform) {
    throw new Error('视频稿件与保存账号的平台不同，请选择同平台账号')
  }
  return target
}

export function videoDraftScriptOf(platform, root = MEDIA_HUB_ROOT) {
  if (!existsSync(join(root, 'config/platforms.json'))) return ''
  return platformTemplates(root).find((t) => t.platform === platform)?.videoDraftScript || ''
}


export function topicOfSourceCard(rel, root = contentDataRoot()) {
  const norm = (rel.startsWith('content/') ? rel : `content/${rel}`).replaceAll('\\', '/')
  const dir = join(root, TOPIC_DIR)
  let files = []
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.md'))
  } catch {
    return ''
  }
  for (const f of files) {
    let md = ''
    try {
      md = readFileSync(join(dir, f), 'utf8')
    } catch {
      continue
    }
    const src = (md.match(/^- 来源文件：(.+\.md)/m) || [])[1]
    const normSrc = src ? src.trim().replace(/^\.?\//, '').replace(/^content\//, 'content/') : ''
    if (normSrc && normSrc === norm) {
      return (md.match(/^# (.+)$/m) || [, f.replace(/\.md$/, '')])[1].trim()
    }
  }
  return ''
}


const SOURCE_CARD_RE = /^content\/Inbox\/(采集笔记|爆款采集)\/(?!归档\/)(?:[^/]+\/){0,2}[^/]+\.md$/


export function markTopicConverted(rel, root = contentDataRoot()) {
  const norm = rel.startsWith('content/') ? rel : `content/${rel}`
  if (!SOURCE_CARD_RE.test(norm)) {
    throw new Error('只能给灵感库或爆款采集里的笔记建作品')
  }
  guardNotArchive(norm)
  const file = insideRoot(join(root, norm), root)
  if (!existsSync(file)) throw new Error('文件不存在')
  const md = readFileSync(file, 'utf8')
  if (/^convertedToTopic:/m.test(md)) return { ok: true, already: true }
  if (!md.startsWith('---\n')) throw new Error('这条笔记信息不完整，无法标记')
  const today = localDay()
  writeFileSync(file, md.replace(/^---\n/, `---\nconvertedToTopic: ${today}\n`))
  return { ok: true }
}


export function markSaved(rel, on = true, root = contentDataRoot()) {
  const norm = rel.startsWith('content/') ? rel : `content/${rel}`
  if (!SOURCE_CARD_RE.test(norm)) throw new Error('只能收藏灵感库或爆款采集里的卡')
  guardNotArchive(norm)
  const file = insideRoot(join(root, norm), root)
  if (!existsSync(file)) throw new Error('文件不存在')
  const md = readFileSync(file, 'utf8')
  if (!md.startsWith('---\n')) throw new Error('这条笔记信息不完整，无法标记')
  if (on) {
    if (/^savedAt:/m.test(md)) return { ok: true, already: true }
    writeFileSync(file, md.replace(/^---\n/, `---\nsavedAt: ${localDay()}\n`))
    return { ok: true }
  }
  if (!/^savedAt:/m.test(md)) return { ok: true, already: true }
  writeFileSync(file, md.replace(/^savedAt:.*\n/m, ''))
  return { ok: true }
}


export function writeTopicMd({ title, fromKind, from, sourceRel, judge = '', basis = '', product = '', queued = false }, root = contentDataRoot()) {
  const name = topicTitleName(title)
  if (!name) throw new Error('标题为空')
  const srcLine = from ? `${from}${fromKind === 'quote' ? '（金句）' : fromKind === 'reading' ? '（灵感库）' : fromKind === 'viral' ? '（爆款采集）' : ''}` : ''
  const file = insideRoot(join(root, TOPIC_DIR, `${name}.md`), root)
  if (existsSync(file)) throw new Error(`已有同名作品：${name}.md`)
  mkdirSync(join(root, TOPIC_DIR), { recursive: true })
  
  const srcFile = sourceRel ? (String(sourceRel).startsWith('content/') ? sourceRel : `content/${sourceRel}`) : ''
  writeFileSync(file, `# ${name}\n\n- 状态：${queued === true ? '待创作' : '创作中'}\n- 来源：${srcLine}\n${srcFile ? `- 来源文件：${srcFile}\n` : ''}- 选题自检：${judge}\n- 参考经验：${basis}\n- 品牌：${normalizeProduct(product)}\n- 发布账号：\n`)
  return { file, rel: `${TOPIC_DIR}/${name}.md` }
}


export function splitAccountList(text) {
  return String(text || '').split(/[\s、，,]+/).filter(Boolean)
}



function findDraftNamed(account, name, root) {
  const base = join(root, 'content/Projects/发布排期', account)
  const dirs = [join(base, '待发布')]
  const sched = join(base, '已排期')
  if (existsSync(sched)) {
    for (const m of readdirSync(sched)) {
      const p = join(sched, m)
      if (statSync(p).isDirectory()) dirs.push(p)
    }
  }
  for (const dir of dirs) {
    if (!existsSync(dir)) continue
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.md')) continue
      if (f.replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '') !== name) continue
      return relative(root, join(dir, f))
    }
  }
  return ''
}

export function promoteTopic(rel, platforms, root = contentDataRoot(), { copyFrom = '' } = {}) {
  guardNotArchive(rel)
  if (!TOPIC_RE.test(rel)) throw new Error('只能操作 作品/ 下的作品')
  const known = listAccounts(root).map((a) => a.id)
  const want = Array.isArray(platforms) ? platforms.filter(Boolean) : splitAccountList(platforms)
  
  const list = [...new Set(want.length ? want : known)]
  const unknown = list.filter((p) => !known.includes(p))
  if (unknown.length) throw new Error(`未知账号「${unknown.join('、')}」，已添加：${known.join('、')}`)
  const file = join(root, rel)
  if (!existsSync(file)) throw new Error('文件不存在')
  const md = readFileSync(file, 'utf8')
  if (!/^- 状态：/m.test(md)) throw new Error('这篇作品没有状态标记')
  writeFileSync(
    file,
    md
      .replace(/^- 状态：.*$/m, '- 状态：创作中')
      .replace(/^-\s*(?:发布账号|立项平台)：.*$/m, `- 发布账号：${list.join(' ')}`),
  )
  const title = (md.match(/^#\s+(.+)$/m) || [])[1]?.trim() || basename(file, '.md')
  const product = normalizeProduct((md.match(/^-\s*(?:品牌|归属品牌)：\s*(.*)$/m) || [, ''])[1])
  const drafts = []
  for (const p of list) {
    const name = safeTitleName(title)
    const have = findDraftNamed(p, name, root)
    if (have) {
      
      drafts.push({ platform: p, rel: have, skipped: '已有稿' })
      continue
    }
    try {
      const d = writeDraftMd({ title, fromKind: 'topic', from: title, account: p, product, copyFrom }, root)
      drafts.push({ platform: p, rel: d.rel })
    } catch (e) {
      
      drafts.push({
        platform: p,
        rel: `${pendingDirFor(p)}/${name}.md`,
        skipped: String(e?.message || e),
      })
    }
  }
  return { ok: true, rel, platforms: list, drafts }
}


export function setTopicForm(rel, form, root = contentDataRoot()) {
  guardNotArchive(rel)
  if (!TOPIC_RE.test(rel)) throw new Error('只能操作 作品/ 下的作品')
  const label = form === 'video' ? '视频' : form === 'image' ? '图文' : ''
  if (!label) throw new Error('内容形式只有图文与视频两种')
  const file = join(root, rel)
  if (!existsSync(file)) throw new Error('文件不存在')
  const md = readFileSync(file, 'utf8')
  const line = `- 内容形式：${label}`
  const next = /^-\s*(?:内容形式|产出形态)：.*$/m.test(md)
    ? md.replace(/^-\s*(?:内容形式|产出形态)：.*$/m, line)
    : /^-\s*(?:发布账号|立项平台)：.*$/m.test(md)
      ? md.replace(/^-\s*(?:发布账号|立项平台)：(.*)$/m, `${line}\n- 发布账号：$1`)
      : `${md.trimEnd()}\n${line}\n`
  writeFileSync(file, next)
  return { ok: true, rel, form }
}


export function archiveTopicMd(rel, root = contentDataRoot()) {
  guardNotArchive(rel)
  if (!TOPIC_RE.test(rel)) throw new Error('只能归档 作品/ 下的作品')
  const file = join(root, rel)
  if (!existsSync(file)) throw new Error('文件不存在')
  mkdirSync(join(root, TOPIC_DIR, '归档'), { recursive: true })
  const dest = uniqueArchivePath(join(root, TOPIC_DIR, '归档', basename(file)))
  renameSync(file, dest)
  return { ok: true, archived: `${TOPIC_DIR}/归档/${basename(dest)}` }
}


export function archiveNoteMd(rel, root = contentDataRoot()) {
  const norm = (rel.startsWith('content/') ? rel : `content/${rel}`).replaceAll('\\', '/')
  guardNotArchive(norm)
  const m = norm.match(/^content\/Inbox\/采集笔记\/(?:(收藏)\/([^/]+)\/)?([^/]+)\.md$/)
  if (!m || norm.endsWith('/README.md') || m[2] === '归档') {
    throw new Error('只能归档灵感库里的笔记')
  }
  const file = insideRoot(join(root, norm), root)
  if (!existsSync(file)) throw new Error('文件不存在')
  const destDir = join(root, 'content/Inbox/采集笔记/归档', ...(m[1] ? [m[1], m[2]] : []))
  mkdirSync(destDir, { recursive: true })
  const dest = uniqueArchivePath(join(destDir, `${m[3]}.md`))
  renameSync(file, dest)
  return { ok: true, archived: `Inbox/采集笔记/归档/${m[1] ? `${m[1]}/${m[2]}/` : ''}${basename(dest)}` }
}


export function archiveViralMd(rel, root = contentDataRoot()) {
  const norm = (rel.startsWith('content/') ? rel : `content/${rel}`).replaceAll('\\', '/')
  guardNotArchive(norm)
  const m = norm.match(/^content\/Inbox\/爆款采集\/([^/]+)\/([^/]+)\.md$/)
  if (!m || m[1] === '归档') throw new Error('只能归档爆款列表里的笔记')
  const file = insideRoot(join(root, norm), root)
  if (!existsSync(file)) throw new Error('文件不存在')
  const destDir = join(root, 'content/Inbox/爆款采集/归档', m[1])
  mkdirSync(destDir, { recursive: true })
  const dest = uniqueArchivePath(join(destDir, `${m[2]}.md`))
  renameSync(file, dest)
  return { ok: true, archived: `Inbox/爆款采集/归档/${m[1]}/${basename(dest)}` }
}


function uniqueArchivePath(dest) {
  if (!existsSync(dest)) return dest
  const base = dest.replace(/\.md$/, '')
  for (let i = 1; ; i += 1) {
    const cand = `${base}-${i}.md`
    if (!existsSync(cand)) return cand
  }
}



const BENCH_DIR = 'content/Resources/对标账号'


export function parseProfileUrl(raw) {
  const s = String(raw || '').trim()
  const xhs = s.match(/xiaohongshu\.com\/user\/profile\/([0-9a-zA-Z]+)/)
  if (xhs) return { platform: 'xiaohongshu', userId: xhs[1], url: `https://www.xiaohongshu.com/user/profile/${xhs[1]}` }
  const dy = s.match(/douyin\.com\/user\/([A-Za-z0-9_-]+)/)
  if (dy) return { platform: 'douyin', userId: dy[1], url: `https://www.douyin.com/user/${dy[1]}` }
  throw new Error('链接无法识别：请粘贴主页地址——小红书 …/user/profile/… 或抖音 douyin.com/user/…')
}


const benchSlug = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40)


function fmLine(s) {
  const t = String(s ?? '').replace(/\s*\n\s*/g, ' ').trim()
  return `"${t.replace(/["“”]/g, '”')}"`
}


function benchmarkIndex(root = contentDataRoot()) {
  const out = new Map()
  const dir = join(root, BENCH_DIR)
  if (!existsSync(dir)) return out
  const scan = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) { scan(p); continue }
      if (!e.name.endsWith('.md') || e.name === 'README.md') continue
      const fm = readFileSync(p, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/)
      const pick = (k) => (fm?.[1].match(new RegExp(`^${k}:\\s*(\\S+)\\s*$`, 'm')) || [])[1] || ''
      const uid = pick('userId')
      if (uid) out.set(`${pick('platform') || 'xiaohongshu'}:${uid}`, p)
    }
  }
  scan(dir)
  return out
}


export function writeBenchmarkMd({ url, nickname = '', why = '' }, root = contentDataRoot()) {
  const { platform, userId, url: profileUrl } = parseProfileUrl(url)
  const dup = benchmarkIndex(root).get(`${platform}:${userId}`)
  if (dup) {
    
    if (!/(^|\/)归档\//.test(dup.replaceAll('\\', '/'))) {
      throw new Error(`这个账号已经在对标列表里了：${relative(root, dup).replaceAll('\\', '/')}`)
    }
    const destDir = join(root, BENCH_DIR, platform)
    mkdirSync(destDir, { recursive: true })
    const dest = uniqueArchivePath(join(destDir, basename(dup)))
    renameSync(dup, dest)
    return { ok: true, restored: true, rel: relative(root, dest).replaceAll('\\', '/'), platform, userId, url: profileUrl }
  }
  const nick = String(nickname || '').trim()
  const name = benchSlug(nick || userId)
  const file = insideRoot(join(root, BENCH_DIR, platform, `${name}.md`), root)
  if (existsSync(file)) throw new Error(`同名记录已存在：${platform}/${name}.md`)
  mkdirSync(join(root, BENCH_DIR, platform), { recursive: true })
  const nickOne = String(nick).replace(/\s*\n\s*/g, ' ').trim()
  writeFileSync(file, `---
nickname: ${nickOne || '""'}
userId: ${userId}
platform: ${platform}
url: ${profileUrl}
accountId: ""
ipLocation: ""
desc: ""
position: ""
why: ${why ? fmLine(why) : '""'}
source: manual
capturedAt: ""
followers:
likesCollects:
works:
recentSample:
recentTopLikes:
recentMedianLikes:
lastPublishDays:
matchedKeywords: ""
score:
avatar: ""
---

## 数据快照

<!-- 自动采集只在添加当天写一行；老账号的数据由人工复查时追加 -->

## 值得偷的模式

<!-- 自动线只留证据（高赞作品标题），做法与模式由人工复盘时提炼 -->
`, 'utf8')
  return { ok: true, rel: `${BENCH_DIR}/${platform}/${name}.md`, platform, userId, url: profileUrl }
}


export function archiveBenchmarkMd(rel, root = contentDataRoot()) {
  const norm = (rel.startsWith('content/') ? rel : `content/${rel}`).replaceAll('\\', '/')
  guardNotArchive(norm)
  const m = norm.match(/^content\/Resources\/对标账号\/([^/]+)\/([^/]+)\.md$/)
  if (!m || m[1] === '归档' || m[2] === 'README') throw new Error('只能归档 对标账号/<平台>/ 下的记录')
  const file = insideRoot(join(root, norm), root)
  if (!existsSync(file)) throw new Error('文件不存在')
  const destDir = join(root, BENCH_DIR, '归档', m[1])
  mkdirSync(destDir, { recursive: true })
  const dest = uniqueArchivePath(join(destDir, `${m[2]}.md`))
  renameSync(file, dest)
  return { ok: true, archived: `${BENCH_DIR}/归档/${m[1]}/${basename(dest)}` }
}
