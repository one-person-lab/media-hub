
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, extname, join, resolve, sep } from 'node:path'
import { loadAiContext, replaceSection } from './collect-note-core.mjs'
import { reviewEvidence, findTopic, ledgerDigest, topicSiblings, applyLessonSection, topicKeyOf, nextActionOf, reviewDue, metricsLine } from './lesson-core.mjs'
import { hydrateCards } from './card-core.mjs'
import { compareForecast, contentHashOf, readerText, readPotential } from './work-score-core.mjs'
import { localDay } from './day-core.mjs'
import { activeWorkspaceRoot } from './user-workspace.mjs'

const ROOT = join(import.meta.dirname, '..')
const GEN = join(ROOT, 'src/data/generated.json')


function readReviewData() {
  try {
    const d = hydrateCards(JSON.parse(readFileSync(GEN, 'utf8')))
    return { articles: d.articles || [], topics: d.topics || [], lessons: d.lessons || [] }
  } catch {
    return { articles: [], topics: [], lessons: [] }
  }
}


const ledgerForPrompt = (lessons) => ledgerDigest(lessons, { limit: 20, maxChars: 4000 })
const CONFIG_FILE = join(ROOT, 'config/llm.json')
export const KEY_FILE = join(homedir(), '.config/media-hub/dashscope.key')

const DEFAULTS = {
  baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
  model: 'qwen3.8-flash',
  agent: {
    
    baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic',
    model: 'qwen3.8-flash',
    command: 'claude',
    
    args: ['-p', '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions'],
  },
  vision: {
    
    
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4.6v-flash',
  },
  image: {
    
    
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'cogview-3-flash',
    
    
    agentModel: 'hy4std',
    
    
    t2iModel: '',
  },
}


const modelList = (v, first) => {
  const list = (Array.isArray(v) ? v : []).map((x) => String(x ?? '').trim()).filter(Boolean)
  const one = String(first ?? '').trim()
  return [...new Set(one && !list.includes(one) ? [one, ...list] : (list.length ? list : [one].filter(Boolean)))]
}


const activeOf = (list, old) => (list.length ? (list.includes(old) ? old : list[0]) : old)


function pairOf(listRaw, modelRaw, cur) {
  const list = Array.isArray(listRaw)
    ? [...new Set(listRaw.map((x) => String(x ?? '').trim()).filter(Boolean))]
    : modelList(cur.models, String(modelRaw ?? '').trim() || cur.model)
  const want = String(modelRaw ?? '').trim()
  if (want && want !== cur.model && !list.includes(want)) list.unshift(want)
  return { models: list, model: list.length ? activeOf(list, want || cur.model) : '' }
}

import {
  getAgentAdapter,
  isNativeAgent as isRegisteredNativeAgent,
  listInstalledAgents,
} from './agents/registry.mjs'

export const isNativeAgent = isRegisteredNativeAgent

export function installedAgents(configuredCommand, configuredModels = []) {
  return listInstalledAgents(configuredCommand, configuredModels, { root: ROOT })
}

export function readLlmConfig() {
  let file = {}
  try { file = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) } catch {  }
  const chat = { baseUrl: file.baseUrl || DEFAULTS.baseUrl, model: file.model || DEFAULTS.model }
  const agent = { ...DEFAULTS.agent, ...(file.agent || {}) }
  const vision = { ...DEFAULTS.vision, ...(file.vision || {}) }
  const image = { ...DEFAULTS.image, ...(file.image || {}) }
  return {
    ...chat, models: modelList(file.models, chat.model),
    agent: { ...agent, models: modelList(agent.models, agent.model) },
    vision: { ...vision, models: modelList(vision.models, vision.model) },
    image: { ...image, models: modelList(image.models, image.model) },
  }
}


export function mergeLlmConfig(cur, p) {
  const s = (v) => String(v ?? '').trim()
  const keep = (v, old, def) => s(v) || old || def
  const chat = pairOf(p.models, p.model, cur)
  const agent = pairOf(p.agentModels, p.agentModel, cur.agent)
  const vision = pairOf(p.visionModels, p.visionModel, cur.vision)
  const image = pairOf(p.imageModels, p.imageModel, cur.image)
  return {
    baseUrl: keep(p.baseUrl, cur.baseUrl, DEFAULTS.baseUrl),
    model: chat.model,
    models: chat.models,
    agent: {
      baseUrl: keep(p.agentBaseUrl, cur.agent.baseUrl, DEFAULTS.agent.baseUrl),
      model: agent.model,
      models: agent.models,
      command: keep(p.agentCommand, cur.agent.command, DEFAULTS.agent.command),
      args: Array.isArray(p.agentArgs) && p.agentArgs.length ? p.agentArgs : (cur.agent.args || DEFAULTS.agent.args),
    },
    vision: {
      baseUrl: keep(p.visionBaseUrl, cur.vision.baseUrl, DEFAULTS.vision.baseUrl),
      model: vision.model,
      models: vision.models,
    },
    image: {
      baseUrl: keep(p.imageBaseUrl, cur.image.baseUrl, DEFAULTS.image.baseUrl),
      model: image.model,
      models: image.models,
      agentModel: keep(p.imageAgentModel, cur.image.agentModel, DEFAULTS.image.agentModel),
      t2iModel: keep(p.imageT2iModel, cur.image.t2iModel, DEFAULTS.image.t2iModel),
    },
  }
}

export function writeLlmConfig(p) {
  const next = mergeLlmConfig(readLlmConfig(), p)
  writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2) + '\n')
  return next
}

export function readLlmKey() {
  try { return readFileSync(KEY_FILE, 'utf8').trim() } catch { return '' }
}

export function writeLlmKey(key) {
  mkdirSync(join(homedir(), '.config/media-hub'), { recursive: true })
  writeFileSync(KEY_FILE, key.trim() + '\n', { mode: 0o600 })
}


export const VISION_KEY_FILE = join(homedir(), '.config/media-hub', 'zhipu.key')

