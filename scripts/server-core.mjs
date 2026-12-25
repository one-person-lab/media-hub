#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process'
import { createPublishedLinkRoute } from './routes/published-link-route.mjs'
import { createArticleStatusRoute } from './routes/article-status-route.mjs'
import { nodeExecutable, nodeEnv } from './desktop/node-runtime.mjs'
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { createReadStream, existsSync, readFileSync, writeFileSync, appendFileSync, renameSync, mkdirSync, readdirSync, rmSync, statSync, watch as fsWatch } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  scheduleNote, prepareXhsPublish, buildPublishPreview, markDraftPushed, writeArticleText,
} from './collect-note-core.mjs'
import { holdJob } from './run-jobs.mjs'
import { accountCatalog, renameAccount, setAccountGroup, setAccountPublishMode, encodeNicknameSignal, readAccounts } from './accounts-core.mjs'
import { readGroups, addGroup, renameGroup, deleteGroup } from './account-groups-core.mjs'
import { readViralConfig, writeViralConfig, SUPPORTED_PLATFORMS } from './viral-config-core.mjs'
import { readBenchConfig, writeBenchConfig, SUPPORTED_PLATFORMS as BENCH_SUPPORTED_PLATFORMS } from './benchmark-config-core.mjs'
import { readFavoritesConfig, writeFavoritesConfig } from './favorites-config-core.mjs'
import { addSkill, listImportable, readCapJson } from './skills-core.mjs'
import { checkEnv } from './env-core.mjs'
import { runSelfCheck } from './selfcheck.mjs'
import { humanize, classify, egoResult, labelOf, loginEvidenceOf, stepHint, hintFor } from './error-catalog.mjs'
import { GUARD_DENIED, corsHeaders, isMutating, originAllowed } from './api-guard-core.mjs'
import { handleOpsAdmin, isOpsAdminPath } from './routes/ops-admin.mjs'
import { createLocalBrowserRoutes } from './routes/local-browser-route.mjs'
import {
  SESSION_COOKIE, verifySession, parseCookies, findById, sessionSecret,
  readUsers, writeUsers,
} from './auth-core.mjs'
import { mailConfigured } from './mail-core.mjs'
import { githubConfigured } from './github-auth-core.mjs'
import { googleConfigured } from './google-auth-core.mjs'
import { wechatConfigured } from './wechat-auth-core.mjs'
import { createAuthRoutes, AUTH_ROUTES, openSignup } from './routes/auth-route.mjs'
import { guestStaticOk } from './guest-core.mjs'
import { DOWNLOAD_PREFIX, allowedDownload, downloadItems } from './download-core.mjs'
import { pkgVersion, readBuildInfo } from './build-info-core.mjs'
import { createPushRoutes } from './routes/push-route.mjs'
import { loadEnvFile } from './dotenv-lite.mjs'
import { readRuns } from './collect-runs.mjs'
import { canAfford, costOf, spend, peekBalance, memberStatus } from './credits-core.mjs'
import { wechatPayConfigured } from './wechat-pay-core.mjs'
import { createCreditsRoutes } from './routes/credits-route.mjs'
import { createDesktopAdminRoutes } from './routes/desktop-admin-route.mjs'
import { createCreationSettingsRoute } from './routes/creation-settings-route.mjs'
import { createLlmCreateRoutes } from './routes/llm-create-route.mjs'
import { createJobsRoutes } from './routes/jobs-route.mjs'
import { createImageTemplateRoute } from './routes/image-template-route.mjs'
import { createCollectRoutes } from './routes/collect-route.mjs'
import { readDelegations, planDelegation, delegationDict, upsertDelegation, removeDelegation, setEnabled, recentRuns, busyEpisodeText, delegateQueues } from './delegate-core.mjs'
import { resolveContentRoot, storeDir } from './data-root.mjs'
import { TIERS, capabilitiesOf, gateVerdict, gatePayload, GATES } from './entitlement-core.mjs'
import { touchUser, markActivation, inviteCodeOf, inviteUrlOf } from './analytics-core.mjs'
import { createCloudRoutes, CLOUD_PUBLIC_PATHS, cloudBaseUrl, clearCloudSession, readCloudSession, updateCloudSession } from './routes/cloud-route.mjs'
import {
  resolveWorkspace, ensureUserWorkspace, withWorkspace, activeWorkspace, activeWorkspaceRoot, userWorkspaceRoot,
} from './user-workspace.mjs'


const ROOT = process.env.MEDIA_HUB_ROOT || join(import.meta.dirname, '..')
const CONTENT = resolveContentRoot(ROOT)


loadEnvFile(ROOT)


const maskEmail = (raw) => {
  const e = String(raw || '')
  const at = e.indexOf('@')
  if (at < 1) return '（邮箱异常）'
  return `${e.slice(0, Math.min(2, at))}***${e.slice(at)}`
}


const EGO_BIN = process.env.EGO_BIN || 'ego-browser'


const REMOTE = process.env.WORKBENCH_REMOTE === '1'


export const isRemoteMode = () => REMOTE


export function writeEndpointFile(port, logger = { info: (m) => console.log(m) }) {
  const file = join(ROOT, 'metrics', 'server.json')
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    const token = randomBytes(16).toString('hex')
    writeFileSync(tmp, JSON.stringify({ port, url: `http://127.0.0.1:${port}`, pid: process.pid, startedAt: Date.now(), token }, null, 1))
    renameSync(tmp, file)
    selfPort = port
    selfToken = token
    return { port, token }
  } catch (e) {
    logger.info(`[serve] 端口文件没写成：${e.message}`)
    return { port, token: '' }
  }
}


let selfPort = 0
let selfToken = ''
const agentEnv = () => (selfPort ? { MEDIA_HUB_PORT: String(selfPort), ...(selfToken ? { MEDIA_HUB_TOKEN: selfToken } : {}) } : {})


const clientDownloadUrl = () => process.env.WORKBENCH_DOWNLOAD_URL || 'https://github.com/one-person-lab/media-hub'


