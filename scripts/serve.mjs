#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createReadStream, existsSync, readdirSync, statSync, watch } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createApiHandler, watchDataDirs, ensureGeneratedData, isRemoteMode, writeEndpointFile } from './server-core.mjs'
import { hydrateUsersFromPg } from './users-db.mjs'
import { hydrateCreditsFromPg } from './credits-core.mjs'
import { humanize } from './error-catalog.mjs'
import { startScheduled } from './auto-run.mjs'
import { createDelegationService } from './delegation/service.mjs'
import { distBuiltAtMs, markBuildInfo } from './build-info-core.mjs'

const ROOT = join(import.meta.dirname, '..')
const DIST = join(ROOT, 'dist')
const PUBLIC = join(ROOT, 'public')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
}

function json(res, code, obj) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.statusCode = code
  res.end(JSON.stringify(humanize(obj)))
}


function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}


let build = null

function ensureBuilt(logger) {
  if (existsSync(join(DIST, 'index.html'))) return 'ready'
  if (build?.state === 'running') return 'running'
  logger.info('[build] 界面还没构建，开始构建（首次约一分钟）')
  build = { state: 'running', detail: '' }
  const child = spawn('npm', ['run', 'build'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
  const collect = (c) => (build.detail = (build.detail + c).slice(-1500))
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
  child.on('error', (e) => (build = { state: 'failed', detail: `构建起不来：${e.message}` }))
  child.on('close', (code) => {
    build = existsSync(join(DIST, 'index.html'))
      ? { state: 'ready', detail: '' }
      : { state: 'failed', detail: build.detail || `构建没出产物（退出码 ${code}）` }
    if (build.state === 'ready') markBuilt()
    logger.info(`[build] ${build.state}`)
  })
  return build.state
}


function buildReason(detail) {
  const lines = String(detail || '').split('\n').map((l) => l.trim()).filter(Boolean)
  return (lines.find((l) => /error|Error|失败|ENOENT|EPERM/.test(l)) || lines.pop() || '界面构建失败').slice(0, 300)
}


function distBuiltAt() {
  return distBuiltAtMs(ROOT)
}

function markBuilt() {
  try {
    markBuildInfo(ROOT)
  } catch {  }
}


function srcIsNewerThanDist() {
  const stamp = distBuiltAt()
  const hit = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'generated.json') continue 
      const p = join(dir, e.name)
      if (e.isDirectory() ? hit(p) : statSync(p).mtimeMs > stamp) return true
    }
    return false
  }
  return hit(join(ROOT, 'src')) || statSync(join(ROOT, 'index.html')).mtimeMs > stamp
}


