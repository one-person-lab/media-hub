/**
 * 本机智能体声明式适配注册表（参考 Orca Adapter 模式）：
 * 统一管理本机可执行智能体的命令探测、模型发现与缓存、CLI 参数组装及流式 JSON 事件解析。
 * 新增本机智能体时只需在此注册一个适配器对象，无需在业务调度层散落分支判断。
 */
import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, extname, join, resolve } from 'node:path'

const CACHE_DIR = join(homedir(), '.cache', 'loop-media-hub')
const AGY_MODELS_CACHE = join(CACHE_DIR, 'agy-models.json')
const AGY_CACHE_TTL_MS = 30 * 60_000

const CODEBUDDY_MODELS = ['hy4std', 'hy4flash', 'glm-5.4', 'glm-5.3', 'deepseek-v4.1-flash', 'minimax-m4']
const CLAUDE_MODELS = ['sonnet', 'opus', 'haiku'].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }))
const AGY_FALLBACK_MODELS = [
  { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
  { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
  { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
  { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
  { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
  { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
]

let agyRefreshInFlight = false

function executable(paths) {
  return paths.find((path) => {
    try {
      accessSync(path, constants.X_OK)
      return statSync(path).isFile()
    } catch {
      return false
    }
  }) || ''
}

export function onPath(command, root = process.cwd()) {
  if (!command) return ''
  if (command.includes('/') || command.includes('\\')) return executable([resolve(root, command)])
  const suffix = process.platform === 'win32' && !extname(command) ? '.exe' : ''
  const pathDirs = (process.env.PATH || '').split(delimiter).filter(Boolean)
  // 桌面端从 Finder / 图标启动时 PATH 常缺失 ~/.local/bin 和 Homebrew 路径，自动兜底探测
  const extraDirs = process.platform === 'win32'
    ? []
    : [join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
  const dirs = [...new Set([...pathDirs, ...extraDirs])]
  return executable(dirs.map((dir) => resolve(dir, command + suffix)))
}

export function codexCommand(root = process.cwd()) {
  const command = onPath('codex', root)
  if (command || process.platform !== 'darwin') return command
  const runtimes = join(homedir(), 'Library/Application Support/orca/agent-runtimes/codex')
  const versions = existsSync(runtimes)
    ? readdirSync(runtimes).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    : []
  return executable([
    ...versions.map((version) => join(runtimes, version, 'bin/codex')),
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
  ])
}

export function agyCommand(root = process.cwd()) {
  const command = onPath('agy', root)
  if (command) return command
  return executable([
    join(homedir(), '.local', 'bin', 'agy'),
    join(homedir(), '.antigravity', 'bin', 'agy'),
  ])
}

function codexModels() {
  try {
    const cache = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json')
    return JSON.parse(readFileSync(cache, 'utf8')).models
      .filter((model) => model.visibility === 'list' && typeof model.slug === 'string')
      .map((model) => ({
        id: model.slug,
        label: model.display_name || model.slug,
        efforts: (model.supported_reasoning_levels || []).map(({ effort }) => effort)
          .filter((effort) => ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(effort)),
      }))
  } catch {
    return []
  }
}

export function parseAgyModelsOutput(raw) {
  const cleaned = String(raw || '')
    .replace(/\u001b\[[0-9;?]*[a-zA-Z]/g, '')
    .replace(/[^\n]*\r/g, '')
  const out = []
  const seen = new Set()
  for (const line of cleaned.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || /^fetching\b/i.test(trimmed)) continue
    const match = trimmed.match(/^([a-z0-9][a-z0-9._-]+)\s{2,}(.+)$/i)
    if (!match) continue
    const id = match[1].trim()
    const label = match[2].trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({ id, label })
  }
  return out
}

export function refreshAgyModelsAsync(cmd = agyCommand()) {
  if (!cmd || agyRefreshInFlight) return
  agyRefreshInFlight = true
  execFile(cmd, ['models'], { timeout: 15_000, maxBuffer: 512 * 1024 }, (err, stdout) => {
    agyRefreshInFlight = false
    if (err || !stdout) return
    const models = parseAgyModelsOutput(stdout)
    if (!models.length) return
    try {
      mkdirSync(dirname(AGY_MODELS_CACHE), { recursive: true })
      writeFileSync(AGY_MODELS_CACHE, JSON.stringify({ updatedAt: Date.now(), models }, null, 2))
    } catch {
      // 缓存写入失败不影响主流程
    }
  })
}

function agyModels(cmd) {
  try {
    const cached = JSON.parse(readFileSync(AGY_MODELS_CACHE, 'utf8'))
    const models = Array.isArray(cached?.models) ? cached.models : []
    const fresh = Number(cached?.updatedAt || 0) + AGY_CACHE_TTL_MS > Date.now()
    if (!fresh) refreshAgyModelsAsync(cmd)
    if (models.length) return models
  } catch {
    refreshAgyModelsAsync(cmd)
  }
  return AGY_FALLBACK_MODELS
}

function parseClaudeStyleEvent(ev) {
  const out = {}
  if (ev.session_id) out.sessionId = String(ev.session_id)
  if (ev.type === 'result') {
    const text = String(ev.result || '').trim()
    if (text) out.answer = text
    return out
  }
  if (ev.type === 'stream_event') {
    const d = ev.event?.delta
    if (ev.event?.type === 'content_block_delta' && d?.type === 'text_delta' && d.text) {
      out.delta = d.text
    }
    return out
  }
  return out
}

function parseCodexEvent(ev) {
  const out = {}
  if (ev.thread_id) out.sessionId = String(ev.thread_id)
  if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && ev.item.text) {
    out.appendAnswer = ev.item.text
  }
  if (ev.type === 'item.started' && ev.item?.type === 'command_execution') {
    out.progress = '正在处理创作任务'
  }
  if (ev.type === 'error' && ev.message) out.error = String(ev.message)
  return out
}

function parseAgyEvent(ev) {
  const out = {}
  const convId = ev.conversation_id || ev.step_update?.conversation_id || ev.result?.conversation_id
  if (convId) out.sessionId = String(convId)
  if (ev.event === 'step_update') {
    const su = ev.step_update || {}
    if (su.step_type === 'agent_response' && su.text_delta) {
      out.delta = String(su.text_delta)
    } else if (su.step_type && su.step_type !== 'user_input' && su.step_type !== 'agent_response') {
      out.progress = '正在调用工具处理任务'
    }
    return out
  }
  if (ev.event === 'result') {
    const res = ev.result || {}
    const text = String(res.response || '').trim()
    if (text) out.answer = text
    if (res.status && res.status !== 'SUCCESS' && res.error) out.error = String(res.error)
    return out
  }
  return out
}

export const AGENT_ADAPTERS = [
  {
    id: 'antigravity',
    label: 'Antigravity',
    native: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    resolveCommand: (root) => agyCommand(root),
    resolveModels: (cmd) => agyModels(cmd),
    buildInvocation({ command, prompt, model, effort, skipPermissions, extraArgs }) {
      const args = [
        '--output-format', 'stream-json',
        ...(skipPermissions ? ['--dangerously-skip-permissions'] : ['--mode', 'accept-edits']),
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
        ...extraArgs,
        '-p', prompt,
      ]
      return { command, args, stdinPrompt: false, partialStreaming: false }
    },
    parseEvent: parseAgyEvent,
  },
  {
    id: 'claude',
    label: 'Claude Code',
    native: true,
    efforts: ['low', 'medium', 'high'],
    resolveCommand: (root) => onPath('claude', root),
    resolveModels: () => CLAUDE_MODELS,
    buildInvocation({ command, model, effort, skipPermissions, extraArgs }) {
      const args = [
        '-p', '--output-format', 'stream-json', '--verbose',
        ...(skipPermissions ? ['--dangerously-skip-permissions'] : ['--permission-mode', 'acceptEdits']),
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
        ...extraArgs,
      ]
      return { command, args, stdinPrompt: true, partialStreaming: true }
    },
    parseEvent: parseClaudeStyleEvent,
  },
  {
    id: 'codebuddy',
    label: 'CodeBuddy',
    native: true,
    efforts: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    resolveCommand: (root) => onPath('codebuddy', root),
    resolveModels: () => CODEBUDDY_MODELS.map((id) => ({ id, label: id })),
    buildInvocation({ command, model, effort, skipPermissions, extraArgs }) {
      const args = [
        '-p', '--output-format', 'stream-json', '--verbose',
        ...(skipPermissions ? ['--dangerously-skip-permissions'] : ['--permission-mode', 'acceptEdits']),
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
        ...extraArgs,
      ]
      return { command, args, stdinPrompt: true, partialStreaming: true }
    },
    parseEvent: parseClaudeStyleEvent,
  },
  {
    id: 'codex',
    label: 'Codex',
    native: true,
    efforts: [],
    resolveCommand: (root) => codexCommand(root),
    resolveModels: () => codexModels(),
    buildInvocation({ command, model, effort, extraArgs }) {
      const args = [
        'exec', '--json', '--sandbox', 'workspace-write',
        ...(model ? ['--model', model] : []),
        ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
        ...extraArgs,
        '-',
      ]
      return { command, args, stdinPrompt: true, partialStreaming: false }
    },
    parseEvent: parseCodexEvent,
  },
]

const ADAPTER_MAP = new Map(AGENT_ADAPTERS.map((a) => [a.id, a]))

export const NATIVE_AGENT_IDS = AGENT_ADAPTERS.map((a) => a.id)

export const isNativeAgent = (id) => ADAPTER_MAP.has(id)

export const getAgentAdapter = (id) => ADAPTER_MAP.get(id) || null

export function listInstalledAgents(configuredCommand, configuredModels = [], { root = process.cwd() } = {}) {
  const list = []
  for (const adapter of AGENT_ADAPTERS) {
    const command = adapter.resolveCommand(root)
    if (!command) continue
    const models = adapter.resolveModels(command)
    list.push({
      id: adapter.id,
      label: adapter.label,
      models,
      ...(adapter.efforts?.length ? { efforts: adapter.efforts } : {}),
    })
  }
  const customCmd = onPath(configuredCommand, root)
  if (customCmd) {
    list.push({
      id: 'default',
      label: '自定义配置',
      models: configuredModels.map((id) => ({ id, label: id })),
    })
  }
  return list
}