function downloadFile(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { ok: false, error: 'GET only' })
  let name = ''
  try {
    name = decodeURIComponent(url.pathname.slice(DOWNLOAD_PREFIX.length))
  } catch {
    
  }
  const file = allowedDownload(ROOT, name)
  if (!file) return json(res, 404, { ok: false, error: 'not found' })
  const size = statSync(file).size
  for (const [k, v] of Object.entries({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${name}"`,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=300',
  })) res.setHeader(k, v)
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''))
  let start = 0
  let end = size - 1
  let partial = false
  if (m) {
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2] || 0))
    end = m[1] && m[2] ? Number(m[2]) : size - 1
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      res.setHeader('Content-Range', `bytes */${size}`)
      return json(res, 416, { ok: false, error: 'range not satisfiable' })
    }
    end = Math.min(end, size - 1)
    partial = true
  }
  res.setHeader('Content-Length', end - start + 1)
  if (partial) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
  res.statusCode = partial ? 206 : 200
  if (req.method === 'HEAD') return res.end()
  createReadStream(file, { start, end }).pipe(res)
}


const CLIENT_ONLY_ROUTES = new Set([
  '/__run-script', '/__stop-script', '/__collect', '/__script', '/__viral-search', '/__benchmark-search',
  '/__login-qr', '/__login-signal', '/__press-params', '/__publish-preview', '/__publish-signal',
  '/__push', '/__autopublish', '/__card', '/__template-thumb', '/__image-template', '/__clone-visual', '/__video-harvest',
  '/__env', '/__selfcheck', '/__extension-path', '/__users', '/__auto-run', '/__skills', '/__credit-orders',
  '/__storage', '/__storage/clear-cache', '/__check-update', '/__published-link', '/__article-status',
])


export function clampGenTimeoutMs(raw) {
  const DEFAULT_MS = 25 * 60_000
  const MIN_MS = 5 * 60_000
  const MAX_MS = 120 * 60_000
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MS
  const ms = n < MIN_MS ? n * 60_000 : n
  return Math.min(MAX_MS, Math.max(MIN_MS, ms))
}

function json(res, code, obj) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.statusCode = code
  
  res.end(JSON.stringify(humanize(obj)))
}


function authJson(res, status, obj) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.statusCode = status
  res.end(JSON.stringify(obj))
}

function readBody(req, limit = Infinity) {
  return new Promise((resolveBody, reject) => {
    let body = ''
    let size = 0
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      size += Buffer.byteLength(chunk)
      if (size <= limit) body += chunk
      else reject(new Error('内容过长，请精简后重试'))
    })
    req.on('end', () => resolveBody(body))
    req.on('error', reject)
  })
}

function errText(e) {
  return String(e?.message || e)
}


function genDataErrorText(out) {
  const lines = String(out).split('\n').map((l) => l.trim()).filter(Boolean)
  const msg = lines.find((l) => /^Error:/i.test(l)) || lines.find((l) => !/^at /.test(l)) || ''
  return (msg.replace(/^Error:\s*/i, '') || 'gen:data 失败，未提供出原因').slice(0, 300)
}


const dataBuild = { running: false, failed: null, byUser: new Map() }

function buildEnvForWorkspace(workspaceRoot) {
  const env = nodeEnv()
  if (workspaceRoot) env.MEDIA_HUB_USER_WORKSPACE = workspaceRoot
  else delete env.MEDIA_HUB_USER_WORKSPACE
  return env
}


function genDataOnce(workspaceRoot = '') {
  const key = workspaceRoot || ''
  const slot = key ? (dataBuild.byUser.get(key) || { running: false, failed: null }) : dataBuild
  if (key) dataBuild.byUser.set(key, slot)
  slot.running = true
  try {
    const r = spawnSync(nodeExecutable, ['scripts/build-data.mjs'], {
      cwd: ROOT, encoding: 'utf8', windowsHide: true, env: buildEnvForWorkspace(workspaceRoot),
    })
    if (r.error) slot.failed = { detail: `gen:data 起不来：${r.error.message}`, code: null }
    else if (r.status === 0) slot.failed = null
    else slot.failed = { detail: genDataErrorText(`${r.stdout || ''}${r.stderr || ''}`), code: r.status }
    return slot.failed ? { ok: false, ...slot.failed } : { ok: true }
  } finally {
    slot.running = false
  }
}


function generatedFingerprint(generatedPath = join(ROOT, 'src/data/generated.json')) {
  try {
    const j = JSON.parse(readFileSync(generatedPath, 'utf8'))
    delete j.generatedAt
    return createHash('sha256').update(JSON.stringify(j)).digest('base64url').slice(0, 16)
  } catch {
    return null
  }
}


export function createGenDataRefresher(logger, onData, onError) {
  const queues = new Map()
  function stateFor(ws) {
    const key = ws || ''
    if (!queues.has(key)) {
      queues.set(key, {
        timer: null, running: false, pending: false,
        lastFingerprint: generatedFingerprint(ws ? join(ws, 'generated.json') : join(ROOT, 'src/data/generated.json')),
      })
    }
    return queues.get(key)
  }
  function schedule(workspaceRoot) {
    let ws = workspaceRoot || ''
    if (!ws) {
      const cur = activeWorkspace()
      if (cur?.isolated && cur.workspaceRoot) ws = cur.workspaceRoot
    }
    
    if (REMOTE && !ws) return
    const st = stateFor(ws)
    if (st.timer) clearTimeout(st.timer)
    st.timer = setTimeout(() => run(ws), 1200)
  }
  function run(ws) {
    const st = stateFor(ws)
    if (st.running) {
      st.pending = true
      return
    }
    st.running = true
    const child = spawn(nodeExecutable, ['scripts/build-data.mjs'], {
      cwd: ROOT, windowsHide: true, env: buildEnvForWorkspace(ws),
    })
    let out = ''
    child.on('error', () => { out = '无法刷新工作区，请重启客户端后再试' })
    child.stdout.on('data', (c) => (out = (out + c).slice(-8000)))
    child.stderr.on('data', (c) => (out = (out + c).slice(-8000)))
    child.on('close', (code) => {
      st.running = false
      const slot = ws ? (dataBuild.byUser.get(ws) || { failed: null }) : dataBuild
      if (ws) dataBuild.byUser.set(ws, slot)
      if (code === 0) {
        const recovering = !!slot.failed
        slot.failed = null
        const genPath = ws ? join(ws, 'generated.json') : join(ROOT, 'src/data/generated.json')
        const fp = generatedFingerprint(genPath)
        if (!recovering && fp && fp === st.lastFingerprint) {
          logger.info('[data] gen:data 重建完成，内容没变，不刷新界面')
        } else {
          st.lastFingerprint = fp
          logger.info(`[data] gen:data 已自动刷新${ws ? `（用户工作区）` : ''}`)
          onData?.()
        }
      } else {
        slot.failed = { detail: genDataErrorText(out), code }
        logger.info(`[data] gen:data 失败（exit ${code}）：${slot.failed.detail}`)
        onError?.(slot.failed.detail)
      }
      if (st.pending) {
        st.pending = false
        schedule(ws)
      }
    })
  }
  return schedule
}


