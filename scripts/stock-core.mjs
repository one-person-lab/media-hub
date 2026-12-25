
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
export const MATERIAL_DIR = 'public/materials'
export const STOCK_CREDIT_FILE = 'credits.jsonl'
export const PIXABAY_KEY_FILE = join(homedir(), '.config/media-hub', 'pixabay.key')

const PIXABAY_API = 'https://pixabay.com/api/'
const LICENSE = 'Pixabay Content License'
const MAX_BYTES = 20 * 1024 * 1024
const IMAGE_TYPES = new Set(['all', 'photo', 'illustration', 'vector'])
const ORIENTATIONS = new Set(['all', 'horizontal', 'vertical'])
const SIZE_ORDER = ['large', 'fullHd', 'web', 'preview', 'original']

export function readPixabayKey(keyFile = PIXABAY_KEY_FILE) {
  try { return readFileSync(keyFile, 'utf8').trim() } catch { return '' }
}

const missingKey = () => '还没有配置 Pixabay key：把免费 key 写进 ~/.config/media-hub/pixabay.key（权限 600），在 Pixabay 官网申请一次即可'

const text = (v) => String(v ?? '').trim()
const count = (v, fallback, min, max) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback
}
const assetSlug = (s) => text(s).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)

function toCandidate(hit) {
  const urls = {
    preview: text(hit.previewURL),
    web: text(hit.webformatURL),
    large: text(hit.largeImageURL),
    fullHd: text(hit.fullHDURL),
    original: text(hit.imageURL),
  }
  if (!Object.values(urls).some(Boolean)) return null
  return {
    photoId: text(hit.id),
    pageUrl: text(hit.pageURL),
    author: text(hit.user) || 'Pixabay',
    license: LICENSE,
    tags: text(hit.tags),
    width: Number(hit.imageWidth) || 0,
    height: Number(hit.imageHeight) || 0,
    urls: Object.fromEntries(Object.entries(urls).filter(([, url]) => url)),
  }
}

function apiError(resp, out) {
  const detail = text(out?.error || out?.message || out?.msg)
  return `Pixabay 检索失败（HTTP ${resp.status}）${detail ? `：${detail}` : ''}`
}


export async function searchStock(query, {
  key = '', keyFile = PIXABAY_KEY_FILE, limit = 5,
  imageType = 'photo', orientation = '', page = 1,
  fetchImpl = globalThis.fetch, timeoutMs = 20_000, signal = null,
} = {}) {
  const q = text(query).slice(0, 100)
  if (!q) throw new Error('缺少英文检索词')
  const apiKey = text(key) || readPixabayKey(keyFile)
  if (!apiKey) throw new Error(missingKey())
  const type = IMAGE_TYPES.has(imageType) ? imageType : 'photo'
  const orient = ORIENTATIONS.has(orientation) ? orientation : ''
  const want = count(limit, 5, 1, 5)
  const url = new URL(PIXABAY_API)
  url.searchParams.set('key', apiKey)
  url.searchParams.set('q', q)
  url.searchParams.set('image_type', type)
  url.searchParams.set('safesearch', 'true')
  url.searchParams.set('lang', 'en')
  url.searchParams.set('per_page', String(Math.max(3, want)))
  url.searchParams.set('page', String(count(page, 1, 1, 100)))
  if (orient && orient !== 'all') url.searchParams.set('orientation', orient)

  const timeout = AbortSignal.timeout(timeoutMs)
  let resp
  try {
    resp = await fetchImpl(url, { signal: signal ? AbortSignal.any([timeout, signal]) : timeout })
  } catch (e) {
    throw new Error(`Pixabay 检索失败：${e?.message || e}`)
  }
  const out = await resp.json().catch(() => ({}))
  if (!resp.ok) throw new Error(apiError(resp, out))
  return (Array.isArray(out.hits) ? out.hits : []).map(toCandidate).filter(Boolean).slice(0, want)
}


export function pickStockCandidate(candidates, pick) {
  const list = Array.isArray(candidates) ? candidates : []
  if (pick === undefined || pick === null || pick === '') return list[0] || null
  const want = text(pick)
  const byId = list.find((c) => text(c?.photoId) === want)
  if (byId) return byId
  const n = Number(want)
  return Number.isInteger(n) && n >= 1 && n <= list.length ? list[n - 1] : null
}

