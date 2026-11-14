#!/usr/bin/env node
/**
 * 桌面客户端安装包：一张清单三处共用（服务端能力读数、generated.json、演示站产物）。
 *
 * 包放在 release/ 下，不进 git、也不进 dist——183MB 的东西塞进前端产物只会拖慢每次构建。
 * 由 /__download/<文件名> 从服务端直接发出去，所以下载地址跟工作台同源，不用另找图床。
 * config/downloads.json 只声明「有哪些平台、文件叫什么」；文件大小、能不能下，每次现扫磁盘，
 * 没打出来的包不会在弹窗里摆一个点了没反应的按钮。
 *
 * 以后加 Windows / Intel 版：往 items 里加一行、把包放进 release/ 即可，界面自动多一栏。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

export const DOWNLOAD_PREFIX = '/__download/'
const CONFIG = 'config/downloads.json'
const RELEASE = 'release'
/** 只认清单里的纯文件名 + 安装包后缀：目录穿越、任意文件读取都挡在这一步 */
const SAFE_NAME = /^[A-Za-z0-9._-]+\.(dmg|zip|exe|msi)$/

const humanSize = (bytes) =>
  bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB`
    : bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`

/** 读清单：文件缺了就当一台包都没有，不让整份数据跟着崩 */
export function readDownloadConfig(root) {
  try {
    const cfg = JSON.parse(readFileSync(join(root, CONFIG), 'utf8'))
    return { version: '', items: Array.isArray(cfg.items) ? cfg.items : [], ...cfg }
  } catch {
    return { version: '', items: [] }
  }
}

function pkgVersion(root) {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version || ''
  } catch {
    return ''
  }
}

/**
 * 给界面的下载清单。baseUrl 只给静态站用：那份没有服务端路由，
 * 得把 /__download/… 拼成指向真工作台的绝对地址。
 */
export function downloadItems(root, { baseUrl = '' } = {}) {
  const cfg = readDownloadConfig(root)
  const version = cfg.version || pkgVersion(root)
  const origin = String(baseUrl || '').replace(/\/+$/, '')
  return cfg.items
    .filter((i) => i && SAFE_NAME.test(String(i.file || '')) && basename(String(i.file)) === i.file)
    .map((i) => {
      const path = join(root, RELEASE, i.file)
      const onDisk = existsSync(path) && statSync(path).isFile()
      const size = onDisk ? statSync(path).size : 0
      const url = i.url || `${origin}${DOWNLOAD_PREFIX}${i.file}`
      return {
        id: String(i.id || i.file),
        os: String(i.os || ''),
        arch: String(i.arch || ''),
        minOS: String(i.minOS || ''),
        version: String(i.version || version),
        fileName: i.file,
        url,
        size,
        sizeText: size ? humanSize(size) : '',
        // 外部直链（如以后放 Release）不依赖本机磁盘；本机那份必须真有文件才算可下
        available: !!i.url || onDisk,
      }
    })
}

/** 下载路由的文件白名单：只认清单声明过的名字，且文件真在 release/ 下 */
export function allowedDownload(root, name) {
  if (!SAFE_NAME.test(name) || basename(name) !== name) return ''
  const cfg = readDownloadConfig(root)
  if (!cfg.items.some((i) => i && i.file === name)) return ''
  const path = join(root, RELEASE, name)
  return existsSync(path) && statSync(path).isFile() ? path : ''
}
