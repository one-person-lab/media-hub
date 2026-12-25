import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'


const dir = mkdtempSync(join(tmpdir(), 'mh-analytics-test-'))
process.env.MEDIA_HUB_STORE_DIR = dir
const { readUsers, writeUsers } = await import('./auth-core.mjs')
const A = await import('./analytics-core.mjs')
const C = await import('./credits-core.mjs')

const DAY = 24 * 3600 * 1000
const NOW = new Date(2026, 11, 12, 12, 0, 0).getTime()
let seq = 0

async function addUser(id) {
  const email = `${id}@t.dev`
  const users = readUsers()
  users[email] = { id, email, name: id, createdAt: new Date(NOW).toISOString() }
  await writeUsers(users)
  return id
}
const freshUser = async () => addUser(`u_${++seq}_${Math.random().toString(36).slice(2, 6)}`)

test('touchUser：首末次访问落字段，lastSeenAt 按天节流', async () => {
  const u = await freshUser()
  A.touchUser(u, NOW)
  let m = A.userMetaOf(u)
  assert.ok(m.firstSeenAt)
  const last1 = m.lastSeenAt
  A.touchUser(u, NOW + 3600 * 1000) 
  m = A.userMetaOf(u)
  assert.equal(m.lastSeenAt, last1)
  A.touchUser(u, NOW + DAY) 
  m = A.userMetaOf(u)
  assert.notEqual(m.lastSeenAt, last1)
  assert.equal(m.firstSeenAt, new Date(NOW).toISOString())
})

test('markSignupSource / markClientSource：只在首次写入', async () => {
  const u = await freshUser()
  A.markSignupSource(u, { utm_source: 'xhs', utm_medium: 'social', ref: 'INV-TEST' }, NOW)
  A.markClientSource(u, 'desktop')
  let m = A.userMetaOf(u)
  assert.equal(m.signupSource.source, 'xhs')
  assert.equal(m.signupSource.ref, 'INV-TEST')
  assert.equal(m.clientSource, 'desktop')
  A.markSignupSource(u, { utm_source: 'overwrite' }, NOW)
  A.markClientSource(u, 'XHS1')
  m = A.userMetaOf(u)
  assert.equal(m.signupSource.source, 'xhs')
  assert.equal(m.clientSource, 'desktop')
})

test('邀请码：生成、拼链接、绑定防自邀与重复绑定', async () => {
  const inviter = await freshUser()
  const invitee = await freshUser()
  const code = A.inviteCodeOf(inviter)
  assert.match(code, /^INV-[A-Z0-9]{8}$/)
  assert.equal(A.inviteCodeOf(inviter), code) 
  const url = A.inviteUrlOf(inviter)
  assert.ok(url.includes(`ref=${code}`))
  assert.ok(url.includes('utm_source=invite'))
  
  assert.equal(A.bindInvite(invitee, 'INV-NOPE00').ok, false)
  assert.equal(A.bindInvite(inviter, code).ok, false)
  const b = A.bindInvite(invitee, code)
  assert.equal(b.ok, true)
  assert.equal(b.inviterId, inviter)
  assert.equal(A.userMetaOf(invitee).invitedBy, inviter)
  const again = A.bindInvite(invitee, code)
  assert.equal(again.ok, true)
  assert.equal(again.already, true)
})

test('inviteCodeFromLogin：手填优先，邀请链接 ?ref= 兜底', async () => {
  const inviter = await freshUser()
  const other = await freshUser()
  const code = A.inviteCodeOf(inviter)
  const otherCode = A.inviteCodeOf(other)
  assert.equal(A.inviteCodeFromLogin({ inviteOrChannel: code }), code)
  assert.equal(A.inviteCodeFromLogin({ source: { ref: code } }), code)
  assert.equal(A.inviteCodeFromLogin({ inviteOrChannel: otherCode, source: { ref: code } }), otherCode)
  assert.equal(A.inviteCodeFromLogin({ inviteOrChannel: 'XHS1', source: { ref: 'not-a-code' } }), '')
  assert.equal(A.inviteCodeFromLogin({ source: { ref: 'INV-NOPE00' } }), '')
})

