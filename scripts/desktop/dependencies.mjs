import { cpSync, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { basename, join, posix } from 'node:path'

const runtime = ['cos-nodejs-sdk-v5', 'nodemailer', 'openfilm', 'pg', 'playwright-core']

// 同名依赖可能同时需要不同版本，按锁文件保留 npm 的目录结构。
export function copyRuntimeDependencies(root, seed) {
  const base = realpathSync(root)
  const { packages } = JSON.parse(readFileSync(join(base, 'package-lock.json'), 'utf8'))
  const copied = new Set()
  function include(name, parent = '', optional = false) {
    if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name)) throw new Error('依赖名称无效，请检查依赖清单')
    let key = posix.join(parent, 'node_modules', name)
    while (!packages[key] && parent) {
      parent = parent.split('/node_modules/').slice(0, -1).join('/node_modules/')
      key = posix.join(parent, 'node_modules', name)
    }
    if (copied.has(key)) return
    const entry = packages[key]
    const from = join(base, key)
    if (!entry || !existsSync(join(from, 'package.json'))) {
      if (optional) return
      throw new Error(`缺少运行依赖 ${name}，请按锁文件重新安装依赖`)
    }
    if (realpathSync(from) !== from || entry.version !== JSON.parse(readFileSync(join(from, 'package.json'), 'utf8')).version) {
      throw new Error(`运行依赖 ${name} 与锁文件不一致，请重新安装依赖`)
    }
    copied.add(key)
    cpSync(from, join(seed, key), {
      recursive: true,
      filter: (path) => {
        if (path === from) return true
        const file = basename(path)
        if (file === 'node_modules' || file.startsWith('.') || file.endsWith('.map')) return false
        if (lstatSync(path).isSymbolicLink()) throw new Error(`运行依赖 ${name} 含有外部链接，请检查安装目录`)
        return true
      },
    })
    for (const dep of Object.keys(entry.dependencies || {})) include(dep, key)
    for (const dep of Object.keys(entry.optionalDependencies || {})) include(dep, key, true)
    for (const dep of Object.keys(entry.peerDependencies || {})) include(dep, key, entry.peerDependenciesMeta?.[dep]?.optional)
  }
  for (const dep of runtime) include(dep)
  return copied
}