export function ensureGeneratedData(logger) {
  if (REMOTE) {
    logger.info('[data] 网页版按用户工作区重建，启动时不扫共享盘')
    return
  }
  if (!genDataOnce().ok) logger.info(`[data] gen:data 失败：${dataBuild.failed?.detail}`)
}


const BOOKKEEPING_FILE = /^(auto-run-lock\.json|server\.json)(\.\d+\.tmp)?$/
export function watchDataDirs(onChange, logger) {
  const watchers = []
  for (const dir of ['content', 'config', 'metrics']) {
    const abs = join(ROOT, dir)
    if (!existsSync(abs)) continue
    try {
      watchers.push(fsWatch(abs, { recursive: true }, (_event, file) => {
        if (!file) return
        const name = String(file)
        if (name.startsWith('.')) return
        if (BOOKKEEPING_FILE.test(name.split('/').pop())) return
        
        
        try { if (statSync(join(abs, name)).isDirectory()) return } catch {}
        onChange()
      }))
    } catch {
      logger?.info(`[data] watch ${dir}/ 失败，该目录改动需手动刷新`)
    }
  }
  return () => { for (const w of watchers) w.close() }
}


const SYNC_STOP_FILE = '/tmp/media-hub-sync-stop'

const SYNC_PROGRESS_FILE = '/tmp/media-hub-run-progress.json'

const PRESS_PREVIEW = '/tmp/media-hub-publish-preview.png'
const PRESS_SIGNAL = '/tmp/media-hub-publish-signal'

const VIRAL_SEARCH_FILE = '/tmp/media-hub-viral-search.json'

const BENCH_SEARCH_FILE = '/tmp/media-hub-benchmark-search.json'
const readRunProgress = (task, file = SYNC_PROGRESS_FILE) => {
  try {
    const p = JSON.parse(readFileSync(file || SYNC_PROGRESS_FILE, 'utf8'))
    return p && p.task === task ? p : null
  } catch {
    return null
  }
}
const readStopSignal = () => {
  try {
    return readFileSync(SYNC_STOP_FILE, 'utf8').trim()
  } catch {
    return ''
  }
}


export const SYNC_TASKS = {
  collect: { args: ['scripts/run-ego.mjs', 'scripts/collect-platforms.mjs'], timeoutMs: 8 * 60_000, argFlag: '--only' },
  viral: { args: ['scripts/run-ego.mjs', 'scripts/viral-collect.mjs'], timeoutMs: 60 * 60_000, argFlag: '--only' },
  
  'viral-search': { args: ['scripts/run-ego.mjs', 'scripts/viral-collect.mjs'], timeoutMs: 8 * 60_000, argFlag: '--search', argKind: 'platkw', argRequired: true },
  
  'viral-capture': { args: ['scripts/run-ego.mjs', 'scripts/viral-collect.mjs'], timeoutMs: 30 * 60_000, argFlag: '--capture', argRequired: true },
  
  favorites: { args: ['scripts/run-ego.mjs', 'scripts/favorites-collect.mjs'], timeoutMs: 8 * 60_000, argFlag: '--only' },
  
  'favorites-source': { args: ['scripts/run-ego.mjs', 'scripts/viral-collect.mjs', '--args', '--backfill-fav'], timeoutMs: 45 * 60_000 },
  benchmark: { args: ['scripts/run-ego.mjs', 'scripts/benchmark-collect.mjs'], timeoutMs: 25 * 60_000, argFlag: '--only' },
  
  'benchmark-search': { args: ['scripts/run-ego.mjs', 'scripts/benchmark-collect.mjs'], timeoutMs: 8 * 60_000, argFlag: '--search', argKind: 'platkw', argRequired: true },
  
  'benchmark-capture': { args: ['scripts/run-ego.mjs', 'scripts/benchmark-collect.mjs'], timeoutMs: 30 * 60_000, argFlag: '--capture', argKind: 'platid', argRequired: true },
  
  'benchmark-one': { args: ['scripts/run-ego.mjs', 'scripts/benchmark-collect.mjs'], timeoutMs: 3 * 60_000, argFlag: '--url', argKind: 'url', argRequired: true },
  'publish-check': { args: ['scripts/run-ego.mjs', 'scripts/publish-check.mjs'], timeoutMs: 12 * 60_000, argFlag: '--only' },
  
  'archive-published': { args: ['scripts/publish/archive-published.mjs'], timeoutMs: 10 * 60_000 },
  
  'archive-records': { args: ['scripts/publish/archive-published.mjs', '--records-only'], timeoutMs: 10 * 60_000 },
  
  'login-probe': { args: ['scripts/login-probe.mjs'], timeoutMs: 60_000, argFlag: '--only' },
  
  login: { args: ['scripts/run-ego.mjs', 'scripts/open-login.mjs'], timeoutMs: 6 * 60_000, argFlag: '--platform', argRequired: true },
  
  'login-new': { args: ['scripts/run-ego.mjs', 'scripts/open-login.mjs'], timeoutMs: 6 * 60_000, argFlag: '--platform', argKind: 'platform', argRequired: true, scriptArgs: ['--new'] },
  
  'open-backend': { args: ['scripts/run-ego.mjs', 'scripts/open-login.mjs'], timeoutMs: 60_000, argFlag: '--platform', argRequired: true, scriptArgs: ['--open'] },
  
  'press-publish': { args: ['scripts/run-ego.mjs', 'scripts/press-publish.mjs'], timeoutMs: 8 * 60_000, argFlag: '--platform', argRequired: true, scriptArgs: ['--confirm'] },
  
  'fetch-bin': { args: ['scripts/fetch-binaries.mjs'], timeoutMs: 35 * 60_000 },
  
  backup: { args: ['scripts/backup-push.mjs'], timeoutMs: 10 * 60_000 },
}


