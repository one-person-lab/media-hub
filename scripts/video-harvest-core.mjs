
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderTemplatePreview } from './video-preview.mjs'
import { guessGenre } from './video-genres.mjs'

const ROOT = join(import.meta.dirname, '..')
export const VIDEO_TPLS_REL = 'config/video-templates.json'

const readJson = (root, rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'))
export { readJson }


function writeJson(root, rel, obj) {
  const tmp = join(root, `${rel}.${process.pid}.tmp`)
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n')
  renameSync(tmp, join(root, rel))
}
export { writeJson }


export function parseBeats(script) {
  const out = []
  const seen = new Set()
  for (const line of String(script || '').split('\n')) {
    const m = line.match(/^\s*\[(\d+(?:\.\d+)?)s\]\s*(.*)$/)
    if (!m) continue
    const text = m[2].trim()
    if (!text) continue
    
    if (seen.has(text)) continue
    seen.add(text)
    out.push({ at: Number(m[1]), text })
  }
  return out.sort((a, b) => a.at - b.at)
}


export const MIN_DUR = 15
export const MAX_DUR = 300

export const MAX_CPS = 8


export function scriptDurationSec(script) {
  const beats = parseBeats(script)
  return beats.length ? Math.round(beats[beats.length - 1].at) : 0
}


export function structureFromScript(script) {
  const beats = parseBeats(script)
  if (beats.length < 3) return null
  const durationSec = scriptDurationSec(script)
  const chars = beats.reduce((n, b) => n + [...b.text.replace(/\s/g, '')].length, 0)
  const hook = beats.filter((b) => b.at <= 8)
  const hookChars = hook.reduce((n, b) => n + [...b.text.replace(/\s/g, '')].length, 0)
  let maxGap = 0
  for (let i = 1; i < beats.length; i++) maxGap = Math.max(maxGap, beats[i].at - beats[i - 1].at)
  const charsPerSec = durationSec > 0 ? Math.round((chars / durationSec) * 10) / 10 : 0
  if (durationSec < MIN_DUR) return null
  if (durationSec > MAX_DUR) return null
  if (charsPerSec > MAX_CPS) return null
  return {
    durationSec,
    beats: beats.length,
    chars,
    charsPerSec,
    beatSec: beats.length > 1 ? Math.round(((durationSec - beats[0].at) / (beats.length - 1)) * 10) / 10 : durationSec,
    maxGap: Math.round(maxGap),
    hookSec: hook.length ? Math.round(hook[hook.length - 1].at) : 0,
    hookChars,
    hookLines: hook.length,
    hookText: hook.map((b) => b.text).join(' '),
  }
}

const heatNum = (v) => Number(v && typeof v === 'object' ? v.heat : v) || 0


export const PLATFORMS = {
  douyin: '抖音',
  xiaohongshu: '小红书',
  juliang: '巨量创意',
}
export const platformCn = (p) => PLATFORMS[p] || (p || '未知平台')


export function videoCandidate(item) {
  const st = structureFromScript(item.script)
  if (!st) return null
  const id = String(item.id || '')
  const label = `${st.durationSec} 秒口播 · ${st.charsPerSec} 字/秒 · 每拍 ${st.beatSec} 秒`
  const genre = item.genre || guessGenre(item.title || '', st.hookText || '')
  return {
    key: `viral-${item.platform || 'dy'}-${id.slice(0, 8)}`,
    label,
    genre,
    status: 'candidate',
    composition: '',
    project: '',
    fps: 0,
    size: '',
    durationSec: st.durationSec,
    order: 900 + Number(item.heat || 0),
    source: {
      platform: item.platform || '',
      platformCn: platformCn(item.platform),
      noteId: id,
      title: item.title || '',
      url: item.url || '',
      likes: item.likes || '',
      collects: item.collects || '',
      comments: item.comments || '',
      heat: heatNum(item),
    },
    structure: st,
    pick:
      `逐字稿量出来的：${st.durationSec} 秒 ${st.chars} 字（${st.charsPerSec} 字/秒），` +
      `${st.beats} 拍、平均一拍 ${st.beatSec} 秒，最长一次停顿 ${st.maxGap} 秒；` +
      `前 ${st.hookSec} 秒把钩子说完（${st.hookChars} 字）。抄的是这个节奏，不是它的稿子。`,
  }
}


export function structureRejectReason(script) {
  const beats = parseBeats(script)
  if (beats.length < 3) return '这条逐字稿没带时间点，量不出节奏'
  const durationSec = Math.round(beats[beats.length - 1].at)
  if (durationSec < MIN_DUR) return `这条只有 ${durationSec} 秒，太短立不住钩子`
  if (durationSec > MAX_DUR) return `这条 ${Math.round(durationSec / 60)} 分钟，不是照着拍得动的短片结构`
  const chars = beats.reduce((n, b) => n + [...b.text.replace(/\s/g, '')].length, 0)
  const cps = durationSec > 0 ? chars / durationSec : 0
  if (cps > MAX_CPS) return `逐字稿里混了画面字（算出来 ${Math.round(cps * 10) / 10} 字/秒），语速不可信`
  return ''
}


export function saveVideoCandidates(items, opt = {}) {
  const root = opt.root || ROOT
  const j = readJson(root, VIDEO_TPLS_REL)
  if (!Array.isArray(j.templates)) throw new Error(`${VIDEO_TPLS_REL} 里没有 templates 数组`)
  const saved = []
  const skipped = []
  for (const it of Array.isArray(items) ? items : []) {
    const id = String(it?.id || '')
    if (!id) {
      skipped.push({ id: '', why: '未提供笔记号' })
      continue
    }
    if (j.templates.some((t) => t.source?.noteId === id)) {
      skipped.push({ id, why: '库里已经收过这条' })
      continue
    }
    const entry = videoCandidate(it)
    if (!entry) {
      skipped.push({ id, why: structureRejectReason(it.script) || '这条量不出能抄的结构' })
      continue
    }
    if (j.templates.some((t) => t.key === entry.key)) {
      skipped.push({ id, why: `已经有同一条笔记的模板（${entry.key}）` })
      continue
    }
    
    Object.assign(entry, renderTemplatePreview(root, entry))
    j.templates.push(entry)
    saved.push({ key: entry.key, label: entry.label })
  }
  if (saved.length) writeJson(root, VIDEO_TPLS_REL, j)
  return { saved, skipped }
}


export function promoteVideoCandidate(input, opt = {}) {
  const root = opt.root || ROOT
  const j = readJson(root, VIDEO_TPLS_REL)
  const t = j.templates.find((x) => x.key === String(input.template || ''))
  if (!t) throw new Error(`视频模板目录里没有「${input.template}」`)
  if (t.status !== 'candidate') throw new Error(`「${t.label}」不在候选里，不用加进模板库`)
  t.status = 'active'
  t.order = Math.max(...j.templates.map((x) => Number(x.order) || 0)) + 1
  writeJson(root, VIDEO_TPLS_REL, j)
  return { templateKey: t.key, label: t.label }
}


export function dropVideoTemplate(input, opt = {}) {
  const root = opt.root || ROOT
  const j = readJson(root, VIDEO_TPLS_REL)
  const at = j.templates.findIndex((x) => x.key === String(input.template || ''))
  if (at < 0) throw new Error(`视频模板目录里没有「${input.template}」`)
  const [gone] = j.templates.splice(at, 1)
  if (j.default === gone.key) j.default = j.templates[0]?.key || ''
  writeJson(root, VIDEO_TPLS_REL, j)
  return { templateKey: gone.key, label: gone.label }
}
