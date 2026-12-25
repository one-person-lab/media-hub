import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readProducts } from '../products-core.mjs'

export function createImageTemplateRoute({ root, json, readBody, refresh }) {
  const file = join(root, 'config/card-templates.json')
  return async (req, res) => {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const { base, name, tail, key, archive } = JSON.parse(await readBody(req))
      const catalog = JSON.parse(readFileSync(file, 'utf8'))
      const existing = catalog.templates.find((t) => t.key === key && t.brand)
      const template = existing || catalog.templates.find((t) => t.key === base)
      const brand = readProducts(root).products.find((p) => p.name === name)
      if (!template || template.kind === 'reference' || template.status === 'archived'
        || (archive ? !existing : !brand || (key && !existing) || (!existing && !!template.brand))) {
        return json(res, 400, { ok: false, error: '无法保存品牌模板，请重新选择品牌和模板' })
      }
      const { source, ...layout } = template
      const saved = archive ? { ...existing, status: 'archived' } : {
        ...layout, key: existing?.key || `brand-${randomUUID()}`,
        baseTemplate: existing?.baseTemplate || template.key,
        label: `${brand.name} · ${existing?.baseLabel || template.label}`, baseLabel: existing?.baseLabel || template.label, status: 'active',
        brand: { name: brand.name, colors: brand.colors || {}, font: brand.font || '', tail: tail === true },
      }
      if (existing) catalog.templates[catalog.templates.indexOf(existing)] = saved
      else catalog.templates.push(saved)
      const tmp = `${file}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(catalog, null, 2) + '\n')
      renameSync(tmp, file)
      json(res, 200, { ok: true, key: saved.key })
      refresh()
    } catch {
      json(res, 400, { ok: false, error: '品牌模板保存失败，请重试' })
    }
  }
}
