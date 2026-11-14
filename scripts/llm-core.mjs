/**
 * 内置生成引擎：工作台直调的两类活在这里落地。
 *  - teardown（爆款拆解）：chat 模型直出五层 JSON → 写回采集卡 analysis: 块，零 Agent token；
 *  - create / video（图文·视频创作）：整段提示词交给本机 Agent CLI（claude -p 等）在仓库根执行——
 *    这类活要读写多文件、跑渲染，纯 chat 模型做不了。
 * 配置在 config/llm.json（apiKey 单独落 ~/.config/media-hub/dashscope.key，不进 git）。
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { loadAiContext, replaceSection } from './collect-note-core.mjs'
import { reviewEvidence, findTopic, ledgerDigest, topicSiblings } from './lesson-core.mjs'
import { localDay } from './day-core.mjs'

const ROOT = join(import.meta.dirname, '..')
const GEN = join(ROOT, 'src/data/generated.json')

/** 复盘结论的唯一来源：build-data 落好的那一份，不另起一次 md 解析。
 *  首轮 gen:data 前读不到就当没有——预答照跑，只是无史可比。 */
function readReviewData() {
  try {
    const d = JSON.parse(readFileSync(GEN, 'utf8'))
    return { articles: d.articles || [], topics: d.topics || [], lessons: d.lessons || [] }
  } catch {
    return { articles: [], topics: [], lessons: [] }
  }
}

/** 清单切片：喂 prompt 用的小份（条数与字数双封顶，随复盘结论增长不会把上下文吃满） */
const ledgerForPrompt = (lessons) => ledgerDigest(lessons, { limit: 20, maxChars: 4000 })
const CONFIG_FILE = join(ROOT, 'config/llm.json')
export const KEY_FILE = join(homedir(), '.config/media-hub/dashscope.key')

const DEFAULTS = {
  baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
  model: 'qwen3.8-flash',
  agent: {
    // 同一把 Key 走百炼 TokenPlan 的 Anthropic 协议端点，本机 claude CLI 直连它
    baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic',
    model: 'qwen3.8-flash',
    command: 'claude',
    // stream-json 是唯一能拿到逐事件进度的输出格式（写哪个文件、跑什么命令）；print 模式下它要求配 --verbose
    args: ['-p', '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions'],
  },
  vision: {
    // 眼睛这一路百炼那把 Key 买不到（实测带图一律 403 AccessDenied.Unpurchased），单开一把免费档：
    // 智谱的 OpenAI 兼容端点 + glm-4.6v-flash（免费视觉档），Key 另落一个文件。
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4.6v-flash',
  },
  image: {
    // 素材图这一刀只出「卡片里那张图」，模板卡那层（版式/主题）不动。
    // cogview-3-flash 实测 200，落在新用户那 20 次图片额度上；glm-image、cogview-3-plus 也通，按需换。
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'cogview-3-flash',
  },
}

/** 每一路配着的模型名清单（models）与这一路现在用的那个（model）：
 *  只写过 model 的旧配置照旧读得通——清单缺省就是那一个，界面上不会多出没配过的名字。 */
const modelList = (v, first) => {
  const list = (Array.isArray(v) ? v : []).map((x) => String(x ?? '').trim()).filter(Boolean)
  const one = String(first ?? '').trim()
  return [...new Set(one && !list.includes(one) ? [one, ...list] : (list.length ? list : [one].filter(Boolean)))]
}

/** 名单里删掉了当前在用的那个时取第一个顶上：留着删掉的名字，下一次调用直接报模型不存在 */
const activeOf = (list, old) => (list.length ? (list.includes(old) ? old : list[0]) : old)

/** 名单 + 在用的那一个，一次算完：
 *  - 界面提交过名单（哪怕是空数组）就以它为准，「全删」就是真删掉，不会再顶回旧值；
 *  - 没提交名单这一格才是「不改」，沿用旧名单；
 *  - 只在「模型名」那一格填了一个新名字时把它并进名单——填的名字本来就等于旧值时不算新增，
 *    否则刚把这个名字从名单里移除、写进文件又给它加回来了。 */
function pairOf(listRaw, modelRaw, cur) {
  const list = Array.isArray(listRaw)
    ? [...new Set(listRaw.map((x) => String(x ?? '').trim()).filter(Boolean))]
    : modelList(cur.models, String(modelRaw ?? '').trim() || cur.model)
  const want = String(modelRaw ?? '').trim()
  if (want && want !== cur.model && !list.includes(want)) list.unshift(want)
  return { models: list, model: list.length ? activeOf(list, want || cur.model) : '' }
}

export function readLlmConfig() {
  let file = {}
  try { file = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) } catch { /* 首次没有配置文件，用默认 */ }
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

/** 配置合并（纯函数，写进文件留给 writeLlmConfig）：界面上留空那一格是「不改」，不是「改成空」。
 *  单独抽出来是因为通道已经三家（生成 / Agent / 视觉），逐条 `|| cur.x.y` 写三遍迟早漏一条。 */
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

