
import { spawn, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'


export function parseScutil(text) {
  const kv = {}
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9]+)\s*:\s*(.*)$/)
    if (m) kv[m[1]] = m[2].trim()
  }
  const on = (k) => kv[k] === '1'
  const port = (v) => {
    const n = Number(v)
    return Number.isInteger(n) && n > 0 && n < 65536 ? n : 0
  }
  
  if (on('HTTPSEnable') && kv.HTTPSProxy && port(kv.HTTPSPort)) {
    return { host: kv.HTTPSProxy, port: port(kv.HTTPSPort) }
  }
  if (on('HTTPEnable') && kv.HTTPProxy && port(kv.HTTPPort)) {
    return { host: kv.HTTPProxy, port: port(kv.HTTPPort) }
  }
  
  return null
}


export function proxyEnv(env = process.env, hit = parseScutil('')) {
  const out = { ...env, NODE_USE_ENV_PROXY: '1' }
  const ensureNoProxy = (cur) => {
    const parts = String(cur || '').split(',').map((s) => s.trim()).filter(Boolean)
    for (const local of ['127.0.0.1', 'localhost', '::1']) {
      if (!parts.includes(local)) parts.push(local)
    }
    return parts.join(',')
  }
  const already = out.HTTPS_PROXY || out.https_proxy || out.HTTP_PROXY || out.http_proxy
  if (already || !hit) {
    if (already) {
      out.NO_PROXY = ensureNoProxy(out.NO_PROXY || out.no_proxy)
      out.no_proxy = out.NO_PROXY
    }
    return out
  }
  const url = `http://${hit.host}:${hit.port}`
  out.HTTP_PROXY = url
  out.HTTPS_PROXY = url
  out.http_proxy = url
  out.https_proxy = url
  out.NO_PROXY = ensureNoProxy(out.NO_PROXY || out.no_proxy)
  out.no_proxy = out.NO_PROXY
  return out
}

function readSystemProxy(logger) {
  if (process.platform !== 'darwin') return null
  try {
    return parseScutil(execFileSync('/usr/sbin/scutil', ['--proxy'], { encoding: 'utf8', timeout: 4000 }))
  } catch (e) {
    logger?.(`读系统代理失败，按无代理启动：${String(e?.message || e).slice(0, 60)}`)
    return null
  }
}


function resolveCommand(cmd) {
  if (cmd.includes('/') || cmd.includes('\\')) return cmd
  const local = join(process.cwd(), 'node_modules', '.bin', cmd)
  return existsSync(local) ? local : cmd
}

export function runWithSystemProxy(argv, { logger = (m) => console.log(m) } = {}) {
  const [cmd, ...rest] = argv
  if (!cmd) {
    console.error('用法：node scripts/with-system-proxy.mjs <命令> [参数...]')
    process.exit(2)
  }
  const hit = readSystemProxy(logger)
  const env = proxyEnv(process.env, hit)
  if (hit && !(process.env.HTTPS_PROXY || process.env.https_proxy)) {
    logger(`已把系统代理 ${hit.host}:${hit.port} 交给这个进程（Google 登录要出墙）`)
  }
  const child = spawn(resolveCommand(cmd), rest, { stdio: 'inherit', env })
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { if (!child.killed) child.kill(sig) })
  }
  child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 0)))
  child.on('error', (e) => {
    console.error(`起不来：${e.message}`)
    process.exit(1)
  })
}


if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  runWithSystemProxy(process.argv.slice(2))
}