export function readVisionKey() {
  try { return readFileSync(VISION_KEY_FILE, 'utf8').trim() } catch { return '' }
}

export function writeVisionKey(key) {
  mkdirSync(join(homedir(), '.config/media-hub'), { recursive: true })
  writeFileSync(VISION_KEY_FILE, key.trim() + '\n', { mode: 0o600 })
}


function endpointKeyFile(baseUrl) {
  const url = new URL(baseUrl)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('请输入有效的服务地址')
  }
  const endpoint = url.href.replace(/\/$/, '')
  const id = createHash('sha256').update(endpoint).digest('hex')
  return join(homedir(), '.config/media-hub', 'model-keys', id)
}

export function writeModelKey(baseUrl, key) {
  const file = endpointKeyFile(baseUrl)
  mkdirSync(resolve(file, '..'), { recursive: true, mode: 0o700 })
  writeFileSync(file, key.trim() + '\n', { mode: 0o600 })
}

function modelServiceDisabled(baseUrl) {
  if (process.env.MEDIA_HUB_DISABLE_ZHIPU !== '1') return false
  try {
    return new URL(baseUrl).hostname === 'open.bigmodel.cn'
  } catch {
    return false
  }
}

export function keyForBaseUrl(baseUrl) {
  if (modelServiceDisabled(baseUrl)) return ''
  try {
    const url = new URL(baseUrl)
    const file = endpointKeyFile(baseUrl)
    if (existsSync(file)) return readFileSync(file, 'utf8').trim()
    if (url.origin === 'https://open.bigmodel.cn') return readVisionKey()
    if (['https://dashscope.aliyuncs.com', 'https://dashscope-intl.aliyuncs.com', 'https://token-plan.cn-beijing.maas.aliyuncs.com'].includes(url.origin)) return readLlmKey()
  } catch {}
  return ''
}

const keyHint = (baseUrl) => modelServiceDisabled(baseUrl)
  ? '本机已停用旧智谱服务。请在设置中选择可用的模型服务。'
  : '请在「设置 → 自定义模型」里为这个服务地址添加 API 密钥。'


const AGENT_HOME = join(homedir(), '.config/media-hub', 'agent')

function setupAgentEnv(agent, key) {
  if (!agent.baseUrl || !agent.model) return {}
  mkdirSync(AGENT_HOME, { recursive: true, mode: 0o700 })
  const env = {
    ANTHROPIC_BASE_URL: agent.baseUrl.replace(/\/$/, ''),
    ANTHROPIC_AUTH_TOKEN: key,
    ANTHROPIC_MODEL: agent.model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: agent.model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: agent.model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: agent.model,
  }
  writeFileSync(join(AGENT_HOME, 'settings.json'), JSON.stringify({ env }, null, 2), { mode: 0o600 })
  const onboarding = join(AGENT_HOME, '.claude.json')
  let conf = {}
  try { conf = JSON.parse(readFileSync(onboarding, 'utf8')) } catch {  }
  conf.hasCompletedOnboarding = true
  writeFileSync(onboarding, JSON.stringify(conf), { mode: 0o600 })
  return {
    CLAUDE_CONFIG_DIR: AGENT_HOME,
    
    CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT: '1',
    
    ...(process.getuid?.() === 0 ? { IS_SANDBOX: '1' } : {}),
  }
}


export async function pingAgent({ timeoutMs = 30_000 } = {}) {
  const { agent } = readLlmConfig()
  const key = keyForBaseUrl(agent.baseUrl)
  if (!key) throw new Error(keyHint(agent.baseUrl))
  const resp = await fetch(`${agent.baseUrl.replace(/\/$/, '')}/v1/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      
      model: agent.model, max_tokens: 512,
      messages: [{ role: 'user', content: '回复：正常' }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const out = await resp.json().catch(() => ({}))
  if (!resp.ok) throw new Error(out.message || out.error?.message || `HTTP ${resp.status}`)
  const text = (out.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim()
  if (!text) throw new Error('模型未返回内容')
  return text
}


export async function chatCompletion({ system, user, temperature = 0.5, maxTokens = 6000, timeoutMs = 300_000, signal = null, reasoningEffort = null, model: modelOverride = '', baseUrl: baseUrlOverride = '' }) {
  const cfg = readLlmConfig()
  
  const baseUrl = baseUrlOverride || cfg.baseUrl
  const model = modelOverride || cfg.model
  const key = keyForBaseUrl(baseUrl)
  if (!key) throw new Error(keyHint(baseUrl))
  
  let budget = maxTokens
  for (let attempt = 0; ; attempt++) {
    const body = { model, temperature, max_tokens: budget, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }
    if (new URL(baseUrl).hostname === 'open.bigmodel.cn') { if (reasoningEffort) body.reasoning_effort = reasoningEffort }
    else body.enable_thinking = false
    const resp = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      
      signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
    })
    const out = await resp.json().catch(() => ({}))
    if (!resp.ok) throw new Error(out.error?.message || `HTTP ${resp.status}`)
    const choice = out.choices?.[0] || {}
    const text = choice.message?.content?.trim() || ''
    if (text) return text
    
    if (choice.finish_reason !== 'length' || budget >= 16_000) throw new Error('模型未返回内容')
    budget = Math.min(budget * 2, 16_000)
  }
}


const VISION_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

const MAX_IMAGE_BYTES = 8 * 1024 * 1024


export function resolveRepoImage(rel, root = activeWorkspaceRoot(ROOT)) {
  const raw = String(rel || '').trim()
  if (!raw) return { error: '未提供图片路径' }
  const abs = resolve(root, raw.replace(/^\.?\//, ''))
  if (abs !== root && !abs.startsWith(root + sep)) return { error: `路径不在仓库内：${raw}` }
  const ext = extname(abs).toLowerCase()
  if (!VISION_MIME[ext]) return { error: `不是图片类型（${ext || '没有扩展名'}）：${raw}` }
  if (!existsSync(abs)) return { error: `图片不存在：${raw}` }
  const size = statSync(abs).size
  if (!size) return { error: `空文件：${raw}` }
  if (size > MAX_IMAGE_BYTES) return { error: `图片太大（${(size / 1024 / 1024).toFixed(1)}MB，上限 8MB）：${raw}` }
  return { abs, mime: VISION_MIME[ext] }
}


async function visionFetch(payload, { timeoutMs = 120_000, signal = null, attempts = 6 } = {}) {
  const { vision } = readLlmConfig()
  const key = keyForBaseUrl(vision.baseUrl)
  if (!key) return { status: 0, out: {}, error: keyHint(vision.baseUrl) }
  let last = null
  for (let i = 0; i < attempts; i++) {
    const resp = await fetch(`${vision.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(payload),
      signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
    })
    const out = await resp.json().catch(() => ({}))
    if (resp.ok) return { status: resp.status, out, model: vision.model }
    last = { status: resp.status, error: out.error?.message || out.msg || `HTTP ${resp.status}` }
    if (resp.status !== 429) return last
    if (i < attempts - 1) await new Promise((s) => setTimeout(s, Math.min(1200 * (i + 1), 4000)))
  }
  return {
    ...last,
    error: `${last.error}（免费档限流，共打了 ${attempts} 次；不想排队就在「配置 → AI 引擎」把视觉模型换成 glm-4.6v-flashx，按量计费）`,
    model: vision.model,
  }
}


