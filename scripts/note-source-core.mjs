
import { writeFileSync, readFileSync, mkdirSync, rmSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { MEDIA_HUB_ROOT, toolBin, hasAudioStream } from './collect-note-core.mjs'

const run = promisify(execFile)


export const MAX_SOURCE_BYTES = 200 * 1024 * 1024


async function fetchBytes(url, referer, maxBytes) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: referer || '' }, redirect: 'follow' })
    if (!res.ok) return null
    if (Number(res.headers.get('content-length') || 0) > maxBytes) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return buf.length && buf.length <= maxBytes ? buf : null
  } catch {
    return null
  }
}


function sniffImageType(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg'
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'png'
  if (buf.subarray(8, 12).toString() === 'WEBP') return 'webp'
  return 'jpg'
}


async function downloadPages(urls, dirRel, root, maxBytes) {
  mkdirSync(join(root, 'public', dirRel), { recursive: true })
  let count = 0
  for (let i = 0; i < urls.length; i++) {
    const buf = await fetchBytes(urls[i], '', maxBytes)
    if (!buf) continue
    writeFileSync(join(root, 'public', dirRel, `page-${String(i + 1).padStart(2, '0')}.${sniffImageType(buf)}`), buf)
    count++
  }
  return count
}


async function hasVideoStream(file) {
  try {
    const { stdout } = await run(toolBin('ffprobe'), ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file])
    return stdout.trim().length > 0
  } catch {
    return false
  }
}


