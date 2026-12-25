#!/usr/bin/env node

import { existsSync, mkdirSync, renameSync, readdirSync, cpSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataRoot } from './data-root.mjs'
import { ensureUserWorkspace } from './user-workspace.mjs'
import { findByEmail, findById, readUsers } from './auth-core.mjs'

function arg(name) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : ''
}

const email = arg('email')
const userArg = arg('user')
if (!email && !userArg) {
  console.error('用法：node scripts/migrate-shared-workspace.mjs --email=… 或 --user=u_…')
  process.exit(1)
}
if (!process.env.MEDIA_HUB_DATA_ROOT) {
  console.error('请先设 MEDIA_HUB_DATA_ROOT（例如 /var/lib/media-hub）')
  process.exit(1)
}

const owner = userArg ? findById(userArg) : findByEmail(email)
if (!owner) {
  console.error(`找不到号主：${userArg || email}`)
  console.error(`当前用户表有 ${Object.keys(readUsers()).length} 人`)
  process.exit(1)
}

const root = dataRoot()
const sharedContent = join(root, 'content')
const sharedMetrics = join(root, 'metrics')
const sharedAccounts = join(root, 'config/accounts.json')
const sharedGroups = join(root, 'config/account-groups.json')

const repoAccounts = join(process.cwd(), 'config/accounts.json')
const repoGroups = join(process.cwd(), 'config/account-groups.json')

const dest = ensureUserWorkspace(owner.id)
const destContent = join(dest, 'content')
const destMetrics = join(dest, 'metrics')

function nonEmptyDir(p) {
  if (!existsSync(p)) return false
  try {
    return readdirSync(p).length > 0
  } catch {
    return false
  }
}

if (nonEmptyDir(destContent) && existsSync(join(dest, '.migrated'))) {
  console.error(`目标已迁过：${dest}（有 .migrated）。若要重来先人工清掉该工作区。`)
  process.exit(1)
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const quarantine = join(root, `_shared-quarantine-${stamp}`)
mkdirSync(quarantine, { recursive: true })

console.log(`号主 ${owner.email || owner.name || owner.id}（${owner.id}）`)
console.log(`工作区 ${dest}`)

if (existsSync(sharedContent)) {
  const park = join(quarantine, 'content')
  renameSync(sharedContent, park)
  cpSync(park, destContent, { recursive: true })
  console.log(`content → ${destContent}（源进隔离区 ${park}）`)
} else {
  console.log('共享 content/ 不存在，跳过')
}

if (existsSync(sharedMetrics)) {
  
  mkdirSync(destMetrics, { recursive: true })
  for (const name of readdirSync(sharedMetrics)) {
    if (name === 'server.json' || name === 'auto-run-lock.json') continue
    const from = join(sharedMetrics, name)
    const to = join(destMetrics, name)
    try {
      renameSync(from, to)
    } catch {
      cpSync(from, to, { recursive: true })
      rmSync(from, { recursive: true, force: true })
    }
  }
  console.log(`metrics 业务文件 → ${destMetrics}`)
}

function takeAccounts(src, destName) {
  if (!existsSync(src)) return false
  const destFile = join(dest, 'config', destName)
  mkdirSync(join(dest, 'config'), { recursive: true })
  cpSync(src, destFile)
  const park = join(quarantine, destName)
  try {
    renameSync(src, park)
  } catch {
    cpSync(src, park)
  }
  console.log(`${destName} → ${destFile}`)
  return true
}

if (!takeAccounts(sharedAccounts, 'accounts.json')) {
  takeAccounts(repoAccounts, 'accounts.json')
}
if (!takeAccounts(sharedGroups, 'account-groups.json')) {
  takeAccounts(repoGroups, 'account-groups.json')
}

writeFileSync(join(dest, '.migrated'), `${new Date().toISOString()}\n${owner.id}\n`, { mode: 0o600 })
mkdirSync(join(root, 'content'), { recursive: true })
console.log('完成。共享 content/ 已清空占位；隔离备份在', quarantine)
console.log('下一步：邮箱登录后点「绑定微信」，两边进同一工作区。')