/** 眼睛那一家的 Key：智谱与百炼是两把不同的东西，不塞进同一个文件——
 *  共用的话「配了 Key 怎么还是看不到图」根本说不清缺哪一把，分开各测各的连通才认得出缺口。 */
export const VISION_KEY_FILE = join(homedir(), '.config/media-hub', 'zhipu.key')

export function readVisionKey() {
  try { return readFileSync(VISION_KEY_FILE, 'utf8').trim() } catch { return '' }
}

export function writeVisionKey(key) {
  mkdirSync(join(homedir(), '.config/media-hub'), { recursive: true })
  writeFileSync(VISION_KEY_FILE, key.trim() + '\n', { mode: 0o600 })
}

/** 用哪把 Key 认端点，不认通道：整条线改指智谱时（百炼套餐掉权限就是这样），
 *  人不该把同一个 Key 抄两遍，界面也不该出现「填了生成 Key 怎么还说没配」。 */
const isZhipu = (baseUrl) => /open\.bigmodel\.cn/i.test(String(baseUrl || ''))

export function keyForBaseUrl(baseUrl) {
  return isZhipu(baseUrl) ? readVisionKey() : readLlmKey()
}

/** 缺 Key 时该填哪一行：跟着端点走，别一律喊「生成 Key」 */
const keyHint = (baseUrl) => isZhipu(baseUrl)
  ? '没找到智谱 Key：到「配置 → AI 模型」的「智谱」那一行填一次'
  : '没找到百炼 Key：到「配置 → AI 模型」的「百炼」那一行填一次'

/** Agent 的鉴权与端点。本机 `claude` 会读 ~/.claude/settings.json 的 env（优先级高于进程环境），
 *  所以这里另起一个只含本次配置的 CLAUDE_CONFIG_DIR，避免改动用户自己的 Claude Code 设置。 */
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
  try { conf = JSON.parse(readFileSync(onboarding, 'utf8')) } catch { /* 首次没有 */ }
  conf.hasCompletedOnboarding = true
  writeFileSync(onboarding, JSON.stringify(conf), { mode: 0o600 })
  return {
    CLAUDE_CONFIG_DIR: AGENT_HOME,
    // 百炼的模型名 Claude Code 不认识，关掉它的 200k 上下文强制，否则每次请求前多一段告警
    CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT: '1',
    // 线上那份服务以 root 跑，CLI 会拒绝 --dangerously-skip-permissions；它认这个「在沙箱里跑」的标记
    ...(process.getuid?.() === 0 ? { IS_SANDBOX: '1' } : {}),
  }
}

/** Agent 端点连通性：一次 Anthropic 协议 messages 调用 */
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
      // thinking 块先吃预算，16 会被截成空文本
      model: agent.model, max_tokens: 512,
      messages: [{ role: 'user', content: '回复：正常' }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const out = await resp.json().catch(() => ({}))
  if (!resp.ok) throw new Error(out.message || out.error?.message || `HTTP ${resp.status}`)
  const text = (out.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim()
  if (!text) throw new Error('模型返回空内容')
  return text
}

/** 一次 chat 调用（OpenAI 协议），返回文本内容 */
export async function chatCompletion({ system, user, temperature = 0.5, maxTokens = 6000, timeoutMs = 300_000, signal = null, reasoningEffort = null, model: modelOverride = '', baseUrl: baseUrlOverride = '' }) {
  const cfg = readLlmConfig()
  // 评测要换模型对照，但不能改用户配置：显式传了就用传的，没传照旧读配置
  const baseUrl = baseUrlOverride || cfg.baseUrl
  const model = modelOverride || cfg.model
  const key = keyForBaseUrl(baseUrl)
  if (!key) throw new Error(keyHint(baseUrl))
  /* enable_thinking 是百炼的参数：智谱 glm-5.3-flash 一律「始终思考」，带上它直接 400（实测 code 1210），
   * 所以只在非智谱端点发。reasoning_effort 反过来：只有智谱认（实测 low 把第二步的 6000 思考 token 压到 0，
   * 18 秒出正文；默认档要 5 分钟还常把预算吃光）。 */
  let budget = maxTokens
  for (let attempt = 0; ; attempt++) {
    const body = { model, temperature, max_tokens: budget, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }
    if (isZhipu(baseUrl)) { if (reasoningEffort) body.reasoning_effort = reasoningEffort }
    else body.enable_thinking = false
    const resp = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      // 超时之外再叠一根「人按了停止」的线：界面按停时请求要立刻断，不能等它自己超时
      signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
    })
    const out = await resp.json().catch(() => ({}))
    if (!resp.ok) throw new Error(out.error?.message || `HTTP ${resp.status}`)
    const choice = out.choices?.[0] || {}
    const text = choice.message?.content?.trim() || ''
    if (text) return text
    /* 思考型模型会把整份 max_tokens 先花在 reasoning 上：实测内容结构那步 reasoning 吃掉 5946/6000，
     * 正文一个字节没剩下，finish_reason 给的是 length。这种空内容是预算被吃光，不是模型没话讲——
     * 加倍再问一次（封顶 16000，服务商更高的值直接拒）。 */
    if (choice.finish_reason !== 'length' || budget >= 16_000) throw new Error('模型返回空内容')
    budget = Math.min(budget * 2, 16_000)
  }
}

