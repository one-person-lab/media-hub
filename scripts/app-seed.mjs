#!/usr/bin/env node
/**
 * 打包三份客户端共用的 seed：代码、静态站、配置版式。
 *
 * 白名单收，漏了不会崩、多收了会泄——真实稿件、采集笔记、账号登录态、public 下的内容产物
 * 一律不进包（同一套边界见 publish-oss.mjs 的 EXCLUDE）。
 * macOS 与 Windows 只差两件事：自带的 ffmpeg 二进制目录名，以及要不要带 darwin 的 bin。
 */
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 只按白名单收：tmp 与测试脚本不进包 */
const keep = (rel) => (p) => {
  const sub = p.slice(rel.length + 1)
  return !sub.startsWith('tmp') && !sub.endsWith('.test.mjs')
}

export function buildSeed({ root, seed, platform, arch, version }) {
  mkdirSync(seed, { recursive: true })
  cpSync(join(root, 'scripts'), join(seed, 'scripts'), { recursive: true, filter: keep(join(root, 'scripts')) })

  mkdirSync(join(seed, 'dist'), { recursive: true })
  // 内容图片不在 dist 的白名单里：包内那一份只有图标，装机的人自己的图由采集回来再写进文件
  for (const f of ['index.html', 'assets', 'favicon.svg', 'icons.svg']) {
    cpSync(join(root, 'dist', f), join(seed, 'dist', f), { recursive: true })
  }
  mkdirSync(join(seed, 'public'), { recursive: true })
  for (const f of ['favicon.svg', 'icons.svg']) cpSync(join(root, 'public', f), join(seed, 'public', f))

  mkdirSync(join(seed, 'config'), { recursive: true })
  for (const f of ['platforms.json', 'capabilities.json', 'publish-music.json', 'auto-run.json']) {
    if (existsSync(join(root, 'config', f))) cpSync(join(root, 'config', f), join(seed, 'config', f))
  }
  // 推广对象是引擎的静态 import，缺一个文件首启就崩；包里只带中性示例
  cpSync(join(root, 'config', 'promotion-target.mjs'), join(seed, 'config', 'promotion-target.mjs'))
  mkdirSync(join(seed, 'config', 'targets'), { recursive: true })
  cpSync(join(root, 'config', 'targets', 'example.mjs'), join(seed, 'config', 'targets', 'example.mjs'))
  writeFileSync(join(seed, 'config', 'active-target.mjs'), "export { default as activeTarget } from './targets/example.mjs'\n")
  writeFileSync(join(seed, 'config', 'accounts.json'), '[]\n')
  for (const [from, to] of [['config.viral.example.json', 'viral.json'], ['config.benchmarks.example.json', 'benchmarks.json'], ['config.goals.example.json', 'goals.json']]) {
    if (existsSync(join(root, 'templates', from))) cpSync(join(root, 'templates', from), join(seed, 'config', to))
  }
  if (existsSync(join(root, 'config', 'favorites.example.json'))) cpSync(join(root, 'config', 'favorites.example.json'), join(seed, 'config', 'favorites.json'))
  writeFileSync(join(seed, 'config', 'products.json'), `${JSON.stringify({ products: ['你的产品'] }, null, 2)}\n`)
  cpSync(join(root, 'package.json'), join(seed, 'package.json'))
  // 换包时主进程靠这个戳判断「代码要刷」
  writeFileSync(join(seed, 'build.json'), JSON.stringify({ version, builtAt: new Date().toISOString() }, null, 1) + '\n')

  if (platform !== 'win32' && existsSync(join(root, 'bin', `darwin-${arch}`))) {
    cpSync(join(root, 'bin', `darwin-${arch}`), join(seed, 'bin', `darwin-${arch}`), { recursive: true })
  }
  for (const d of ['content/Projects', 'content/Inbox', 'content/Knowledge', 'content/Archive', 'content/Resources', 'metrics']) {
    mkdirSync(join(seed, d), { recursive: true })
  }
  return seed
}
