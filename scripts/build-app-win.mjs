#!/usr/bin/env node
/**
 * 打 Windows 便携包（解压后双击 MediaHub.exe 即用），在 macOS 上也能出包。
 *
 * 为什么包里自带 node.exe：桌面壳启动时 serve.mjs 会 spawn('node', ['scripts/build-data.mjs'])
 * 生成 generated.json，没它界面读不到数据直接白屏。普通用户的机器不会装 Node.js，
 * 所以把 Node 运行时放进 resources/app/runtime，由 app-main.cjs 开机加进 PATH。
 *
 * 边界：这是便携包，不是安装程序（安装程序要在 Windows 上用 Squirrel 生成）。
 * 采集、存草稿要另装 ego-browser，视频渲染要另配 ffmpeg.exe；基础工作台不依赖这两样。
 *
 * 用法：node scripts/build-app-win.mjs
 * 依赖：tmp/app-build/cache/electron-v<Electron 版本>-win32-x64.zip
 *      tmp/app-build/cache/node-v22.14.0-win-x64.zip
 * 产物：release/mediahub-<版本>-win32-x64.zip
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSeed } from './app-seed.mjs'

const ROOT = join(import.meta.dirname, '..')
const NAME = '创作者增长平台'
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
const ELECTRON_VERSION = JSON.parse(readFileSync(join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version
const CACHE = join(ROOT, 'tmp', 'app-build', 'cache')
const STAGE = join(ROOT, 'tmp', 'app-build-win32')
// zip 里套一层产品目录：解压出来是一个文件夹，不会把 electron 的几十个 dll 散在下载目录里
// 纯 ASCII：macOS 的 zip 不写 UTF-8 文件名标记，中文目录在 Windows 解压会变乱码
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
cpSync(join(ROOT, 'electron', 'app-main.cjs'), join(APP_DIR, 'main.cjs'))
writeFileSync(join(APP_DIR, 'package.json'), JSON.stringify({ name: 'media-hub-app', version: VERSION, main: 'main.cjs' }, null, 1) + '\n')
// PATH 不能带构建机的 macOS 路径：Windows 上由主进程把包内 runtime 目录加进去
writeFileSync(join(APP_DIR, 'env.json'), JSON.stringify({ PATH: '', NODE: '' }) + '\n')
cpSync(join(NODE_TMP, NODE_DIR, 'node.exe'), join(APP_DIR, 'runtime', 'node.exe'))

const SEED = join(RES, 'seed')
buildSeed({ root: ROOT, seed: SEED, platform: 'win32', arch: 'x64', version: VERSION })

// 改个一眼认得出的名字；Electron 官方允许改 exe 名，resources 仍按同级目录找
const exe = join(PACK, 'electron.exe')
if (!existsSync(exe)) throw new Error('解压出来的 electron.exe 不在预期位置')
sh('/bin/mv', [exe, join(PACK, 'MediaHub.exe')])

say('压缩成 zip（约 250MB，慢一步）')
if (existsSync(OUT)) rmrf(OUT)
sh('/usr/bin/zip', ['-q', '-r', '-y', OUT, FOLDER], { cwd: STAGE })
say(`产物：${OUT}（${(statSync(OUT).size / 1048576).toFixed(0)}MB）`)
