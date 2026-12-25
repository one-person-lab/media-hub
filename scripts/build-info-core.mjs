
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

export const BUILD_INFO_FILE = 'build-info.json'
export const BUILD_INFO_REL = `dist/${BUILD_INFO_FILE}`


export function gitFromEnv(env = process.env) {
  const raw = String(env.MEDIA_HUB_GIT_SHA || env.GIT_COMMIT || '').trim()
  if (!raw) return ''
  
  const m = raw.match(/^[0-9a-f]{7,40}/i)
  return m ? m[0].slice(0, 12).toLowerCase() : ''
}


export function gitFromRepo(root, { run } = {}) {
  const exec = run || ((args) => execFileSync('git', args, {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim())
  try {
    return String(exec(['rev-parse', '--short', 'HEAD']) || '').trim()
  } catch {
    return ''
  }
}


export function gitDirty(root, { run } = {}) {
  const exec = run || ((args) => execFileSync('git', args, {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }))
  try {
    return String(exec(['status', '--porcelain']) || '').trim().length > 0
  } catch {
    return false
  }
}


export function resolveGit({ env = process.env, root, run, dirty } = {}) {
  const base = gitFromEnv(env) || (root ? gitFromRepo(root, { run }) : '')
  if (!base) return ''
  const isDirty = dirty !== undefined ? !!dirty : (root ? gitDirty(root, { run }) : false)
  return isDirty ? `${base}-dirty` : base
}

export function pkgVersion(root) {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version || ''
  } catch {
    return ''
  }
}


export function collectBuildInfo(root, { env = process.env, run, now = new Date(), dirty } = {}) {
  return {
    version: pkgVersion(root),
    git: resolveGit({ env, root, run, dirty }),
    builtAt: (now instanceof Date ? now : new Date(now)).toISOString(),
  }
}

export function buildInfoPath(root) {
  return join(root, 'dist', BUILD_INFO_FILE)
}


export function writeBuildInfo(root, info) {
  const dir = join(root, 'dist')
  mkdirSync(dir, { recursive: true })
  const payload = {
    version: String(info?.version || ''),
    git: String(info?.git || ''),
    builtAt: String(info?.builtAt || new Date().toISOString()),
  }
  writeFileSync(buildInfoPath(root), `${JSON.stringify(payload, null, 2)}\n`)
  return payload
}


export function readBuildInfo(root) {
  try {
    const j = JSON.parse(readFileSync(buildInfoPath(root), 'utf8'))
    return {
      version: String(j.version || ''),
      git: String(j.git || ''),
      builtAt: String(j.builtAt || ''),
    }
  } catch {
    return { version: '', git: '', builtAt: '' }
  }
}


export function distBuiltAtMs(root) {
  const dist = join(root, 'dist')
  if (!existsSync(join(dist, 'index.html'))) return 0
  for (const name of [BUILD_INFO_FILE, '.build-time']) {
    try {
      return statSync(join(dist, name)).mtimeMs
    } catch {  }
  }
  try {
    return statSync(join(dist, 'index.html')).mtimeMs
  } catch {
    return 0
  }
}


export function markBuildInfo(root, opts = {}) {
  return writeBuildInfo(root, collectBuildInfo(root, opts))
}
