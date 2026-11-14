/**
 * 补齐已有视频模板的小样：给所有添加了来源笔记、但还缺封面/预览的条目生成文件。
 * 幂等：已存在的小样跳过；转码失败保持原样，不写半套字段。
 *
 * 用法：node scripts/backfill-video-previews.mjs
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderTemplatePreview } from './video-preview.mjs'

const ROOT = join(import.meta.dirname, '..')
const REL = 'config/video-templates.json'
const writeJson = (obj) => {
  const tmp = join(ROOT, `${REL}.${process.pid}.tmp`)
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n')
  renameSync(tmp, join(ROOT, REL))
}

const j = JSON.parse(readFileSync(join(ROOT, REL), 'utf8'))
let added = 0
const failed = []
for (const t of j.templates) {
  if (t.poster && t.preview) continue
  if (!t.source?.noteId) continue
  const made = renderTemplatePreview(ROOT, t)
  if (made.poster && made.preview) {
    Object.assign(t, made)
    added++
    console.log(`✓ ${t.key}`)
  } else {
    failed.push(t.key)
  }
}
if (added) writeJson(j)
console.log(`补齐 ${added} 条${failed.length ? `，失败 ${failed.length} 条：${failed.join('、')}` : ''}`)
