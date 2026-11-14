#!/usr/bin/env node
/**
 * 片工程：一条作品一支片子，全部落在这仓里，界面写数据、这里生成画面并调 openfilm 出片。
 * 用法：node scripts/film-project.mjs <命令> --slug <片名> [参数]
 *   state    读工程状态（稿子、时间轴、小样、成片）——界面每次进来先跑这个
 *   init     建工程目录与默认稿子
 *   script   写稿子（每句的画面挂哪条素材一并写）
 *   voice    逐句合成讲解，量真实时长排时间轴，出 voice.mp3 / voice.vtt / cues.json
 *   build    由稿子与时间轴生成 pages/*.html 与 film.html
 *   stills   每句抽一帧小样（openfilm look）
 *   render   渲全片到 public/videos/<slug>.mp4（openfilm render，进度按行打到 stdout）
 *   make     配音→排画面→小样→成片连着跑完，出片后把「视频素材：」行写回主稿
 *   clips    列录屏素材池
 *   studio   把这一支片子交给 OpenFilm Studio，回它那条带 key 的地址（界面照着开新窗口）
 * 每个命令都往 stdout 尾巴吐一行结果 JSON，认不出来就当跑砸。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { GEN_FILM, keepStudioEdits } from './film-studio-edits.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FILMS = path.join(ROOT, 'videos', 'films')
const POOL = path.join(FILMS, '_clips')
const STILLS_OUT = 'public/videos/films' // 小样 png 落这里，界面直接 <img>
const LEAD = 0.35
const GAP = 0.3
/** 片子一律 16:9：手机壳是平台预览的事，画面本身不为了塞进竖屏壳子把自己转竖。 */
const CW = 1920, CH = 1080, CM = 140
const VOICE = process.env.FILM_TTS_VOICE || 'zh-CN-YunjianNeural'
const RATE = process.env.FILM_TTS_RATE || '+15%'

const arg = (name, dflt = '') => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt
}
const flag = (name) => process.argv.includes(`--${name}`)
/** 片名直接拿作品卡的文件名（中文留着）：这一层没有 npm 包名的限制，
 *  只挡路径分隔与点开头的怪名字，界面与脚本两头同一把尺子。 */
const SLUG_RE = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u
const slugOf = () => {
  const s = arg('slug')
  if (!SLUG_RE.test(s)) throw new Error(`片名只能用文字、数字、下划线与连字符：${s || '(空)'}`)
  return s
}
const dir = (slug) => path.join(FILMS, slug)
const read = (slug, name, dflt) => {
  const p = path.join(dir(slug), name)
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : dflt
}
const write = (slug, name, data) => {
  const p = path.join(dir(slug), name)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = `${p}.tmp-${process.pid}`
  const text = typeof data === 'string' ? data : `${JSON.stringify(data, null, 1)}\n`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, p)
  return Buffer.byteLength(text)
}
const dur = (file) => Number(
  execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim(),
)
/** 录屏素材是横是竖要量出来才知道：竖屏片子里横屏录屏只能居中开一扇窗，硬铺满会把界面裁掉一半 */
const sizeOf = (file) => {
  const parts = execFileSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file],
    { encoding: 'utf8' },
  ).trim().split(',').filter(Boolean)
  const w = Number(parts[0]), h = Number(parts[1])
  return w > 0 && h > 0 ? { w, h } : { w: CW, h: CH }
}
const safeDur = (file) => { try { return +dur(file).toFixed(2) } catch { return 0 } }
const sha = (s) => execFileSync('shasum', ['-a', '256'], { input: s, encoding: 'utf8' }).slice(0, 12)
const openfilmBin = () => {
  const local = path.join(ROOT, 'node_modules', '.bin', 'openfilm')
  return fs.existsSync(local) ? local : null
}
const done = (obj) => {
  process.stdout.write(`${JSON.stringify(obj)}\n`)
}

/** 进度走 stderr 上的 NDJSON，\u0000 打头是给服务端认的记号：界面据此报「配音到第几句」「渲到第几帧」。
 *  不写 stdout 是为了不脏最后那行结果 JSON。 */
const emit = (kind, now, total) => process.stderr.write(`\u0000${JSON.stringify({ progress: { kind, now, total } })}\n`)

/** 品牌与署名：工程各自一份，缺省从仓里的产品档案读，界面上可改 */
const brandOf = (slug) => {
  const p = read(slug, 'project.json', null)
  if (p?.brand) return p.brand
  return {
    word: 'Loop 创作者增长平台',
    kicker: '一个人 · 多个平台 · 一条流水线',
    say: '一条好内容进来，多个平台各自的稿子出去。',
    sig: 'MEDIA HUB',
    tag: '一个人也有一条跑得动的生产线',
    cta: '评论区扣一句：发多少',
    ctaSub: '说你几个平台、想先做哪块，挑几个给试用。',
  }
}

/** 每句一条记录：文字、画面挂什么、素材是哪段。这是界面唯一改的东西。 */
const scriptOf = (slug) => read(slug, 'script.json', [])
function padScript(slug, rows) {
  const clean = rows.map((r, i) => ({
    no: i + 1,
    text: String(r.text ?? '').trim(),
    kind: ['brand', 'card', 'clip', 'pip', 'cta', 'sign'].includes(r.kind) ? r.kind : 'card',
    clip: String(r.clip ?? ''),
    inSec: Number(r.inSec ?? 0) || 0,
    note: String(r.note ?? ''),
  })).filter((r) => r.text)
  write(slug, 'script.json', clean)
  return clean
}