/** 视觉认的类型：只有这几种能安全拼成 data URL。svg 是代码不是像素，不收。 */
const VISION_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }
/** 单张上限：base64 后请求体要过得了服务商门槛。超了本地先拒——「这张 12MB，换小的」比服务商回一个含糊的 413 好解释。 */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

/** 仓库内图片路径校验：跳出仓库 / 不是认的图片类型 / 文件不在 / 体积超限，任一条都不给读。
 *  这个端点是给本机 Agent 自己 curl 用的，路径不能信它自己拼的。返回 {abs, mime} 或 {error}。 */
export function resolveRepoImage(rel, root = ROOT) {
  const raw = String(rel || '').trim()
  if (!raw) return { error: '没给图片路径' }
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

/** 视觉通道唯一出口：拼 Key、打请求、把错误收成一句人话。
 *  免费档（glm-4.6v-flash）实测限流很密：HTTP 429 + code 1305「该模型当前访问量过大」，
 *  连着打十次大概中两三次。只对这个状态退避重试，别的错误（403 没权限、401 Key 错）当场返回，重试没有意义。 */
async function visionFetch(payload, { timeoutMs = 120_000, signal = null, attempts = 6 } = {}) {
  const key = readVisionKey()
  if (!key) return { status: 0, out: {}, error: '还没配视觉 Key：到「配置 → AI 引擎」填一把智谱 Key（百炼那把只买了纯文本模型，带图请求实测 403）' }
  const { vision } = readLlmConfig()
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

/** 看一眼仓库里的图：视觉模型读回一段话。返回 { ok, text } 或 { ok:false, error }。
 *  默认规则是「只说图上真有的东西 + 文字逐字抄」——这条线要的是能拿去改稿的读数，不是看图说话。 */
export async function readImage({
  file, files, prompt = '读这张图：上面有哪些文字（逐字抄出）、分几块、哪块最抢眼、配色与留白怎么走。只说图上真有的，别猜图外的信息。',
  system = '你是图像读数助手。只描述图上确实存在的东西，逐字抄出可见文字，说清位置与层级。不猜来历、不夸好坏、不编数字。用中文，一段说完。',
  maxTokens = 1500, temperature = 0.2, timeoutMs = 120_000, signal = null, model = '',
} = {}) {
  const list = [file, ...(Array.isArray(files) ? files : [])].filter(Boolean)
  if (!list.length) return { ok: false, error: '没给图片路径' }
  if (list.length > 4) return { ok: false, error: `一次最多看 4 张，给了 ${list.length} 张` }
  /* 先验路径再看 Key：跳出仓库、不是图片这类错是调用方自己写错了，
   * 拿「没配 Key」把它盖住会让人去翻配置，而问题根本不在那儿。 */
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
  if (!text) return { ok: false, error: '视觉模型返回空内容' }
  return { ok: true, text, model: r.model }
}

/** 视觉连通性：一次纯文字调用（视觉模型认这个），Key 与端点缺哪个当场说清 */
export async function pingVision({ timeoutMs = 60_000 } = {}) {
  /* max_tokens 给到 512：这档模型带思考段，16/64 会被思考吃光，回来「200 但 content 空」，看着像 Key 坏了 */
  const r = await visionFetch({
    model: readLlmConfig().vision.model, max_tokens: 512, messages: [{ role: 'user', content: '只回复两个字：正常' }],
  }, { timeoutMs })
  if (r.error) throw new Error(r.error)
  const text = r.out.choices?.[0]?.message?.content?.trim() || ''
  if (!text) throw new Error(`Key 是通的（HTTP 200），但这次没返回内容：finish_reason=${r.out.choices?.[0]?.finish_reason || '无'}`)
  return text
}

/* ==================== 素材图：一句话 → 一张位图 ==================== */

/** 生成的素材图落在这儿：public/ 下随卡片一起入库，卡片 pages[].img 写的就是这条仓库相对路径。
 *  不放 vibe_images/——那棵整棵被 .gitignore 挡着，是外部出图工具「挑完就废」的草稿地；这里留下的要能渲进卡片。 */
export const MATERIAL_DIR = 'public/materials'
const IMAGE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', '.jpg': '.jpg', '.jpeg': '.jpg', '.webp': '.webp' }
const MAX_ASSET_BYTES = 20 * 1024 * 1024

/** 文件名里的 slug：中文留着（卡片目录本来就认中文），其余折成短横，最长 24 字 */
const assetSlug = (s) =>
  String(s || '').trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)

/** 素材图文件名（纯函数，单测直接喂 seed/now 断言）：同一句提示词连点两次不许互相覆盖 */
export function materialFileName(prompt, { name = '', seed = randomBytes(3).toString('hex'), now = Date.now() } = {}) {
  return `${assetSlug(name || prompt) || 'material'}-${now.toString(36)}-${seed}.png`
}

/** 出图通道唯一出口：拼 Key、打请求、把免费档限流收成人话（规则同 visionFetch）。
 *  这一路只认 429 值得重试——403 是没额度、401 是 Key 错，多打几次只会白烧额度。 */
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
  return { ...last, error: `${last.error}（出图排队，共打了 ${attempts} 次；换 cogview-3-plus 或 glm-image 按量计费会快一些）`, model: image.model }
}

