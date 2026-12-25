#!/usr/bin/env node

import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

export const DOWNLOAD_PREFIX = '/__download/'
const CONFIG = 'config/downloads.json'
const RELEASE = 'release'

const SAFE_NAME = /^[A-Za-z0-9._-]+\.(dmg|zip|exe|msi)$/

const humanSize = (bytes) =>
  bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB`
    : bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`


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
        
        available: !!i.url || onDisk,
      }
    })
}


export function allowedDownload(root, name) {
  if (!SAFE_NAME.test(name) || basename(name) !== name) return ''
  const cfg = readDownloadConfig(root)
  if (!cfg.items.some((i) => i && i.file === name)) return ''
  const path = join(root, RELEASE, name)
  return existsSync(path) && statSync(path).isFile() ? path : ''
}