// ---------------- 素材池 ----------------

/** 成片挂回作品主稿：认「视频素材：<path>.mp4」这一行（与「卡片数据：」同款写法，工作台与发布脚本读同一处）。
 *  已有就改成新路径，没有就补在稿尾——路径必须同行、全角冒号，否则 build-data 读不到。 */
function syncTopicLine(slug, mp4Rel) {
  const topic = read(slug, 'project.json', {})?.topic
  if (!topic) return null
  const abs = path.join(ROOT, topic)
  if (!fs.existsSync(abs)) return { topic, error: '主稿读不到' }
  const md = fs.readFileSync(abs, 'utf8')
  const line = `视频素材：${mp4Rel}`
  const next = /视频素材：[^\n]*/.test(md)
    ? md.replace(/视频素材：[^\n]*/, line)
    : `${md.replace(/\s*$/, '')}\n\n${line}\n`
  fs.writeFileSync(abs, next)
  return { topic, changed: next !== md }
}

/** 录屏素材池只认专池：教程片那十段是 11-01 的旧界面，再挂进来就会在新片子里拍到过时的样子。
 *  id 要好读：s4-studio.mp4 在这里叫 studio。 */
const POOL_ROOTS = [POOL]
const clipId = (f) => f.replace(/\.mp4$/, '').replace(/^s\d+-/, '')
function clipIndex(roots = POOL_ROOTS) {
  const map = new Map()
  for (const root of roots) {
    if (!fs.existsSync(root)) continue
    for (const f of fs.readdirSync(root).filter((x) => x.endsWith('.mp4'))) {
      const id = clipId(f)
      if (!map.has(id)) map.set(id, path.join(root, f))
    }
  }
  return map
}

/** 界面上能挂的素材：工程自己 assets 里那几段排前面（手写画面的片子用的就是它们），再接公共池 */
function clipPool(slug = '') {
  const roots = slug ? [path.join(dir(slug), 'assets'), ...POOL_ROOTS] : POOL_ROOTS
  return [...clipIndex(roots).entries()].map(([id, abs]) => {
    let len = 0
    try { len = +dur(abs).toFixed(2) } catch { /* 读不出时长的当坏件，界面显示 0 秒 */ }
    return { id, file: path.relative(ROOT, abs), seconds: len }
  }).sort((a, b) => a.id.localeCompare(b.id))
}

/** 这一句在讲哪一屏，就用哪一屏的录屏：新片起手自动挂，省得一句句手点；挂错了在界面上改回来就是 */
const CLIP_HINTS = [
  [/看板|读数|汇总|数据/, 'board'],
  [/采集|爆款|灵感|收进来|搜/, 'collect'],
  [/选题|立项|进池|池子/, 'topics'],
  [/创作|写稿|稿子|工作台|生成|五步|四步/, 'studio'],
  [/发布|草稿箱|推送|排期|定时/, 'calendar'],
  [/复盘|周报|月报/, 'review'],
  [/素材|图卡|模板|库/, 'assets'],
  [/产品|品牌|档案/, 'products'],
  [/日历|日程/, 'calendar'],
]
function hintClip(haystack) {
  const pool = clipIndex()
  const text = String(haystack || '')
  let best = ''
  let score = 0
  for (const [re, id] of CLIP_HINTS) {
    if (!pool.has(id)) continue
    const hits = [...text.matchAll(new RegExp(re.source, 'g'))].length
    if (hits > score) { score = hits; best = id }
  }
  return best
}

