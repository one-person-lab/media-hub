#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { buildSeed } from './app-seed.mjs'
import { copyDesktopShell } from './desktop/app-shell.mjs'

const ROOT = join(import.meta.dirname, '..')
const NAME = '创作者增长平台'
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
const ELECTRON_VERSION = JSON.parse(readFileSync(join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version
const OFFICIAL = process.env.WORKBENCH_OFFICIAL === '1'
const CACHE = join(ROOT, 'tmp', 'app-build', 'cache')
const STAGE = join(ROOT, 'tmp', 'app-build-win32')


const FOLDER = 'Loop-Workbench'
const PACK = join(STAGE, FOLDER)
const OUT = join(ROOT, 'release', `mediahub-${VERSION}-win32-x64.zip`)
const NODE_DIR = 'node-v22.14.0-win-x64'
const say = (m) => console.log(`[build-app-win] ${m}`)
const sh = (file, args, opts = {}) => execFileSync(file, args, { stdio: 'inherit', ...opts })
const rmrf = (p) => {
  try {
    rmSync(p, { recursive: true, force: true })
  } catch {
    execFileSync('/bin/rm', ['-rf', p])
  }
}

const ELECTRON_ZIP = join(CACHE, `electron-v${ELECTRON_VERSION}-win32-x64.zip`)
const NODE_ZIP = join(CACHE, `${NODE_DIR}.zip`)
if (!existsSync(ELECTRON_ZIP)) throw new Error(`缺 ${ELECTRON_ZIP}：先下载 Electron 官方 win32-x64 zip`)
if (!existsSync(NODE_ZIP)) throw new Error(`缺 ${NODE_ZIP}：先下载 Node.js 官方 win-x64 zip`)
if (!existsSync(join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ 还没构建：先 npm run build')

rmrf(STAGE)
mkdirSync(PACK, { recursive: true })
say('解压 Electron 与 Node 运行时')
sh('/usr/bin/unzip', ['-q', '-o', ELECTRON_ZIP, '-d', PACK])
const NODE_TMP = join(ROOT, 'tmp', 'app-build', 'node-win')
rmrf(NODE_TMP)
mkdirSync(NODE_TMP, { recursive: true })
sh('/usr/bin/unzip', ['-q', '-o', NODE_ZIP, `${NODE_DIR}/node.exe`, '-d', NODE_TMP])

const RES = join(PACK, 'resources')
rmrf(join(RES, 'default_app.asar'))
rmrf(join(RES, 'default.asar'))
const APP_DIR = join(RES, 'app')
mkdirSync(join(APP_DIR, 'runtime'), { recursive: true })
copyDesktopShell({ root: ROOT, appDir: APP_DIR, version: VERSION })

cpSync(join(NODE_TMP, NODE_DIR, 'node.exe'), join(APP_DIR, 'runtime', 'node.exe'))

const SEED = join(RES, 'seed')
buildSeed({ root: ROOT, seed: SEED, platform: 'win32', arch: 'x64', version: VERSION, official: OFFICIAL })


const exe = join(PACK, 'electron.exe')
if (!existsSync(exe)) throw new Error('解压出来的 electron.exe 不在预期位置')
sh('/bin/mv', [exe, join(PACK, 'MediaHub.exe')])

say('压缩成 zip（约 250MB，慢一步）')
if (existsSync(OUT)) rmrf(OUT)
sh('/usr/bin/zip', ['-q', '-r', '-y', OUT, FOLDER], { cwd: STAGE })
say(`产物：${OUT}（${(statSync(OUT).size / 1048576).toFixed(0)}MB）`)
