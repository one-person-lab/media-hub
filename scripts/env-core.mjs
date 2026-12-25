#!/usr/bin/env node

import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { MEDIA_HUB_ROOT, vendorBinDir, toolBin } from './collect-note-core.mjs'
import { checkTool, REQUIRED_TOOLS, HOST_ARCH } from './fetch-binaries.mjs'
import { WHISPER_MODEL } from './capture-script.mjs'

const ROOT = MEDIA_HUB_ROOT

function sizeHuman(p) {
  try {
    const b = statSync(p).size
    return b >= 1048576 ? `${Math.round(b / 1048576)} MB` : `${Math.round(b / 1024)} KB`
  } catch { return '' }
}


export function justVersion(line) {
  return String(line || '').split(/\s+(?:Copyright|LLVM|clang)/)[0].trim()
}


export function hasCli(name) {
  if (existsSync(join(vendorBinDir({ root: ROOT }), name))) return true
  if (toolBin(name) !== name) return true
  return [...(process.env.PATH || '').split(':'), join(homedir(), '.local/bin')]
    .some((dir) => dir && existsSync(join(dir, name)))
}


export async function checkEnv({ root = ROOT } = {}) {
  const video = []
  for (const t of REQUIRED_TOOLS) {
    const r = await checkTool(HOST_ARCH, t)
    video.push({
      id: t,
      label: t === 'ffmpeg' ? '视频处理引擎 (ffmpeg)' : '媒体信息读取 (ffprobe)',
      use: t === 'ffmpeg' ? '视频渲染、转码与抽帧' : '读取视频时长与分辨率',
      state: r.ready ? 'ready' : 'missing',
      note: r.ready ? justVersion(r.version) : r.reason === 'invalid' ? r.detail : '待下载',
    })
  }

  const ocrBin = join(vendorBinDir({ root: ROOT }), 'ocr')
  const ocr = existsSync(ocrBin) ? ocrBin : join(ROOT, 'tools/ocr')
  const hasEmbeddedBrowser = Boolean(process.env.MEDIA_HUB_EMBEDDED_BROWSER_URL)
  const hasBrowser = hasEmbeddedBrowser || hasCli('ego-browser')
  const hasWhisper = hasCli('whisper-cli') && existsSync(WHISPER_MODEL)
  const hasRemotion = existsSync(join(ROOT, 'videos/promo-video-mediahub/node_modules'))

  return {
    ok: true,
    arch: HOST_ARCH,
    groups: [
      {
        id: 'core',
        title: '核心运行时',
        task: 'fetch-bin',
        on: '已就绪',
        off: '待安装',
        items: [
          {
            id: 'ego',
            label: '内置隔离浏览器',
            use: '多账号登录隔离、草稿保存与自动发布',
            state: hasBrowser ? 'ready' : 'missing',
            note: hasEmbeddedBrowser ? '客户端已内置，免额外安装' : (hasBrowser ? '外部浏览器组件已就绪' : '需要安装浏览器组件'),
          },
          ...video,
        ],
      },
      {
        id: 'optional',
        title: '可选扩展能力',
        optional: true,
        on: '已启用',
        off: '按需启用',
        items: [
          {
            id: 'ocr',
            label: '画面字幕识别',
            use: '提取视频画面中的内嵌字幕',
            state: existsSync(ocr) ? 'ready' : 'missing',
            optional: true,
            note: existsSync(ocr) ? sizeHuman(ocr) : '首次使用时自动初始化',
          },
          {
            id: 'whisper',
            label: '无字幕语音转写',
            use: '将纯口播视频自动转为文字逐字稿',
            state: hasWhisper ? 'ready' : 'missing',
            optional: true,
            note: hasWhisper ? sizeHuman(WHISPER_MODEL) : '未安装本地语音转写组件（不影响常规创作）',
          },
          {
            id: 'remotion',
            label: '横屏宣传片引擎',
            use: '渲染品牌宣传片与动效模板',
            state: hasRemotion ? 'ready' : 'missing',
            optional: true,
            note: hasRemotion ? '已就绪' : '未启用（不影响图文与常规视频创作）',
          },
        ],
      },
    ],
  }
}
