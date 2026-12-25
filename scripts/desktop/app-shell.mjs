import { cpSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function copyDesktopShell({ root, appDir, version }) {
  mkdirSync(appDir, { recursive: true })
  const source = join(root, 'electron')
  const copy = (from, to) => {
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const file = join(from, entry.name)
      if (entry.name.startsWith('.') || file === join(source, 'main.mjs')) continue
      const dest = join(to, file === join(source, 'app-main.cjs') ? 'main.cjs' : entry.name)
      if (entry.isDirectory()) {
        mkdirSync(dest, { recursive: true })
        copy(file, dest)
      } else if (entry.isFile() && /\.(?:[cm]?js|html)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        cpSync(file, dest)
      }
    }
  }
  copy(source, appDir)
  for (const name of ['main.cjs', 'install.cjs', 'tab-shell.mjs', 'tab-chrome.html', 'tab-preload.cjs']) {
    if (!lstatSync(join(appDir, name))?.isFile()) throw new Error('客户端启动文件不完整，请检查构建目录')
  }
  writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'media-hub-app', version, main: 'main.cjs' }, null, 1) + '\n')
}
