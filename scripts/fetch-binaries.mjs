#!/usr/bin/env node

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { MEDIA_HUB_ROOT, vendorBinDir } from './collect-note-core.mjs'
import { stopRequested } from './sync-step.mjs'
import { STOPPED_TEXT } from './run-jobs.mjs'

const run = promisify(execFile)


const stopAc = new AbortController()
const stopWatch = setInterval(() => { if (stopRequested()) stopAc.abort() }, 1000)
stopWatch.unref()

export const ARCHES = ['darwin-arm64', 'darwin-x64']
export const REQUIRED_TOOLS = ['ffmpeg', 'ffprobe']

export const HOST_ARCH = `darwin-${process.arch}`
const BIN = join(MEDIA_HUB_ROOT, 'bin')
const MANIFEST = join(BIN, 'manifest.json')


const CANDIDATES = {
  'darwin-arm64': {
    ffmpeg: [
      { label: 'ffmpeg-static b6.1.1', url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffmpeg-darwin-arm64',
        sha256: 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584' },
      { label: 'osxexperts ffmpeg9 GPL', url: 'https://www.osxexperts.net/ffmpeg9arm.zip' },
    ],
    ffprobe: [
      { label: 'ffmpeg-static b6.1.1', url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffprobe-darwin-arm64',
        sha256: 'bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64' },
      { label: 'osxexperts ffprobe9 GPL', url: 'https://www.osxexperts.net/ffprobe9arm.zip' },
    ],
  },
  'darwin-x64': {
    ffmpeg: [
      { label: 'ffmpeg-static b6.1.1', url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffmpeg-darwin-x64',
        sha256: 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894' },
      { label: 'osxexperts ffmpeg8 intel GPL', url: 'https://www.osxexperts.net/ffmpeg80intel.zip' },
    ],
    ffprobe: [
      { label: 'ffmpeg-static b6.1.1', url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffprobe-darwin-x64',
        sha256: 'fa3add0ce901f7241abe0dfc0155d958fc834aca3f8ce61f87cc712ae669c1e0' },
      { label: 'osxexperts ffprobe8 intel GPL', url: 'https://www.osxexperts.net/ffprobe80intel.zip' },
    ],
  },
}

export function candidateFor(arch, tool) {
  const list = CANDIDATES[arch]?.[tool]
  if (!list?.length) throw new Error(`候选表缺 ${arch}/${tool}：去 CANDIDATES 补，别让它空着`)
  return list
}


export function pickArchiveEntry(entries, toolName) {
  const clean = entries.filter((e) => e && !e.startsWith('__MACOSX') && !e.endsWith('/'))
  const exact = clean.find((e) => e === toolName)
  if (exact) return exact
  return clean.find((e) => e.split('/').pop() === toolName) ?? null
}

export async function sha256Of(file) {
  const { stdout } = await run('/usr/bin/shasum', ['-a', '256', file])
  return stdout.trim().split(/\s+/)[0]
}

export function isCurrent(manifest, arch, tool, sha) {
  return manifest?.[arch]?.[tool]?.sha256 === sha
}

async function curlTo(url, dest) {
  
  await run('/usr/bin/curl', ['-fsSL', '--retry', '2', '--connect-timeout', '20', '--max-time', '900', '-o', dest, url], { maxBuffer: 8 * 1024 * 1024, signal: stopAc.signal })
}


async function unpack(src, tool) {
  if (!src.endsWith('.zip')) return src
  const dir = mkdtempSync(join(tmpdir(), 'mh-unpack-'))
  const { stdout } = await run('/usr/bin/unzip', ['-Z1', src])
  const entry = pickArchiveEntry(stdout.split(/\r?\n/), tool)
  if (!entry) throw new Error(`${src} 里找不到 ${tool}`)
  await run('/usr/bin/unzip', ['-o', '-q', src, entry, '-d', dir])
  return join(dir, entry)
}


async function install(dest, fromFile) {
  mkdirSync(join(dest, '..'), { recursive: true })
  const tmp = `${dest}.tmp-${Date.now()}`
  renameSync(fromFile, tmp)
  chmodSync(tmp, 0o755)
  await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', tmp]).catch(() => {})
  await run('/usr/bin/codesign', ['--force', '--sign', '-', tmp]).catch(() => {})
  renameSync(tmp, dest)
}


export async function gate(tool, path) {
  if (tool === 'ffprobe') {
    const { stdout } = await run(path, ['-v', 'error', '-version'])
    return stdout.split(/\r?\n/)[0]
  }
  const { stdout } = await run(path, ['-hide_banner', '-encoders'])
  if (!/libx264/.test(stdout)) throw new Error('这个构建不含 libx264，渲出的片子不能用')
  const v = await run(path, ['-hide_banner', '-version'])
  return v.stdout.split(/\r?\n/)[0]
}


export async function checkTool(arch, tool) {
  const path = join(BIN, arch, tool)
  if (!existsSync(path)) return { tool, ready: false, reason: 'missing' }
  try {
    return { tool, ready: true, version: await gate(tool, path) }
  } catch (e) {
    return { tool, ready: false, reason: 'invalid', detail: String(e.message || e) }
  }
}

async function fetchTool(arch, tool, manifest, { force = false, log = console.log } = {}) {
  const dir = join(BIN, arch)
  const dest = join(dir, tool)
  if (!force && existsSync(dest)) {
    const sha = await sha256Of(dest)
    if (isCurrent(manifest, arch, tool, sha)) { log(`✓ ${arch}/${tool} 已就绪（${sha.slice(0, 8)}）`); return manifest[arch][tool] }
  }
  const problems = []
  for (const c of candidateFor(arch, tool)) {
    
    if (stopRequested()) throw new Error(STOPPED_TEXT)
    log(`… ${arch}/${tool} ← ${c.label}`)
    try {
      
      const raw = join(tmpdir(), `mh-${arch}-${tool}-${Date.now()}` + (c.url.endsWith('.zip') ? '.zip' : ''))
      await curlTo(c.url, raw)
      if (c.sha256) {
        const sha = await sha256Of(raw)
        if (sha !== c.sha256) throw new Error(`哈希不匹配：${sha} ≠ ${c.sha256}`)
      }
      const file = await unpack(raw, tool)
      await install(dest, file)
      const sha = await sha256Of(dest)
      const version = await gate(tool, dest)
      const rec = { url: c.url, label: c.label, sha256: sha, version, takenAt: new Date().toISOString() }
      ;(manifest[arch] ||= {})[tool] = rec
      writeFileSync(`${MANIFEST}.tmp`, JSON.stringify(manifest, null, 2))
      renameSync(`${MANIFEST}.tmp`, MANIFEST)
      log(`✓ ${arch}/${tool} ← ${c.label}（${version}）`)
      return rec
    } catch (e) {
      problems.push(`${c.label}: ${String(e.message || e).split(/\r?\n/).pop()}`)
      log(`… ${arch}/${tool} 试 ${c.label} 失败`)
    }
  }
  throw new Error(`${arch}/${tool} 全部候选失败：\n  ${problems.join('\n  ')}`)
}

function parseArgs(argv) {
  const get = (k) => { const a = argv.find((s) => s.startsWith(`--${k}=`)); return a && a.slice(k.length + 3) }
  return {
    
    arches: (get('arch') || HOST_ARCH).split(',').map((a) => (a.startsWith('darwin-') ? a : `darwin-${a}`)),
    tools: (get('only') || REQUIRED_TOOLS.join(',')).split(','),
    force: argv.includes('--force'),
  }
}

export async function main(argv = process.argv.slice(2)) {
  const { arches, tools, force } = parseArgs(argv)
  const log = console.log
  const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {}
  if (!existsSync(join(BIN, HOST_ARCH, 'ffmpeg'))) {
    log(`提示：本机（${HOST_ARCH}）的料还没取全，动效渲染会退回系统的 ffmpeg。`)
  }
  for (const arch of arches) for (const tool of tools) await fetchTool(arch, tool, manifest, { force, log })
  return manifest
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^\.?\//, ''))) {
  main().catch((e) => {
    const msg = String(e.message || e)
    console.error(msg)
    
    process.exit(msg === STOPPED_TEXT ? 3 : 1)
  })
}