/** 一句一行摊开：md 的痕迹（加粗、标题、#话题）先抹掉，不然会跟着进配音 */
const sentences = (t) => String(t || '')
  .replace(/[*#>`_]/g, '')
  .split(/\n+/)
  .flatMap((s) => s.replace(/#[\p{L}\p{N}_-]+/gu, '').match(/[^。！？；!?;]+[。！？；!?;]?/g) || [])
  .map((s) => s.trim())
  .filter((s) => s.replace(/[^\p{L}\p{N}]/gu, '').length > 1)

/** 是不是同一句话：标点、符号、空白一律抹掉再比，分镜与口播全文的断句不一致时靠这个去重 */
const bare = (s) => String(s || '').replace(/[\p{P}\p{S}\s]/gu, '')

/** 取主稿里某一小节（### 标题 到下一个 ### 之前）：按行扫，正则的 $ 在多行模式下会截在半路 */
function sectionOf(md, name) {
  const out = []
  let on = false
  for (const l of String(md).split('\n')) {
    if (/^#{2,3}\s/.test(l)) { on = l.replace(/^#+\s*/, '').trim() === name; continue }
    if (on) out.push(l)
  }
  return out.join('\n').trim()
}

/** 克隆进来的那条爆款已经把口播写进主稿了：新片工程先读它，别让人对着品牌模板重敲一遍。
 *  「### 口播全文」整段摊成一句一行，句数对得上就把「### 分镜」那列画面描述 graft 成角标；
 *  没有口播全文就退回分镜每行最后一栏。 */
function draftRows(topicRel) {
  if (!topicRel) return { rows: [], from: '' }
  const abs = path.isAbsolute(topicRel) ? topicRel : path.join(ROOT, topicRel)
  if (!fs.existsSync(abs)) return { rows: [], from: '' }
  const md = fs.readFileSync(abs, 'utf8')
  const shots = sectionOf(md, '分镜')
    .split('\n')
    .map((l) => l.replace(/^\s*\d+[.、)]?\s*/, '').trim())
    .filter(Boolean)
    .map((l) => {
      const parts = l.split(/[｜|]/).map((s) => s.trim()).filter(Boolean)
      return parts.length >= 2 ? { text: parts[parts.length - 1], note: parts[parts.length - 2] || '' } : { text: l, note: '' }
    })
    .filter((r) => r.text.replace(/[^\p{L}\p{N}]/gu, '').length > 1)
  const say = sentences(sectionOf(md, '口播全文'))
  // 分镜每一镜自带「画面」描述，挂录屏就靠它；口播全文念起来顺但句数常常和镜号对不上。
  // 对得上走口播全文，对不上按镜走，末了才退回没有画面的口播。
  if (say.length >= 2 && shots.length === say.length) {
    return { rows: say.map((text, i) => ({ text, note: shots[i].note })), from: 'voiceover' }
  }
  if (shots.length >= 2) {
    // 口播全文里没被哪一镜说过的句子（一般是结尾那句口号）别丢，接在最后一镜后面
    const said = bare(shots.map((r) => r.text).join(''))
    const extra = say.filter((t) => !said.includes(bare(t))).map((text) => ({ text, note: '' }))
    return { rows: shots.concat(extra), from: 'shots' }
  }
  if (say.length >= 2) return { rows: say.map((text) => ({ text, note: '' })), from: 'voiceover' }
  return { rows: [], from: '' }
}

/** 镜型只看位置：首句起幅、末句落版、倒数第二句引导；挂了录屏的那句改走窗口卡 */
function assignKinds(rows) {
  const n = rows.length
  return rows.map((r, i) => {
    const clip = r.clip || (i > 0 && i < n - 2 ? hintClip(`${r.note || ''} ${r.note || ''} ${r.text}`) : '')
    const kind = clip ? 'pip' : i === 0 ? 'brand' : i === n - 1 ? 'sign' : i === n - 2 ? 'cta' : 'card'
    return { ...r, clip, inSec: r.inSec || 0, kind }
  })
}

// ---------------- 配音 ----------------

async function synth(text, out) {
  execFileSync('python3', ['-m', 'edge_tts', '--voice', VOICE, `--rate=${RATE}`, '--text', text, '--write-media', out], { stdio: 'pipe' })
}

async function voice(slug) {
  const rows = scriptOf(slug)
  if (!rows.length) throw new Error('稿子是空的')
  const root = dir(slug)
  fs.mkdirSync(path.join(root, 'audio'), { recursive: true })
  const index = read(slug, 'audio/index.json', {})
  const clips = []
  for (const r of rows) {
    const key = sha(r.text)
    const file = path.join(dir(slug), 'audio', `n${String(r.no).padStart(2, '0')}.mp3`)
    if (index[r.no] !== key || !fs.existsSync(file)) {
      await synth(r.text, file)
      index[r.no] = key
    }
    clips.push({ no: r.no, file: `audio/n${String(r.no).padStart(2, '0')}.mp3`, text: r.text, d: +dur(file).toFixed(3) })
    emit('voice', clips.length, rows.length)
  }
  write(slug, 'audio/index.json', index)

  let t = LEAD
  for (const c of clips) { c.t0 = +t.toFixed(3); c.t1 = +(t + c.d).toFixed(3); t = c.t1 + GAP }
  const total = +(t - GAP + 0.9).toFixed(3)

  const inputs = clips.flatMap((c) => ['-i', path.join(root, c.file)])
  const graph = clips.map((c, k) => `[${k}:a]adelay=${Math.round(c.t0 * 1000)}:all=1[v${k}]`).join(';')
    + ';' + clips.map((_, k) => `[v${k}]`).join('') + `amix=inputs=${clips.length}:duration=longest:normalize=0,apad=whole_dur=${total}[a]`
  execFileSync('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', graph, '-map', '[a]', '-c:a', 'libmp3lame', '-q:a', '2', path.join(root, 'voice.mp3')])

  const stamp = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec.toFixed(3).padStart(6, '0')}`
  }
  const vtt = ['WEBVTT', '', 'NOTE One cue per spoken line, as cut by the pipeline.', '']
  clips.forEach((c, k) => vtt.push(`${k + 1}\n${stamp(c.t0)} --> ${stamp(c.t1)}\n${c.text}\n`))
  write(slug, 'voice.vtt', vtt.join('\n'))
  write(slug, 'cues.json', clips)
  return { cues: clips.length, seconds: total, voiceSeconds: +dur(path.join(dir(slug), 'voice.mp3')).toFixed(3) }
}

// ---------------- 画面生成 ----------------

const KIT = `/** 片子的共用绘制层：颜色实读 media-hub/src/style.css 的 [data-theme="dark"]，画面只由 t 决定。 */
export const P = {
  canvas: '#101014', surface: '#17171d', surface2: '#1e1e26', line: '#2b2b35', lineStrong: '#3a3a46',
  ink: '#ececf1', ink2: '#b0b0ba', ink3: '#8a8a96', accent: '#8f87e8', accentSoft: '#26215c',
}
export const W = ${CW}, H = ${CH}, M = ${CM}
export const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n }
export const css = (s) => document.head.appendChild(el('style', null, s))
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v)
export const ramp = (t, a, b) => clamp((t - a) / (b - a))
export const easeOut = (x) => 1 - Math.pow(1 - x, 3)
export function splitCjk(line) {
  const out = []
  let accent = false
  for (const ch of line) { if (ch === '*') { accent = !accent; continue } out.push({ node: el('span', 'ch' + (accent ? ' ac' : '')), accent }) }
  const bare = line.replace(/\\*/g, '')
  // 空格在 inline-block 里会被吃掉宽度，用不换行空格顶上
  out.forEach((c, i) => { c.node.textContent = bare[i] === ' ' ? '\\u00A0' : bare[i] })
  return out
}
export function reveal(chars, t, t0, step, d = 0.3) {
  chars.forEach((c, i) => {
    const p = easeOut(ramp(t, t0 + i * step, t0 + i * step + d))
    c.node.style.opacity = p.toFixed(3)
    c.node.style.transform = \`translateY(\${((1 - p) * 22).toFixed(1)}px)\`
  })
}
export function stage(name) {
  document.body.style.cssText = 'margin:0;background:' + P.canvas + ';overflow:hidden;font-family:-apple-system,"PingFang SC","Noto Sans SC",sans-serif'
  const root = el('div', 'stage-' + name)
  root.style.cssText = 'position:relative;width:' + W + 'px;height:' + H + 'px;overflow:hidden'
  document.body.append(root)
  css('.ch{display:inline-block;opacity:0} .ch.ac{color:' + P.accent + '}')
  return root
}
export function corner(root, no, name) {
  const c = el('div', 'corner')
  c.append(el('span', 'no', no), el('span', 'bar'), el('span', 'nm', name))
  root.append(c)
  css(\`
    .corner { position:absolute; left:\${M}px; top:96px; display:flex; align-items:center; gap:18px; height:34px }
    .corner .no { font-size:24px; color:\${P.accent}; letter-spacing:.08em }
    .corner .bar { width:56px; height:2px; background:\${P.line} }
    .corner .nm { font-size:26px; color:\${P.ink3}; letter-spacing:.06em }
  \`)
  return c
}
`

/** 一页一镜：字卡、品牌、窗口卡、结尾引导、落版。每页自己算 t。 */
function pageHtml(kind, d) {
  const head = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=${CW}, height=${CH}"><title>${kind}</title><script type="module">`
  const body = {
    brand: `
import { P, M, el, css, stage, splitCjk, reveal, ramp, easeOut } from './kit.js'
const root = stage('brand'); css(\`
  .badge { position:absolute; left:1400px; top:280px; width:380px; height:380px; border-radius:48px; background:\${P.surface}; border:1px solid \${P.line}; display:flex; align-items:center; justify-content:center }
  .badge img { width:260px; height:260px; display:block }
  .kick { position:absolute; left:\${M}px; top:300px; display:flex; align-items:center; gap:18px; font-size:28px; color:\${P.ink2}; letter-spacing:.18em }
  .kick .bar { width:56px; height:2px; background:\${P.accent} }
  .mark { position:absolute; left:\${M - 3}px; top:374px; width:1180px; font-size:108px; line-height:132px; font-weight:700; letter-spacing:-3px; color:\${P.ink} }
  .say { position:absolute; left:\${M}px; top:578px; width:1180px; font-size:40px; line-height:62px; color:\${P.ink}; font-weight:500 }
  .sig { position:absolute; left:\${M}px; top:800px; font-size:24px; color:\${P.ink3}; letter-spacing:.22em }
\`)
const kick = el('div', 'kick'); kick.append(el('span', 'bar'), el('span', null, ${JSON.stringify(d.kicker)}))
const mark = el('div', 'mark'); const mc = splitCjk(${JSON.stringify(d.word)}); mc.forEach((c) => mark.append(c.node))
const say = el('div', 'say'); const sc = splitCjk(${JSON.stringify(d.say)}); sc.forEach((c) => say.append(c.node))
const badge = el('div', 'badge'); const img = el('img'); img.src = 'logo.svg'; badge.append(img)
const sig = el('div', 'sig', ${JSON.stringify(d.sig)}); sig.style.color = P.ink3
root.append(kick, mark, say, badge, sig)
window.film = { duration: ${d.duration}, frame(t) {
  // 首帧要能当封面读：kicker、字标、字标方块 t=0 就画满，只有下面两句在动
  mc.forEach((c) => { c.node.style.opacity = 1; c.node.style.transform = 'none' })
  reveal(sc, t, 0.5, 0.02)
  const q = easeOut(ramp(t, 1.6, 2.0)); sig.style.opacity = q.toFixed(3)
} }`,
    card: `
import { P, M, el, css, stage, splitCjk, reveal, corner } from './kit.js'
const root = stage('card'); css(\`
  .big { position:absolute; left:\${M}px; top:400px; width:${d.width}px; font-size:\${${JSON.stringify(d.fontSize)}}px; line-height:1.24; font-weight:700; color:\${P.ink}; letter-spacing:-2px; text-wrap:balance }
  .sub { position:absolute; left:\${M}px; top:700px; width:1400px; font-size:38px; line-height:56px; color:\${P.ink2} }
\`)
corner(root, ${JSON.stringify(d.no)}, ${JSON.stringify(d.note || '')})
const big = el('div', 'big'); const bc = splitCjk(${JSON.stringify(d.text)}); bc.forEach((c) => big.append(c.node))
root.append(big)
${d.sub ? `const sub = el('div', 'sub', ${JSON.stringify(d.sub)}); root.append(sub)` : ''}
window.film = { duration: ${d.duration}, frame(t) {
  reveal(bc, t, 0.2, ${d.step})
  ${d.sub ? 'sub.style.opacity = (t > 0.8 ? 1 : 0)' : ''}
} }`,
    pip: `
import { P, M, el, css, stage, splitCjk, reveal, corner } from './kit.js'
const root = stage('pip'); css(\`
  .big { position:absolute; left:\${M}px; top:340px; width:700px; font-size:60px; line-height:1.3; font-weight:700; color:\${P.ink}; letter-spacing:-1px; text-wrap:balance }
  .sub { position:absolute; left:\${M}px; top:660px; width:660px; font-size:30px; line-height:46px; color:\${P.ink2} }
\`)
corner(root, ${JSON.stringify(d.no)}, ${JSON.stringify(d.note || '')})
const big = el('div', 'big'); const bc = splitCjk(${JSON.stringify(d.text)}); bc.forEach((c) => big.append(c.node))
root.append(big)
${d.sub ? `const sub = el('div', 'sub', ${JSON.stringify(d.sub)}); root.append(sub)` : ''}
window.film = { duration: ${d.duration}, frame(t) {
  reveal(bc, t, 0.2, ${d.step})
  ${d.sub ? 'sub.style.opacity = (t > 0.9 ? 1 : 0)' : ''}
} }`,
    cta: `
import { P, M, el, css, stage, splitCjk, reveal, ramp, easeOut } from './kit.js'
const root = stage('cta'); css(\`
  .ask { position:absolute; left:\${M}px; top:360px; width:1600px; font-size:104px; line-height:1.26; font-weight:700; color:\${P.ink}; letter-spacing:-2px; text-wrap:balance }
  .why { position:absolute; left:\${M}px; top:620px; width:1300px; font-size:40px; line-height:60px; color:\${P.ink2} }
  .pill { position:absolute; left:\${M}px; top:760px; height:88px; padding:0 40px; border-radius:9999px; background:\${P.accentSoft}; border:1px solid \${P.accent}; color:\${P.accent}; font-size:40px; display:flex; align-items:center }
\`)
const ask = el('div', 'ask'); const ac = splitCjk(${JSON.stringify(d.text)}); ac.forEach((c) => ask.append(c.node))
const why = el('div', 'why', ${JSON.stringify(d.ctaSub)})
${d.pill && d.pill !== d.text ? `const pill = el('div', 'pill', ${JSON.stringify(d.pill)}); root.append(pill)` : 'const pill = null'}
root.append(ask, why)
window.film = { duration: ${d.duration}, frame(t) {
  reveal(ac, t, 0.2, 0.04)
  why.style.opacity = easeOut(ramp(t, 0.8, 1.2)).toFixed(3)
  ${d.pill && d.pill !== d.text ? 'pill.style.opacity = easeOut(ramp(t, 1.1, 1.5)).toFixed(3)' : ''}
} }`,
    sign: `
import { P, M, el, css, stage, ramp, easeOut } from './kit.js'
const root = stage('sign'); css(\`
  .mark { position:absolute; left:\${M}px; right:\${M}px; top:420px; text-align:center; font-size:96px; line-height:120px; font-weight:700; color:\${P.ink}; letter-spacing:-1px }
  .tag { position:absolute; left:\${M}px; right:\${M}px; top:588px; text-align:center; font-size:38px; color:\${P.ink2} }
  .off { position:absolute; left:\${M}px; right:\${M}px; top:820px; text-align:center; font-size:30px; color:\${P.ink3}; letter-spacing:.2em }
\`)
const mark = el('div', 'mark', ${JSON.stringify(d.word)}); const tag = el('div', 'tag', ${JSON.stringify(d.tag)}); const off = el('div', 'off', ${JSON.stringify(d.sig)})
root.append(mark, tag, off)
window.film = { duration: ${d.duration}, frame(t) {
  const p = easeOut(ramp(t, 0.1, 0.6)); mark.style.opacity = p.toFixed(3)
  tag.style.opacity = easeOut(ramp(t, 0.4, 0.9)).toFixed(3)
  off.style.opacity = easeOut(ramp(t, 0.7, 1.2)).toFixed(3)
} }`,
  }[kind]
  return `${head}\n${body}\n<\/script></head><body></body></html>\n`
}

/** 录屏窗口开在哪：守住 [x0,x1]×[y0,y1] 这一块，按素材自己的比例放到最大，四边居中。
 *  竖屏素材在横片子里也只能开一扇窄窗，硬铺满会把界面上下裁掉。 */
function fitBox(src, band) {
  const maxW = band.x1 - band.x0, maxH = band.y1 - band.y0
  const ratio = src.h / src.w
  let w = maxW
  let h = Math.round(w * ratio)
  if (h > maxH) {
    h = maxH
    w = Math.round(h / ratio)
  }
  return { w, h, left: Math.round(band.x0 + (maxW - w) / 2), top: Math.round(band.y0 + (maxH - h) / 2) }
}

function build(slug) {
  const rows = scriptOf(slug)
  const cues = read(slug, 'cues.json', null)
  if (!rows.length) throw new Error('稿子是空的')
  if (!cues) throw new Error('先配音，再排画面')
  const b = brandOf(slug)
  const root = dir(slug)
  fs.mkdirSync(path.join(root, 'pages'), { recursive: true })
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(root, 'pages', 'kit.js'), KIT)
  // 字标跟界面同源：界面各处用的都是 /favicon.svg，片子里那颗不许另找一张
  const local = path.join(ROOT, 'public', 'favicon.svg')
  if (fs.existsSync(local)) fs.copyFileSync(local, path.join(root, 'pages', 'logo.svg'))

  const byNo = new Map(rows.map((r) => [r.no, r]))
  const warn = []
  const top = [], mid = [], low = [], sound = []
  for (const c of cues) {
    const raw = byNo.get(c.no) || { kind: 'card', text: c.text, clip: '', inSec: 0, note: '' }
    // 挂了录屏才叫窗口卡，没挂就退回整屏字卡——不留一片黑
    const r = raw.kind === 'pip' && !raw.clip ? { ...raw, kind: 'card' } : raw
    const len = +(c.t1 - c.t0).toFixed(2)
    // 第一镜从 0 起画：配音前面那点留白不该让封面是黑的
    const at = c.no === cues[0].no ? 0 : c.t0
    const span = c.no === cues[0].no ? +c.t1.toFixed(2) : len
    const page = `pages/${String(c.no).padStart(2, '0')}-${r.kind}.html`
    if (r.kind !== 'clip') {
      const chars = r.text.replace(/\*/g, '').length
      const d = {
        duration: span, no: String(c.no).padStart(2, '0'), text: r.text, note: r.note,
        sub: '', width: 1500, fontSize: 92, step: +Math.min(0.05, 1.6 / Math.max(chars, 1)).toFixed(4),
        ...b, pill: b.cta,
      }
      fs.writeFileSync(path.join(root, page), pageHtml(r.kind, d))
    }
    if (r.kind === 'clip' || r.kind === 'pip') {
      if (!r.clip) { warn.push(`${c.no} 句没挂录屏素材，这一镜只有底`); continue }
      const src = clipIndex().get(r.clip)
      if (!fs.existsSync(src)) { warn.push(`${c.no} 句的素材读不到：${r.clip}`); continue }
      const asset = `assets/${r.clip}.mp4`
      // 素材池里那条重录过就重新拷：只认「文件在不在」会把上一轮的旧录屏一直留在工程里
      if (!fs.existsSync(path.join(root, asset)) || fs.statSync(src).mtimeMs > fs.statSync(path.join(root, asset)).mtimeMs)
        fs.copyFileSync(src, path.join(root, asset))
      const cap = +dur(src).toFixed(2)
      const out = +Math.min(r.inSec + span, cap).toFixed(2)
      if (out - r.inSec < span - 0.05) warn.push(`${c.no} 句的素材只有 ${cap}s，从 ${r.inSec}s 起只够 ${(out - r.inSec).toFixed(2)}s`)
      const src0 = sizeOf(src)
      // 16:9 素材直接铺满整屏；其余（手机竖屏录屏、4:3）在中间开一扇窗，横片子里不裁掉上下
      const isStageRatio = Math.abs(src0.w / src0.h - CW / CH) < 0.03
      const win = r.kind === 'pip'
        ? fitBox(src0, { x0: 900, x1: CW - 100, y0: 250, y1: 830 })
        : isStageRatio ? { full: true } : fitBox(src0, { x0: 560, x1: CW - 560, y0: 100, y1: CH - 100 })
      const style = win.full
        ? `left:0px; top:0px; width:${CW}px; height:${CH}px`
        : `left:${win.left}px; top:${win.top}px; width:${win.w}px; height:${win.h}px`
      const clip = `<video id="c${c.no}" src="${asset}#t=${r.inSec},${out}" at="${at}" class="${win.full ? 'full' : 'win'}" style="${style}"></video>`
      const videoTrack = r.kind === 'clip' ? low : top
      videoTrack.push(clip)
    }
    if (r.kind !== 'clip') {
      const iframe = `<iframe id="p${c.no}" src="${page}#t=0,${span}" at="${at}"></iframe>`
      const pageTrack = r.kind === 'pip' ? mid : top
      pageTrack.push(iframe)
    }
  }
  sound.push(`<audio id="voice" src="voice.mp3" at="0" volume="1"></audio>`)

  const tracks = [top, mid, low, sound].filter((t) => t.length)
  const film = `<!doctype html>
<html lang="zh">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=${CW}, height=${CH}" />
    <style>
      /* 素材没铺满的那些镜头，画布底色要跟页面一致，不然露出来的是浏览器的白 */
      body { margin: 0; background: #101014; }
      .full { object-fit: cover; }
      .win { object-fit: cover; border-radius: 16px; border: 1px solid #2b2b35; box-shadow: 0 30px 70px rgba(0, 0, 0, 0.5); }
    </style>
  </head>
  <body>
${tracks.map((t) => `    <section>\n${t.map((c) => `      ${c}`).join('\n')}\n    </section>`).join('\n')}
  </body>
</html>
`
  // Studio 里改过的搬回来，再把这一份记成基准：下次重排就照它比对哪一项是人动的
  const kept = keepStudioEdits(root, film)
  fs.writeFileSync(path.join(root, 'film.html'), kept.html)
  fs.writeFileSync(path.join(root, GEN_FILM), kept.html)
  const last = cues[cues.length - 1]
  return { pages: rows.length, seconds: last ? +last.t1.toFixed(2) : 0, kept: kept.kept, warnings: warn }
}

// ---------------- 手写画面的工程 ----------------

/** 画面是手写的工程（project.json 标了 custom）：配音与排画面都交给它自己的 make.mjs。
 *  通用字卡模板不能碰这一支——它的页面由工程里的 build.js 画，盖掉就没了。 */
const isCustom = (slug) => read(slug, 'project.json', null)?.custom === true
  && fs.existsSync(path.join(dir(slug), 'make.mjs'))

function makeCustom(slug, extra = []) {
  return new Promise((resolvePromise, reject) => {
    // 进度行与日志从 stderr 直接透出去（服务端认同一套记号），stdout 留给最后那行结果 JSON
    const child = spawn(process.execPath, ['make.mjs', ...extra], { cwd: dir(slug), stdio: ['ignore', 'ignore', 'inherit'] })
    child.once('error', reject)
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`这一支的 make.mjs 没跑通（退出码 ${code}），报错在上面`))
      const cues = read(slug, 'cues.json', [])
      if (!cues.length) return reject(new Error('make.mjs 跑完了却没排出时间轴：cues.json 是空的'))
      const total = read(slug, 'timing.json', {}).total || cues[cues.length - 1].t1 + 0.9
      resolvePromise({ cues: cues.length, seconds: +total.toFixed(2), built: fs.existsSync(path.join(dir(slug), 'film.html')) })
    })
  })
}

