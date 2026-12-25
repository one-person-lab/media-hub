import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { cleanProfile } from './creation-context.mjs'
import { readGroups } from '../account-groups-core.mjs'

const options = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split(/=(.*)/s, 2)))
if (!options.workspace) throw new Error('请通过 --workspace 指定待迁移的工作区')
const workspace = resolve(options.workspace)
const settingsFile = join(workspace, 'config/account-groups.json')
const read = (file) => readFileSync(file, 'utf8')
const replace = (text) => {
  const temp = `${settingsFile}.${randomUUID()}.tmp`
  writeFileSync(temp, text, { flag: 'wx', mode: 0o600 })
  renameSync(temp, settingsFile)
}

if (options.rollback) {
  const { target, before, after } = JSON.parse(read(resolve(options.rollback)))
  if (target !== settingsFile || read(settingsFile) !== after) {
    throw new Error('设置已变化，无法直接回滚，请从备份核对后恢复')
  }
  replace(before)
  console.log('已恢复迁移前的分组设置')
} else {
  if (!options.source || !options.group) throw new Error('请指定旧资料目录 --source 和已核对归属的分组 --group')
  const source = resolve(options.source)
  const positioning = read(join(source, '账号定位.md'))
  const tone = read(join(source, '语气样本.md'))
  const sections = (markdown) => [...markdown.matchAll(/^## ([^\r\n]+)\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)]
    .map(([, heading, text]) => ({ heading, text: text.trim() }))
  const positionSections = sections(positioning)
  const toneSections = sections(tone)
  const plain = (text) => text.split('\n')
    .filter((line) => !/^> 注：/.test(line))
    .map((line) => line.replace(/^> ?/, '').replaceAll('**', ''))
    .join('\n').trim()
  const find = (prefix) => plain(positionSections.find((entry) => entry.heading.startsWith(prefix))?.text || '')
  const imported = cleanProfile({
    positioning: find('1.'), audience: find('2.'),
    direction: [find('3.'), find('4.')].filter(Boolean).join('\n\n'),
    requirements: find('5.'),
    style: toneSections.find(({ heading }) => heading.startsWith('语气特征'))?.text,
  })
  if (!imported.positioning || !imported.style) throw new Error('资料格式与预期不符，请核对旧资料')
  const before = read(settingsFile)
  const config = JSON.parse(before)
  const allGroups = Array.isArray(config) ? config : config.groups
  if (!Array.isArray(allGroups)) throw new Error('分组读取失败，请检查原始数据')
  const active = readGroups(workspace).find((entry) => entry.id === options.group)
  if (!active) throw new Error('目标分组不存在，请核对归属')
  const group = allGroups.find((entry) => entry.id === active.id) || { id: active.id, name: active.name }
  if (!allGroups.includes(group)) allGroups.unshift(group)
  const profile = { ...cleanProfile(group.creation?.profile) }
  const filled = []
  const conflicts = []
  for (const [key, value] of Object.entries(imported)) {
    if (!value || value === profile[key]) continue
    if (profile[key]) conflicts.push(key)
    else { profile[key] = value; filled.push(key) }
  }
  const references = [...(group.creation?.references || [])]
  const samples = toneSections.filter(({ heading }) => heading.startsWith('样本')).map(({ heading, text }, index) => ({
    id: `legacy-tone-${index + 1}`, title: heading, text: plain(text), kind: 'work', enabled: true,
  }))
  const missing = samples.filter((sample) => !references.some((item) => item.id === sample.id || item.text === sample.text))
  const changed = filled.length > 0 || missing.length > 0
  const report = {
    group: active.name, profileFieldsAdded: filled.length, existingFieldsPreserved: conflicts.length,
    workSamplesAdded: missing.length, changed,
    pending: ['账号简介保留在原文件', '其它分组资料归属和独立产品资料需逐条确认'],
  }
  if (changed && Object.hasOwn(options, 'apply')) {
    if (!options.backup) throw new Error('请通过 --backup 指定新建的备份目录')
    const backup = resolve(options.backup)
    if (existsSync(backup)) throw new Error('备份目录已存在，请指定新目录')
    group.creation = { ...group.creation, profile, references: [...references, ...missing] }
    const after = `${JSON.stringify(config, null, 2)}\n`
    mkdirSync(backup, { recursive: true, mode: 0o700 })
    writeFileSync(join(backup, 'account-groups.json'), before, { flag: 'wx', mode: 0o600 })
    writeFileSync(join(backup, '账号定位.md'), positioning, { flag: 'wx', mode: 0o600 })
    writeFileSync(join(backup, '语气样本.md'), tone, { flag: 'wx', mode: 0o600 })
    writeFileSync(join(backup, 'migration.json'), JSON.stringify({ target: settingsFile, before, after, report }), { flag: 'wx', mode: 0o600 })
    if (read(settingsFile) !== before) throw new Error('分组在备份期间已有修改，请重新核对后迁移')
    replace(after)
  }
  console.log(JSON.stringify(report, null, 2))
}
