/**
 * 视频模板小样：从收编来的原片里截一帧封面 + 6 秒静音预览。
 * 竖屏原片不裁掉上下内容，用模糊底铺满 16:9 画布、原画面居中完整显示。
 * 有了小样，候选模板在库里的卡片就不再是「暂无预览」。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const PREVIEW_DIR_REL = 'public/videos/templates'
const PREVIEW_SEC = 6

/** 收编条目添加的来源笔记 → 采集时存下的原片 */
export function sourceVideoOf(root, t) {
  const src = t?.source
  if (!src?.platform || !src?.noteId) return ''
  const p = join(root, 'public/viral', src.platform, src.noteId, 'source.mp4')
  return existsSync(p) ? p : ''
}

function run(bin, args) {
  const r = spawnSync(bin, args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error((r.stderr || `${bin} 退出码 ${r.status}`).trim().split('\n').slice(-2).join(' '))
  return r.stdout
}

function probe(src) {
  const out = run('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:format=duration',
    '-of', 'json', src,
  ])
  const j = JSON.parse(out)
  return {
    width: Number(j.streams?.[0]?.width) || 0,
    height: Number(j.streams?.[0]?.height) || 0,
    duration: Number(j.format?.duration) || 0,
  }
}

/** 960×540 画布：原画面等比缩到画布内，空出来的两侧/上下用同帧模糊铺底 */
const CANVAS_FILTER =
  '[0:v]scale=960:540:force_original_aspect_ratio=increase,crop=960:540,gblur=sigma=24[bg];' +
  '[0:v]scale=960:540:force_original_aspect_ratio=decrease[fg];' +
  '[bg][fg]overlay=(W-w)/2:(H-h)/2'

/** 生成该模板缺的封面与预览片段，返回要写回添加的字段；原片不在或转码失败返回空对象（保持暂无预览） */
export function renderTemplatePreview(root, t) {
  const src = sourceVideoOf(root, t)
  if (!src) return {}
  const dir = join(root, PREVIEW_DIR_REL)
  mkdirSync(dir, { recursive: true })
  const posterFile = join(dir, `${t.key}.png`)
  const previewFile = join(dir, `${t.key}-preview.mp4`)
  const posterUrl = `/videos/templates/${t.key}.png`
  const previewUrl = `/videos/templates/${t.key}-preview.mp4`
  const out = {}
  try {
    const { duration } = probe(src)
    const at = Math.min(1.5, Math.max(0, (duration || 3) / 10))
    if (!existsSync(posterFile)) {
      run('ffmpeg', [
        '-v', 'error', '-y',
        '-ss', at.toFixed(2), '-i', src,
        '-frames:v', '1', '-filter_complex', CANVAS_FILTER,
        posterFile,
      ])
    }
    if (!existsSync(previewFile)) {
      const start = Math.min(2, Math.max(0, duration - PREVIEW_SEC - 1))
      run('ffmpeg', [
        '-v', 'error', '-y',
        '-ss', start.toFixed(2), '-i', src,
        '-t', String(PREVIEW_SEC), '-an',
        '-filter_complex', CANVAS_FILTER,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        previewFile,
      ])
    }
    out.poster = posterUrl
    out.preview = previewUrl
  } catch {
    // 转码失败就当没小样，界面继续显示暂无预览，不写半套字段
    return {}
  }
  return out
}
