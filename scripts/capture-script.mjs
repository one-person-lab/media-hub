
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, existsSync } from 'node:fs'
import { join, basename, relative } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { MEDIA_HUB_ROOT, toolBin, vendorBinDir, hasAudioStream } from './collect-note-core.mjs'
import { progress } from './sync-step.mjs'
import { STOPPED_TEXT, isUserStop } from './run-jobs.mjs'

const run = promisify(execFile)
const OCR_SRC = 'tools/ocr.swift'
const OCR_BIN = 'tools/ocr'

export const WHISPER_MODEL = process.env.WHISPER_MODEL || join(homedir(), '.cache/media-hub/whisper/ggml-small.bin')

const ZH_PROMPT = '以下是口播原文，请用简体中文逐字记录：'


async function ocrBin(root, signal) {
  const inPackage = join(vendorBinDir({ root }), 'ocr')
  if (existsSync(inPackage)) return inPackage
  const bin = join(root, OCR_BIN)
  if (existsSync(bin)) return bin
  const out = await run('swiftc', [join(root, OCR_SRC), '-o', bin], { signal }).then(() => bin).catch((e) => { if (isUserStop(e)) throw e; return '' })
  if (!out) throw new Error('这台电脑认不了图上的字：缺 OCR 工具')
  return out
}


async function ocrImages(files, root, strict = true, signal) {
  if (!files.length) return []
  const bin = await ocrBin(root, signal)
  const { stdout, stderr } = await run(bin, files, { maxBuffer: 64 * 1024 * 1024, signal })
  const got = new Map()
  let cur = null
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith('@@@')) {
      cur = line.slice(3).trim()
      got.set(cur, [])
    } else if (cur) {
      got.get(cur).push(line)
    }
  }
  const texts = files.map((f) => (got.get(f) || []).join('\n').trim())
  
  if (strict && !texts.some(Boolean)) throw new Error(`图中文字均未识别：${(stderr || '图里确实没有文字').split(/\r?\n/)[0]}`)
  return texts
}


const imgDirOf = (dirName, root) => join(root, 'public', dirName.includes('/') ? dirName : `inspiration/${dirName}`)


function unwrap(text) {
  const out = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const prev = out[out.length - 1]
    const breaks = /[。！？…；：）】》”’』.!?)\]}]$/.test(prev ?? '')
    const startsItem = /^[\d①②③④⑤⑥⑦⑧⑨⑩•·◦#*\->＞]/.test(line)
    if (prev && !breaks && !startsItem) {
      out[out.length - 1] = /[\u4e00-\u9fa5（]/.test(line[0]) ? prev + line : `${prev} ${line}`
    } else {
      out.push(line)
    }
  }
  return out.join('\n')
}


async function scriptFromPages(imgDir, root = MEDIA_HUB_ROOT, signal) {
  const dir = imgDirOf(imgDir, root)
  const files = readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort().map((f) => join(dir, f))
  if (!files.length) throw new Error(`原图目录是空的：${dir}`)
  const texts = await ocrImages(files, root, true, signal)
  const pages = texts.map((text, i) => ({ n: i + 1, text: unwrap(text) || '（无文字）' }))
  const chars = pages.reduce((n, p) => n + (p.text === '（无文字）' ? 0 : p.text.length), 0)
  
  if (chars < 40) throw new Error(`${pages.length} 页图只认到 ${chars} 字，不像完整的图文（多半只存回了封面），回详情页重采每一页的原图`)
  return {
    kind: 'image',
    note: `图文 · 每一页图上的文字，共 ${pages.length} 页。`,
    body: pages.map((p) => `### 第 ${p.n} 页\n${p.text}`).join('\n\n'),
  }
}


const CJK = /[\u3400-\u9fff]/
function cjkSpan(text) {
  const chars = [...text]
  let first = -1
  let last = -1
  chars.forEach((c, i) => {
    if (!CJK.test(c)) return
    if (first < 0) first = i
    last = i
  })
  return first < 0 ? '' : chars.slice(first, last + 1).join('').trim()
}


