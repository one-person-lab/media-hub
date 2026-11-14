#!/usr/bin/env node
/**
 * 登录态速检：不开浏览器，拿号库里那套 cookie 直接问平台接口，几秒判完谁登着谁掉了。
 *
 *   node scripts/login-probe.mjs [--only xiaohongshu,mp]
 *
 * 为什么要它：授权页那颗「重新检测」原来只能叫发布核对发布结果（publish-check），它要开 Ego Lite、
 * 逐号换登录态，一轮几分钟；人点完授权紧接着按下一颗就得等它。判登录态其实不必开浏览器——
 * 小红书与抖音的后台自报接口、公众号的首页 token + 发表记录，带 cookie 就能直连问出来
 * （2026-11-05 实测）。判据与合并都写在 login-probe-core.mjs，这里只做 IO。
 *
 * 快手与视频号不在这里判：它们的读数只出现在页面自己发的请求里，直连问不到，
 * 那两个账号照旧叫 publish-check 开浏览器。产物也只有 login-state.json 一份——
 * 已发布列表仍由 publish-check 落 metrics/raw/，速检不冒充成一次数据采集。
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readVaultFull } from './cookie-vault.mjs'
import { saveAvatar } from './account-avatar.mjs'
import { plan, step, stopRequested } from './sync-step.mjs'
import { isDirect, headersFor, probeAccount, mergeLoginDoc } from './login-probe-core.mjs'

const ROOT = join(import.meta.dirname, '..')
const onlyAt = process.argv.indexOf('--only')
const only = onlyAt < 0 ? [] : String(process.argv[onlyAt + 1] || '').split(',').map((s) => s.trim()).filter(Boolean)

const ACCTS = JSON.parse(readFileSync(join(ROOT, 'config/accounts.json'), 'utf8'))
const targets = ACCTS.filter((a) => !only.length || only.includes(a.key) || only.includes(a.id))
const skipped = targets.filter((a) => !isDirect(a.platform))
const runnable = targets.filter((a) => isDirect(a.platform))

/** 直连的一问：地址 + 头，回状态、Location（302 那一跳的落点）与原文。
 *  redirect 一律 manual：平台把人弹回登录页时，那一跳的落点就是「掉线」的唯一凭据。 */
async function get(url, { headers = {}, redirect = 'manual' } = {}) {
  try {
    const res = await fetch(url, { headers, redirect })
    const body = res.body ? await res.text() : ''
    return {
      status: res.status,
      body,
      location: res.headers.get('location') || '',
      headers: Object.fromEntries(res.headers.entries()),
    }
  } catch (e) {
    throw new Error(`请求没发出去：${String(e?.message ?? e).slice(0, 120)}`)
  }
}

const loginPath = join(ROOT, 'metrics/login-state.json')
let doc = { checkedAt: null, platforms: {} }
try {
  const prev = JSON.parse(readFileSync(loginPath, 'utf8'))
  if (prev?.platforms) doc = prev
} catch { /* 还没体检过 */ }

plan(runnable.map((a) => a.platform))

const rows = await Promise.all(
  runnable.map(async (a) => {
    const row = await probeAccount(a, {
      get,
      jar: readVaultFull(a.key, ROOT),
      rivals: ACCTS.filter((x) => x.platform === a.platform),
    })
    /** 头像：认得出本人且站内还没存过这张圆图时才搬——与 publish-check 同一道闸，
     *  没认到本人就搬等于把别人的照片挂到这一行上。 */
    if (row.state === 'ok' && row.avatarUrl && !doc.platforms[a.id]?.avatar) {
      const saved = await saveAvatar(row.avatarUrl, a.key, ROOT)
      if (saved) row.avatar = saved
    }
    return { acct: a, row }
  })
)

const checkedAt = new Date().toISOString()
for (const { acct, row } of rows) {
  step(acct.platform, row.state === 'ok' ? 'ok' : row.state === 'skip' ? 'skip' : 'error', {
    ...(row.count == null ? {} : { count: row.count }),
    note: row.state === 'ok' ? row.evidence || row.account || '登着' : row.error || '',
  })
}

const next = mergeLoginDoc(doc, rows, checkedAt)
writeFileSync(`${loginPath}.tmp`, JSON.stringify(next, null, 2) + '\n')
renameSync(`${loginPath}.tmp`, loginPath)

const summary = Object.fromEntries(rows.map(({ acct, row }) => [acct.id, row.state]))
const toFix = rows.filter(({ row }) => row.state !== 'ok').map(({ acct, row }) => `${acct.id}：${row.error || row.state}`)
console.log(JSON.stringify({
  checkedAt,
  结果: summary,
  ...(skipped.length ? { 仍要走浏览器: skipped.map((a) => a.id) } : {}),
  ...(toFix.length ? { 要处理: toFix } : {}),
}, null, 1))

if (stopRequested()) process.exitCode = 3
else if (rows.some(({ row }) => row.state !== 'ok')) process.exitCode = 2