// ---------------- 小样与成片 ----------------

function stills(slug, only) {
  const bin = openfilmBin()
  if (!bin) throw new Error('没装 openfilm：npm install openfilm')
  const cues = read(slug, 'cues.json', null)
  if (!cues) throw new Error('先配音')
  const rows = scriptOf(slug)
  const outDir = path.join(ROOT, STILLS_OUT, slug)
  fs.mkdirSync(outDir, { recursive: true })
  const picked = only
    ? cues.filter((c) => only.includes(c.no))
    : cues.filter((c) => (rows.find((r) => r.no === c.no) || {}).kind !== 'clip')
  const files = []
  for (const c of picked) {
    emit('stills', files.length + 1, picked.length)
    const t = +(((c.t0 + c.t1) / 2).toFixed(2))
    execFileSync(bin, ['look', String(t)], { cwd: dir(slug), encoding: 'utf8', env: { ...process.env, OPENFILM_NO_BROWSER: '1' }, stdio: 'pipe' })
    const src = path.join(dir(slug), '.film', 'cache', 'look', `${t}s.png`)
    if (!fs.existsSync(src)) throw new Error(`抽帧没出图：${t}s`)
    const dst = path.join(outDir, `${String(c.no).padStart(2, '0')}.png`)
    fs.copyFileSync(src, dst)
    files.push({ no: c.no, at: t, file: `${STILLS_OUT}/${slug}/${String(c.no).padStart(2, '0')}.png` })
  }
  return { stills: files }
}

