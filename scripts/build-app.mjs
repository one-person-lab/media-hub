#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { buildSeed } from './app-seed.mjs'
import { copyDesktopShell } from './desktop/app-shell.mjs'

const ROOT = join(import.meta.dirname, '..')
const NAME = '创作者增长平台'
const VERSION = JSON.parse(readFileSync(`${ROOT}/package.json`, 'utf8')).version
const ELECTRON_VERSION = JSON.parse(readFileSync(join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version
const LOCAL_ARCH = process.arch === 'x64' ? 'x64' : 'arm64'
const argOf = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt
}
const ARCH = argOf('arch', LOCAL_ARCH)
if (!['arm64', 'x64'].includes(ARCH)) throw new Error(`不认识的架构：${ARCH}`)
const MIGRATE = process.argv.includes('--migrate')
const OFFICIAL = process.env.WORKBENCH_OFFICIAL === '1'
const SIGN_IDENTITY = process.env.WORKBENCH_SIGN_IDENTITY || '-'
const NOTARIZE = process.env.WORKBENCH_NOTARIZE === '1'
const STAGE = join(ROOT, 'tmp', `app-build-${ARCH}`)
const APP = join(STAGE, `${NAME}.app`)
const RES = join(APP, 'Contents', 'Resources')
const OUT = join(ROOT, 'release', `mediahub-${VERSION}-${ARCH}.dmg`)
const say = (m) => console.log(`[build-app] ${m}`)
const sh = (file, args) => execFileSync(file, args, { stdio: 'inherit' })

const rmrf = (p) => {
  try {
    rmSync(p, { recursive: true, force: true })
  } catch {
    execFileSync('/bin/rm', ['-rf', p])
  }
}
if (!existsSync(join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ 还没构建：先 npm run build')


function shellFor(arch) {
  if (arch === LOCAL_ARCH) {
    const local = join(ROOT, 'node_modules', 'electron', 'dist', 'Electron.app')
    if (existsSync(local)) return local
  }
  const zip = join(ROOT, 'tmp', 'app-build', 'cache', `electron-v${ELECTRON_VERSION}-darwin-${arch}.zip`)
  if (!existsSync(zip)) throw new Error(`没有 ${arch} 的 Electron 壳：先下载 ${zip}`)
  const dir = join(ROOT, 'tmp', 'app-build', `shell-darwin-${arch}`)
  if (!existsSync(join(dir, 'Electron.app'))) {
    mkdirSync(dir, { recursive: true })
    say(`解压 ${arch} 的 Electron 壳`)
    sh('/usr/bin/unzip', ['-q', '-o', zip, '-d', dir])
  }
  return join(dir, 'Electron.app')
}


rmrf(STAGE)
mkdirSync(STAGE, { recursive: true })
const SHELL = shellFor(ARCH)
say(`复制 Electron 壳（${ARCH}，约 300MB，慢一步）`)
cpSync(SHELL, APP, { recursive: true, verbatimSymlinks: true })



rmrf(join(RES, 'default_app.asar'))
rmrf(join(RES, 'default.asar'))
mkdirSync(join(RES, 'app'), { recursive: true })

copyDesktopShell({ root: ROOT, appDir: join(RES, 'app'), version: VERSION })

const SEED = join(RES, 'seed')
buildSeed({ root: ROOT, seed: SEED, platform: 'darwin', arch: ARCH, version: VERSION, official: OFFICIAL })


const headlessShell = (() => {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright')
  if (!existsSync(cache)) return ''
  const hit = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().at(-1)
  if (!hit) return ''
  const p = join(cache, hit, `chrome-headless-shell-mac-${LOCAL_ARCH}`, 'chrome-headless-shell')
  return existsSync(p) ? p : ''
})()
if (headlessShell) {
  const work = join(STAGE, 'icon')
  mkdirSync(work, { recursive: true })
  cpSync(join(ROOT, 'public', 'favicon.svg'), join(work, 'favicon.svg'))
  writeFileSync(join(work, 'icon.html'), '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}.w{width:1024px;height:1024px;display:flex;align-items:center;justify-content:center}img{width:820px;height:820px}</style><div class="w"><img src="favicon.svg"></div>')
  try {
    sh(headlessShell, ['--no-sandbox', '--headless', '--disable-gpu', '--default-background-color=00000000', '--hide-scrollbars', '--window-size=1024,1024', `--screenshot=${join(work, 'icon-1024.png')}`, `file://${join(work, 'icon.html')}`])
    const set = join(work, 'app.iconset')
    mkdirSync(set, { recursive: true })
    for (const s of [16, 32, 64, 128, 256, 512, 1024]) sh('/usr/bin/sips', ['-z', String(s), String(s), join(work, 'icon-1024.png'), '--out', join(set, `raw_${s}.png`)])
    const rename = { 16: 'icon_16x16', 32: 'icon_16x16@2x', 64: 'icon_32x32@2x', 128: 'icon_128x128', 256: ['icon_128x128@2x', 'icon_256x256'], 512: ['icon_256x256@2x', 'icon_512x512'], 1024: 'icon_512x512@2x' }
    for (const [s, to] of Object.entries(rename)) for (const n of [to].flat()) cpSync(join(set, `raw_${s}.png`), join(set, `${n}.png`))
    for (const f of readdirSync(set)) if (f.startsWith('raw_')) rmrf(join(set, f))
    sh('/usr/bin/iconutil', ['-c', 'icns', set, '-o', join(RES, 'app.icns')])
    say(`图标 app.icns ${(statSync(join(RES, 'app.icns')).size / 1024) | 0}KB`)
  } catch (e) {
    say(`图标没做成（用通用图标）：${String(e?.message || e).slice(0, 80)}`)
  }
} else {
  say('本机没有 chrome-headless-shell，跳过图标')
}


const PLIST = join(APP, 'Contents', 'Info.plist')
const plist = (key, type, value) => sh('/usr/bin/plutil', ['-replace', key, type, String(value), PLIST])
plist('CFBundleName', '-string', NAME)
plist('CFBundleDisplayName', '-string', NAME)
plist('CFBundleIdentifier', '-string', 'lab.oneperson.mediahub')
plist('CFBundleExecutable', '-string', 'MediaHub')
plist('CFBundleIconFile', '-string', 'app')
plist('CFBundleShortVersionString', '-string', VERSION)
plist('CFBundleVersion', '-string', VERSION)
plist('LSMinimumSystemVersion', '-string', '12.0')
cpSync(join(APP, 'Contents', 'MacOS', 'Electron'), join(APP, 'Contents', 'MacOS', 'MediaHub'))
rmrf(join(APP, 'Contents', 'MacOS', 'Electron'))


say(`签名（${SIGN_IDENTITY === '-' ? '本机临时签名' : SIGN_IDENTITY}）`)
if (SIGN_IDENTITY === '-') {
  sh('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', APP])
} else {
  const entitlements = join(ROOT, 'electron', 'entitlements.mac.plist')
  const base = ['--force', '--sign', SIGN_IDENTITY, '--timestamp', '--options', 'runtime', '--entitlements', entitlements]
  const files = []
  const bundles = [] 
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      const st = statSync(p)
      if (st.isDirectory()) {
        if (/\.(app|framework|xpc|appex)$/i.test(name)) bundles.push(p)
        walk(p)
      } else {
        files.push(p)
      }
    }
  }
  walk(APP)
  const isMachO = (p) => {
    try {
      return /Mach-O/.test(execFileSync('/usr/bin/file', ['-b', p], { encoding: 'utf8' }))
    } catch {
      return false
    }
  }
  const depth = (p) => p.split('/').length
  const bins = files.filter(isMachO).sort((a, b) => depth(b) - depth(a) || b.length - a.length)
  for (const bin of bins) {
    say(`  签 ${bin.slice(APP.length + 1)}`)
    sh('/usr/bin/codesign', [...base, bin])
  }
  for (const nested of bundles.sort((a, b) => depth(b) - depth(a))) {
    say(`  签包 ${nested.slice(APP.length + 1)}`)
    sh('/usr/bin/codesign', [...base, nested])
  }
  sh('/usr/bin/codesign', [...base, APP])
}


