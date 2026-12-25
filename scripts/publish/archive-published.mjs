
import { spawnSync } from 'node:child_process'
import { nodeExecutable, nodeEnv } from '../desktop/node-runtime.mjs'

import {
  buildArchive, writeArchive, readArchive, readGenerated,
  contentRootOf, staleScheduled, localDayNow, planMoves, applyMoves,
} from './published-archive-core.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()

const args = process.argv.slice(2)
const contentRoot = contentRootOf(ROOT)

const argOf = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}


function rebuildData() {
  const r = spawnSync(nodeExecutable, ['scripts/build-data.mjs'], {
    cwd: ROOT, windowsHide: true,
    env: { ...nodeEnv(), MEDIA_HUB_ROOT: ROOT },
    encoding: 'utf8',
  })
  if (r.status !== 0) {
    const tail = `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n').slice(-5).join('\n')
    throw new Error(`gen:data 重建失败（exit ${r.status}）：${tail.slice(0, 300)}`)
  }
}

if (args.includes('--stale')) {
  const days = Number(argOf('--stale')) || 7
  const stale = staleScheduled(readGenerated(ROOT), readArchive(contentRoot), days)
  console.log(`排期超过 ${days} 天仍未发布的稿：${stale.length} 条`)
  for (const a of stale) console.log(`  ${a.date} | ${a.account} | ${a.title}`)
} else if (args.includes('--week')) {
  const anchor = argOf('--week') || localDayNow()
  const end = new Date(`${anchor}T00:00:00`)
  const start = new Date(end)
  start.setDate(start.getDate() - 7)
  const lo = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`
  const rows = readArchive(contentRoot).filter((r) => {
    const day = r.publishedAt.slice(0, 10)
    return day >= lo && day <= anchor
  })
  const countBy = {}
  for (const r of rows) countBy[r.account] = (countBy[r.account] || 0) + 1
  console.log(`${lo} ~ ${anchor} 发布 ${rows.length} 条：${Object.entries(countBy).map(([k, v]) => `${k} ${v}`).join('、') || '无'}`)
  for (const r of rows) console.log(`  ${r.publishedAt} | ${r.account} | ${r.title} | ${r.url || '无链接'}`)
} else if (args.includes('--dry-run')) {
  
  const data = readGenerated(ROOT)
  const moves = planMoves(data)
  const records = buildArchive(data)
  const byAccount = {}
  for (const m of moves) byAccount[m.account] = (byAccount[m.account] || 0) + 1
  console.log(`源稿待移入 已发布/稿件/：${moves.length} 篇（${Object.entries(byAccount).map(([k, v]) => `${k} ${v}`).join('、') || '无'}）`)
  for (const m of moves.slice(0, 200)) console.log(`  ${m.file} -> ${m.to}`)
  if (moves.length > 200) console.log(`  … 另有 ${moves.length - 200} 篇未列出`)
  const stale = staleScheduled(data, readArchive(contentRoot), 7)
  const staleBy = {}
  for (const s of stale) staleBy[s.account] = (staleBy[s.account] || 0) + 1
  console.log(`逾期未发布（排期超 7 天无证据）：${stale.length} 篇（${Object.entries(staleBy).map(([k, v]) => `${k} ${v}`).join('、') || '无'}）`)
  const voided = (data.articles || []).filter((a) => a.status === 'void')
  console.log(`作废留档：${voided.length} 篇`)
  console.log(`归档记录将写：${records.length} 条（dry-run 不落盘）`)
} else {
  const recordsOnly = args.includes('--records-only')
  rebuildData()
  let data = readGenerated(ROOT)
  const moves = recordsOnly ? [] : planMoves(data)
  const applied = applyMoves(contentRoot, moves)
  const moved = applied.filter((m) => m.action === 'moved' || m.action === 'dedup').length
  const conflicts = applied.filter((m) => m.action === 'conflict')
  for (const c of conflicts) console.log(`撞名未移动（两份稿同名不同内容，需人工处理）：${c.file} -> ${c.to}`)
  if (moved) {
    
    rebuildData()
    data = readGenerated(ROOT)
  }
  const records = buildArchive(data)
  const stat = writeArchive(contentRoot, records)
  console.log(`已发布归档：${stat.total} 条，新建 ${stat.created}、更新 ${stat.updated}、未变 ${stat.unchanged}`)
  console.log(recordsOnly
    ? '源稿移入已发布：未执行（--records-only，等存量复核）'
    : `源稿移入已发布：${moved} 篇${conflicts.length ? `，${conflicts.length} 篇撞名待人工` : ''}`)
}