/** 生成一张素材图并当场写进文件。
 *  签名 URL 是临时的（实测域名 maas-watermark-prod-new…，几小时就 403），所以拿到就下载，不把链接交给界面。
 *  返回 { ok, file, bytes, model }；file 是仓库相对路径，直接能填进卡片 pages[].img。 */
export async function generateImage(prompt, { name = '', size = '1024x1024', dir = MATERIAL_DIR, timeoutMs = 180_000, signal = null, log = () => {}, model = '' } = {}) {
  const text = String(prompt || '').trim()
  if (!text) return { ok: false, error: '没给提示词' }
  if (!/^\d{3,4}x\d{3,4}$/.test(String(size))) return { ok: false, error: `尺寸不认识：${size}（写成 1024x1024 这样）` }
  const { image } = readLlmConfig()
  const use = pickConfiguredModel('image', model)
  log(`交给 ${use} 出图（${size}）…`)
  const r = await imageFetch({ model: use, prompt: text, size }, { timeoutMs, signal })
  if (r.error) return { ok: false, error: r.error }
  const url = r.out.data?.[0]?.url || r.out.data?.[0]?.image_url || ''
  if (!url) return { ok: false, error: '出图没回链接：' + JSON.stringify(r.out).slice(0, 160) }

  const got = await fetch(url, { signal: signal ? AbortSignal.any([AbortSignal.timeout(60_000), signal]) : AbortSignal.timeout(60_000) })
  if (!got.ok) return { ok: false, error: `图链下载失败（HTTP ${got.status}）——签名链接可能已经过期，重新出一张` }
  const buf = Buffer.from(await got.arrayBuffer())
  if (!buf.length) return { ok: false, error: '下回来的图是空的' }
  if (buf.length > MAX_ASSET_BYTES) return { ok: false, error: `这张 ${(buf.length / 1024 / 1024).toFixed(1)}MB，上限 20MB` }
  const ext = IMAGE_EXT[String(got.headers.get('content-type') || '').split(';')[0].toLowerCase()] || IMAGE_EXT[r.out.data?.[0]?.content_type] || '.png'
  const file = `${dir.replace(/\/$/, '')}/${materialFileName(text, { name }).replace(/\.png$/, ext)}`
  mkdirSync(join(ROOT, dir), { recursive: true })
  writeFileSync(join(ROOT, file), buf)
  return { ok: true, file, bytes: buf.length, model: r.model }
}

/** 出图连通性：只能真出一张——这一路没有 dry-run 端点，测一次就烧一次额度（新用户 20 次），所以界面上只给一颗小按钮。 */
export async function pingImage({ timeoutMs = 120_000 } = {}) {
  const r = await generateImage('极简扁平插画：一张书桌、一台笔记本电脑、一杯咖啡，暖色调，大面积留白，无文字', { timeoutMs })
  if (!r.ok) throw new Error(r.error)
  return `${r.model} 出了一张 ${(r.bytes / 1024).toFixed(0)}KB`
}

/** 对话框那颗下拉的名单 = 配置页每行配着的模型名，一条模型一行；配置页里没配的不出现。
 *  拆解那一行不在这里：它跑在拆解页的按钮上，对话里 Agent 用不到它。 */
const CHAT_ROUTES = [
  { id: 'agent', label: '文案创作' },
  { id: 'vision', label: '图片理解' },
  { id: 'image', label: '图片生成' },
]

/** 这一次调用用哪个模型名：只认配置页那行配着的名字，没配过的一律回到当前在用的那个。
 *  界面上勾的是名单里的，Agent 传进来的也是名单里的——跳出名单就当没说。 */
export function pickConfiguredModel(channel, model) {
  const r = readLlmConfig()[channel]
  const want = String(model || '').trim()
  return want && r.models.includes(want) ? want : r.model
}

/** 对话那颗下拉的名单：跟着 GET /__llm 一起出去，前端不另打一个端点。
 *  配置页每行配着哪几个模型名就列哪几个，一个都没配的行不出现。 */
export function routesView(c = readLlmConfig()) {
  return CHAT_ROUTES.map(({ id, label }) => {
    const r = id === 'agent' ? c.agent : c[id]
    return { id, label, models: r.models, using: r.model, ready: !!r.model && !!keyForBaseUrl(r.baseUrl) }
  }).filter((r) => r.models.length)
}

/** 取「## 脚本」段（段名容得下括号补充，如「## 脚本（拆解与创作的唯一材料）」，与 build-data cardScript 同规则）。
 *  逐行扫描：正则在 m 标志 + 前瞻裸 `$` 的组合下会在行首提前收口，不如行扫描直白可靠。 */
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

