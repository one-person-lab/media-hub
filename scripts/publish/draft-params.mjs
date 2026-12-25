import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { storeDir } from '../data-root.mjs'

export function publishParamPath(accountKey = '') {
  if (!/^[\w-]+$/.test(accountKey)) throw new Error('请先选择发布账号')
  return join(storeDir(), 'publish', `${accountKey}.json`)
}

export function storePublishParams(payload) {
  const path = publishParamPath(payload.accountKey)
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = join(dirname(path), `.${randomUUID()}.tmp`)
  try {
    writeFileSync(temp, JSON.stringify(payload), { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
    return path
  } finally {
    rmSync(temp, { force: true })
  }
}

// 浏览器子进程只接收本次任务的文件。正常结束、取消和启动失败都清理同一个目录。
export function temporaryPublishParams(payload) {
  let base = tmpdir()
  if (!existsSync(base)) {
    try { mkdirSync(base, { recursive: true, mode: 0o700 }) } catch { base = '/tmp' }
  }
  const dir = mkdtempSync(join(base, 'loop-draft-'))
  const path = join(dir, 'draft.json')
  const clear = () => rmSync(dir, { recursive: true, force: true })
  try {
    writeFileSync(path, JSON.stringify(payload), { flag: 'wx', mode: 0o600 })
    return { path, clear }
  } catch (error) {
    clear()
    throw error
  }
}

export function readPublishParams(root, platform) {
  let path = process.env.MEDIA_HUB_PUBLISH_JSON
  if (!path) {
    const index = process.argv.indexOf('--payload')
    if (index >= 0) path = process.argv[index + 1]
  }
  if (!path) {
    const rows = JSON.parse(readFileSync(join(root, 'config/accounts.json'), 'utf8'))
    const accounts = rows.filter((a) => a.platform === platform)
    if (accounts.length !== 1) throw new Error('请从创作台选择目标账号后重试')
    path = publishParamPath(accounts[0].key)
  }
  const payload = JSON.parse(readFileSync(path, 'utf8'))
  if (!payload.accountKey || !payload.account || (platform && payload.platform !== platform)) {
    throw new Error('无法核对目标账号，请从创作台重新保存草稿')
  }
  return payload
}
