
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'

const run = promisify(execFile)


function runOpts({ signal = null, ...rest } = {}) {
  return signal ? { ...rest, signal } : rest
}


export const FACE_MIN_WIDTH = 0.1

export const MAX_FRAMES = 12
const FACE_SRC = 'tools/faces.swift'
const FACE_BIN = 'tools/faces'


export function judgeFaces(rows, minWidth = FACE_MIN_WIDTH) {
  const main = (rows || []).filter((r) => Number(r?.faces) > 0 && Number(r?.w) > 0)
  if (!main.length) return { hit: false, width: 0, file: '' }
  const worst = main.reduce((a, b) => (Number(b.w) > Number(a.w) ? b : a))
  return { hit: Number(worst.w) >= minWidth, width: Number(worst.w), file: worst.file || '' }
}

function runFaces(bin, files, timeoutMs) {
  return run(bin, files, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 })    .then(({ stdout }) => stdout.trim().split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l) } catch { return null }
    }).filter(Boolean))
}


export async function faceBin({ root = process.cwd(), signal = null } = {}) {
  const inPackage = join(root, 'bin', `darwin-${process.arch}`, 'faces')
  if (existsSync(inPackage)) return inPackage
  const local = join(root, FACE_BIN)
  if (existsSync(local)) return local
  const out = await run('swiftc', [join(root, FACE_SRC), '-o', local], runOpts({ signal }))
    .then(() => local)
    .catch(() => '')
  return out
}


export async function detectFaces(files, { root = process.cwd(), bin = '', signal = null, timeoutMs = 60_000 } = {}) {
  const list = (files || []).filter((f) => f && existsSync(f))
  if (!list.length) return []
  const exe = bin || (await faceBin({ root, signal }))
  if (!exe) return []
  try {
    return await runFaces(exe, list, timeoutMs)
  } catch {
    
    const out = []
    for (const f of list) {
      try { out.push(...(await runFaces(exe, [f], timeoutMs))) } catch {}
    }
    return out
  }
}


async function probeDuration(video, ffmpegBin, { signal = null } = {}) {
  const probe = ffmpegBin.replace(/ffmpeg$/, 'ffprobe')
  try {
    const { stdout } = await run(existsSync(probe) ? probe : 'ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video,
    ], runOpts({ timeout: 30_000, signal }))
    const sec = parseFloat(stdout.trim())
    return Number.isFinite(sec) && sec > 0 ? sec : 0
  } catch {
    return 0
  }
}


export async function frameSamples(video, dir, { root = process.cwd(), signal = null, ffmpeg = '' } = {}) {
  if (!video || !existsSync(video)) return []
  const bin = ffmpeg || join(root, 'bin', `darwin-${process.arch}`, 'ffmpeg')
  const exe = existsSync(bin) ? bin : 'ffmpeg'
  
  const sec = await probeDuration(video, exe, { signal })
  if (sec > MAX_FRAMES * 3) {
    
    for (let i = 0; i < MAX_FRAMES; i++) {
      const name = join(dir, `face-${String(i + 1).padStart(2, '0')}.jpg`)
      try {
        await run(exe, ['-v', 'error', '-y', '-ss', ((sec * (i + 0.5)) / MAX_FRAMES).toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=640:-1', name], runOpts({ timeout: 60_000, signal }))
      } catch {
        
      }
    }
  } else {
    try {
      await run(exe, ['-v', 'error', '-y', '-i', video, '-vf', 'fps=1/3,scale=640:-1', '-frames:v', String(MAX_FRAMES), join(dir, 'face-%02d.jpg')], runOpts({ timeout: 120_000, signal }))
    } catch {
      return []
    }
  }
  try {
    return readdirSync(dir).filter((f) => f.startsWith('face-') && f.endsWith('.jpg')).sort().map((f) => join(dir, f))
  } catch {
    return []
  }
}


export async function faceCloseup(images, opts = {}) {
  const rows = await detectFaces(images, opts)
  const j = judgeFaces(rows, opts.minWidth ?? FACE_MIN_WIDTH)
  return { ...j, checked: rows.length }
}


export function frameDir(id) {
  return join(tmpdir(), 'media-hub-faces', String(id || Date.now()))
}