function downloadChoice(candidate, prefer = 'large') {
  const urls = candidate?.urls || {}
  const order = [prefer, ...SIZE_ORDER.filter((size) => size !== prefer)]
  for (const size of order) {
    if (urls[size]) return { size, url: urls[size] }
  }
  return null
}

function headerOf(resp, name) {
  const headers = resp?.headers
  if (headers?.get) return text(headers.get(name))
  return text(headers?.[name] || headers?.[name.toLowerCase()])
}

function imageExt(buf) {
  if (buf.length > 3 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png'
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg'
  if (buf.length > 11 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return '.webp'
  if (buf.length > 5 && buf.toString('ascii', 0, 4) === 'GIF8') return '.gif'
  return ''
}

function stockFileName(query, candidate, { name = '', now = Date.now(), seed = randomBytes(3).toString('hex') } = {}) {
  const base = `${assetSlug(name || query) || 'stock'}-${assetSlug(candidate?.photoId) || 'photo'}-${now.toString(36)}-${seed}`
  return base.slice(0, 120)
}

function appendCredit(root, dir, record) {
  const creditDir = join(root, dir)
  mkdirSync(creditDir, { recursive: true })
  appendFileSync(join(creditDir, STOCK_CREDIT_FILE), `${JSON.stringify(record)}\n`)
}


export async function fetchStockImage(candidate, {
  root = ROOT, dir = MATERIAL_DIR, query = '', name = '', size = 'large',
  fetchImpl = globalThis.fetch, timeoutMs = 60_000, signal = null,
  now = Date.now(), seed = randomBytes(3).toString('hex'),
} = {}) {
  const choice = downloadChoice(candidate, size)
  if (!choice) return { ok: false, error: '这张候选没有可下载的图片地址' }
  let url
  try { url = new URL(choice.url) } catch { return { ok: false, error: '候选图片地址不合法' } }
  if (!['http:', 'https:'].includes(url.protocol)) return { ok: false, error: '候选图片地址只支持 http(s)' }

  let resp
  try {
    const timeout = AbortSignal.timeout(timeoutMs)
    resp = await fetchImpl(url, { signal: signal ? AbortSignal.any([timeout, signal]) : timeout })
  } catch (e) {
    return { ok: false, error: `图片下载失败：${e?.message || e}` }
  }
  if (!resp?.ok) return { ok: false, error: `图片下载失败（HTTP ${resp?.status || '未知'}）` }
  const buf = Buffer.from(await resp.arrayBuffer())
  if (!buf.length) return { ok: false, error: '下载的图片为空' }
  if (buf.length > MAX_BYTES) return { ok: false, error: `这张 ${(buf.length / 1024 / 1024).toFixed(1)}MB，上限 20MB` }
  const contentType = headerOf(resp, 'content-type')
  const mime = text(contentType).split(';')[0].toLowerCase()
  if (mime && !mime.startsWith('image/')) return { ok: false, error: `下载内容不是图片（${mime}）` }
  const ext = imageExt(buf)
  if (!ext) return { ok: false, error: `下载内容不是图片（${mime || '未知类型'}）` }

  const relDir = text(dir).replace(/^\/+|\/+$/g, '') || MATERIAL_DIR
  if (relDir.split('/').includes('..')) return { ok: false, error: '素材目录不合法' }
  const file = `${relDir}/${stockFileName(query, candidate, { name, now, seed })}${ext}`
  const abs = join(root, file)
  mkdirSync(join(root, relDir), { recursive: true })
  writeFileSync(abs, buf)

  const credit = {
    source: 'pixabay',
    photoId: text(candidate?.photoId),
    pageUrl: text(candidate?.pageUrl),
    author: text(candidate?.author) || 'Pixabay',
    license: text(candidate?.license) || LICENSE,
    fetchedAt: new Date(now).toISOString(),
    query: text(query),
    file,
    bytes: buf.length,
    size: choice.size,
    width: Number(candidate?.width) || 0,
    height: Number(candidate?.height) || 0,
  }
  try {
    appendCredit(root, relDir, credit)
  } catch (e) {
    rmSync(abs, { force: true })
    return { ok: false, error: `credit 记录写入失败：${e?.message || e}` }
  }
  return { ok: true, file, bytes: buf.length, credit }
}