/** 内置拆解：读采集卡脚本 → chat 模型出「核心原因 + 五层」JSON → 写回 analysis: 块。返回 { ok, layers?|error? } */
export async function runTeardown(rel, log = () => {}, signal = null, { root = ROOT, chat = chatCompletion } = {}) {
  const abs = join(root, rel)
  if (!existsSync(abs)) return { ok: false, error: '采集卡文件不存在：' + rel }
  const md = readFileSync(abs, 'utf8')
  const script = extractScript(md)
  if (!script) return { ok: false, error: '这条还没有「## 脚本」段——先点「重新生成原文」，拆解只认完整脚本' }

  const title = (md.match(/^title:\s*(.+)$/m) || md.match(/^# (.+)$/m) || [])[1] || rel.split('/').pop()
  // 赞藏评是判「收藏型还是传播型」的唯一依据：只给相对关系，不许抄绝对值
  const stat = ['likes', 'collects', 'comments']
    .map((k) => [k, (md.match(new RegExp('^' + k + ':\\s*(.+)$', 'm')) || [])[1]?.trim().replace(/^["']|["']$/g, '') || ''])
    .filter(([, v]) => v)
  const statLine = stat.length ? `\n\n【原帖数据】${stat.map(([k, v]) => `${k}=${v}`).join(' · ')}` : ''
  log(`调用模型（脚本 ${script.length} 字）…`)
  const ask = (nudge = '') => chat({
    system: [
      `你是这个自媒体仓库的爆款拆解助手。严格按 content/Knowledge/爆款拆解.md 里的框架拆解：先写一条爆款核心原因，再拆五层，一项不得缺。`,
      `只输出一个 JSON（不带围栏、不带解释），字段：`,
      `{"why":"爆款核心原因","subject":"①主题","hook":"②钩子","structure":"③结构","emotion":"④情绪","mechanism":"⑤机制"}`,
      `【why】80–160 字，四件事缺一不可：`,
      `1) 读者第一眼撞见的具体冲击是什么；`,
      `2) 读者为什么愿意存或转（照着做／发给某个人／存下来给自己撑腰，说清是哪一种）；`,
      `3) 引擎原话：原帖最狠的那一句，用「」原样引下来，一个字都不许改；`,
      `4) 我们能超越它的着力点：我们手里更具体的事实、更近的案例、更新的一手体验是什么；没有就明说缺什么。`,
      `【五层】每层 40 字内，只写「我们下次怎么用」，而且必须带证据：`,
      `②hook 带原帖第一句原话（「」引用）；`,
      `③structure 写全篇几页／几段、每页承担什么角色，以及原帖每页几条；`,
      `④emotion 写情绪的具体名字（焦虑／侥幸／不甘／解气…）和触发它的那句话或动作；`,
      `⑤mechanism 写赞、藏、评哪个远高于另外两个、说明是哪类内容、我们该做成哪一类；禁止抄绝对值；`,
      `不许整段复述原文，不许写"内容不错""有共鸣""干货满满"这种没动作的话。`,
      `账号视角以 content/Knowledge/00-定位.md 为准；结论只能从脚本内容推出，不许凭标题猜；原文未标注出处就不猜出处。`,
      nudge,
      `【知识库】\n${loadAiContext(root, { task: 'teardown', includePositioning: true })}`,
    ].filter(Boolean).join('\n'),
    user: `【作品】${title}${statLine}\n\n【完整脚本】\n${script}`,
    // 智谱默认档实测 94 秒/条，low 档同一份 prompt 8.6 秒且五层质量没掉（11-07 现测），
    // 与 clone-viral-core 一致；非智谱端点由 chatCompletion 内部改发 enable_thinking=false
    reasoningEffort: 'low',
    signal,
  })

  const parse = (text) => {
    const raw = String(text || '').replace(/^```(json)?\n?/m, '').replace(/```\s*$/m, '').trim()
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start < 0 || end < 0) return { error: '模型输出不含 JSON：' + String(text).slice(0, 120) }
    try { return { parsed: JSON.parse(raw.slice(start, end + 1)) } } catch { return { error: 'JSON 解析失败：' + raw.slice(0, 120) } }
  }

  let r = parse(await ask())
  // 长脚本时输出可能撞上长度上限被截断，JSON 必不完整：让模型压字数重出一版，比直接判死强
  if (r.error) {
    log('输出没解析成 JSON，带上「只出 JSON、压字数」重问一次…')
    r = parse(await ask('上一版输出被截断，没解析成 JSON。这次只输出一个 JSON 对象，不要任何解释；why 控制在 160 字内，五层每层 40 字内。'))
  }
  if (r.error) return { ok: false, error: r.error }
  // 核心原因是这一稿的底线：给成一句空话就等于没拆。重问一次，仍不达标就不写，卡上保持「未拆解」
  if (String(r.parsed?.why || '').trim().length < 40) {
    log('核心原因太短，带上具体要求重问一次…')
    r = parse(await ask('上一版 why 太短或太空。重写 why：必须引一句原帖原话（「」），并写清我们能超越它的着力点；80 字以上。'))
    if (r.error) return { ok: false, error: r.error }
  }
  const parsed = r.parsed
  const why = String(parsed.why || '').trim()
  if (why.length < 40) return { ok: false, error: `模型没给出可用的核心原因（只有 ${why.length} 字）：` + why.slice(0, 80) }

  const today = localDay()
  const block = 'analysis:\n'
    + ['why', 'subject', 'hook', 'structure', 'emotion', 'mechanism']
      .map((k) => `  ${k}: ${JSON.stringify(String(parsed[k] || '').trim())}\n`)
      .join('')
    + `analyzedAt: ${today}\n`
  /* 先按行清掉所有旧 analysis: 块再插新的。不能用「缩进行 + analyzedAt」整段匹配：
     老格式的块里夹着 researchScore，匹配不上就会插出第二个块，而前端解析是后者覆盖前者——
     等于这轮拆解白做，界面读到的还是旧的、没有 why 的那份。 */
  const fmEnd = md.startsWith('---\n') ? md.indexOf('\n---', 3) : -1
  if (fmEnd < 0) return { ok: false, error: '采集卡没有 frontmatter，拆解结果写不进去' }
  const fmLines = md.slice(4, fmEnd).split('\n')
  const kept = []
  let scoreLine = ''
  for (let i = 0; i < fmLines.length; i++) {
    if (!/^analysis:\s*$/.test(fmLines[i])) { kept.push(fmLines[i]); continue }
    // 块到下一个顶层键为止；researchScore（爆款评分）要留下，analyzedAt 跟着旧块一起删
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
  return { ok: true, layers: ['why', 'subject', 'hook', 'structure', 'emotion', 'mechanism'].filter((k) => parsed[k]) }
}

/** 把预审结论写进作品卡的两行字段：「选题自检」与「参考经验」。
 *  存量卡上还是旧行名（选题自检／参考经验）时认旧行，写回一律用新行名。
 *  没有「选题自检」那一行就返回 null（调用方报「卡片缺字段」，不硬塞一行进去）。 */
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

/** 作品预审：机器按 content/Knowledge/00-定位.md 预先回答四个问题，再给一条参考经验，
 *  两样都写回作品卡的「选题自检」「参考经验」两行。
 *  只拟不判：产出是草稿，人点开确认或改；不拦任何动作，runGate 本身也不是门。 */
export async function runGate(rel, log = () => {}, signal = null) {
  const abs = join(ROOT, rel)
  if (!existsSync(abs)) return { ok: false, error: '作品卡文件不存在：' + rel }
  const md = readFileSync(abs, 'utf8')
  const title = (md.match(/^# (.+)$/m) || [])[1] || rel.split('/').pop()
  const srcFile = (md.match(/^- 来源文件：(.+)$/m) || [])[1]?.trim() || ''
  // 原料：来源采集卡的脚本与拆解（有才喂；原创题面只按定位拟）
  let material = ''
  if (srcFile) {
    const srcAbs = join(ROOT, srcFile)
    if (existsSync(srcAbs)) {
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
      '你是这个自媒体仓库的作品预审助手。给你一张作品卡，按账号定位预先回答下面四个问题，再给一条参考经验。',
      '只输出一个 JSON（不带围栏、不带解释）：',
      '{"judge":"四个问题各一句","basis":"参考经验：相对路径＋一句话结论，引不出就空字符串"}',
      '四个问题逐条各答一句，句首标序号：',
      '1. 这条内容和账号定位是什么关系：养信任、带产品，还是纯流量，别硬挂；',
      '2. 定位里圈的人群认不认这个痛点；',
      '3. 看完能带走一个什么具体动作或结论；',
      '4. 和账号相信的东西冲不冲突，冲突就别硬做。',
      '硬约束：',
      '- 账号视角、人群、说法以【知识库】里的 content/Knowledge/00-定位.md 为准；',
      // 参考经验必须是真发生过的复盘结论，不是模型按定位现编的一句话——那正是「飞轮没转」的形态：
      // 预答引的「经验」和复盘产出的结论之间从来没有过连接。
      '- basis 优先引【复盘结论】里的真实结论（写成「<稿名> · 教会了我们什么：<一句话>」）；这份记录里没有对得上的，才退回来源拆解或知识库里的说法；都没有就留空，不许自己造经验；',
      '- 这是草稿不是判决：不确定的地方照实写，人来改。',
      `【复盘结论】\n${ledgerForPrompt(readReviewData().lessons)}`,
      `【知识库】\n${loadAiContext(ROOT, { task: 'gate', includePositioning: true })}`,
    ].join('\n'),
    user: `【作品】${title}\n${material || '【无来源材料】只有题目本身，只按定位拟。'}`,
    signal,
  })
  const raw = text.replace(/^```(json)?\n?/m, '').replace(/```\s*$/m, '').trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end < 0) return { ok: false, error: '模型输出不含 JSON：' + text.slice(0, 120) }
  let parsed
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return { ok: false, error: 'JSON 解析失败：' + raw.slice(0, 120) }
  }
  const judge = String(parsed.judge || '').trim()
  const basis = String(parsed.basis || '').trim()
  if (!judge) return { ok: false, error: '模型没给出选题自检草稿' }

  // 写回作品卡：替换「选题自检」「参考经验」两行（有旧值就覆盖——重拟）
  const updated = applyGateFields(md, { judge, basis })
  if (updated === null) return { ok: false, error: '作品卡没有「选题自检」这一行，改不动' }
  writeFileSync(abs, updated)
  return { ok: true, judge, basis }
}

/**
 * 复盘预答：把这篇的读数、当初立项写的选题自检与参考经验、账号已有结论摆给模型，
 * 让它先答「这篇教会了我们什么」的三件套草稿——人只拍板不改说法（产品原则：机器预答人只拍板）。
 * 故意不写进文件：结论是要人认账的东西，写进稿里再让人改等于替人认了账。返回草稿给界面填进输入框。
 */
export async function runReviewDraft({ rel, dataScore, scoreNote } = {}, log = () => {}, { chat = chatCompletion, data = readReviewData() } = {}) {
  if (!rel) return { ok: false, error: '缺少 rel' }
  const clean = String(rel).replace(/^\.?\//, '').replace(/^content\//, '')
  const d = data
  const article = d.articles.find((a) => a.file === clean)
  if (!article) return { ok: false, error: `稿件不在数据里（${clean}）——先跑一次 gen:data` }
  if (article.status !== 'published') return { ok: false, error: '这篇还没标记为已发布，复盘只评发出去的稿' }

  const baselineText = dataScore == null
    ? ''
    : `A 段（数据表现 60 分）机器折算 ${dataScore}/60${scoreNote ? `｜${scoreNote}` : ''}`
  // 同题各平台的稿一起看：结论是对这个题说的，只对一版成立的结论写回五份稿会把别的版带沟里
  const siblings = topicSiblings(d.articles, article)
  const evidence = reviewEvidence({
    article,
    topic: findTopic(d.topics, article),
    lessons: d.lessons,
    baseline: { text: baselineText },
    siblings,
  })
  const copy = String(article.copy || article.body || '').replace(/<!--[\s\S]*?-->/g, '').trim().slice(0, 1500)

  log('调用模型（按本篇读数与当初写的选题自检预答复盘结论）…')
  const text = await chat({
    temperature: 0.3,
    maxTokens: 1200,
    system: [
      '你是这个自媒体仓库的复盘助手。给你一篇已发布稿的实测读数、当初立项时写下的选题自检与参考经验、以及账号已有的复盘结论，答「这篇教会了我们什么」。',
      '只输出三行（不带围栏、不带小标题、不带多余解释），每行以「- 」开头：',
      '- 一句话：<这篇换来的新信息，要能改变下一篇写什么、怎么写>',
      '- 证据：<只引给到的读数、选题自检、复盘结论原文里的数字或句子，逐条带上具体值>',
      '- 下次：<下一条内容直接执行的一个动作，动作不是心得>',
      '硬约束：',
      '- 必须和当初写的选题自检与预期对照：兑现了没有，一句话点出来（准则见 content/Knowledge/评分体系.md §二 写回要求）；',
      '- 给到的复盘结论里有同向结论时说明「第 2 次验证，可升进 Knowledge」，有反向证据时点出该撤回其中的哪一条；',
      '- 数据不足就承认：读数只有一两项时，结论落在「这篇没能验证什么」，并给出要补哪个读数；',
      '- 不许引外部基准、不许推测平台机制、不许写「值得深思」这类没有动作的句子；',
      '- 内容质量的问题要从给的正文片段里指得出具体一句，指不出就不评内容只评数据。',
      '- 评论证据要当真：采到原文就把读者在问什么、在质疑什么提炼进「下次」；确认没人评论（评 0 且采到）就在「下次」给一个埋讨论点的具体动作（抛一个能站队的问题、留一个可反驳的缺口），别只说「加强互动」；没采到就承认评论这块没数据，不拿 0 冒充没人评论；',
      `【知识库】\n${loadAiContext(ROOT, { task: 'review' })}`,
    ].join('\n'),
    user: `${evidence}\n\n【这篇发出去的文字（截断）】\n${copy || '（读不到正文）'}`,
  })
  const draft = text.replace(/^```[a-z]*\n?/m, '').replace(/```\s*$/m, '').trim()
  if (!draft) return { ok: false, error: '模型没给出草稿' }
  // files 是给界面的写回清单：这一题在各平台的那几版稿，保存时一次写全，省得人抄五遍
  return { ok: true, draft, title: article.title, files: [article, ...siblings].map((x) => `content/${x.file}`) }
}

/** stream-json 的 tool_use 事件 → 一行给界面的话（认不出的返回 ''，不拿英文工具名糊界面） */
function agentProgressLine(ev, root) {
  if (ev?.type !== 'assistant') return ''
  const parts = Array.isArray(ev.message?.content) ? ev.message.content : []
  for (const p of parts) {
    if (p?.type !== 'tool_use') continue
    const file = String(p.input?.file_path || p.input?.path || p.input?.notebook_path || '').replace(`${root}/`, '')
    if (file) return `${p.name === 'Read' ? '在看' : '正在写'} ${file.split('/').pop()}`
    if (p.name === 'Bash' && p.input?.command) return `在跑命令 ${String(p.input.command).split('\n')[0].replace(root + '/', '').slice(0, 30)}`
    if (p.name === 'TodoWrite') return '在核对清单…'
  }
  return ''
}

/** stream-json 配上 --include-partial-messages 才吐逐字增量（stream_event 里的 text_delta）。
 *  配置页那串参数是给人看的，这里补齐缺的那一面旗：不让人去改配置，也不会漏掉流式。 */
function withPartialStreaming(args) {
  const list = Array.isArray(args) ? args : []
  if (!list.includes('stream-json') || list.includes('--include-partial-messages')) return list
  return [...list, '--include-partial-messages']
}

/** Agent CLI 任务：整段提示词喂给本机 agent，在仓库根自主执行（创作/视频/对话线）。
 *  返回 { ok, tail, answer?, sessionId?, error? }
 *  answer = 助手说出口的全部话（对话要把原话落进会话）；sessionId 留着给多轮 --resume 用。
 *  进度：onText 每来一段逐字增量就收到「到目前为止的整段话」，界面当场把答案一行行长出来；
 *  log 收的是每次工具调用翻译成的一行中文（写哪个文件、跑什么命令），给不带流式的任务当进度；
 *  配置被改回普通文本输出时退回「最近一行非空输出」。Agent 沉默时界面也不能停表——
 *  跑多久由 genJob.startedAt 现算，见 useGenerate.elapsed。 */
export async function runAgentJob(prompt, { timeoutMs = 20 * 60_000, label = 'agent', log = () => {}, onText = () => {}, signal = null, env = {}, model = '' } = {}) {
  const { agent: conf } = readLlmConfig()
  /* 对话那颗下拉勾的模型名进这里：不在配置页名单里的名字照旧用配置页当前那个 */
  const agent = model && conf.models.includes(model) ? { ...conf, model } : conf
  const extraEnv = setupAgentEnv(agent, keyForBaseUrl(agent.baseUrl))
  const limitMin = Math.round(timeoutMs / 60_000)
  let readable = ''
  let lastLine = ''
  let sessionId = ''
  let answer = ''
  /** 逐字增量攒出来的那一段：thinking 块不进这里（那是模型自己的草稿，不是给人读的话） */
  let streamed = ''
  const { code, out, timedOut, aborted } = await new Promise((done) => {
    const child = spawn(agent.command, withPartialStreaming(agent.args), {
      cwd: ROOT,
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
          // 非 stream-json 的输出（自定义 Agent 命令）：整行既是尾巴也是进度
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
        if (ev.session_id) sessionId = String(ev.session_id)
        if (ev.type === 'result') {
          const r = String(ev.result || '').trim()
          if (r) {
            readable += `${r}\n`
            answer = r
          }
          continue
        }
        /* 逐字增量只认正文那一种：thinking / 签名 / 工具入参都还在模型肚子里，吐到界面上是一堆乱码 */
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
    /* 人在界面上按了停止：先 SIGTERM 让 CLI 自己收尾（它可能正在写稿），10 秒还没走再 SIGKILL。
     * 与超时的区别要留在返回值里——超时是「这条跑不动」，停止是「人不要它了」，界面说的话不一样。 */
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
    // 报错只出现在 stderr（比如 CLI 不认某个参数），留着当尾巴
    child.stderr.on('data', (c) => (readable += c))
    child.on('error', (e) => {
      clearTimeout(killer)
      signal?.removeEventListener('abort', stop)
      readable += `\n启动失败：${e.message}（可在「配置」里改 Agent 命令）`
      done({ code: -1, out: readable, timedOut, aborted })
    })
    child.on('close', (c) => { clearTimeout(killer); signal?.removeEventListener('abort', stop); done({ code: c, out: readable, timedOut, aborted }) })
    child.stdin.write(prompt)
    child.stdin.end()
  })
  /* 已经逐字吐给人看过的话，收尾不能又缩回一小截：流式那段包住结尾这句就按流式那份记 */
  const said = streamed.trim()
  if (said && (!answer || said.includes(answer))) answer = said
  const tail = out.slice(-800)
  if (aborted) return { ok: false, aborted: true, tail, sessionId, error: `${label} 已停止（人在界面上按了停止）` }
  if (timedOut) {
    return { ok: false, tail, sessionId, error: `${label} 超时：${limitMin} 分钟没跑完，已中止（最后进度：${lastLine || '无输出'}）` }
  }
  if (code !== 0) {
    const last = tail.split('\n').filter(Boolean).pop() || '无输出'
    return { ok: false, tail, sessionId, error: `${label} 失败（退出码 ${code}）：${last}${tail.length > 200 ? ' ｜' + tail.slice(-200) : ''}` }
  }
  return { ok: true, tail, answer, sessionId }
}
