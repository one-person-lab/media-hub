import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mh-ops-admin-test-'))
process.env.MEDIA_HUB_STORE_DIR = dir
process.env.OPS_ADMIN_TOKEN = 'test-ops-token'

const { readUsers, writeUsers } = await import('../auth-core.mjs')
const A = await import('../analytics-core.mjs')
const { handleOpsAdmin } = await import('./ops-admin.mjs')

function callAdmin(method, pathWithQuery, body = '') {
  let status = 0
  let payload = null
  const req = {
    method,
    headers: { authorization: 'Bearer test-ops-token' },
  }
  const url = new URL(`http://localhost${pathWithQuery}`)
  return handleOpsAdmin(req, {}, url, {
    json(_res, code, obj) {
      status = code
      payload = obj
    },
    readBody: async () => body,
  }).then(() => ({ status, payload }))
}

test('GET /api/admin/earlybird：不带 code 保持库存兼容，带 ?code= 返回 6 字段并支持大小写不敏感与 trim', async () => {
  const made = A.generateEarlybirdCodes(3)
  assert.equal(made.ok, true)
  const listRes = await callAdmin('GET', '/api/admin/earlybird')
  assert.equal(listRes.status, 200)
  assert.equal(listRes.payload.code, 0)
  assert.equal(listRes.payload.data.total, 3)
  assert.equal(listRes.payload.data.redeemed, 0)
  assert.equal(listRes.payload.data.codes.length, 3)

  const targetCode = listRes.payload.data.codes[0].code
  const singleRes = await callAdmin(
    'GET',
    `/api/admin/earlybird?code=${encodeURIComponent(`  ${targetCode.toLowerCase()}  `)}`,
  )
  assert.equal(singleRes.status, 200)
  assert.equal(singleRes.payload.code, 0)
  assert.deepEqual(Object.keys(singleRes.payload.data).sort(), [
    'batch',
    'code',
    'createdAt',
    'redeemedAt',
    'redeemedBy',
    'status',
  ])
  assert.equal(singleRes.payload.data.code, targetCode)
  assert.equal(singleRes.payload.data.batch, '')
  assert.ok(singleRes.payload.data.createdAt)
  assert.equal(singleRes.payload.data.redeemedAt, '')
  assert.equal(singleRes.payload.data.redeemedBy, '')
  assert.equal(singleRes.payload.data.status, 'unused')

  
  const users = readUsers()
  users['eb@t.dev'] = { id: 'u_eb_1', email: 'eb@t.dev', name: 'eb', createdAt: new Date().toISOString() }
  await writeUsers(users)
  const redeemRes = await A.redeemEarlybird('u_eb_1', targetCode, Date.parse('2026-12-13T00:00:00.000Z'))
  assert.equal(redeemRes.ok, true)

  const afterRes = await callAdmin('GET', `/api/admin/earlybird?code=${encodeURIComponent(targetCode)}`)
  assert.equal(afterRes.status, 200)
  assert.equal(afterRes.payload.data.code, targetCode)
  assert.equal(afterRes.payload.data.batch, '')
  assert.equal(afterRes.payload.data.redeemedBy, 'u_eb_1')
  assert.equal(afterRes.payload.data.redeemedAt, '2026-12-13T00:00:00.000Z')
  assert.equal(afterRes.payload.data.status, 'redeemed')

  
  const ebFile = join(dir, 'earlybird-codes.json')
  const raw = JSON.parse(readFileSync(ebFile, 'utf8'))
  const secondCode = listRes.payload.data.codes[1].code
  raw[secondCode].batch = 'launch-0.3.0'
  writeFileSync(ebFile, JSON.stringify(raw, null, 1))
  const batchRes = await callAdmin('GET', `/api/admin/earlybird?code=${encodeURIComponent(secondCode)}`)
  assert.equal(batchRes.status, 200)
  assert.equal(batchRes.payload.data.batch, 'launch-0.3.0')
  assert.equal(batchRes.payload.data.status, 'unused')

  
  const missRes = await callAdmin('GET', '/api/admin/earlybird?code=EB-DOESNOTEXIST')
  assert.equal(missRes.status, 404)
  assert.equal(missRes.payload.code, 404)
  assert.equal(missRes.payload.error, 'earlybird_not_found')
})

process.on('exit', () => {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {  }
})
