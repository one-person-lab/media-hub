/**
 * 真人露脸闸门：爆款采集不收「画面里有人出镜」的内容。
 * 理由不是审美——那种爆款复刻要自己上镜，采回来也做不了，白占名额还占源料。
 *
 * 判定全程在本机（macOS Vision 的人脸检测，tools/faces），零 token、零限流。
 * 取三处证据：封面 / 图文内页前几页 / 视频抽帧。任一张检出人脸框宽 ≥ FACE_MIN_WIDTH 就算露脸。
 * 阈值 0.1 是拿库里 120 张存量卡的实测分布定的：口播博主的封面脸宽普遍 0.25~0.65，
 * 纯文字封面 0；0.05~0.1 那段是远景人像与插画小脸，混着判会误杀清单类图文。
 *
 * 没有检测工具（Windows / 没编过）一律不拦：读不到不等于没露脸，
 * 拦了整条采集线会静默清零——与评论门槛同一把尺（脚本注释见 viral-collect.mjs）。
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'

const run = promisify(execFile)

/** execFile 的 options.signal 只认 AbortSignal：把 null/undefined 传进去会当场抛类型错，
 *  而不是「没有信号」。所有调用都得走这里，别图省事直接塞。 */
function runOpts({ signal = null, ...rest } = {}) {
  return signal ? { ...rest, signal } : rest
}

/** 人脸框宽占画宽到这个比例就算「脸在画面里占得住」，不是角落里的小头像 */
export const FACE_MIN_WIDTH = 0.1
/** 一次最多判几张：视频抽帧 12 张封顶，再多就是拿同一个结论反复花钱（本地不花钱，但费时间） */
export const MAX_FRAMES = 12
const FACE_SRC = 'tools/faces.swift'
const FACE_BIN = 'tools/faces'

/** 判定：哪一张最像主脸。抽出来是为了能单测——不碰文件系统、不碰二进制。 */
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

/** 人脸检测的二进制：包内（打包态）→ 仓库 tools/faces（本机编过的）→ 现场用 swiftc 编一次。
 *  拿不到返回空串，调用方按「不拦」处理。 */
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

/** 判一批图。返回每张的读数（faces/w/h）；工具缺失或全跑崩返回 []，调用方据此放行。 */
export async function detectFaces(files, { root = process.cwd(), bin = '', signal = null, timeoutMs = 60_000 } = {}) {
  const list = (files || []).filter((f) => f && existsSync(f))
  if (!list.length) return []
  const exe = bin || (await faceBin({ root, signal }))
  if (!exe) return []
  try {
    return await runFaces(exe, list, timeoutMs)
  } catch {
    // 一张坏图不该让整条线报错：拆开单跑，坏的跳过
    const out = []
    for (const f of list) {
      try { out.push(...(await runFaces(exe, [f], timeoutMs))) } catch {}
    }
    return out
  }
}

/** 时长（秒）：抽帧要拍全片，只拍开头会漏掉片中才出镜的那种。读不到返回 0。 */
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

/** 视频抽帧：全片均匀取 MAX_FRAMES 张、缩到 640 宽（脸占比与缩放无关，缩了才快）。
 *  抽不出来返回 []——源片坏了不该被当成「没露脸」，但也不值得为它拦卡。 */
export async function frameSamples(video, dir, { root = process.cwd(), signal = null, ffmpeg = '' } = {}) {
  if (!video || !existsSync(video)) return []
  const bin = ffmpeg || join(root, 'bin', `darwin-${process.arch}`, 'ffmpeg')
  const exe = existsSync(bin) ? bin : 'ffmpeg'
  // 每张间隔：短视频 3 秒一张就够了；长视频按片长摊开，保证从开头到结尾都拍到
  const sec = await probeDuration(video, exe, { signal })
  if (sec > MAX_FRAMES * 3) {
    /* 长视频逐点 seek 抽一帧：整片 fps 抽要全解码，20 分钟的片子跑十几秒；
       seek 只解到目标帧，12 次加起来比一次全解码快得多。抽到哪张算哪张。 */
    for (let i = 0; i < MAX_FRAMES; i++) {
      const name = join(dir, `face-${String(i + 1).padStart(2, '0')}.jpg`)
      try {
        await run(exe, ['-v', 'error', '-y', '-ss', ((sec * (i + 0.5)) / MAX_FRAMES).toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=640:-1', name], runOpts({ timeout: 60_000, signal }))
      } catch {
        // 某一个时间点抽不出来（片头没画面之类）不拦，剩下的帧照样能判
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

/** 这条内容的画面里有没有人出镜。images 是已经落盘的图（封面 / 内页 / 抽帧）。
 *  返回 { hit, width, file, checked }：checked=0 说明没判成（工具缺失或没图），调用方放行。 */
export async function faceCloseup(images, opts = {}) {
  const rows = await detectFaces(images, opts)
  const j = judgeFaces(rows, opts.minWidth ?? FACE_MIN_WIDTH)
  return { ...j, checked: rows.length }
}

/** 抽帧用的临时目录：判完就删，别在 tmp 里堆源片的影子 */
export function frameDir(id) {
  return join(tmpdir(), 'media-hub-faces', String(id || Date.now()))
}
