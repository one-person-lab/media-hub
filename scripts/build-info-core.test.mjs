import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  gitFromEnv, resolveGit, collectBuildInfo, writeBuildInfo, readBuildInfo,
  distBuiltAtMs, markBuildInfo, BUILD_INFO_FILE,
} from './build-info-core.mjs'

test('环境变量盖过本机 git，完整哈希裁短', () => {
  assert.equal(gitFromEnv({ MEDIA_HUB_GIT_SHA: '53feb6468ca4f3e00ed4c1fece939b8e2efc38a0' }), '53feb6468ca4')
  assert.equal(gitFromEnv({ GIT_COMMIT: 'abc1234' }), 'abc1234')
  assert.equal(gitFromEnv({ MEDIA_HUB_GIT_SHA: '53feb64', GIT_COMMIT: 'deadbee' }), '53feb64')
  assert.equal(gitFromEnv({}), '')
})

test('无环境变量时用本机短哈希；dirty 加后缀；都没有回空串', () => {
  assert.equal(resolveGit({
    env: {},
    root: '/tmp',
    run: (args) => (args[0] === 'rev-parse' ? 'abc1234' : ''),
    dirty: false,
  }), 'abc1234')
  assert.equal(resolveGit({
    env: {},
    root: '/tmp',
    run: () => 'abc1234',
    dirty: true,
  }), 'abc1234-dirty')
  assert.equal(resolveGit({
    env: { MEDIA_HUB_GIT_SHA: 'feedfac' },
    root: '/tmp',
    run: () => 'abc1234',
    dirty: true,
  }), 'feedfac-dirty')
  assert.equal(resolveGit({ env: {}, root: '/tmp', run: () => { throw new Error('no git') } }), '')
})

test('收集与读写同一份指纹', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-info-'))
  try {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '0.2.0' }))
    const info = collectBuildInfo(root, {
      env: { MEDIA_HUB_GIT_SHA: 'abc1234' },
      dirty: false,
      now: new Date('2026-11-15T11:22:33.000Z'),
    })
    assert.deepEqual(info, {
      version: '0.2.0',
      git: 'abc1234',
      builtAt: '2026-11-15T11:22:33.000Z',
    })
    writeBuildInfo(root, info)
    assert.deepEqual(readBuildInfo(root), info)
    assert.deepEqual(markBuildInfo(root, {
      env: { GIT_COMMIT: 'deadbee1' },
      dirty: true,
      now: new Date('2026-11-15T12:00:00.000Z'),
    }), {
      version: '0.2.0',
      git: 'deadbee1-dirty',
      builtAt: '2026-11-15T12:00:00.000Z',
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('产物时刻优先 build-info，其次旧 .build-time，再退 index.html', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-stamp-'))
  try {
    const dist = join(root, 'dist')
    mkdirSync(dist)
    writeFileSync(join(dist, 'index.html'), '<html></html>')
    const old = new Date('2026-11-01T00:00:00Z')
    const mid = new Date('2026-11-10T00:00:00Z')
    const neu = new Date('2026-11-15T00:00:00Z')
    utimesSync(join(dist, 'index.html'), old, old)
    assert.equal(distBuiltAtMs(root), old.getTime())

    writeFileSync(join(dist, '.build-time'), '')
    utimesSync(join(dist, '.build-time'), mid, mid)
    assert.equal(distBuiltAtMs(root), mid.getTime())

    writeFileSync(join(dist, BUILD_INFO_FILE), '{"version":"0.2.0","git":"x","builtAt":"2026-11-15T00:00:00.000Z"}\n')
    utimesSync(join(dist, BUILD_INFO_FILE), neu, neu)
    assert.equal(distBuiltAtMs(root), neu.getTime())
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
