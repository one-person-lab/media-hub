#!/usr/bin/env node
/**
 * 存量核查：把爆款采集里「真人露脸」的卡挑出来。
 * 采集线从 2026-11-12 起在入库前就拦（scripts/face-core.mjs + viral-collect 的 faceGate），
 * 这个脚本管的是那之前采进来的——用同一把尺回扫一遍，判据、阈值、取证据的位置全部复用 face-core。
 *
 * 用法：
 *   node scripts/face-audit.mjs             只列清单，一张卡都不动
 *   node scripts/face-audit.mjs --archive   把命中的归档（移进 爆款采集/归档/<平台>/）
 *
 * 归档而不是删除：归档目录仍被采集线的去重认到，归档过的不会被明天的定时任务又采回来；
 * public/viral 下的封面与源片按既有约定不动，复盘还能回溯。
 */
import { readFileSync, readdirSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { faceCloseup, frameSamples, frameDir, FACE_MIN_WIDTH } from './face-core.mjs'
import { archiveViralMd } from './collect-note-core.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const VIRAL_DIR = 'content/Inbox/爆款采集'
const ARCHIVE = process.argv.includes('--archive')
const IMG_RE = /\.(jpe?g|png|webp)$/i

/** 卡片 frontmatter 里那几个路径字段 */
function readCard(file) {
  const md = readFileSync(file, 'utf8')
  const fm = md.slice(0, Math.max(md.indexOf('\n---', 4), 0))
  const g = (k) => (fm.match(new RegExp(`^${k}: (.*)$`, 'm')) || [])[1]?.trim() || ''
  return {
    title: g('title'),
    platform: g('platform'),
    cover: g('coverImage').replace(/^\/+/, ''),
    video: g('videoFile').replace(/^\/+/, ''),
    images: g('sourceImages').replace(/^\/+/, ''),
  }
}

/** 与 viral-collect 的 faceGate 同序取证：封面必有，视频抽帧、图文取前几页 */
async function auditOne(file) {
  const card = readCard(file)
  const imgs = []
  const coverAbs = join(ROOT, 'public', card.cover)
  if (card.cover && existsSync(coverAbs)) imgs.push(coverAbs)
  let tmp = ''
  if (card.video && existsSync(join(ROOT, 'public', card.video))) {
    tmp = frameDir(`audit-${card.platform}-${Date.now()}`)
    mkdirSync(tmp, { recursive: true })
    imgs.push(...(await frameSamples(join(ROOT, 'public', card.video), tmp, { root: ROOT })))
  } else if (card.images && existsSync(join(ROOT, 'public', card.images))) {
    const pages = readdirSync(join(ROOT, 'public', card.images)).filter((f) => IMG_RE.test(f)).sort().slice(0, 4)
    imgs.push(...pages.map((f) => join(ROOT, 'public', card.images, f)))
  }
  try {
    return { ...card, ...(await faceCloseup(imgs, { root: ROOT })) }
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  }
}

const cards = []
for (const platform of readdirSync(join(ROOT, VIRAL_DIR))) {
  const dir = join(ROOT, VIRAL_DIR, platform)
  // 只认平台目录：目录里还躺着 .DS_Store 这类文件，scandir 会当场报 ENOTDIR
  if (platform === '归档' || platform.startsWith('.') || !existsSync(dir) || !statSync(dir).isDirectory()) continue
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md'))) cards.push({ platform, name: f, rel: `${VIRAL_DIR}/${platform}/${f}` })
}

console.log(`扫描 ${cards.length} 张爆款卡（真人露脸阈值：脸宽占画面 ≥ ${FACE_MIN_WIDTH * 100}%）`)
const hits = []
for (const [i, c] of cards.entries()) {
  const r = await auditOne(join(ROOT, c.rel))
  process.stdout.write(`\r  ${i + 1}/${cards.length} …`)
  if (r.hit) hits.push({ ...c, ...r })
}
process.stdout.write('\n')

if (!hits.length) {
  console.log('没有真人露脸的卡，一张都不用动。')
  process.exit(0)
}

console.log(`\n判为真人露脸 ${hits.length} 张：`)
for (const h of hits) {
  console.log(`  ${String(Math.round(h.width * 100)).padStart(3)}%  ${h.platform.padEnd(12)} ${h.rel}  ${h.title.slice(0, 30)}`)
}

if (!ARCHIVE) {
  console.log(`\n只列清单，没动任何卡。要归档这批就加 --archive（移进 ${VIRAL_DIR}/归档/<平台>/，可回溯）。`)
  process.exit(0)
}

let done = 0
for (const h of hits) {
  try {
    archiveViralMd(h.rel, ROOT)
    done++
  } catch (e) {
    console.log(`  归档失败：${h.rel}（${String(e?.message || e).slice(0, 60)}）`)
  }
}
console.log(`\n已归档 ${done}/${hits.length} 张。重跑 npm run gen:data 让列表跟上。`)