export async function readImage({
  file, files, prompt = '读这张图：上面有哪些文字（逐字抄出）、分几块、哪块最抢眼、配色与留白怎么走。只说图上真有的，别猜图外的信息。',
  system = '你是图像读数助手。只描述图上确实存在的东西，逐字抄出可见文字，说清位置与层级。不猜来历、不夸好坏、不编数字。用中文，一段说完。',
  maxTokens = 1500, temperature = 0.2, timeoutMs = 120_000, signal = null, model = '',
} = {}) {
  const list = [file, ...(Array.isArray(files) ? files : [])].filter(Boolean)
  if (!list.length) return { ok: false, error: '未提供图片路径' }
  if (list.length > 4) return { ok: false, error: `一次最多看 4 张，给了 ${list.length} 张` }
  
  const parts = []
  for (const rel of list) {
    const r = resolveRepoImage(rel)
    if (r.error) return { ok: false, error: r.error }
    parts.push({ type: 'image_url', image_url: { url: `data:${r.mime};base64,${readFileSync(r.abs).toString('base64')}` } })
  }
  parts.push({ type: 'text', text: prompt })
  const r = await visionFetch({
    model: pickConfiguredModel('vision', model), temperature, max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, { role: 'user', content: parts }],
  }, { timeoutMs, signal })
  if (r.error) return { ok: false, error: r.error }
  const text = r.out.choices?.[0]?.message?.content?.trim() || ''
  if (!text) return { ok: false, error: '视觉模型未返回内容' }
  return { ok: true, text, model: r.model }
}


export async function pingVision({ timeoutMs = 60_000 } = {}) {
  
  const r = await visionFetch({
    model: readLlmConfig().vision.model, max_tokens: 512, messages: [{ role: 'user', content: '只回复两个字：正常' }],
  }, { timeoutMs })
  if (r.error) throw new Error(r.error)
  const text = r.out.choices?.[0]?.message?.content?.trim() || ''
  if (!text) throw new Error(`Key 是通的（HTTP 200），但这次没返回内容：finish_reason=${r.out.choices?.[0]?.finish_reason || '无'}`)
  return text
}




export const MATERIAL_DIR = 'public/materials'
const IMAGE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', '.jpg': '.jpg', '.jpeg': '.jpg', '.webp': '.webp' }
const MAX_ASSET_BYTES = 20 * 1024 * 1024


const assetSlug = (s) =>
  String(s || '').trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)


export function materialFileName(prompt, { name = '', seed = randomBytes(3).toString('hex'), now = Date.now() } = {}) {
  return `${assetSlug(name || prompt) || 'material'}-${now.toString(36)}-${seed}.png`
}


