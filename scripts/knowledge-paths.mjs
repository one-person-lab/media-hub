
import { formatCreationContext, resolveCreationContext } from './creation/creation-context.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'



const KB = 'forge/knowledge-base/Knowledge'


export const CREATION_KNOWLEDGE = [
  { id: 'positioning', rel: `${KB}/产品/创作体系/账号定位.md`, file: '账号定位.md', ai: true },
  { id: 'map', rel: `${KB}/产品/产品规划/产品战略.md`, file: '产品战略.md', ai: false },
  { id: 'create', rel: `${KB}/产品/创作体系/创作规范.md`, file: '创作规范.md', ai: true },
  { id: 'tone', rel: `${KB}/产品/创作体系/语气样本.md`, file: '语气样本.md', ai: true },
  { id: 'video', rel: `${KB}/产品/创作体系/视频创作规范.md`, file: '视频创作规范.md', ai: true },
  { id: 'teardown', rel: `${KB}/产品/产品研究/内容传播研究.md`, file: '内容传播研究.md', ai: true },
  { id: 'scoring', rel: `${KB}/产品/产品研究/内容传播研究.md`, file: '评分体系.md', ai: true, list: false },
]

const byId = Object.fromEntries(CREATION_KNOWLEDGE.map((p) => [p.id, p]))
const byFile = Object.fromEntries(CREATION_KNOWLEDGE.map((p) => [p.file, p]))

export function creationKnowledgePage(id) {
  return byId[id] || null
}


export function creationKnowledgeRel(id) {
  return byId[id]?.rel || null
}


export function creationKnowledgePromptPath(id) {
  return byId[id]?.rel || null
}


export function loadCreationKnowledge(root, { task = 'create', form = 'image', groupId, accountId, platform, brandName, topic } = {}) {
  if (task === 'create' || task === 'gate') return formatCreationContext(resolveCreationContext(root, { form, groupId, accountId, platform, brandName, topic }))
  const ids = task === 'teardown' ? ['teardown'] : task === 'review' ? ['scoring'] : []
  return ids
    .map((id) => byId[id])
    .filter((p) => p && existsSync(join(root, p.rel)))
    .map((p) => {
      const body = readFileSync(join(root, p.rel), 'utf8').replace(/<!--[\s\S]*?-->/g, '').trim()
      return `【${p.file}】\n${body}`
    })
    .join('\n\n')
}


export function resolveCreationKnowledgeAbs(root, file) {
  const page = byFile[file]
  if (!page) return null
  const abs = join(root, page.rel)
  return existsSync(abs) ? abs : null
}

export function listCreationKnowledgePages() {
  const seen = new Set()
  return CREATION_KNOWLEDGE.filter((p) => p.list !== false && !seen.has(p.rel) && seen.add(p.rel))
}