const TASK_CN = {
  collect: '数据复盘', viral: '爆款采集', 'viral-search': '搜爆款', 'viral-capture': '添加爆款', favorites: '同步收藏', 'favorites-source': '下载素材', benchmark: '对标采集', 'benchmark-one': '对标采集',
  'benchmark-search': '添加对标账号', 'benchmark-capture': '添加对标账号',
  'publish-check': '发布核对', 'archive-published': '发布归档', 'archive-records': '发布归档', 'login-probe': '登录检查', login: '账号授权', 'login-new': '账号授权', 'open-backend': '打开后台', 'press-publish': '直接发布',
  'fetch-bin': '组件下载', backup: '内容备份',
}
const taskCn = (t) => TASK_CN[t] || t


const ARG_RE = {
  url: /^https?:\/\/[^\s<>"'`]{1,500}$/,
  platform: /^[一-龥A-Za-z0-9-]{1,16}$/,
  kw: /^[一-龥A-Za-z0-9 ,，、]{1,160}$/,
  
  platkw: /^[a-z0-9-]+(,[a-z0-9-]+)*(@[a-z0-9-]+)?:[一-龥A-Za-z0-9 ,，、]{1,160}$/,
  key: /^[a-z0-9-]+(,[a-z0-9-]+)*$/,
  
  platid: /^[a-z0-9-]+:[A-Za-z0-9._~-]{1,120}(,[a-z0-9-]+:[A-Za-z0-9._~-]{1,120})*$/,
}
const ARG_ASK = {
  url: '链接得是 http(s) 开头的一条完整地址',
  platform: '参数只能是一个平台名',
  kw: '关键词只能是中文或英文词，几个词用逗号分开',
  platkw: '要先点名搜哪个平台，再写关键词',
  key: '参数只能是平台 key（小写字母/数字/短横线，逗号分隔）',
  platid: '要先点名平台，再写作者 id，几个账号用逗号分开',
}


export function loginSignalFile({ action, value }) {
  if (action === 'nickname') return encodeNicknameSignal(value)
  if (!['raise', 'cancel', 'quick', 'swap'].includes(action)) {
    throw new Error('action 只有 raise / cancel / quick / swap / nickname')
  }
  return action
}


export function scheduleGate(mode, at, now = Date.now()) {
  if (!['publish', 'schedule'].includes(mode)) throw new Error('mode 只有 publish / schedule')
  if (mode !== 'schedule') return ''
  const atText = String(at || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(atText)) throw new Error('定时发布要给「年-月-日 时:分」')
  const t = new Date(atText.replace(' ', 'T'))
  if (Number.isNaN(t.getTime())) throw new Error('无法解析该时间')
  if (t.getTime() < now + 5 * 60_000) throw new Error('定时发布的时间要留够 5 分钟，脚本跑到平台那边还要一会儿')
  return atText.replace('T', ' ')
}


let cardRendering = null
function runRender(args, { timeoutMs, label, busy, env }) {
  if (cardRendering) return Promise.reject(new Error(`「${cardRendering.label}」进行中，${busy}`))
  const wsRoot = activeWorkspaceRoot('')
  const childEnv = nodeEnv({ ...process.env, ...(wsRoot ? { MEDIA_HUB_USER_WORKSPACE: wsRoot } : {}), ...env })
  return new Promise((done, fail) => {
    const child = spawn(nodeExecutable, args, { cwd: ROOT, windowsHide: true, env: childEnv })
    cardRendering = { label }
    const releaseJob = holdJob('render', { label, startedAt: Date.now(), limitMs: timeoutMs, stop: () => child.kill('SIGKILL') })
    let out = ''
    const killer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('error', () => { out = '渲染未能启动，请重启客户端后再试' })
    child.stdout.on('data', (c) => (out += c))
    child.stderr.on('data', (c) => (out += c))
    child.on('close', (code) => {
      clearTimeout(killer)
      releaseJob()
      cardRendering = null
      done({ code, out })
    })
  })
}


const renderJson = (out) => {
  const m = out.match(/\{[\s\S]*\}\s*$/)
  return m ? JSON.parse(m[0]) : { ok: false, error: out.slice(-400) }
}


async function renderCardPages(jsonRel, pageIdx, { watermark = '' } = {}) {
  const args = ['scripts/run-ego.mjs', 'scripts/render-cards.mjs', '--args', '--card', jsonRel]
  if (pageIdx?.length) args.push('--only', pageIdx.map((i) => i + 1).join(','))
  if (watermark) args.push('--watermark', String(watermark))
  const n = pageIdx?.length || 12
  const { code, out } = await runRender(args, {
    timeoutMs: 90_000 + n * 60_000, label: '配图渲染', busy: '等结束后再存这一张',
  })
  const result = renderJson(out)
  if (code === 0 && result.ok) return { ...result, rel: jsonRel }
  throw new Error(result.error || `渲染失败（退出码 ${code}）：${out.slice(-300)}`)
}


async function renderTemplateThumbs(keys) {
  const args = ['scripts/run-ego.mjs', 'scripts/render-template-thumbs.mjs', '--args', '--templates', keys.join(',')]
  const { code, out } = await runRender(args, {
    timeoutMs: 90_000 + keys.length * 90_000, label: '模板预览图', busy: '等结束后再刷新预览图',
  })
  const result = renderJson(out)
  if (code === 0 && (result.ok || result.rendered?.length)) return result
  throw new Error('预览图生成失败，请刷新预览图')
}


async function renderClonePreview(b64) {
  const args = ['scripts/run-ego.mjs', 'scripts/render-clone-preview.mjs', '--args', '--b64', b64]
  const { code, out } = await runRender(args, {
    timeoutMs: 150_000, label: '配色预览', busy: '等结束后再看预览',
  })
  const result = renderJson(out)
  if (code === 0 && result.ok) return result
  throw new Error(result.error || `预览图生成失败（退出码 ${code}）：${out.slice(-300)}`)
}


export function createApiHandler({ logger, getDelegate = () => null }) {
  const sseClients = new Set()
  
  let chatPushedAt = 0
  const pushChatAnswer = (id, answer, force = false) => {
    const at = Date.now()
    if (!id || (!force && at - chatPushedAt < 60)) return
    chatPushedAt = at
    const body = `data: ${JSON.stringify({ type: 'chat-text', id, answer })}\n\n`
    for (const res of sseClients) res.write(body)
  }
  const refresh = createGenDataRefresher(
    logger,
    () => {
      for (const res of sseClients) res.write(`data: ${JSON.stringify({ type: 'data-refreshed' })}\n\n`)
    },
    
    (detail) => {
      for (const res of sseClients) {
        
        const body = humanize({ ok: false, code: 'data_read_failed', error: detail })
        res.write(`data: ${JSON.stringify({ type: 'data-error', error: body.error, action: body.action })}\n\n`)
      }
    },
  )
  
  let getSyncJob = () => null
  let syncBusyLabel = () => ''
  
  let zipped = { etag: '', buf: null }
  function sendJson(req, res, text) {
    const etag = `"${createHash('sha256').update(text).digest('base64url').slice(0, 16)}"`
    res.setHeader('ETag', etag)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Vary', 'Accept-Encoding, Cookie')
    if (String(req.headers['if-none-match'] || '').split(/\s*,\s*/).includes(etag)) {
      res.statusCode = 304
      return res.end()
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const wantsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))
    if (wantsGzip && text.length > 1024) {
      if (zipped.etag !== etag) zipped = { etag, buf: gzipSync(text, { level: 6 }) }
      res.setHeader('Content-Encoding', 'gzip')
      res.setHeader('Content-Length', zipped.buf.length)
      res.statusCode = 200
      return res.end(zipped.buf)
    }
    res.statusCode = 200
    res.end(text)
  }

  function generatedData(req, res) {
    const ws = activeWorkspace()
    const file = ws?.generatedPath || join(ROOT, 'src/data/generated.json')
    const wsRoot = ws?.isolated ? ws.workspaceRoot : ''
    const read = () => {
      try { return readFileSync(file, 'utf8') } catch { return null }
    }
    let body = read()
    const needsCatalogHydrate = (() => {
      if (!ws?.isolated || !body || !existsSync(join(ROOT, 'config/card-templates.json'))) return false
      try { return !JSON.parse(body).cardTemplates } catch { return true }
    })()
    if (body === null || needsCatalogHydrate) {
      const slot = wsRoot ? dataBuild.byUser.get(wsRoot) : dataBuild
      if (slot?.running || dataBuild.running) {
        if (body !== null) return sendJson(req, res, body)
        return json(res, 503, humanize({ ok: false, error: '数据正在重建，稍等一下再试' }))
      }
      if (ws?.isolated && ws.userId) ensureUserWorkspace(ws.userId)
      const retry = genDataOnce(wsRoot)
      body = read()
      if (body === null) {
        return json(res, 500, humanize({
          ok: false,
          code: 'data_read_failed',
          error: retry.ok ? '数据文件读不到，但重建这步没报错' : retry.detail,
        }))
      }
    }
    res.setHeader('Cache-Control', 'no-store')
    sendJson(req, res, body)
  }

  
  function events(req, res) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.write('retry: 3000\n\n')
    sseClients.add(res)
    req.on('close', () => sseClients.delete(res))
  }

  
  const creditGate = {
    ok: (req, scene) => ({ user: null, scene }),
    deny: () => {},
    charge: () => {},
  }

  const {
    collect, captureScriptApi, note, viral, viralSearch, benchmarkSearch, benchmark,
    draft, topic, saved, schedule, lesson, review, product, sameStyle,
    card, templateThumb, cloneVisual, videoHarvest, refine,
    favoriteSourcePending, teardownFavoritePending,
  } = createCollectRoutes({
    root: ROOT, content: CONTENT, logger, json, readBody, errText, refresh,
    getSyncJob: () => getSyncJob(), taskCn,
    creditOk: (req, scene) => creditGate.ok(req, scene),
    denyCredit: (res, gate) => creditGate.deny(res, gate),
    chargeCredits: (c, ok) => creditGate.charge(c, ok),
    VIRAL_SEARCH_FILE, BENCH_SEARCH_FILE,
    renderCardPages, renderTemplateThumbs, renderClonePreview,
    gate: gateCheck, noteActivation: noteActivationFor, tierOf: entitlementTier,
  })

  
  const push = createPushRoutes({
    root: ROOT,
    egoBin: EGO_BIN,
    logger,
    refresh,
    json,
    readBody,
    errText,
    prepareXhsPublish,
    markDraftPushed,
    scheduleNote,
    buildPublishPreview,
    syncBusyLabel: () => syncBusyLabel(),
    gate: gateCheck, activationUser: activationUserId, noteActivation: noteActivationFor,
  })
  const { autopublish, pushApi, previewApi } = push

  const {
    runScript, stopScript, runningJobsApi,
    loginSignal, loginQr, pressParams, publishPreview, publishSignal,
    getSyncJob: jobsGetSyncJob, syncBusyLabel: jobsSyncBusyLabel,
  } = createJobsRoutes({
    root: ROOT, logger, json, readBody, errText, refresh,
    SYNC_TASKS, taskCn, ARG_RE, ARG_ASK,
    SYNC_STOP_FILE, SYNC_PROGRESS_FILE, PRESS_PREVIEW, PRESS_SIGNAL,
    readRunProgress, readStopSignal, loginSignalFile, scheduleGate,
    favoriteSourcePending, teardownFavoritePending,
    getPushBusyLabel: () => push.pushBusyLabel(),
    gate: gateCheck, activationUser: activationUserId, noteActivation: noteActivationFor,
  })
  getSyncJob = jobsGetSyncJob
  syncBusyLabel = jobsSyncBusyLabel

  
  function localAgentOk(req) {
    const want = String(req.headers['x-workbench-token'] || '')
    const check = (t) => t.length > 0 && t.length === want.length && timingSafeEqual(Buffer.from(String(t)), Buffer.from(want))
    if (!want) return false
    
    if (check(selfToken)) return true
    try {
      return check(String(JSON.parse(readFileSync(join(ROOT, 'metrics/server.json'), 'utf8')).token || ''))
    } catch {
      return false
    }
  }

  

  
  async function articleApi(req, res) {
    try {
      if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
      const body = JSON.parse((await readBody(req)) || '{}')
      const r = writeArticleText(String(body.rel || ''), {
        title: body.title,
        copy: body.copy,
        ...(typeof body.weapp === 'string' ? { weapp: body.weapp } : {}),
      })
      refresh()
      return json(res, 200, { ok: true, ...r })
    } catch (e) {
      return json(res, 200, { ok: false, error: errText(e) })
    }
  }

  
  let cloudCapsCache = { at: 0, auth: null, pay: null }
  async function cloudRemoteCapabilities() {
    const fallback = { auth: { github: true, google: false, wechat: true, mail: true }, pay: { wechat: true } }
    if (cloudCapsCache.auth && Date.now() - cloudCapsCache.at < 5 * 60_000) {
      return { auth: cloudCapsCache.auth, pay: cloudCapsCache.pay || fallback.pay }
    }
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 2500)
    try {
      const resp = await fetch(`${cloudBaseUrl()}/__capabilities`, { signal: ctrl.signal })
      const data = await resp.json().catch(() => null)
      if (data?.auth && typeof data.auth === 'object') {
        cloudCapsCache = {
          at: Date.now(),
          auth: {
            github: !!data.auth.github,
            google: !!data.auth.google,
            wechat: !!data.auth.wechat,
            mail: data.auth.mail !== false,
          },
          pay: {
            wechat: !!data.pay?.wechat,
          },
        }
        return { auth: cloudCapsCache.auth, pay: cloudCapsCache.pay }
      }
    } catch {  } finally {
      clearTimeout(timer)
    }
    return cloudCapsCache.auth ? { auth: cloudCapsCache.auth, pay: cloudCapsCache.pay || fallback.pay } : fallback
  }

  function compareSemver(a, b) {
    const parse = (v) => String(v || '0.0.0').replace(/^v/i, '').split(/[-+]/)[0].split('.').map((n) => Number(n) || 0)
    const pa = parse(a)
    const pb = parse(b)
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1
    }
    return 0
  }

  async function checkUpdateApi(req, res) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    const build = readBuildInfo(ROOT)
    const currentVersion = build.version || pkgVersion(ROOT) || '0.0.0'
    const wantId = process.platform === 'win32'
      ? 'win-x64'
      : process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64'
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 8000)
    try {
      const base = cloudBaseUrl()
      const resp = await fetch(`${base}/__capabilities`, { signal: ctrl.signal })
      const data = await resp.json().catch(() => null)
      if (!resp.ok || !data?.version) {
        return json(res, 502, { ok: false, error: '暂时无法获取最新版本信息，请稍后重试' })
      }
      const latestVersion = String(data.version)
      const hasUpdate = compareSemver(latestVersion, currentVersion) > 0
      const downloads = Array.isArray(data.downloads) ? data.downloads : []
      const matched = downloads.find((d) => d.id === wantId && d.available) || downloads.find((d) => d.available) || null
      const rawUrl = matched?.url || data.downloadUrl || 'https://loop.buildhub.cn/'
      const downloadUrl = rawUrl.startsWith('/') ? `${base}${rawUrl}` : rawUrl
      return json(res, 200, {
        ok: true,
        currentVersion,
        latestVersion,
        hasUpdate,
        downloadUrl,
        asset: matched ? {
          id: matched.id,
          os: matched.os,
          arch: matched.arch,
          fileName: matched.fileName,
          sizeText: matched.sizeText,
        } : null,
        checkedAt: new Date().toISOString(),
      })
    } catch {
      return json(res, 502, { ok: false, error: '网络连接失败，请检查网络后重试' })
    } finally {
      clearTimeout(timer)
    }
  }

  async function capabilities(req, res) {
    const build = readBuildInfo(ROOT)
    const { pgConfigured, cosConfigured, dataRoot, storeDir } = await import('./data-root.mjs')
    let pg = { configured: pgConfigured(), ok: false }
    if (pg.configured) {
      try {
        const { pgHealth } = await import('./pg-core.mjs')
        const h = await pgHealth()
        pg = { configured: true, ok: h.ok, reason: h.reason || null }
      } catch (e) {
        pg = { configured: true, ok: false, reason: e?.message || String(e) }
      }
    }
    const u = currentUser(req)
    const tier = entitlementTier(req)
    const caps = capabilitiesOf(tier)
    const desktop = isDesktopClientReq(req)
    const cloudCaps = desktop ? await cloudRemoteCapabilities() : null
    let llmRoutes = []
    let llmAgents = []
    try {
      const { routesView, installedAgents, readLlmConfig } = await import('./llm-core.mjs')
      const cfg = readLlmConfig()
      llmRoutes = routesView(cfg)
      llmAgents = installedAgents(cfg.agent.command, (cfg.agent.models || []).map((m) => m.id || m)).map((a) => a.id)
    } catch {  }
    json(res, 200, {
      ok: true,
      mode: REMOTE ? 'remote' : 'local',
      version: build.version || pkgVersion(ROOT),
      build: { git: build.git, builtAt: build.builtAt },
      official: isOfficialClient(),
      downloadUrl: clientDownloadUrl(),
      downloads: downloadItems(ROOT),
      auth: desktop ? cloudCaps.auth : { github: githubConfigured(), google: googleConfigured(), wechat: wechatConfigured(), mail: mailConfigured() },
      openSignup: !REMOTE || openSignup(),
      pay: desktop ? cloudCaps.pay : { wechat: wechatPayConfigured() },
      data: { root: dataRoot(), store: storeDir() },
      pg,
      cos: { configured: cosConfigured() },
      entitlement: { tier, caps },
      member: desktop ? (cloudSessionLocal()?.member || null) : (u ? memberStatus(u.id) : null),
      invite: u ? { code: inviteCodeOf(u.id), url: inviteUrlOf(u.id) } : null,
      llm: { routes: llmRoutes, agents: llmAgents },
    })
  }

  
  
  function isDesktopClientReq(req) {
    return !REMOTE && req.headers['x-desktop-client'] === '1'
  }

  function currentUser(req) {
    if (!REMOTE && !isDesktopClientReq(req) && localBrowser.hasCookie(req)) {
      return localBrowser.user(req)
    }
    const uid = verifySession(sessionSecret(), parseCookies(req.headers.cookie)[SESSION_COOKIE])
    return uid ? findById(uid) : null
  }

  
  const officialBuildJson = (() => {
    try { return JSON.parse(readFileSync(join(ROOT, 'build.json'), 'utf8')) } catch { return {} }
  })()
  const isOfficialClient = () => !REMOTE && (process.env.WORKBENCH_OFFICIAL === '1' || officialBuildJson.official === true)

  function cloudSessionLocal() {
    try {
      const o = JSON.parse(readFileSync(join(storeDir(), 'cloud-session.json'), 'utf8'))
      return o && o.token ? o : null
    } catch {
      return null
    }
  }

  const localBrowser = createLocalBrowserRoutes({
    json,
    desktopSession(req) {
      const user = isDesktopClientReq(req) && currentUser(req)
      return user ? { user, cloudToken: cloudSessionLocal()?.token || '' } : null
    },
    cloudToken: () => cloudSessionLocal()?.token || '',
  })

  function entitlementTier(req) {
    if (REMOTE) {
      const u = currentUser(req)
      return u && memberStatus(u.id)?.active ? TIERS.PRO : TIERS.FREE
    }
    if (!isOfficialClient()) return TIERS.UNLIMITED
    const s = cloudSessionLocal()
    if (!s) return TIERS.FREE
    
    if (s.tier === 'pro' && s.member?.expiresAt && !s.member?.lifetime && Date.parse(s.member.expiresAt) <= Date.now()) {
      return TIERS.FREE
    }
    return s.tier === 'pro' ? TIERS.PRO : TIERS.FREE
  }

  
  function gateCheck(req, gate, ctx = {}) {
    const verdict = gateVerdict(entitlementTier(req), gate, ctx)
    return verdict.ok ? null : { status: 402, body: gatePayload(verdict) }
  }

  
  function activationUserId(req) {
    if (REMOTE) return currentUser(req)?.id || null
    if (isOfficialClient()) return cloudSessionLocal()?.userId || null
    return null
  }

  
  function noteActivationFor(userId, kind) {
    if (!userId || !['draft', 'publish'].includes(kind)) return
    if (REMOTE) {
      markActivation(userId, kind).catch((e) => logger.info(`[activate] ${kind} 记录失败：${errText(e)}`))
      return
    }
    const s = cloudSessionLocal()
    if (!s?.token) return
    fetch(`${cloudBaseUrl()}/__cloud/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.token}` },
      body: JSON.stringify({ kind }),
    }).catch(() => {  })
  }

  function noteActivation(req, kind) {
    noteActivationFor(activationUserId(req), kind)
  }

  
  const { creditsApi, creditOrdersApi, wechatPayNotify } = createCreditsRoutes({
    logger, json, readBody, errText, currentUser,
    remote: REMOTE,
    cloudBaseUrl,
    readCloudSession,
    updateCloudSession,
  })

  const {
    touchSession, authCode, authVerify,
    githubStart, githubCallback, googleStart, googleCallback,
    wechatStart, wechatCallback, bindWechatStart, bindEmailCode, bindEmailVerify,
    authLogout, authMe, updateProfile,
  } = createAuthRoutes({
    remote: REMOTE, logger, readBody, errText, authJson, maskEmail, currentUser,
    tierOf: entitlementTier,
    clearCloudSession,
    cloudBaseUrl,
    readCloudSession,
    updateCloudSession,
    getCloudMember: () => cloudSessionLocal()?.member || null,
  })

  const { cloudApi } = createCloudRoutes({
    remote: REMOTE, logger, readBody, errText, maskEmail, currentUser,
  })

  const {
    knowledgeMd, extensionPath,
    envReport, selfCheck, accountsApi,
    viralConfigApi, benchConfigApi, favoritesConfigApi,
    delegateApi, adminUsers, adminAutoRun, skillsApi,
    storageApi, clearStorageCacheApi,
  } = createDesktopAdminRoutes({
    root: ROOT, content: CONTENT, remote: REMOTE,
    logger, json, readBody, errText, refresh, getDelegate,
    gate: gateCheck, tierOf: entitlementTier,
  })

  
  const creditUser = (req) => (REMOTE ? currentUser(req) : null)

  
  function creditOk(req, scene) {
    const u = creditUser(req)
    if (!u) return { user: null, scene }
    return { user: u, scene, denied: true, reason: 'membership_required', gate: GATES.PLATFORM_AI }
  }

  function shortCredits(res, userId, scene, reason = 'insufficient_credits', gateName = '') {
    if (reason === 'membership_required') {
      if (gateName) {
        const verdict = gateVerdict(TIERS.FREE, gateName)
        return json(res, 402, gatePayload(verdict))
      }
      return json(res, 402, {
        ok: false,
        reason: 'membership_required',
        gate: GATES.PLATFORM_AI,
        error: '平台 AI 不随套餐提供；请在客户端配置自己的 Agent 或模型 Key。',
      })
    }
    const { label, cost } = costOf(scene)
    const balance = peekBalance(userId)
    return json(res, 402, {
      ok: false,
      reason: 'insufficient_credits',
      needed: cost,
      balance,
      error: `平台 AI 额度不足：${label}需要 ${cost} 积分，当前余额 ${balance}，还差 ${Math.max(0, cost - balance)}。开通或续费会员后会按月附赠积分；也可改用自己的 Agent。`,
    })
  }

  
  function chargeCredits(credit, ok) {
    if (!credit || !ok) return
    const userId = credit.userId || credit.user?.id
    if (userId && credit.scene) spend(userId, credit.scene)
  }

  
  function denyCredit(res, gate) {
    return shortCredits(res, gate.user.id, gate.scene, gate.reason || 'insufficient_credits', gate.gate || '')
  }
  creditGate.ok = creditOk
  creditGate.deny = denyCredit
  creditGate.charge = chargeCredits

  const {
    vision, imageGen, stockImage, generate, clone, chat, analyzeCreationAccount,
    llmConfig, llmTest, chatUpload, chatImage,
  } = createLlmCreateRoutes({
    remote: REMOTE,
    root: ROOT, logger, json, readBody, errText, refresh,
    creditOk, denyCredit, chargeCredits, currentUser, localAgentOk,
    agentEnv, pushChatAnswer, clampGenTimeoutMs,
  })

  const routes = {
    '/generated.json': generatedData,
    '/__capabilities': capabilities,
    '/__check-update': checkUpdateApi,
    '/__users': adminUsers,
    '/__credits': creditsApi,
    '/__credit-orders': creditOrdersApi,
    '/__pay/wechat/notify': wechatPayNotify,
    '/__auto-run': adminAutoRun,
    '/__skills': skillsApi,
    '/__auth/code': authCode,
    '/__auth/verify': authVerify,
    '/__auth/github': githubStart,
    '/__auth/github/callback': githubCallback,
    '/__auth/google': googleStart,
    '/__auth/google/callback': googleCallback,
    '/__auth/wechat': wechatStart,
    '/__auth/wechat/callback': wechatCallback,
    '/__auth/bind/wechat': bindWechatStart,
    '/__auth/bind/email/code': bindEmailCode,
    '/__auth/bind/email/verify': bindEmailVerify,
    '/__auth/logout': authLogout,
    '/__auth/me': authMe,
    '/__auth/profile': updateProfile,
    '/__check-update': checkUpdateApi,
    '/__storage': storageApi,
    '/__storage/clear-cache': clearStorageCacheApi,
    '/__knowledge-md': knowledgeMd,
    '/__events': events,
    '/__run-script': runScript,
    '/__stop-script': stopScript,
    '/__jobs': runningJobsApi,
    '/__login-signal': loginSignal,
    '/__login-qr': loginQr,
    '/__press-params': pressParams,
    '/__publish-preview': publishPreview,
    '/__publish-signal': publishSignal,
    '/__collect': collect,
    '/__script': captureScriptApi,
    '/__extension-path': extensionPath,
    '/__draft': draft,
    '/__topic': topic,
    '/__saved': saved,
    '/__note': note,
    '/__viral': viral,
    '/__viral-search': viralSearch,
    '/__benchmark-search': benchmarkSearch,
    '/__benchmark': benchmark,
    '/__schedule': schedule,
    '/__lesson': lesson,
    '/__review': review,
    '/__product': product,
    '/__same-style': sameStyle,
    '/__card': card,
    '/__article': articleApi,
    '/__published-link': createPublishedLinkRoute({ json, readBody, refresh }),
    '/__article-status': createArticleStatusRoute({ json, readBody, refresh }),
    '/__template-thumb': templateThumb,
    '/__image-template': createImageTemplateRoute({ root: ROOT, json, readBody, refresh }),
    '/__clone-visual': cloneVisual,
    '/__video-harvest': videoHarvest,
    '/__refine': refine,
    '/__autopublish': autopublish,
    '/__preview': previewApi,
    '/__push': pushApi,
    '/__generate': generate,
    '/__delegate': delegateApi,
    '/__clone': clone,
    '/__chat': chat,
    '/__chat-upload': chatUpload,
    '/__chat-image': chatImage,
    '/__vision': vision,
    '/__image-gen': imageGen,
    '/__stock-image': stockImage,
    '/__llm': llmConfig,
    '/__llm-test': llmTest,
    '/__viral-config': viralConfigApi,
    '/__benchmark-config': benchConfigApi,
    '/__favorites-config': favoritesConfigApi,
    '/__env': envReport,
    '/__accounts': accountsApi,
    '/__analyze-creation-account': analyzeCreationAccount,
    '/__creation-settings': createCreationSettingsRoute({ root: ROOT, readBody, json }),
    '/__selfcheck': selfCheck,
  }

  return {
    refresh,
    localToken: () => selfToken,
    handle(req, res, next) {
      const url = new URL(req.url || '/', 'http://media-hub.local')
      if (url.pathname === localBrowser.openPath) {
        if (REMOTE) return json(res, 404, { ok: false })
        return localBrowser.open(req, res, url)
      }
      
      if (url.pathname.startsWith(DOWNLOAD_PREFIX)) return downloadFile(req, res, url)
      
      if (isOpsAdminPath(url.pathname)) {
        for (const [k, v] of Object.entries(corsHeaders(req.headers))) res.setHeader(k, v)
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.end()
          return
        }
        return handleOpsAdmin(req, res, url, { json, readBody })
      }
      const route = routes[url.pathname]
      const isCloud = CLOUD_PUBLIC_PATHS.has(url.pathname)
      if (!route && !isCloud) return next?.()
      if (REMOTE && CLIENT_ONLY_ROUTES.has(url.pathname)) {
        return json(res, 409, { ok: false, error: '这一步网页版做不了，要在桌面客户端里做' })
      }
      for (const [k, v] of Object.entries(corsHeaders(req.headers))) res.setHeader(k, v)
      
      const wwwWaitlist = url.pathname === '/__waitlist'
        && /^https:\/\/loop\.buildhub\.cn$/.test(String(req.headers.origin || ''))
      if (wwwWaitlist) res.setHeader('Access-Control-Allow-Origin', String(req.headers.origin))
      if (req.method === 'OPTIONS') {
        
        if (!originAllowed(req.headers) && !wwwWaitlist) return json(res, 403, { ok: false, error: GUARD_DENIED })
        res.statusCode = 204
        res.end()
        return
      }
      if (isMutating(req.method) && !originAllowed(req.headers) && !wwwWaitlist) {
        return json(res, 403, { ok: false, error: GUARD_DENIED })
      }
      
      const linkedBrowser = !REMOTE && !isDesktopClientReq(req) && localBrowser.hasCookie(req)
      if (!REMOTE && req.method === 'POST' && url.pathname === '/__auth/logout') {
        if (linkedBrowser) return localBrowser.logout(req, res)
        if (isDesktopClientReq(req)) localBrowser.revoke()
      }

      if (!AUTH_ROUTES.has(url.pathname) && url.pathname !== '/__capabilities'
        && url.pathname !== '/__vision' && url.pathname !== '/__image-gen'
        && url.pathname !== '/__stock-image' && url.pathname !== '/__pay/wechat/notify' && !isCloud
        && !currentUser(req) && !localAgentOk(req)) {
        if (req.method !== 'GET' || url.pathname !== '/__credits') {
          res.setHeader('Cache-Control', 'no-store')
          return json(res, 401, { ok: false, error: '请先登录' })
        }
      }
      
      touchSession(req, res)
      const u = currentUser(req)
      if (u) touchUser(u.id)
      if (u) ensureUserWorkspace(u.id)
      const ws = resolveWorkspace({ remote: REMOTE, userId: u?.id || null, repoRoot: ROOT })
      withWorkspace(ws, () => (isCloud ? cloudApi(req, res, url) : route(req, res, url)))
    },
    
    assetAllowed(req, pathname) {
      if (currentUser(req) || localAgentOk(req)) return true
      return guestStaticOk(pathname)
    },
    userPublicDir(req) {
      const u = currentUser(req)
      if (!u) return null
      return join(userWorkspaceRoot(u.id), 'public')
    },
  }
}