const dmgRoot = join(STAGE, 'dmg')
mkdirSync(dmgRoot, { recursive: true })
cpSync(APP, join(dmgRoot, `${NAME}.app`), { recursive: true, verbatimSymlinks: true })
try {
  sh('/usr/bin/hdiutil', ['create', '-volname', NAME, '-srcfolder', dmgRoot, '-ov', '-format', 'UDZO', OUT])
} catch (e) {
  say(`hdiutil 失败，.app 仍在 ${APP}：${String(e?.message || e).slice(0, 120)}`)
}
const size = existsSync(OUT) ? `${(statSync(OUT).size / 1048576).toFixed(0)}MB` : '—'
say(`产物：${OUT}（${size}）`)


if (NOTARIZE && existsSync(OUT)) {
  if (SIGN_IDENTITY === '-') throw new Error('公证必须用 Developer ID Application 签名：先设 WORKBENCH_SIGN_IDENTITY')
  sh(process.execPath, [join(ROOT, 'scripts', 'notarize-app.mjs'), OUT])
}


if (MIGRATE) {
  const DATA = join(homedir(), 'Library', 'Application Support', NAME)
  if (!existsSync(join(DATA, 'scripts', 'serve.mjs'))) throw new Error(`数据目录还没建（先打开一次 App，或先不带 --migrate 装好）：${DATA}`)
  say(`搬本机数据进 ${DATA}`)
  cpSync(join(ROOT, 'config'), join(DATA, 'config'), { recursive: true })
  cpSync(join(ROOT, 'content'), join(DATA, 'content'), { recursive: true })
  cpSync(join(ROOT, 'metrics'), join(DATA, 'metrics'), { recursive: true })
  mkdirSync(join(DATA, 'public'), { recursive: true })
  for (const d of ['viral', 'cards', 'videos', 'inspiration', 'benchmarks', 'accounts']) {
    if (existsSync(join(ROOT, 'public', d))) cpSync(join(ROOT, 'public', d), join(DATA, 'public', d), { recursive: true })
  }
  say('数据搬完：这一份与仓库那份是两份独立副本，改仓库不会跟着变')
}
