const {
  constants, copyFileSync, cpSync, linkSync, lstatSync, mkdirSync, readFileSync,
  readdirSync, renameSync, rmSync, writeFileSync,
} = require('node:fs')
const { join } = require('node:path')

// 用户可以修改模板、知识库和工具安装目录，升级只补缺。旧版可能没有安装任何本机工具。
const CODE_ONLY = ['scripts', 'dist', 'node_modules', 'package.json', 'extension', 'build.json']
const DEFAULTS = ['config', 'public', 'content', 'metrics', 'templates', 'forge', 'bin', '.agents']
const REQUIRED = ['scripts/serve.mjs', 'scripts/build-data.mjs', 'dist/index.html', 'package.json', 'extension/manifest.json',
  'node_modules/pg/package.json', 'node_modules/cos-nodejs-sdk-v5/package.json', 'node_modules/playwright-core/package.json',
  'node_modules/openfilm/package.json', 'node_modules/nodemailer/package.json']

const stat = (file) => lstatSync(file, { throwIfNoEntry: false })
const complete = (root) => REQUIRED.every((file) => stat(join(root, file))?.isFile())

function ensureDirectory(dir) {
  if (!stat(dir)) mkdirSync(dir, { mode: 0o700 })
  if (!stat(dir)?.isDirectory()) throw new Error('应用目录不可用，请检查目录权限后重试')
}

function fillDefaults(source, dest, tmp) {
  if (!stat(source)) return
  ensureDirectory(dest)
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    const to = join(dest, entry.name)
    if (entry.isDirectory()) {
      fillDefaults(from, to, tmp)
    } else if (entry.isFile() && !stat(to)) {
      // 先在同一磁盘写完，再独占创建目标，避免中断留下半份配置或覆盖用户刚保存的内容。
      copyFileSync(from, tmp, constants.COPYFILE_EXCL)
      try {
        linkSync(tmp, to)
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      } finally {
        rmSync(tmp, { force: true })
      }
    }
  }
}

function recover(data, work) {
  if (!stat(work)) return
  ensureDirectory(work)
  const journal = join(work, 'rollback.json')
  if (stat(journal)) {
    const original = JSON.parse(readFileSync(journal, 'utf8'))
    if (!Array.isArray(original) || !original.every((name) => CODE_ONLY.includes(name))) {
      throw new Error('更新记录损坏，请保留应用数据并联系支持')
    }
    ensureDirectory(join(work, 'previous'))
    for (const name of CODE_ONLY) {
      const previous = join(work, 'previous', name)
      const target = join(data, name)
      if (stat(previous)) {
        rmSync(target, { force: true, recursive: true })
        renameSync(previous, target)
      } else if (!original.includes(name) && !stat(join(work, 'next', name))) {
        rmSync(target, { force: true, recursive: true })
      }
    }
    renameSync(journal, join(work, 'finished'))
  }
  rmSync(work, { recursive: true, force: true })
}

function prepareInstallation({ seed, data }) {
  mkdirSync(data, { recursive: true, mode: 0o700 })
  const work = join(data, '.loop-update')
  recover(data, work)
  const stamp = readFileSync(join(seed, 'build.json'), 'utf8')
  const build = JSON.parse(stamp)
  if (!build?.version || !build?.builtAt) throw new Error('安装包版本信息不完整，请重新下载安装包')
  const current = join(data, 'build.json')
  if (stat(current)?.isFile() && readFileSync(current, 'utf8') === stamp && complete(data)) {
    return { changed: false, commit() {}, rollback() {} }
  }

  const next = join(work, 'next')
  const previous = join(work, 'previous')
  const journal = join(work, 'rollback.json')
  mkdirSync(work, { mode: 0o700 })
  try {
    mkdirSync(next)
    mkdirSync(previous)
    for (const name of CODE_ONLY) {
      cpSync(join(seed, name), join(next, name), { recursive: true, verbatimSymlinks: true })
    }
    if (!complete(next)) throw new Error('安装包缺少必要文件，请重新下载安装包')
    for (const dir of DEFAULTS) fillDefaults(join(seed, dir), join(data, dir), join(work, 'default.tmp'))

    // 先完成暂存并记录哪些目录是新建的，任何一步中断都能在下次启动前恢复。
    const original = CODE_ONLY.filter((name) => stat(join(data, name)))
    writeFileSync(join(work, 'rollback.tmp'), JSON.stringify(original), { flush: true, mode: 0o600 })
    renameSync(join(work, 'rollback.tmp'), journal)
    for (const name of CODE_ONLY) {
      const dest = join(data, name)
      if (original.includes(name)) renameSync(dest, join(previous, name))
      renameSync(join(next, name), dest)
    }
  } catch (error) {
    recover(data, work)
    throw error
  }

  let active = true
  return {
    changed: true,
    commit() {
      if (!active) return
      renameSync(journal, join(work, 'finished'))
      active = false
      // Windows 上文件可能还被占用，清理失败时下次启动继续，不能回滚已提交的版本。
      try { rmSync(work, { recursive: true, force: true }) }
      catch { console.warn('旧版本文件仍被占用，下次启动将继续清理') }
    },
    rollback() {
      if (!active) return
      recover(data, work)
      active = false
    },
  }
}

module.exports = { prepareInstallation, CODE_ONLY }