function render(slug, onProgress) {
  return new Promise((resolvePromise, reject) => {
    const bin = openfilmBin()
    if (!bin) return reject(new Error('没装 openfilm：npm install openfilm'))
    if (!fs.existsSync(path.join(dir(slug), 'film.html'))) return reject(new Error('先排画面'))
    const out = path.join(ROOT, 'public', 'videos', `${slug}.mp4`)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    const workers = arg('workers', '4')
    const child = spawn(bin, ['render', '--subtitles', '--workers', String(workers), '--out', out], {
      cwd: dir(slug), env: { ...process.env, OPENFILM_NO_BROWSER: '1' },
    })
    let out_ = ''
    const onData = (buf) => {
      const text = buf.toString()
      out_ += text
      const m = text.match(/(\d+)\/(\d+) frames/)
      if (m && onProgress) onProgress(+m[1], +m[2])
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('close', (code) => {
      if (code !== 0 || !fs.existsSync(out)) return reject(new Error(`渲染失败（退出码 ${code}）：${out_.slice(-300)}`))
      const stat = fs.statSync(out)
      resolvePromise({ file: `public/videos/${slug}.mp4`, seconds: +dur(out).toFixed(2), bytes: stat.size })
    })
  })
}

// ---------------- 交给 Studio 手工调 ----------------

/** 把这一支片子交给 OpenFilm Studio：机器上第一个 Studio 由这条命令在后台拉起（一台机器一个），
 *  它回一条带 key 的地址，落点就是这一支的编辑页。
 *  OPENFILM_NO_BROWSER 让它别自己抢着开浏览器——开不开由界面上点的那一下说了算。 */
function openStudio(slug) {
  return new Promise((resolvePromise, reject) => {
    const bin = openfilmBin()
    if (!bin) return reject(new Error('没装 openfilm：npm install openfilm'))
    if (!fs.existsSync(path.join(dir(slug), 'film.html'))) return reject(new Error('先排画面'))
    const child = spawn(bin, ['open', dir(slug)], { cwd: ROOT, env: { ...process.env, OPENFILM_NO_BROWSER: '1' } })
    let out = ''
    const grab = (b) => { out += b.toString() }
    child.stdout.on('data', grab)
    child.stderr.on('data', grab)
    child.once('error', reject)
    // OpenFilm 编辑器冷启要等它自己 listen（openfilm 内部宽限 20 秒），这儿再放宽一档
    const killer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`OpenFilm 编辑器起不来：${out.trim().slice(-200) || '45 秒没答话'}`)) }, 45_000)
    child.on('close', (code) => {
      clearTimeout(killer)
      const url = (out.match(/https?:\/\/[^\s]+\/open\?key=\S+/) || [])[0]
      if (!url) return reject(new Error(`OpenFilm 编辑器没答话（退出码 ${code}）：${out.trim().slice(-200)}`))
      resolvePromise({ url })
    })
  })
}