async function downloadVideoSource({ videoUrl, audioUrl }, dirRel, referer, root, maxBytes) {
  mkdirSync(join(root, 'public', dirRel), { recursive: true })
  const out = join(root, 'public', dirRel, 'source.mp4')
  const v = await fetchBytes(videoUrl, referer, maxBytes)
  if (!v) return { ok: false, error: '原视频下载失败（链接已过期或文件过大）' }
  writeFileSync(out, v)
  if (!(await hasVideoStream(out))) {
    rmSync(out, { force: true })
    return { ok: false, error: '拿到的不是视频画面（多半是配乐轨），回详情页重采' }
  }
  const a = join(root, 'public', dirRel, 'audio.m4a')
  const ab = audioUrl ? await fetchBytes(audioUrl, referer, maxBytes) : null
  if (!ab) return { ok: true, bytes: v.length, muted: !(await hasAudioStream(out)) }
  writeFileSync(a, ab)
  const merged = `${out}.mux`
  try {
    await run(toolBin('ffmpeg'), ['-v', 'error', '-y', '-i', out, '-i', a, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', merged])
    rmSync(out, { force: true })
    renameSync(merged, out)
    return { ok: true, bytes: readFileSync(out).length, muted: !(await hasAudioStream(out)) }
  } catch {
    
    rmSync(merged, { force: true })
    return { ok: true, bytes: v.length, muted: true }
  } finally {
    rmSync(a, { force: true })
  }
}

export const DETAIL = {
  xiaohongshu: {
    label: '小红书',
    referer: 'https://www.xiaohongshu.com/',
    
    detailReady: (id) => {
      const n = window.__INITIAL_STATE__?.note?.noteDetailMap?.[id]?.note
      if (!n) return false
      return n.type === 'video'
        ? performance.getEntriesByType('resource').some((e) => /\.mp4/.test(e.name))
        : (n.imageList || []).length > 0
    },
    detailRead: (id) => {
      const map = window.__INITIAL_STATE__?.note?.noteDetailMap || {}
      const n = map[Object.keys(map).find((x) => x.startsWith(id))]?.note || {}
      const streams = Object.values(n.video?.media?.stream || {}).flat()
      const it = n.interactInfo || {}
      return {
        noteType: n.type === 'video' ? 'video' : 'image',
        imageUrls: (n.imageList || []).map((i) => i.urlDefault || i.url || '').filter(Boolean),
        videoUrl:
          performance.getEntriesByType('resource').map((e) => e.name).find((x) => /\.mp4\?/.test(x)) ||
          streams.map((s) => s.masterUrl).filter(Boolean).sort((a, b) => b.length - a.length)[0] ||
          '',
        audioUrl: '',
        title: n.title || '',
        desc: n.desc || '',
        tags: (n.tagList || []).map((t) => t?.name || '').filter(Boolean),
        timeMs: Number(n.time || n.lastUpdateTime || 0) || 0,
        likes: it.likedCount || '',
        collects: it.collectedCount || '',
        comments: it.commentCount || '',
        durationSec: Math.round(Number(n.video?.media?.stream?.duration || 0) / 1000) || 0,
      }
    },
  },

  douyin: {
    label: '抖音',
    referer: 'https://www.douyin.com/',
    
    waitUntil: 'commit',
    
    dash: true,
    
    detailReady: () => {
      
      
      const vids = [...document.querySelectorAll('video')]
      if (vids.some((v) => v.videoWidth > 0)) return true
      
      if (vids.some((v) => /\.mp3(\?|$)/i.test(v.currentSrc || ''))) return document.querySelectorAll('img').length > 6
      const res = performance.getEntriesByType('resource').map((e) => e.name)
      return res.some((n) => /media-video|\/video\/tos\/|mime_type=video_mp4/i.test(n)) || document.querySelectorAll('img').length > 6
    },
    detailRead: () => {
      const res = performance.getEntriesByType('resource').map((e) => e.name)
      
      const imgs = [...document.querySelectorAll('img')]
        .filter((i) => i.naturalWidth >= 400 && i.naturalHeight >= 400)
        .map((i) => i.currentSrc || i.src)
      
      let stat = null
      try {
        const stack = [window._ROUTER_DATA]
        while (stack.length && !stat) {
          const x = stack.pop()
          if (!x || typeof x !== 'object') continue
          if (x.statistics && typeof x.statistics === 'object') {
            stat = x
            break
          }
          for (const v of Object.values(x)) if (v && typeof v === 'object') stack.push(v)
        }
      } catch {}
      const domCount = (keys) => {
        for (const k of keys) {
          const el = document.querySelector(`[data-e2e="${k}"]`)
          if (!el) continue
          let node = el
          for (let up = 0; up < 4 && node; up++) {
            const m = String(node.innerText || '').replace(/\s+/g, ' ').trim().match(/^([\d.]+\s*[万千wW]?)$/)
            if (m && m[1] !== '0') return m[1].trim()
            node = node.parentElement
          }
        }
        return ''
      }
      const num = (v) => (v == null ? '' : String(v))
      const video = document.querySelector('video')
      const durSec = Math.round(Number(video?.duration) || Number(stat?.video?.duration || 0) / 1000) || 0
      
      const h1 = (document.querySelector('h1')?.innerText || '').replace(/\s+/g, ' ').trim()
      const extra = (stat?.textExtra || []).map((x) => x?.hashtag_name || '').filter(Boolean)
      const hashTags = [...new Set(
        [...document.querySelectorAll('a')]
          .filter((a) => /^#[^#\s]+$/.test((a.innerText || '').trim()))
          .map((a) => a.innerText.trim().slice(1)),
      )]
      
      
      const isVideo = !!video && video.videoWidth > 0
      const cur = video?.currentSrc || ''
      return {
        noteType: isVideo ? 'video' : 'image',
        videoUrl: isVideo
          ? ((cur && !/^blob:/.test(cur) ? cur : '') || res.find((n) => /media-video|\/video\/tos\/|mime_type=video_mp4/i.test(n)) || '')
          : '',
        audioUrl: res.find((n) => /media-audio|mime_type=audio_mp4/i.test(n)) || '',
        imageUrls: [...new Set(imgs)],
        title: stat?.title || '',
        desc: stat?.desc || h1,
        tags: extra.length ? extra : hashTags,
        timeMs: Number(stat?.create_time || 0) * 1000,
        likes: stat ? num(stat.statistics.digg_count) : domCount(['video-player-digg']),
        collects: stat ? num(stat.statistics.collect_count) : domCount(['video-player-collect']),
        comments: stat ? num(stat.statistics.comment_count) : domCount(['feed-comment-icon', 'comment-count']),
        durationSec: durSec,
      }
    },
  },
}


export async function readNoteDetail(page, platform, { link, id, format }) {
  const impl = DETAIL[platform]
  const empty = { noteType: format === 'video' ? 'video' : 'image', imageUrls: [], videoUrl: '', audioUrl: '', title: '', desc: '', tags: [], timeMs: 0 }
  try {
    await page.goto(link, { waitUntil: impl.waitUntil || 'load', timeout: 30000 })
  } catch {}
  let src = empty
  try {
    await page.waitForFunction(impl.detailReady, id, { timeout: 15000, polling: 1000 })
    src = (await page.evaluate(impl.detailRead, id)) || empty
  } catch {}
  if (src.noteType !== 'video') return src
  
  
  let waited = 0
  const enough = () => !!src.videoUrl && (!impl.dash || !!src.audioUrl || waited > 0)
  const refresh = async () => { src = (await page.evaluate(impl.detailRead, id)) || src }
  for (const wake of ['space', 'click', 'click', 'click']) {
    if (enough()) break
    
    if (src.videoUrl) {
      await page.waitForTimeout(800)
      waited++
      await refresh()
      continue
    }
    try {
      if (wake === 'space') {
        await page.keyboard.press('Space')
      } else {
        const box = await page.evaluate(() => {
          const v = document.querySelector('video')
          if (!v || v.paused === false) return null
          const r = v.getBoundingClientRect()
          return { x: r.x, y: r.y, w: r.width, h: r.height }
        })
        if (box && box.w > 0) await page.mouse.click(box.x + box.w / 2, Math.min(box.y + box.h / 2, 700), { label: '唤醒播放器' })
      }
    } catch {}
    await page.waitForTimeout(3000)
    waited++
    await refresh()
  }
  return src
}


export async function captureNoteSource(page, platform, card, dirRel, { root = MEDIA_HUB_ROOT, maxBytes = MAX_SOURCE_BYTES } = {}) {
  const impl = DETAIL[platform]
  const src = await readNoteDetail(page, platform, card)
  if (src.videoUrl) {
    const res = await downloadVideoSource(src, dirRel, impl.referer, root, maxBytes)
    return res.ok ? { ...src, videoFile: `${dirRel}/source.mp4`, muted: !!res.muted } : { ...src, error: res.error }
  }
  
  if (src.noteType === 'video') return { ...src, error: '详情页未返回视频链接' }
  const pages = await downloadPages(src.imageUrls, dirRel, root, maxBytes)
  return pages ? { ...src, sourceImages: dirRel, pages } : { ...src, error: '详情页未返回逐页原图' }
}