async function scriptFromVideo(mp4, root = MEDIA_HUB_ROOT, signal) {
  const { stdout } = await run(toolBin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4], { signal })
  const dur = Number(stdout.trim()) || 0
  if (!dur) throw new Error('无法读取视频时长，无法抽帧')
  
  const step = dur > 300 ? 2.4 : 1.2
  const work = join(tmpdir(), `media-hub-script-${Date.now()}`)
  mkdirSync(work, { recursive: true })
  try {
    
    await run(toolBin('ffmpeg'), ['-v', 'error', '-i', mp4, '-vf', `fps=${1 / step},crop=iw:ih*0.5:0:ih*0.5,scale=760:-1`, join(work, 'f-%04d.jpg')], { signal })
    const frames = readdirSync(work).filter((f) => f.endsWith('.jpg')).sort().map((f) => join(work, f))
    if (!frames.length) throw new Error('ffmpeg 没抽出帧')
    
    const texts = await ocrImages(frames, root, false, signal)
    
    const blocks = texts.map((raw, i) => ({
      stamp: `${(i * step).toFixed(0)}s`,
      list: raw.split(/\r?\n/).map((l) => l.replace(/(\s*@[^\s@]+)+\s*$/, '').trim()).filter(Boolean),
    }))
    
    const cjkLen = blocks.reduce((n, f) => n + f.list.reduce((m, l) => m + cjkSpan(l).length, 0), 0)
    const rawLen = blocks.reduce((n, f) => n + f.list.join('').length, 0)
    const dropLatin = cjkLen >= 40 && cjkLen < rawLen
    const lines = []
    for (const frame of blocks) {
      const t = (dropLatin ? frame.list.map(cjkSpan).filter(Boolean) : frame.list).join(' ').replace(/\s+/g, ' ').trim()
      if (!t) continue
      const prev = lines[lines.length - 1]
      
      if (prev && (prev.text === t || prev.text.includes(t) || t.includes(prev.text))) {
        if (t.length > prev.text.length) lines[lines.length - 1] = { stamp: prev.stamp, text: t }
        continue
      }
      lines.push({ stamp: frame.stamp, text: t })
    }
    if (lines.length >= 5) {
      return {
        kind: 'video',
        note: `全程口播逐字稿（原视频 ${Math.round(dur)} 秒，每 ${step} 秒取一帧认字幕），〔Ns〕是该句出现的秒数。`,
        body: lines.map((l) => `[${l.stamp}] ${l.text}`).join('\n'),
      }
    }
    
    if (!(await hasAudioStream(mp4))) {
      throw new Error('这条视频画面没有字幕，原视频里也没有声音（采集时只拿到了画面）')
    }
    const asr = await transcribe(mp4, dur, signal)
    if (!asr) throw new Error('这条视频既无硬字幕，也没有可转写的语音')
    return {
      kind: 'video',
      note: `全程口播逐字稿（原视频 ${Math.round(dur)} 秒，画面没有字幕，由语音转写；同音字可能有误，用之前对音频核一遍）。`,
      body: asr,
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}


async function transcribe(mp4, dur, signal) {
  const cli = toolBin('whisper-cli')
  if (!existsSync(cli) || !existsSync(WHISPER_MODEL)) return ''
  const work = join(tmpdir(), `media-hub-asr-${Date.now()}`)
  mkdirSync(work, { recursive: true })
  try {
    const wav = join(work, 'a.wav')
    await run(toolBin('ffmpeg'), ['-v', 'error', '-y', '-i', mp4, '-vn', '-ac', '1', '-ar', '16000', wav], { signal })
    
    await run(cli, ['-m', WHISPER_MODEL, '-f', wav, '-l', 'auto', '--prompt', ZH_PROMPT, '-otxt', '-of', join(work, 'a')], {
      timeout: Math.max(600_000, dur * 60_000),
      maxBuffer: 32 * 1024 * 1024,
      signal,
    })
    return readFileSync(join(work, 'a.txt'), 'utf8').replace(/\s*\n\s*/g, '\n').trim()
  } catch (e) {
    
    if (isUserStop(e)) throw e
    return ''
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}


async function downloadVideo(src, referer, signal) {
  const file = join(tmpdir(), `media-hub-script-${Date.now()}.mp4`)
  const res = await fetch(src, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: referer || '' }, redirect: 'follow', signal })
  if (!res.ok) throw new Error(`下载视频源失败：HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 100_000) throw new Error(`下载的视频源太小（${buf.length} 字节），不像成片`)
  writeFileSync(file, buf)
  return file
}

const fm = (md, k) => (md.match(new RegExp('^' + k + ':\\s*(.*)$', 'm')) || [])[1]?.trim() || ''


export function withScriptSection(md, script) {
  const section = `## 脚本（拆解与创作的唯一材料）\n\n> ${script.note}\n\n${script.body}\n`
  const re = /\n## 脚本[^\n]*\n[\s\S]*?(?=\n## |\n---\s*$|$)/
  if (re.test(md)) return md.replace(re, '\n' + section)
  return md.replace(/\s*$/, '') + '\n\n---\n\n' + section
}


function localVideo(md, root) {
  const p = fm(md, 'videoFile')
  if (!p) return ''
  const abs = p.startsWith('/') ? p : join(root, 'public', p)
  return existsSync(abs) ? abs : ''
}


export async function captureScript(rel, opts = {}) {
  const root = opts.root || MEDIA_HUB_ROOT
  const file = join(root, rel)
  let md = readFileSync(file, 'utf8')
  const src = fm(md, 'videoSrc')
  
  
  const isVideo =
    !!src || !!opts.videoFile || !!fm(md, 'videoFile') ||
    fm(md, 'format') === 'video' || fm(md, 'type') === 'video' || /\/video\/\d/.test(fm(md, 'url'))
  const imgDir = fm(md, 'sourceImages')

  let script
  try {
    if (isVideo) {
      const local = opts.videoFile || localVideo(md, root)
      if (!local && !src) return { ok: false, error: '这条没有原视频：采集时未下载成功，也没有可播放的视频地址' }
      let tmp = local
      try {
        if (!tmp) tmp = await downloadVideo(src, fm(md, 'url'), opts.signal)
        script = await scriptFromVideo(tmp, root, opts.signal)
      } finally {
        if (tmp && tmp !== local) rmSync(tmp, { force: true })
      }
    } else {
      if (!imgDir) return { ok: false, error: '这条图文未保存每页原图，无法识别图中文字' }
      if (!existsSync(imgDirOf(imgDir, root))) return { ok: false, error: `原图目录不存在：public/${imgDir.includes('/') ? imgDir : `inspiration/${imgDir}`}` }
      script = await scriptFromPages(imgDir, root, opts.signal)
    }
  } catch (e) {
    if (isUserStop(e)) return { ok: false, aborted: true, error: STOPPED_TEXT }
    throw e
  }

  writeFileSync(file, withScriptSection(md, script))
  return { ok: true, kind: script.kind, chars: script.body.length, file: rel, name: basename(rel) }
}


const running = new Map()
export function captureScriptOnce(rel, opts) {
  if (!running.has(rel)) {
    const p = captureScript(rel, opts).finally(() => running.delete(rel))
    running.set(rel, p)
  }
  return running.get(rel)
}

function walkMd(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...walkMd(p))
    else if (e.name.endsWith('.md') && e.name !== 'README.md') out.push(p)
  }
  return out
}