function startLiveBuild({ logger, onRebuilt }) {
  const MAX_RERUN = 6
  let child = null
  let timer = null
  let dirty = false
  let reruns = 0
  let last = { state: 'idle', detail: '' }

  function schedule() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => ((timer = null), run()), 400)
  }

  function run() {
    if (child) return (dirty = true)
    last = { state: 'running', detail: '' }
    child = spawn(join(ROOT, 'node_modules', '.bin', 'vite'), ['build'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
    const collect = (c) => (last.detail = (last.detail + c).slice(-4000))
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.on('error', (e) => {
      child = null
      last = { state: 'failed', detail: `构建起不来：${e.message}` }
      logger.info(`[live] ${last.detail}`)
    })
    child.on('close', (code) => {
      child = null
      const ok = code === 0 && existsSync(join(DIST, 'index.html'))
      last = ok ? { state: 'ready', detail: '' } : { state: 'failed', detail: last.detail || `构建没出产物（退出码 ${code}）` }
      if (ok) markBuilt()
      logger.info(ok ? '[live] 界面已重建' : `[live] 构建失败：${buildReason(last.detail)}`)
      
      
      if (ok && dirty && ++reruns < MAX_RERUN) return schedule()
      reruns = 0
      dirty = false
      if (ok) onRebuilt?.() 
    })
  }

  
  function distState() {
    if (existsSync(join(DIST, 'index.html'))) return 'ready'
    if (last.state === 'failed') return 'failed'
    if (!child && !timer) schedule()
    return 'running'
  }

  
  
  const isSource = (file) => /\.(vue|ts|css|svg)$/.test(String(file))
  try {
    watch(join(ROOT, 'src'), { recursive: true }, (_event, file) => {
      if (isSource(file)) schedule()
    })
    
    
    
    
  } catch (e) {
    logger.info(`[live] 源码监听未挂载：${e.message}`)
  }
  if (srcIsNewerThanDist()) schedule()

  return { distState, detail: () => last.detail }
}


export function pendingPage(state, reason) {
  const card = state === 'failed'
    ? `<h1>界面构建失败</h1><p>${esc(reason)}</p><button onclick="location.reload()">重试</button>`
    : '<h1>界面正在准备</h1><p>首次打开需要构建界面，通常不到一分钟，完成后将自动跳转。</p>'
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${state === 'failed' ? '' : '<meta http-equiv="refresh" content="5">'}
<title>创作者增长平台</title>
<style>body{margin:0;background:#f7efe1;color:#111;display:grid;place-items:center;min-height:100vh;
font:15px/1.7 -apple-system,"PingFang SC","Hiragino Sans GB",sans-serif}
.card{background:#fffcf5;border:2px solid #111;border-radius:12px;box-shadow:4px 4px 0 #111;
padding:28px 30px;max-width:30rem;text-align:center}
h1{font-size:19px;margin:0 0 10px}p{margin:0 0 18px;color:#4a4438;font-size:13.5px;word-break:break-word}
button{font:inherit;font-weight:700;padding:9px 20px;border:2px solid #111;border-radius:999px;
background:#ffe89b;cursor:pointer}</style></head><body><div class="card">${card}</div></body></html>`
}


export function resolveStaticFile(pathname, bases = [DIST, PUBLIC]) {
  let escaped = true
  for (const base of bases) {
    const file = normalize(join(base, pathname))
    if (file === base || !file.startsWith(base + sep)) continue
    escaped = false
    if (existsSync(file) && !statSync(file).isDirectory()) return { file }
  }
  return escaped ? { forbidden: true } : { miss: true }
}


export function isAssetPath(pathname) {
  const ext = extname(pathname)
  return ext !== '' && ext !== '.html' && ext !== '.htm'
}


export async function createWorkbenchServer({ logger = { info: (m) => console.log(m) }, liveBuild, schedule = true } = {}) {
  ensureGeneratedData(logger)
  try {
    const h = await hydrateUsersFromPg()
    if (!h.skipped) logger.info(`[serve] 用户已从 Postgres 灌入（${h.count}）`)
    const c = await hydrateCreditsFromPg()
    if (!c.skipped) logger.info(`[serve] 积分/订单已从 Postgres 灌入（账 ${c.credits} / 单 ${c.orders}）`)
  } catch (e) {
    logger.info(`[serve] Postgres 灌入失败：${e?.message || e}`)
    throw e
  }
  
  let delegate = null
  const api = createApiHandler({ logger, getDelegate: () => delegate })
  watchDataDirs(() => api.refresh(), logger)
  const builder = liveBuild
    ? startLiveBuild({ logger, onRebuilt: liveBuild.onRebuilt })
    : { distState: () => ensureBuilt(logger), detail: () => build?.detail ?? '' }
  const { distState, detail } = builder

  
  function pending(res, state) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.statusCode = 503
    res.end(pendingPage(state, state === 'failed' ? buildReason(detail()) : ''))
  }

  function serveStatic(req, res) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    
    const state = distState()
    if (state !== 'ready') return pending(res, state)
    const path = decodeURIComponent(new URL(req.url || '/', 'http://media-hub.local').pathname)
    const userPublic = api.userPublicDir?.(req)
    const bases = userPublic ? [userPublic, DIST, PUBLIC] : [DIST, PUBLIC]
    const found = resolveStaticFile(path, bases)
    if (found.forbidden) return json(res, 403, { ok: false, error: 'forbidden' })
    
    
    if (!api.assetAllowed(req, path)) return json(res, 401, { ok: false, error: '请先登录' })
    
    
    if (!found.file && isAssetPath(path)) {
      logger.info(`[serve] 资源缺件：${path}`)
      return json(res, 404, { ok: false, error: `not found: ${path}` })
    }
    const file = found.file ?? join(DIST, 'index.html') 
    res.setHeader('Content-Type', MIME[extname(file)] || 'application/octet-stream')
    createReadStream(file).pipe(res)
  }

  const server = createServer((req, res) => api.handle(req, res, () => serveStatic(req, res)))
  
  
  let scheduled = false
  let scheduledApi = null
  server.on('listening', () => {
    const port = server.address()?.port
    if (!port) return
    const ep = writeEndpointFile(port, logger)
    if (scheduled) return
    scheduled = true
    
    if (isRemoteMode()) {
      logger.info('[serve] 网页版：不定时（采集、检测、存草稿都归桌面客户端）')
      return
    }
    
    delegate = createDelegationService({
      root: ROOT,
      port,
      token: ep?.token || api.localToken?.() || '',
      refresh: () => api.refresh(),
      logger,
    })
    
    if (!schedule) return
    scheduledApi = startScheduled({ root: ROOT, port, logger, run: delegate.scheduledRun, extraJobs: delegate.extraJobs })
  })
  
  const releaseScheduler = () => {
    scheduledApi?.stop?.()
    delegate?.stop?.()
  }
  process.once('SIGTERM', releaseScheduler)
  process.once('SIGINT', releaseScheduler)
  return server
}


if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const PORT = Number(process.env.PORT) || 5173
  
  
  const HOST = process.env.WORKBENCH_HOST || '127.0.0.1'
  const server = await createWorkbenchServer()
  server.listen(PORT, HOST, () => {
    console.log(`[serve] 工作台已就绪：http://localhost:${PORT}（采集扩展默认连 5173，监听 ${HOST}）`)
    if (!existsSync(join(DIST, 'index.html'))) console.log('[serve] dist/ 还没构建：第一次打开界面会自己构建，建好那页自动刷新')
  })
}