test('激活：首存草稿记 firstDraftAt，被邀请人首激活触发双向 +30 天', async () => {
  const inviter = await freshUser()
  const invitee = await freshUser()
  A.bindInvite(invitee, A.inviteCodeOf(inviter))
  
  const d = await A.markActivation(invitee, 'draft', NOW)
  assert.equal(d.ok, true)
  assert.equal(d.first, true)
  let m = A.userMetaOf(invitee)
  assert.equal(m.firstDraftAt, new Date(NOW).toISOString())
  assert.ok(m.activatedAt)
  
  const mi = C.memberStatus(invitee, NOW)
  const mv = C.memberStatus(inviter, NOW)
  assert.equal(mi.active, true)
  assert.equal(mi.cycle, 'invite')
  assert.equal(mv.active, true)
  assert.ok(Math.abs(new Date(mi.expiresAt).getTime() - (NOW + 30 * DAY)) < 60 * 1000)
  assert.equal(A.userMetaOf(inviter).inviteRewardDays, 30)
  
  const p = await A.markActivation(invitee, 'publish', NOW + DAY)
  assert.equal(p.first, false)
  m = A.userMetaOf(invitee)
  assert.equal(m.firstPublishAt, new Date(NOW + DAY).toISOString())
  assert.equal(C.memberStatus(invitee, NOW + DAY).expiresAt, mi.expiresAt)
  assert.equal(A.userMetaOf(inviter).inviteRewardDays, 30)
})

test('邀请奖励封顶：邀请人累计 360 天后不再发，被邀请人照常 +30', async () => {
  const inviter = await freshUser()
  const code = A.inviteCodeOf(inviter)
  
  for (let i = 0; i < 12; i++) {
    const e = await freshUser()
    A.bindInvite(e, code)
    await A.markActivation(e, 'draft', NOW + i)
  }
  assert.equal(A.userMetaOf(inviter).inviteRewardDays, 360)
  
  const late = await freshUser()
  A.bindInvite(late, code)
  await A.markActivation(late, 'draft', NOW + 100)
  assert.equal(A.userMetaOf(inviter).inviteRewardDays, 360)
  const m = C.memberStatus(late, NOW + 100)
  assert.equal(m.active, true)
  assert.ok(Math.abs(new Date(m.expiresAt).getTime() - (NOW + 100 + 30 * DAY)) < 60 * 1000)
})

test('早鸟码：生成、兑换 +90 天、同人限兑一次、一码一人', async () => {
  const g = A.generateEarlybirdCodes(5)
  assert.equal(g.ok, true)
  assert.equal(g.made, 5)
  const code = A.earlybirdStats().codes[0].code
  assert.match(code, /^EB-[0-9A-F]{10}$/)
  const u1 = await freshUser()
  const u2 = await freshUser()
  const r = await A.redeemEarlybird(u1, code.toLowerCase(), NOW) 
  assert.equal(r.ok, true)
  assert.equal(r.days, 90)
  const m = C.memberStatus(u1, NOW)
  assert.equal(m.active, true)
  assert.equal(m.cycle, 'earlybird')
  assert.equal(A.userMetaOf(u1).earlybirdRedeemed.code, code)
  
  const code2 = A.earlybirdStats().codes[1].code
  const again = await A.redeemEarlybird(u1, code2, NOW)
  assert.equal(again.ok, false)
  
  const stolen = await A.redeemEarlybird(u2, code, NOW)
  assert.equal(stolen.ok, false)
  
  assert.equal((await A.redeemEarlybird(u2, 'EB-NOPE', NOW)).ok, false)
})

process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }) } catch {  } })