const PENDING_DIRS = ['content/Inbox/爆款采集', 'content/Inbox/采集笔记/收藏']

async function pendingScripts(root, limit) {
  const mdOf = (p) => readFileSync(p, 'utf8')
  const hasMaterial = (md) => /^(sourceImages|videoFile|videoSrc):\s*\S/m.test(md)
  
  const hasScript = (md) => {
    const m = md.match(/\n## 脚本[^\n]*\n([\s\S]*?)(?=\n## |\n---\s*$|$)/)
    return !!m && m[1].split('\n').filter((l) => l.trim() && !l.startsWith('>')).join('').trim().length > 0
  }
  const pending = PENDING_DIRS.flatMap((d) => walkMd(join(root, d)))
    .filter((p) => !p.includes('归档') && hasMaterial(mdOf(p)) && !hasScript(mdOf(p)))
    .map((p) => relative(root, p).replaceAll('\\', '/'))
  if (!pending.length) return console.log('[script] 笔记原文已齐，无需再生成')
  if (limit && pending.length > limit) console.log(`[script] 待生成原文 ${pending.length} 张，本轮只处理前 ${limit} 张（视频转写慢，剩下的下一轮）`)
  let ok = 0
  const todo = limit ? pending.slice(0, limit) : pending
  for (const [i, rel] of todo.entries()) {
    
    progress('', '语音转写', i + 1, todo.length, basename(rel))
    
    const r = await captureScriptOnce(rel, { root }).catch((e) => ({ ok: false, error: String(e?.message || e) }))
    console.log(`[script] ${r.ok ? '✓' : '✗'} ${basename(rel)}：${r.ok ? `${r.kind} ${r.chars} 字` : r.error}`)
    if (r.ok) ok++
  }
  console.log(`[script] 自动生成原文完成 ${ok}/${pending.length} 张`)
}

if (process.argv[1]?.endsWith('capture-script.mjs')) {
  const args = process.argv.slice(2)
  if (args.includes('--pending')) {
    const limit = Number((args.find((a) => a.startsWith('--limit=')) || '').slice(8)) || 0
    await pendingScripts(MEDIA_HUB_ROOT, limit)
    process.exit(0)
  }
  const rel = args.find((a) => !a.startsWith('--'))
  const vi = args.indexOf('--video')
  const videoFile = vi < 0 ? '' : args[vi + 1]
  if (!rel) {
    console.error('用法: node scripts/capture-script.mjs <content/.../x.md> [--video <本地mp4>] | --pending [--limit=N]')
    process.exit(1)
  }
  try {
    console.log(JSON.stringify(await captureScript(rel, { videoFile }), null, 2))
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: String(e?.message || e) }))
    process.exit(1)
  }
}
