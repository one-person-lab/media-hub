#!/usr/bin/env node
/**
 * 技能屏那颗「添加技能」的写进文件口。
 * 两份东西一次写齐：账本 config/capabilities.json 加一行，技能本体 .agents/skills/<代号>/SKILL.md 写进文件。
 * 只写账不写文件，build-data 的反查当场报「技能文件不在盘上」；只写文件不写账，它就躺在后台的缺口清单里——
 * 所以这个模块是唯一获取方式，界面不碰 JSON 也不碰路径。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
export const SKILLS_DIR_REL = '.agents/skills'
export const CAPABILITIES_REL = 'config/capabilities.json'

function readText(p) {
  try {
    return readFileSync(p, 'utf8')
  } catch {
    return ''
  }
}

function writeText(p, s) {
  const tmp = `${p}.tmp`
  writeFileSync(tmp, s)
  renameSync(tmp, p)
}

export function readCapJson(root = ROOT) {
  try {
    return JSON.parse(readText(join(root, CAPABILITIES_REL)))
  } catch {
    return null
  }
}

export function listSkillDirs(root = ROOT) {
  const dir = join(root, SKILLS_DIR_REL)
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
}

/** SKILL.md 的头两样东西：一级标题当名字（去掉「reverse-copy：」这类前缀），第一段话当一句话说明。
 *  盘上这两份技能都没有 YAML 头，照实际格式读，不逼着人补一份 frontmatter。 */
export function readSkillHead(md) {
  const lines = String(md || '').split('\n')
  const heading = lines.find((l) => /^#\s+/.test(l)) || ''
  const title = heading.replace(/^#\s+/, '').trim()
  const parts = title.split(/[：:]/)
  const label = (parts.length > 1 ? parts[parts.length - 1] : title).trim() || title
  const rest = heading ? lines.slice(lines.indexOf(heading) + 1) : lines
  const desc = (rest.find((l) => l.trim() && !/^[#>\-*|`]/.test(l.trim())) || '').trim()
  return { label, desc }
}

/** 账上已经添加过的技能代号 */
export function registeredRefs(capJson) {
  return new Set(
    (capJson?.stages || [])
      .flatMap((s) => s.items || [])
      .filter((i) => i.kind === 'skill' && i.ref)
      .map((i) => i.ref),
  )
}

/** 盘上有、账上没有的技能目录：导入那一栏的候选 */
export function listImportable(root = ROOT) {
  const dir = join(root, SKILLS_DIR_REL)
  const taken = registeredRefs(readCapJson(root))
  const out = []
  for (const name of listSkillDirs(root)) {
    if (taken.has(name)) continue
    const md = readText(join(dir, name, 'SKILL.md'))
    if (!md) continue
    const head = readSkillHead(md)
    out.push({ ref: name, label: head.label || name, desc: head.desc })
  }
  return out
}

/** 目录名要落在文件系统里，中文名字进不了路径：统一给 new-skill、new-skill-2 这样往后排 */
export function slugFor(taken) {
  for (let n = 1; n < 200; n++) {
    const slug = n === 1 ? 'new-skill' : `new-skill-${n}`
    if (!taken.has(slug)) return slug
  }
  throw new Error('本机技能目录已用满，请先整理 .agents/skills')
}

export function skillMd({ label, desc, prompt }) {
  return `# ${label}\n\n${desc}\n\n${String(prompt || '').trim()}\n`
}

/** 往 items 数组尾部插一行，保住人手写的排版：整本账重新 stringify 会把每条压成一行，diff 就没法看了。
 *  扫描时认引号，说明里出现方括号不会把闭合位置认错。 */
export function insertCapabilityLine(text, stage, itemLine) {
  const at = text.indexOf(`"stage": "${stage}"`)
  if (at < 0) throw new Error(`技能清单里没有「${stage}」这一项`)
  const openMark = '"items": ['
  const open = text.indexOf(openMark, at)
  if (open < 0) throw new Error(`「${stage}」这一项没有条目列表`)
  let i = open + openMark.length
  let depth = 1
  let quoted = false
  let escaped = false
  for (; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') quoted = false
      continue
    }
    if (c === '"') quoted = true
    else if (c === '[') depth++
    else if (c === ']') {
      depth--
      if (!depth) break
    }
  }
  if (depth) throw new Error(`「${stage}」这一项的条目列表没闭合，技能清单格式有问题`)
  const close = i
  const body = text.slice(open + openMark.length, close)
  const indent = body.match(/\n([ \t]*)[^ \t]/)?.[1] || '        '
  // 闭合括号自己的缩进比条目少两级；新条目单独一行，别挤进上一条
  const closeIndent = text.slice(0, close).match(/\n([ \t]*)$/)?.[1] || indent.slice(0, -2)
  if (!body.trim()) return `${text.slice(0, close)}${indent}${itemLine}\n${closeIndent}${text.slice(close)}`
  return `${text.slice(0, close).replace(/\s*$/, '')},\n${indent}${itemLine}\n${closeIndent}${text.slice(close)}`
}

/** 加一条技能：新建写文件 + 记账，导入只记账（文件本来就在盘上）。返回落进去的那条。 */
export function addSkill(root, { mode, stage, label, desc, prompt, ref }) {
  const clean = (s) => String(s || '').trim()
  const name = clean(label)
  const one = clean(desc)
  if (!name) throw new Error('请填写名称')
  if (!one) throw new Error('请填写简介')

  const capPath = join(root, CAPABILITIES_REL)
  const text = readText(capPath)
  if (!text) throw new Error('技能清单读取失败：config/capabilities.json')
  const json = readCapJson(root)
  const where = clean(stage)
  if (!(json?.stages || []).some((s) => s.stage === where)) throw new Error(`技能清单里没有「${where}」这一项`)

  const taken = new Set([...registeredRefs(json), ...listSkillDirs(root)])
  let skillRef = clean(ref)
  if (mode === 'import') {
    if (!skillRef) throw new Error('没选中要添加的技能')
    if (registeredRefs(json).has(skillRef)) throw new Error(`「${skillRef}」已经添加过了`)
    if (!existsSync(join(root, SKILLS_DIR_REL, skillRef, 'SKILL.md'))) {
      throw new Error(`本机找不到这份技能文件：${SKILLS_DIR_REL}/${skillRef}/SKILL.md`)
    }
  } else if (mode === 'create') {
    if (!clean(prompt)) throw new Error('技能说明没填')
    skillRef = slugFor(taken)
    const dir = join(root, SKILLS_DIR_REL, skillRef)
    mkdirSync(dir, { recursive: true })
    writeText(join(dir, 'SKILL.md'), skillMd({ label: name, desc: one, prompt }))
  } else {
    throw new Error('添加技能只有两种：新建、导入本机已有')
  }

  const item = {
    kind: 'skill',
    actor: 'ai',
    ref: skillRef,
    label: name,
    desc: one,
    model: '本机 AI 助手按这份技能执行',
    go: 'chat',
  }
  writeText(capPath, insertCapabilityLine(text, where, JSON.stringify(item)))
  return { ref: skillRef, stage: where, label: name }
}
