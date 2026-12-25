import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CODE_ONLY, prepareInstallation } from '../electron/install.cjs'
import { copyDesktopShell } from './desktop/app-shell.mjs'
import { nodeEnv, nodeExecutable } from './desktop/node-runtime.mjs'

const root = join(import.meta.dirname, '..')
const file = (base, name) => readFileSync(join(base, name), 'utf8')
function put(base, name, value) {
  const path = join(base, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value)
}
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'loop-desktop-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const data = join(dir, '用户数据')
  function build(version) {
    const seed = join(dir, '版本 ' + version)
    put(seed, 'build.json', JSON.stringify({ version, builtAt: '2026-12-19' }))
    for (const name of ['package.json', 'scripts/serve.mjs', 'scripts/build-data.mjs', 'dist/index.html', 'extension/manifest.json',
      'config/accounts.json', 'config/targets/nested.json', 'public/brand/logo.png', 'templates/cards/cover.html']) {
      put(seed, name, version)
    }
    for (const name of ['cos-nodejs-sdk-v5', 'pg', 'nodemailer', 'playwright-core', 'openfilm']) {
      put(seed, `node_modules/${name}/package.json`, version)
    }
    return seed
  }
  return { dir, data, old: build('1'), seed: build('2') }
}

test('升级时只替换程序，不删除作品、账号、模板、工具和历史记录', (t) => {
  for (const name of ['public', 'config', 'content', 'metrics', 'templates', 'forge', 'bin']) assert.ok(!CODE_ONLY.includes(name))
  for (const name of ['scripts', 'dist', 'node_modules']) assert.ok(CODE_ONLY.includes(name))
  const { data, old, seed } = fixture(t)
  prepareInstallation({ seed: old, data }).commit()
  const keep = ['content/作品.md', 'metrics/raw/昨日.json', 'public/brand/logo.png', 'config/accounts.json',
    'templates/cards/cover.html', 'config/targets/nested.json', 'bin/darwin-arm64/ffmpeg', 'forge/知识.md']
  for (const name of keep) put(data, name, '保留')
  put(seed, 'config/targets/new.json', '新增')
  put(seed, 'public/brand/new.png', '新增')
  const update = prepareInstallation({ seed, data })
  assert.equal(update.changed, true)
  update.commit()
  update.rollback()
  for (const name of keep) assert.equal(file(data, name), '保留')
  for (const name of ['config/targets/new.json', 'public/brand/new.png']) assert.equal(file(data, name), '新增')
  for (const name of ['scripts/serve.mjs', 'dist/index.html', 'node_modules/pg/package.json']) assert.equal(file(data, name), '2')
  assert.equal(prepareInstallation({ seed, data }).changed, false)
  assert.ok(!existsSync(join(data, '.loop-update')))
})

test('首次启动缺少版本记录也保留已有的账号和素材，同版本缺少依赖时自动补齐', (t) => {
  const { seed, data } = fixture(t)
  put(data, 'config/accounts.json', '旧账号')
  put(data, 'public/brand/logo.png', '旧素材')
  prepareInstallation({ seed, data }).commit()
  assert.equal(file(data, 'config/accounts.json'), '旧账号')
  assert.equal(file(data, 'public/brand/logo.png'), '旧素材')
  rmSync(join(data, 'node_modules/pg/package.json'))
  prepareInstallation({ seed, data }).commit()
  assert.equal(file(data, 'node_modules/pg/package.json'), '2')
})

test('安装包文件缺失或新服务无法启动时，旧程序、旧版本记录均可恢复', (t) => {
  const { seed, data, old } = fixture(t)
  prepareInstallation({ seed: old, data }).commit()
  const update = prepareInstallation({ seed, data })
  update.rollback()
  update.rollback()
  assert.equal(file(data, 'build.json'), file(old, 'build.json'))
  assert.equal(file(data, 'scripts/serve.mjs'), '1')
  rmSync(join(seed, 'scripts/serve.mjs'))
  assert.throws(() => prepareInstallation({ seed, data }), /安装包/)
  assert.equal(file(data, 'scripts/serve.mjs'), '1')
  assert.equal(file(data, 'build.json'), file(old, 'build.json'))
})

test('子进程升级未提交就退出，再次打开可回到上一版本并重新升级', (t) => {
  const { seed, data, old } = fixture(t)
  prepareInstallation({ seed: old, data }).commit()
  put(data, 'config/accounts.json', '账号')
  const result = spawnSync(nodeExecutable, ['-e', `
    const { prepareInstallation } = require('./electron/install.cjs')
    prepareInstallation(${JSON.stringify({ seed, data })})
    process.exit(31)
  `], { cwd: root, env: nodeEnv(), encoding: 'utf8', timeout: 10_000, windowsHide: true })
  assert.equal(result.status, 31, result.stderr)
  assert.equal(file(data, 'scripts/serve.mjs'), '2')
  assert.equal(prepareInstallation({ seed: old, data }).changed, false)
  assert.equal(file(data, 'scripts/serve.mjs'), '1')
  assert.equal(file(data, 'config/accounts.json'), '账号')
  prepareInstallation({ seed, data }).commit()
  assert.equal(file(data, 'scripts/serve.mjs'), '2')
})

test('切换时旧目录已移出而新目录未写入，下次启动自动复原', (t) => {
  const { data, old } = fixture(t)
  prepareInstallation({ seed: old, data }).commit()
  const work = join(data, '.loop-update')
  put(work, 'rollback.json', JSON.stringify(CODE_ONLY))
  mkdirSync(join(work, 'previous'))
  renameSync(join(data, 'scripts'), join(work, 'previous/scripts'))
  assert.equal(prepareInstallation({ seed: old, data }).changed, false)
  assert.equal(file(data, 'scripts/serve.mjs'), '1')
})

test('升级遇到外部目录链接时停止，避免向其他位置写入', (t) => {
  const { dir, data, seed } = fixture(t)
  const external = join(dir, 'external')
  mkdirSync(external)
  mkdirSync(data)
  symlinkSync(external, join(data, 'config'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => prepareInstallation({ seed, data }), /目录权限/)
  assert.equal(existsSync(join(external, 'accounts.json')), false)
})

test('启动文件随客户端一起打包，单实例锁先于安装，开发环境变量不随包分发', (t) => {
  const { dir } = fixture(t)
  const appDir = join(dir, 'app')
  copyDesktopShell({ appDir, root, version: '1.0.0' })
  for (const name of ['install.cjs', 'tab-shell.mjs', 'tab-chrome.html', 'tab-preload.cjs']) {
    assert.equal(file(appDir, name), file(root, `electron/${name}`))
  }
  const main = file(appDir, 'main.cjs')
  assert.ok(main.includes('requestSingleInstanceLock()'))
  assert.ok(main.indexOf('requestSingleInstanceLock()') < main.indexOf('prepareInstallation({'))
  assert.equal(existsSync(join(appDir, 'env.json')), false)
  assert.equal(existsSync(join(appDir, 'main.mjs')), false)
})

test('开发版和安装包使用同一套桌面页签', () => {
  assert.match(file(root, 'electron/app-main.cjs'), /tab-shell\.mjs/)
  assert.match(readFileSync(join(root, 'electron', 'main.mjs'), 'utf8'), /tab-shell\.mjs/)
  for (const script of ['build-app.mjs', 'build-app-win.mjs']) {
    const build = readFileSync(join(root, 'scripts', script), 'utf8')
    assert.match(build, /copyDesktopShell\(/)
  }
})