// ---------------- 状态 ----------------

function state(slug) {
  const root = dir(slug)
  const exists = fs.existsSync(path.join(root, 'script.json'))
  const rows = scriptOf(slug)
  const cues = read(slug, 'cues.json', [])
  const voiceFile = path.join(root, 'voice.mp3')
  const filmFile = path.join(ROOT, 'public', 'videos', `${slug}.mp4`)
  const outDir = path.join(ROOT, STILLS_OUT, slug)
  return {
    ok: true,
    slug,
    exists,
    brand: brandOf(slug),
    script: rows,
    cues,
    seconds: cues.length ? +cues[cues.length - 1].t1.toFixed(2) : 0,
    // 时间轴是配音量出来的：稿子与它不一致，画面就还按旧的一句句排
    stale: cues.length > 0 && (cues.length !== rows.length || rows.some((r, i) => cues[i]?.text !== r.text)),
    voiced: fs.existsSync(voiceFile),
    built: fs.existsSync(path.join(root, 'film.html')),
    stills: fs.existsSync(outDir) ? fs.readdirSync(outDir).filter((f) => f.endsWith('.png')).map((f) => ({ no: Number(f.replace('.png', '')), file: `${STILLS_OUT}/${slug}/${f}` })) : [],
    film: fs.existsSync(filmFile) ? { file: `public/videos/${slug}.mp4`, seconds: safeDur(filmFile), bytes: fs.statSync(filmFile).size } : null,
    clips: clipPool(slug),
  }
}