async function imageFetch(payload, { timeoutMs = 120_000, signal = null, attempts = 3 } = {}) {
  const { image } = readLlmConfig()
  const key = keyForBaseUrl(image.baseUrl)
  if (!key) return { status: 0, out: {}, error: keyHint(image.baseUrl) }
  let last = null
  for (let i = 0; i < attempts; i++) {
    const resp = await fetch(`${image.baseUrl.replace(/\/$/, '')}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(payload),
      signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
    })
    const out = await resp.json().catch(() => ({}))
    if (resp.ok) return { status: resp.status, out, model: image.model }
    last = { status: resp.status, error: out.error?.message || out.msg || `HTTP ${resp.status}` }
    if (resp.status !== 429) return last
    if (i < attempts - 1) await new Promise((s) => setTimeout(s, Math.min(1500 * (i + 1), 4000)))
  }
  return { ...last, error: `${last.error}（图片生成排队，共尝试 ${attempts} 次；换 cogview-3-plus 或 glm-image 按量计费会更快）`, model: image.model }
}


export async function generateImage(prompt, { name = '', size = '1024x1024', dir = MATERIAL_DIR, timeoutMs = 180_000, signal = null, log = () => {}, model = '' } = {}) {
  const text = String(prompt || '').trim()
  if (!text) return { ok: false, error: '未提供提示词' }
  if (!/^\d{3,4}x\d{3,4}$/.test(String(size))) return { ok: false, error: `无法识别尺寸：${size}（写成 1024x1024 这样）` }
  const { image } = readLlmConfig()
  const use = pickConfiguredModel('image', model)
  log(`交给 ${use} 生成图片（${size}）…`)
  const r = await imageFetch({ model: use, prompt: text, size }, { timeoutMs, signal })
  if (r.error) return { ok: false, error: r.error }
  const url = r.out.data?.[0]?.url || r.out.data?.[0]?.image_url || ''
  if (!url) return { ok: false, error: '图片生成未返回链接：' + JSON.stringify(r.out).slice(0, 160) }

  const got = await fetch(url, { signal: signal ? AbortSignal.any([AbortSignal.timeout(60_000), signal]) : AbortSignal.timeout(60_000) })
  if (!got.ok) return { ok: false, error: `图链下载失败（HTTP ${got.status}）——签名链接可能已经过期，重新出一张` }
  const buf = Buffer.from(await got.arrayBuffer())
  if (!buf.length) return { ok: false, error: '下回来的图片内容为空' }
  if (buf.length > MAX_ASSET_BYTES) return { ok: false, error: `这张 ${(buf.length / 1024 / 1024).toFixed(1)}MB，上限 20MB` }
  const ext = IMAGE_EXT[String(got.headers.get('content-type') || '').split(';')[0].toLowerCase()] || IMAGE_EXT[r.out.data?.[0]?.content_type] || '.png'
  const file = `${dir.replace(/\/$/, '')}/${materialFileName(text, { name }).replace(/\.png$/, ext)}`
  mkdirSync(join(ROOT, dir), { recursive: true })
  writeFileSync(join(ROOT, file), buf)
  return { ok: true, file, bytes: buf.length, model: r.model }
}



const AGENT_IMAGE_DIR = join(homedir(), '.config', 'media-hub', 'img-agent')


function imageMagic(buf) {
  if (buf.length > 12 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return ''
}


export function pickAgentImage(jobDir) {
  let names = []
  try { names = readdirSync(jobDir) } catch { return null }
  let best = null
  for (const name of names) {
    const abs = join(jobDir, name)
    try {
      if (!statSync(abs).isFile()) continue
      const buf = readFileSync(abs)
      if (!buf.length || buf.length > MAX_ASSET_BYTES) continue
      const mime = imageMagic(buf)
      if (!mime) continue
      if (!best || buf.length > best.bytes) best = { abs, mime, bytes: buf.length }
    } catch {  }
  }
  return best
}


export function sweepAgentImageDir(maxAgeMs = 60 * 60_000, now = Date.now(), dir = AGENT_IMAGE_DIR) {
  let names = []
  try { names = readdirSync(dir) } catch { return 0 }
  let removed = 0
  for (const name of names) {
    const abs = join(dir, name)
    try {
      if (!statSync(abs).isDirectory()) continue
      if (now - statSync(abs).mtimeMs < maxAgeMs) continue
      rmSync(abs, { recursive: true, force: true })
      removed += 1
    } catch {  }
  }
  return removed
}


export async function generateImageViaAgent(prompt, { name = '', dir = MATERIAL_DIR, size = '', timeoutMs = 180_000, signal = null, log = () => {}, model = '', agentChoice = 'codebuddy' } = {}) {
  const text = String(prompt || '').trim()
  if (!text) return { ok: false, error: '未提供提示词' }
  const { image } = readLlmConfig()
  const use = String(model || image.agentModel || 'hy4std').trim() || 'hy4std'
  sweepAgentImageDir()
  const jobDir = join(AGENT_IMAGE_DIR, randomBytes(6).toString('hex'))
  mkdirSync(jobDir, { recursive: true, mode: 0o700 })
  try {
    log(`交给 ${agentChoice} 智能体生成图片（${use}，图片额度约 5–10 credits/张）…`)
    const sizeText = /^[0-9]{3,5}x[0-9]{3,5}$/.test(String(size || '').trim()) ? `\n画面尺寸尽量贴近 ${size.trim()}（宽x高像素），宽高比照它走；图片模型不支持精确像素时取最接近的比例。` : ''
    const ask = [
      `在当前目录生成一张图片，文件名必须是 out.png。`,
      `只用你内置的图片生成能力完成这件事；除 out.png 外不要创建、修改或删除任何文件。`,
      `画面内容：${text}${sizeText}`,
      `完成后只回复一句话说明，不要贴链接、不要输出别的内容。`,
    ].join('\n')
    
    const t2i = String(image.t2iModel || '').trim()
    const r = await runAgentJob(ask, {
      agentChoice, model: use, cwd: jobDir, skipPermissions: true,
      timeoutMs, signal, log, label: '出图',
      extraArgs: agentChoice === 'codebuddy' && t2i ? ['--text-to-image-model', t2i] : [],
    })
    if (!r.ok) {
      const tail = String(r.error || r.tail || '').slice(-200)
      const hint = r.timedOut ? '跑超时了' : '智能体或模型暂时不可用'
      return { ok: false, error: `智能体图片生成失败：${tail || '无输出'}（${hint}，稍后重试；反复失败请检查 codebuddy 登录态或更换图片模型）` }
    }
    const got = pickAgentImage(jobDir)
    if (!got) return { ok: false, error: '智能体已完成但目录中没有有效图片，可能未调用图片生成工具，请重试或调整描述' }
    const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }[got.mime]
    const file = `${dir.replace(/\/$/, '')}/${materialFileName(text, { name }).replace(/\.png$/, ext)}`
    mkdirSync(join(ROOT, dir), { recursive: true })
    writeFileSync(join(ROOT, file), readFileSync(got.abs))
    return { ok: true, file, bytes: got.bytes, model: `${agentChoice}/${use}` }
  } finally {
    rmSync(jobDir, { recursive: true, force: true })
  }
}


export async function pingImage({ timeoutMs = 120_000 } = {}) {
  const r = await generateImage('极简扁平插画：一张书桌、一台笔记本电脑、一杯咖啡，暖色调，大面积留白，无文字', { timeoutMs })
  if (!r.ok) throw new Error(r.error)
  return `${r.model} 出了一张 ${(r.bytes / 1024).toFixed(0)}KB`
}


const CHAT_ROUTES = [
  { id: 'agent', label: '文案创作' },
  { id: 'vision', label: '图片理解' },
  { id: 'image', label: '图片生成' },
]


export function pickConfiguredModel(channel, model) {
  const r = readLlmConfig()[channel]
  const want = String(model || '').trim()
  return want && r.models.includes(want) ? want : r.model
}


export function routesView(c = readLlmConfig()) {
  return CHAT_ROUTES.map(({ id, label }) => {
    const r = id === 'agent' ? c.agent : c[id]
    return { id, label, models: r.models, using: r.model, ready: !!r.model && !!keyForBaseUrl(r.baseUrl) }
  }).filter((r) => r.models.length)
}


function extractScript(md) {
  const lines = md.split('\n')
  const start = lines.findIndex((l) => /^## 脚本/.test(l))
  if (start < 0) return ''
  const body = []
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]
    if (/^## /.test(l) || /^---\s*$/.test(l)) break
    if (!l.startsWith('>')) body.push(l)
  }
  return body.join('\n').trim()
}
export { extractScript }

const TEARDOWN_LAYERS = ['subject', 'hook', 'structure', 'emotion', 'mechanism']


export async function runTeardown(rel, log = () => {}, signal = null, { root = ROOT, chat = chatCompletion } = {}) {
  const abs = join(root, rel)
  if (!existsSync(abs)) return { ok: false, error: '笔记文件不存在：' + rel }
  const md = readFileSync(abs, 'utf8')
  const script = extractScript(md)
  if (!script) return { ok: false, error: '这条还没有「## 脚本」段——先点「重新生成原文」，拆解只认完整脚本' }

  const title = (md.match(/^title:\s*(.+)$/m) || md.match(/^# (.+)$/m) || [])[1] || rel.split('/').pop()
  
  const stat = ['likes', 'collects', 'comments']
    .map((k) => [k, (md.match(new RegExp('^' + k + ':\\s*(.+)$', 'm')) || [])[1]?.trim().replace(/^["']|["']$/g, '') || ''])
    .filter(([, v]) => v)
  const statLine = stat.length ? `\n\n【原帖数据】${stat.map(([k, v]) => `${k}=${v}`).join(' · ')}` : ''
  log(`调用模型（脚本 ${script.length} 字）…`)
  const ask = (nudge = '') => chat({
    system: [
      `你是这个自媒体仓库的爆款拆解助手。严格按 forge/knowledge-base/Knowledge/产品/产品研究/内容传播研究.md 里的框架拆解：只拆五层，不要另写「为什么火」摘要。`,
      `只输出一个 JSON（不带围栏、不带解释），字段：`,
      `{"subject":"①主题","hook":"②钩子","structure":"③结构","emotion":"④情绪","mechanism":"⑤机制"}`,
      `【五层】每层 40 字内，必须带证据：`,
      `①subject 只写原文角度（选题句式／切入点），禁止「可换成我们…」「角度可换成」和任何自造新角度；`,
      `②hook 带原帖第一句原话（「」引用），再写封面第一屏怎么落同一类钩子；`,
      `③structure 写全篇几页／几段、每页承担什么角色，以及原帖每页几条；`,
      `④emotion 写情绪的具体名字（焦虑／侥幸／不甘／解气…）和触发它的那句话或动作；`,
      `⑤mechanism 写赞、藏、评哪个远高于另外两个、说明是哪类内容、我们该做成哪一类；禁止抄绝对值；`,
      `不许整段复述原文，不许写"内容不错""有共鸣""干货满满"这种没动作的话。`,
      `结论只能从脚本内容推出，不许凭标题猜；原文未标注出处就不猜出处。`,
      nudge,
      `【知识库】\n${loadAiContext(root, { task: 'teardown' })}`,
    ].filter(Boolean).join('\n'),
    user: `【作品】${title}${statLine}\n\n【完整脚本】\n${script}`,
    
    
    reasoningEffort: 'low',
    signal,
  })

  const parse = (text) => {
    const raw = String(text || '').replace(/^```(json)?\n?/m, '').replace(/```\s*$/m, '').trim()
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start < 0 || end < 0) return { error: '模型输出不是 JSON：' + String(text).slice(0, 120) }
    try { return { parsed: JSON.parse(raw.slice(start, end + 1)) } } catch { return { error: 'JSON 解析失败：' + raw.slice(0, 120) } }
  }

  let r = parse(await ask())
  
  if (r.error) {
    log('输出没解析成 JSON，带上「只出 JSON、压字数」重问一次…')
    r = parse(await ask('上一版输出被截断，没解析成 JSON。这次只输出一个 JSON 对象，不要任何解释；五层每层 40 字内。'))
  }
  if (r.error) return { ok: false, error: r.error }
  const parsed = r.parsed
  const missing = TEARDOWN_LAYERS.filter((k) => !String(parsed?.[k] || '').trim())
  if (missing.length) {
    log(`五层缺 ${missing.join('、')}，带上要求重问一次…`)
    r = parse(await ask(`上一版缺字段：${missing.join('、')}。只输出含 subject/hook/structure/emotion/mechanism 的完整 JSON，每层 40 字内且带证据。`))
    if (r.error) return { ok: false, error: r.error }
  }
  const final = r.parsed
  const stillMissing = TEARDOWN_LAYERS.filter((k) => !String(final?.[k] || '').trim())
  if (stillMissing.length) return { ok: false, error: `模型未返回完整的五层拆解（缺 ${stillMissing.join('、')}）` }

  const today = localDay()
  const block = 'analysis:\n'
    + TEARDOWN_LAYERS
      .map((k) => `  ${k}: ${JSON.stringify(String(final[k] || '').trim())}\n`)
      .join('')
    + `analyzedAt: ${today}\n`
  
  const fmEnd = md.startsWith('---\n') ? md.indexOf('\n---', 3) : -1
  if (fmEnd < 0) return { ok: false, error: '笔记没有 frontmatter，拆解结果无法写入' }
  const fmLines = md.slice(4, fmEnd).split('\n')
  const kept = []
  let scoreLine = ''
  for (let i = 0; i < fmLines.length; i++) {
    if (!/^analysis:\s*$/.test(fmLines[i])) { kept.push(fmLines[i]); continue }
    
    let j = i + 1
    for (; j < fmLines.length; j++) {
      const l = fmLines[j]
      const score = l.match(/^researchScore:\s*(.*)$/)
      if (score) { if (score[1].trim()) scoreLine = `researchScore: ${score[1].trim()}`; continue }
      if (/^analyzedAt:/.test(l) || /^\s/.test(l)) continue
      break
    }
    i = j - 1
  }
  const updated = '---\n' + block + scoreLine + (scoreLine ? '\n' : '') + kept.join('\n') + md.slice(fmEnd)
  writeFileSync(abs, updated)
  return { ok: true, layers: TEARDOWN_LAYERS.filter((k) => final[k]) }
}


export function applyGateFields(md, { judge, basis }) {
  const selfCheck = /^-?\s*(?:选题自检|判据自评)：.*$/m
  const reference = /^-?\s*(?:参考经验|依据经验)：.*$/m
  let updated = md.replace(selfCheck, `- 选题自检：${judge}`)
  if (updated === md) return null
  if (reference.test(updated)) {
    updated = updated.replace(reference, `- 参考经验：${basis}`)
  } else {
    updated = updated.replace(/^- 选题自检：.*$/m, (line) => `${line}\n- 参考经验：${basis}`)
  }
  return updated
}


export async function runGate(rel, log = () => {}, signal = null, { root = ROOT, creation = {} } = {}) {
  const abs = join(root, rel)
  if (!existsSync(abs)) return { ok: false, error: '作品文件不存在：' + rel }
  const md = readFileSync(abs, 'utf8')
  const title = (md.match(/^# (.+)$/m) || [])[1] || rel.split('/').pop()
  const srcFile = (md.match(/^- 来源文件：(.+)$/m) || [])[1]?.trim() || ''
  
  let material = ''
  if (srcFile) {
    const srcAbs = resolve(root, srcFile)
    if (srcAbs.startsWith(join(root, 'content') + sep) && existsSync(srcAbs)) {
      const srcMd = readFileSync(srcAbs, 'utf8')
      const script = extractScript(srcMd)
      if (script) material += `【来源脚本（截断）】\n${script.slice(0, 4000)}\n\n`
      const analysis = srcMd.match(/^analysis:\n(?:  .*\n)+analyzedAt: [^\n]*\n/m)
      if (analysis) material += `【来源拆解】\n${analysis[0].trim()}\n`
    }
  }

  log('调用模型（按账号定位预答四个问题）…')
  const text = await chatCompletion({
    system: [
      '你是这个自媒体仓库的作品预审助手。给你一张作品，根据目标账号的创作设置回答下面四个问题，再给一条参考经验。',
      '只输出一个 JSON（不带围栏、不带解释）：',
      '{"judge":"四个问题各一句","basis":"参考经验：相对路径＋一句话结论，引不出就空字符串"}',
      '四个问题逐条各答一句，句首标序号：',
      '1. 这条内容和账号定位是什么关系：养信任、带产品，还是纯流量，别硬挂；',
      '2. 定位里圈的人群认不认这个痛点；',
      '3. 看完能带走一个什么具体动作或结论；',
      '4. 和账号相信的东西冲不冲突，冲突就别硬做。',
      '硬约束：',
      '- 账号视角、目标受众和表达风格以当前创作设置为准。',
      
      
      '- basis 优先引【复盘结论】里的真实下次动作或一句话（写成「<稿名> · 下次：<动作>」）；这份记录里没有对得上的，才退回来源拆解或知识库里的说法；都没有就留空，不许自己造经验；',
      '- 这是草稿不是判决：不确定的地方照实写，人来改。',
      `【复盘结论】\n${ledgerForPrompt(readReviewData().lessons)}`,
      `【知识库】\n${loadAiContext(root, { ...creation, task: 'gate', topic: title })}`,
    ].join('\n'),
    user: `【作品】${title}\n${material || '【无来源材料】只有题目本身，只按定位拟。'}`,
    signal,
  })
  const raw = text.replace(/^```(json)?\n?/m, '').replace(/```\s*$/m, '').trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end < 0) return { ok: false, error: '模型输出不是 JSON：' + text.slice(0, 120) }
  let parsed
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return { ok: false, error: 'JSON 解析失败：' + raw.slice(0, 120) }
  }
  const judge = String(parsed.judge || '').trim()
  const basis = String(parsed.basis || '').trim()
  if (!judge) return { ok: false, error: '模型未返回选题自检草稿' }

  
  const updated = applyGateFields(md, { judge, basis })
  if (updated === null) return { ok: false, error: '作品没有「选题自检」字段，无法修改' }
  writeFileSync(abs, updated)
  return { ok: true, judge, basis }
}


export async function runReviewDraft({
  rel, performanceScore, scoreNote, pattern = '', commit = true,
} = {}, log = () => {}, {
  chat = chatCompletion, data = readReviewData(), root = ROOT, writeFiles = true,
} = {}) {
  if (!rel) return { ok: false, error: '缺少 rel' }
  const clean = String(rel).replace(/^\.?\//, '').replace(/^content\//, '')
  const d = data
  const article = d.articles.find((a) => a.file === clean)
  if (!article) return { ok: false, error: `稿件不在数据里（${clean}）——先跑一次 gen:data` }
  if (article.status !== 'published') return { ok: false, error: '这篇尚未标记为已发布，复盘仅评估已发布的稿件' }

  if (commit && !reviewDue({ ...article, lesson: '' }).due) return { ok: false, error: '发布满三天后再复盘' }
  if (commit && metricsLine(article.metrics) === '没数据') return { ok: false, error: '还没有表现数据，请先同步数据' }
  const path = join(root, 'content', clean)
  const potential = existsSync(path) ? readPotential(readFileSync(path, 'utf8')) : null
  const publishedAtOf = (a) => a.detected?.[a.account]?.publishedAt || ''
  const publishedAt = publishedAtOf(article)
  const earlier = d.articles.filter((a) => a.file !== article.file && a.status === 'published' && a.account === article.account
    && publishedAtOf(a) && Date.parse(publishedAtOf(a)) < Date.parse(publishedAt))
    .sort((a, b) => Date.parse(publishedAtOf(b)) - Date.parse(publishedAtOf(a))).slice(0, 10)
  const collectedDay = article.metricsCollectedAt && localDay(new Date(article.metricsCollectedAt))
  const beforeReview = collectedDay && !reviewDue({ ...article, lesson: '' }, { today: collectedDay }).due
  const measured = beforeReview ? { ...article, metrics: {} } : article
  const comparison = potential?.forecast && potential.fingerprint === await contentHashOf(article)
    ? compareForecast(potential, measured, earlier, publishedAt) : ''
  const scoreBits = [
    performanceScore != null ? `表现分 ${performanceScore}` : '',
    pattern ? `形态 ${pattern}` : '',
    scoreNote || '',
  ].filter(Boolean).join('｜')
  const baselineText = scoreBits || '基线未成型或数据不足，只就本篇说话'
  const siblings = topicSiblings(d.articles, article).filter((a) => reviewDue(a).due)
  const evidence = reviewEvidence({
    article,
    topic: findTopic(d.topics, article),
    lessons: d.lessons,
    baseline: { text: baselineText },
    siblings,
  })
  const copy = readerText(article).slice(0, 3600)

  log('调用模型（按本篇读数出复盘洞察）…')
  const text = await chat({
    temperature: 0.3,
    maxTokens: 1200,
    timeoutMs: 90_000,
    reasoningEffort: 'low',
    system: [
      '你是这个自媒体仓库的复盘助手。给你一篇已发布稿的实测读数、表现分、形态线索、当初立项时写下的选题自检与参考经验、以及账号已有的复盘结论，直接写出复盘洞察。',
      '只输出下列行（不带围栏、不带小标题、不带多余解释），每行以「- 」开头：',
      pattern ? `- 形态：${pattern}` : '- 形态：<从给到的形态线索里选一个有数据支撑的；没有就写「形态不明」>',
      '- 一句话：<这篇换来的新信息，要能改变下一篇写什么、怎么写>',
      '- 证据：<只引给到的读数、选题自检、复盘结论原文里的数字或句子，逐条带上具体值>',
      '- 下次：<下一条只改一个地方，写明怎么改、发布后用哪项读数验证>',
      '硬约束：',
      '- 对照发布前预测的验证结果。缺少有效预测就只描述读数与内容能支持的判断。不同账号的读数各说各的。没有可比样本时，改法只作为下次待验证的假设。',
      '- 相近稿件只用作参考。一次观察不能确认因果，也不要据此修改创作规范。',
      '- 数据不足就承认：读数只有一两项时，结论落在「这篇未能验证什么」，并给出要补哪个读数；',
      '- 不许引外部基准、不许推测平台机制、不许写「值得深思」这类没有动作的句子；',
      '- 内容问题要从给的正文片段里指得出具体一句，指不出就不评内容只评数据。',
      '- 评论证据要当真：采到原文就把读者在问什么提炼进「下次」；确认没人评论就只在正文有可讨论的分歧时考虑改结尾；还没有评论数据就承认这块没有数据；',
      `【知识库】\n${loadAiContext(root, { task: 'review' })}`,
    ].join('\n'),
    user: `${evidence}\n\n【发布前预测的验证结果】${comparison || '没有可核验的发布前预测'}\n\n【这篇发出去的文字（截断）】\n${copy || '（读不到正文）'}`,
  })
  let draft = text.replace(/^```[a-z]*\n?/m, '').replace(/```\s*$/m, '').trim()
  if (!nextActionOf(draft) || !/^- 证据[：:][ \t]*\S/m.test(draft)) {
    return { ok: false, error: '复盘缺少证据或具体改法，请重试' }
  }
  draft = draft.split('\n').filter((line) => !/^-?\s*预测对照[：:]/.test(line)).join('\n')
  if (comparison) draft += `\n- 预测对照：${comparison}`
  
  if (pattern && !/^-?\s*形态[：:]/m.test(draft)) draft = `- 形态：${pattern}\n${draft}`

  const files = [`content/${article.file}`]
  let written = 0
  if (commit && writeFiles) {
    if (!existsSync(path)) return { ok: false, error: '稿件已移动，请刷新后重新复盘' }
    const md = readFileSync(path, 'utf8')
    const updated = applyLessonSection(md, draft)
    if (updated !== md) {
      writeFileSync(path, updated)
      written = 1
    }
    if (written) log('已保存复盘')
  }
  return { ok: true, draft, title: article.title, files, written, key: topicKeyOf(article) }
}


function agentProgressLine(ev, root) {
  if (ev?.type !== 'assistant') return ''
  const parts = Array.isArray(ev.message?.content) ? ev.message.content : []
  for (const p of parts) {
    if (p?.type !== 'tool_use') continue
    const file = String(p.input?.file_path || p.input?.path || p.input?.notebook_path || '').replace(`${root}/`, '')
    if (file) return `${p.name === 'Read' ? '在看' : '正在写'} ${file.split('/').pop()}`
    if (p.name === 'Bash' && p.input?.command) return `运行命令 ${String(p.input.command).split('\n')[0].replace(root + '/', '').slice(0, 30)}`
    if (p.name === 'TodoWrite') return '在核对清单…'
  }
  return ''
}


function withPartialStreaming(args) {
  const list = Array.isArray(args) ? args : []
  if (!list.includes('stream-json') || list.includes('--include-partial-messages')) return list
  return [...list, '--include-partial-messages']
}


export async function runAgentJob(prompt, { timeoutMs = 20 * 60_000, label = 'agent', log = () => {}, onText = () => {}, signal = null, env = {}, model = '', agentChoice = '', effort = '', cwd = ROOT, skipPermissions = false, extraArgs = [] } = {}) {
  if (signal?.aborted) return { ok: false, aborted: true, error: `${label} 已停止` }
  const { agent: conf } = readLlmConfig()
  
  const adapter = getAgentAdapter(agentChoice)
  const native = !!adapter
  const nativeAgent = native ? installedAgents(conf.command).find(({ id }) => id === agentChoice) : null
  if (native && !nativeAgent) return { ok: false, error: '未找到选中的智能体。请安装后重试。' }
  const selectedModel = nativeAgent?.models.find(({ id }) => id === model)
  if (native && model && !selectedModel) {
    return { ok: false, error: '这个模型已不可用。请重新选择模型。' }
  }
  const efforts = selectedModel?.efforts ?? nativeAgent?.efforts ?? []
  if (native && effort && !efforts.includes(effort)) {
    return { ok: false, error: '当前模型不支持这个思考强度。请重新选择。' }
  }
  const extra = Array.isArray(extraArgs) ? extraArgs.filter((a) => typeof a === 'string' && a.trim()) : []
  const invocation = native
    ? adapter.buildInvocation({
        command: adapter.resolveCommand(ROOT),
        prompt,
        model: model || '',
        effort: effort || '',
        skipPermissions,
        extraArgs: extra,
      })
    : null
  const agent = native
    ? { command: invocation.command, args: invocation.args }
    : { ...conf, model: model && conf.models.includes(model) ? model : conf.model }
  const sendPromptViaStdin = native ? invocation.stdinPrompt !== false : true
  const spawnArgs = native && invocation.partialStreaming === false ? agent.args : withPartialStreaming(agent.args)
  if (!native && modelServiceDisabled(agent.baseUrl)) {
    return { ok: false, error: keyHint(agent.baseUrl) }
  }
  const extraEnv = native ? {} : setupAgentEnv(agent, keyForBaseUrl(agent.baseUrl))
  const limitMin = Math.round(timeoutMs / 60_000)
  let readable = ''
  let lastLine = ''
  let sessionId = ''
  let answer = ''
  
  let streamed = ''
  const { code, out, timedOut, aborted, missingCommand } = await new Promise((done) => {
    const child = spawn(agent.command, spawnArgs, {
      cwd,
      env: { ...process.env, ...extraEnv, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let rest = ''
    let lastAt = 0
    const say = (line) => {
      if (!line || line === lastLine || Date.now() - lastAt < 800) return
      lastLine = line
      lastAt = Date.now()
      log(line.slice(0, 90))
    }
    const feed = (chunk) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      for (const raw of lines) {
        const line = raw.trim()
        if (!line) continue
        if (!line.startsWith('{')) {
          
          readable += `${line}\n`
          say(line.replace(/^[\s\-*·>|]+/, ''))
          continue
        }
        let ev
        try {
          ev = JSON.parse(line)
        } catch {
          continue
        }
        if (adapter) {
          const parsed = adapter.parseEvent(ev)
          if (parsed.sessionId) sessionId = parsed.sessionId
          if (parsed.error) readable += `${parsed.error}\n`
          if (parsed.appendAnswer) {
            answer = [answer, parsed.appendAnswer].filter(Boolean).join('\n\n')
            onText(answer)
          }
          if (parsed.answer) {
            readable += `${parsed.answer}\n`
            answer = parsed.answer
          }
          if (parsed.delta) {
            streamed += parsed.delta
            onText(streamed)
          }
          if (parsed.progress) say(parsed.progress)
          if (parsed.answer || parsed.delta || parsed.appendAnswer || parsed.progress || parsed.error) continue
        }
        if (ev.session_id) sessionId = String(ev.session_id)
        if (ev.type === 'result') {
          const r = String(ev.result || '').trim()
          if (r) {
            readable += `${r}\n`
            answer = r
          }
          continue
        }
        
        if (ev.type === 'stream_event') {
          const d = ev.event?.delta
          if (ev.event?.type === 'content_block_delta' && d?.type === 'text_delta' && d.text) {
            streamed += d.text
            onText(streamed)
          }
          continue
        }
        const text = (ev?.message?.content || []).filter((p) => p?.type === 'text').map((p) => p.text).join(' ').trim()
        say(agentProgressLine(ev, ROOT) || text.split('\n')[0])
      }
    }
    let timedOut = false
    const killer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeoutMs)
    
    let aborted = false
    const stop = () => {
      if (aborted || child.exitCode !== null) return
      aborted = true
      say(`${label} 收到停止：先礼后兵`)
      child.kill('SIGTERM')
      setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL') }, 10_000).unref()
    }
    if (signal) {
      if (signal.aborted) stop()
      else signal.addEventListener('abort', stop, { once: true })
    }
    child.stdout.on('data', (c) => feed(String(c)))
    
    child.stderr.on('data', (c) => (readable += c))
    child.on('error', (e) => {
      clearTimeout(killer)
      signal?.removeEventListener('abort', stop)
      readable += `\n启动失败：${e.message}（可在「配置」里改 Agent 命令）`
      done({ code: -1, out: readable, timedOut, aborted, missingCommand: e.code === 'ENOENT' })
    })
    child.on('close', (c) => { clearTimeout(killer); signal?.removeEventListener('abort', stop); done({ code: c, out: readable, timedOut, aborted }) })
    child.stdin.on('error', () => {
      if (!aborted) readable += '\n智能体提前退出，未能接收创作请求'
    })
    if (aborted || !sendPromptViaStdin) child.stdin.end()
    else child.stdin.end(prompt)
  })
  
  const said = streamed.trim()
  if (said && (!answer || said.includes(answer))) answer = said
  const tail = out.slice(-800)
  if (native && missingCommand) {
    return { ok: false, error: '找不到选中的智能体。请重新安装后重试。' }
  }
  if (aborted) return { ok: false, aborted: true, tail, sessionId, error: `${label} 已停止（人在界面上按了停止）` }
  if (timedOut) {
    return { ok: false, tail, sessionId, error: `${label} 超时：${limitMin} 分钟未完成，已中止（最后进度：${lastLine || '无输出'}）` }
  }
  if (code !== 0) {
    const last = tail.split('\n').filter(Boolean).pop() || '无输出'
    return { ok: false, tail, sessionId, error: `${label} 失败（退出码 ${code}）：${last}${tail.length > 200 ? ' ｜' + tail.slice(-200) : ''}` }
  }
  return { ok: true, tail, answer, sessionId }
}
