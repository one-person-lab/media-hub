#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { commitTitle, pickRemotes, planBackup } from './backup-core.mjs'
import { localDay } from './day-core.mjs'
import { stopRequested } from './sync-step.mjs'
import { STOPPED_TEXT } from './run-jobs.mjs'

const ROOT = join(import.meta.dirname, '..')
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : ''
}
const has = (name) => process.argv.includes(`--${name}`)
const log = (line) => console.log(`[backup] ${line}`)

const git = (args, opts = {}) => {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...opts })
  } catch (e) {
    const detail = String(e.stderr || e.stdout || e.message || '').trim().split('\n').slice(-3).join(' / ')
    throw new Error(`git ${args[0]} 没成功：${detail}`)
  }
}


const trackedChanges = () =>
  git(['diff', '--name-only', '-z', 'HEAD']).split('\0').filter(Boolean).map((path) => ({ path }))


const newFiles = () => git(['ls-files', '--others', '--exclude-standard', '-z'])
  .split('\0').filter(Boolean)
  .map((path) => {
    try { return { path, bytes: statSync(join(ROOT, path)).size } } catch { return { path, bytes: 0 } }
  })

const clock = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

function main() {
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).trim()
  if (branch === 'HEAD') {
    log('请先切换到要备份的分支，再运行备份。')
    process.exitCode = 1
    return
  }

  const dryRun = has('dry-run')
  const tracked = trackedChanges()
  const untracked = newFiles()
  const plan = planBackup({ tracked, untracked })

  log(`内容改动 ${plan.stage.length} 个文件`
    + (plan.skip.length ? ` · 跳过太大的新文件 ${plan.skip.length} 个（${plan.skip.join('、')}）` : '')
    + (plan.code.length ? ` · 代码改动 ${plan.code.length} 个不在这次数据里（那是人写的，自己提交）` : ''))
  if (!dryRun && plan.code.length) {
    for (const p of plan.code.slice(0, 5)) log(`  留在工作区：${p}`)
  }

  const now = new Date()
  let committed = false
  if (plan.changed) {
    if (dryRun) {
      log(`试运行：本该提交 ${plan.stage.length} 个文件`)
    } else {
      git(['add', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: plan.stage.join('\0') + '\0' })
      const title = arg('message') || commitTitle({ day: localDay(now), clock: clock(now), files: plan.stage.length })
      git(['commit', '-m', title])
      committed = true
      log(`已拍数据：${title}`)
    }
  } else {
    log('内容没改动')
  }

  const available = git(['remote']).split('\n').map((r) => r.trim()).filter(Boolean)
  const requested = (arg('remotes') || process.env.WORKBENCH_BACKUP_REMOTES || '')
    .split(',').map((s) => s.trim()).filter(Boolean)
  const wanted = requested.length ? requested : ['origin']
  const picked = pickRemotes(requested.length ? wanted : wanted.filter((r) => available.includes(r)), available)
  if (!picked.ok) {
    log(picked.error)
    process.exitCode = 1
    return
  }
  for (const r of wanted.filter((x) => !available.includes(x))) {
    log(`这一腿本机还没配：${r} —— git remote add ${r} <地址>`)
  }

  let failed = []
  for (const remote of picked.remotes) {
    
    if (stopRequested()) { log(`${STOPPED_TEXT}，剩下的远端这轮不推`); process.exitCode = 3; return }
    if (dryRun) { log(`试运行：本该推 ${remote}/${branch}`); continue }
    let ahead = -1
    try {
      
      ahead = Number(git(['rev-list', '--count', `${remote}/${branch}..HEAD`], { stdio: ['ignore', 'pipe', 'ignore'] }).trim())
    } catch {  }
    if (!committed && ahead === 0) { log(`${remote}/${branch} 已经是最新的，跳过`); continue }
    try {
      git(['push', remote, `HEAD:refs/heads/${branch}`], { stdio: 'pipe' })
      log(`已推 ${remote}/${branch}`)
    } catch (e) {
      failed.push(remote)
      log(`${e.message}（${remote} 这次没推上去，数据已经拍在本机，下次或手动再推）`)
    }
  }
  if (failed.length) process.exitCode = 1
}

try {
  main()
} catch (e) {
  log(e.message)
  process.exitCode = 1
}