// ---------------- 获取方式 ----------------

const cmd = process.argv[2]
const slug = (() => { try { return slugOf() } catch { return '' } })()
try {
  if (cmd === 'clips') done({ ok: true, clips: clipPool(slug) })
  else if (cmd === 'state') done(state(slug))
  else if (cmd === 'init') {
    fs.mkdirSync(POOL, { recursive: true })
    const p = read(slug, 'project.json', null) || { slug }
    if (arg('topic')) p.topic = String(arg('topic'))
    if (arg('brand')) p.brand = { ...brandOf(slug), ...JSON.parse(arg('brand')) }
    p.updatedAt = new Date().toISOString()
    write(slug, 'project.json', p)
    let seeded = ''
    if (!fs.existsSync(path.join(dir(slug), 'script.json'))) {
      const title = arg('title')
      const draft = draftRows(p.topic)
      const rows = draft.rows.length >= 2 ? draft.rows : title ? [
        { text: brandOf(slug).kicker, kind: 'brand' },
        { text: title, kind: 'card' },
        { text: '刷到的好内容，一条一条收进来；答不上来为什么值得做，进不了池。', kind: 'pip', clip: '', note: '收集与立项' },
        { text: brandOf(slug).cta, kind: 'cta' },
        { text: brandOf(slug).tag, kind: 'sign' },
      ] : []
      seeded = draft.rows.length >= 2 ? draft.from : rows.length ? 'template' : ''
      padScript(slug, assignKinds(rows))
    }
    done({ ok: true, seeded, ...state(slug) })
  } else if (cmd === 'script') {
    const raw = arg('data') ? JSON.parse(arg('data')) : JSON.parse(fs.readFileSync(0, 'utf8'))
    const rows = padScript(slug, Array.isArray(raw) ? raw : raw.script || [])
    const p = read(slug, 'project.json', { slug })
    if (raw.brand) p.brand = { ...brandOf(slug), ...raw.brand }
    p.updatedAt = new Date().toISOString()
    write(slug, 'project.json', p)
    done({ ok: true, lines: rows.length, stale: fs.existsSync(path.join(dir(slug), 'cues.json')) })
  } else if (cmd === 'voice') done({ ok: true, ...(isCustom(slug) ? await makeCustom(slug) : { ...await voice(slug), ...build(slug) }) })
  else if (cmd === 'build') done({ ok: true, ...(isCustom(slug) ? await makeCustom(slug, ['--dry']) : build(slug)) })
  else if (cmd === 'stills') done({ ok: true, ...state(slug), ...stills(slug, arg('only') ? String(arg('only')).split(',').map(Number) : null) })
  else if (cmd === 'render') {
    const r = await render(slug, (now, total) => emit('render', now, total))
    write(slug, 'render.json', { at: new Date().toISOString(), ...r })
    done({ ok: true, ...r, linked: syncTopicLine(slug, r.file) })
  } else if (cmd === 'make') {
    // 一键出片：配音→排画面→小样→成片一气跑完，中间不等人按四回按钮
    const vb = isCustom(slug) ? await makeCustom(slug) : { ...await voice(slug), ...build(slug) }
    const s = stills(slug)
    const r = await render(slug, (now, total) => emit('render', now, total))
    write(slug, 'render.json', { at: new Date().toISOString(), ...r })
    done({ ok: true, ...vb, ...s, ...r, linked: syncTopicLine(slug, r.file) })
  } else if (cmd === 'studio') {
    const s = await openStudio(slug)
    done({ ok: true, slug, ...s })
  } else {
    done({ ok: false, error: `不认识这个命令：${cmd || '(空)'}` })
    process.exitCode = 1
  }
} catch (e) {
  if (e?.stack) process.stderr.write(`${e.stack}\n`)
  done({ ok: false, error: e?.message || String(e) })
  process.exitCode = 1
}
