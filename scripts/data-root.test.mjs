import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import {
  storeDir, dataRoot, contentDir, metricsDir, pgConfigured, cosConfigured, resolveContentRoot,
  userWorkspaceRoot, safeUserId,
} from './data-root.mjs'
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { ensureUserWorkspace } from './user-workspace.mjs'


test('未设环境变量时 store 落在 ~/.config/media-hub', () => {
  const prev = { ...process.env }
  delete process.env.MEDIA_HUB_STORE_DIR
  delete process.env.MEDIA_HUB_DATA_ROOT
  assert.equal(storeDir(), join(homedir(), '.config', 'media-hub'))
  assert.equal(dataRoot(), storeDir())
  Object.assign(process.env, prev)
})

test('MEDIA_HUB_DATA_ROOT 时 content/metrics 挂在其下，store 为其子目录', () => {
  const prev = { ...process.env }
  delete process.env.MEDIA_HUB_STORE_DIR
  process.env.MEDIA_HUB_DATA_ROOT = '/var/lib/media-hub'
  assert.equal(dataRoot(), '/var/lib/media-hub')
  assert.equal(storeDir(), '/var/lib/media-hub/store')
  assert.equal(contentDir(), '/var/lib/media-hub/content')
  assert.equal(metricsDir(), '/var/lib/media-hub/metrics')
  Object.assign(process.env, prev)
  if (!prev.MEDIA_HUB_DATA_ROOT) delete process.env.MEDIA_HUB_DATA_ROOT
  if (prev.MEDIA_HUB_STORE_DIR) process.env.MEDIA_HUB_STORE_DIR = prev.MEDIA_HUB_STORE_DIR
  else delete process.env.MEDIA_HUB_STORE_DIR
})

test('pgConfigured / cosConfigured 认环境变量', () => {
  const prev = { ...process.env }
  delete process.env.DATABASE_URL
  delete process.env.COS_SECRET_ID
  assert.equal(pgConfigured({}), false)
  assert.equal(pgConfigured({ DATABASE_URL: 'postgres://x' }), true)
  assert.equal(cosConfigured({}), false)
  assert.equal(cosConfigured({
    COS_SECRET_ID: 'a', COS_SECRET_KEY: 'b', COS_BUCKET: 'c', COS_REGION: 'ap-guangzhou',
  }), true)
  Object.assign(process.env, prev)
})

test('resolveContentRoot：有 DATA_ROOT 走云端 content，否则仓内 content', () => {
  const prev = { ...process.env }
  process.env.MEDIA_HUB_DATA_ROOT = '/var/lib/media-hub'
  assert.equal(resolveContentRoot('/repo'), '/var/lib/media-hub/content')
  delete process.env.MEDIA_HUB_DATA_ROOT
  assert.equal(resolveContentRoot('/repo'), '/repo/content')
  Object.assign(process.env, prev)
  if (!prev.MEDIA_HUB_DATA_ROOT) delete process.env.MEDIA_HUB_DATA_ROOT
})

test('userWorkspaceRoot 按用户切开，脏字符收成安全名', () => {
  const prev = { ...process.env }
  process.env.MEDIA_HUB_DATA_ROOT = '/var/lib/media-hub'
  assert.equal(userWorkspaceRoot('u_abc'), '/var/lib/media-hub/users/u_abc')
  assert.equal(safeUserId('../evil/../x'), '___evil____x')
  assert.equal(userWorkspaceRoot('../evil'), '/var/lib/media-hub/users/___evil')
  Object.assign(process.env, prev)
  if (!prev.MEDIA_HUB_DATA_ROOT) delete process.env.MEDIA_HUB_DATA_ROOT
})

test('ensureUserWorkspace 建空壳，不造别人的内容', () => {
  const prev = { ...process.env }
  const dir = mkdtempSync(join(tmpdir(), 'mh-ws-'))
  process.env.MEDIA_HUB_DATA_ROOT = dir
  const root = ensureUserWorkspace('u_new')
  assert.equal(root, join(dir, 'users/u_new'))
  assert.ok(existsSync(join(root, 'content')))
  assert.ok(existsSync(join(root, 'metrics')))
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'config/accounts.json'), 'utf8')), [])
  assert.ok(Array.isArray(JSON.parse(readFileSync(join(root, 'generated.json'), 'utf8')).articles))
  rmSync(dir, { recursive: true, force: true })
  Object.assign(process.env, prev)
  if (!prev.MEDIA_HUB_DATA_ROOT) delete process.env.MEDIA_HUB_DATA_ROOT
})
