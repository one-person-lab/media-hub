
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { normalizeProduct, readProducts } from './products-core.mjs'
import { activeTarget } from '../config/active-target.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const DIR_REL = 'config/targets'


const loaded = new Map()
const preloadedRoots = new Set()

function preload(root) {
  if (preloadedRoots.has(root)) return
  preloadedRoots.add(root)
  const dir = join(root, DIR_REL)
  if (!existsSync(dir)) return
  const require = createRequire(import.meta.url)
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.mjs') && n !== 'example.mjs')) {
    const abs = join(dir, f)
    try {
      loaded.set(abs, require(abs).default || null)
    } catch {
      loaded.set(abs, null)
    }
  }
}


export function targetByFile(targetFile, { root = ROOT } = {}) {
  const file = String(targetFile || '').trim()
  if (!file) return null
  preload(root)
  const abs = join(root, DIR_REL, file)
  if (!loaded.has(abs)) throw new Error(`品牌详情指向的推广对象文件不存在：${DIR_REL}/${file}`)
  return loaded.get(abs)
}


export function miniprogramUrl(target) {
  const url = String(target?.landing?.byPlatform?.['公众号']?.url || '').trim()
  return url.startsWith('#小程序://') ? url : ''
}


export function weappForProduct(name, { root = ROOT } = {}) {
  const { products } = readProducts(root)
  const p = products.find((x) => x.name === String(name || '').trim())
  if (!p) return ''
  const own = String(p.weapp || '').trim()
  if (own.startsWith('#小程序://')) return own
  return miniprogramUrl(targetByFile(p.target, { root }))
}


export function listWeappUrls({ root = ROOT } = {}) {
  const { products } = readProducts(root)
  const out = []
  const seen = new Set()
  for (const p of products) {
    if (!(p.kind || '').includes('小程序')) continue
    const url = weappForProduct(p.name, { root })
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push(url)
  }
  return out
}


function pickFromPool(pool, seed) {
  if (!pool.length) return ''
  if (pool.length === 1) return pool[0]
  const s = String(seed || '')
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return pool[h % pool.length]
}


export function pickWeappForMp({ product = '', seed = '', root = ROOT } = {}) {
  const name = String(product || '').trim()
  if (name) {
    const own = weappForProduct(name, { root })
    if (own) return own
  }
  const pool = listWeappUrls({ root })
  const picked = pickFromPool(pool, seed)
  if (!picked) {
    throw new Error('公众号贴图必须挂小程序，但品牌详情里还没有可挂的小程序地址')
  }
  return picked
}


export function targetForProduct(name, { root = ROOT } = {}) {
  const { products } = readProducts(root)
  const p = products.find((x) => x.name === String(name || '').trim())
  return p ? targetByFile(p.target, { root }) : null
}


export function targetForDraft(md, { root = ROOT } = {}) {
  const raw = String(md).match(/^- (?:品牌|归属品牌)：(.+)$/m)
  const line = normalizeProduct(raw ? raw[1] : '')
  if (!line) return { target: activeTarget, product: '' }
  if (line.includes('/')) {
    throw new Error(`「品牌」写了两个（${line}）：一稿一品牌，改成一个再推`)
  }
  const { products } = readProducts(root)
  if (!products.some((p) => p.name === line)) {
    throw new Error(`「品牌」与品牌详情不一致：${line} · 去「品牌」页添加或改成详情里的名字`)
  }
  return { target: targetByFile(products.find((p) => p.name === line).target, { root }), product: line }
}
