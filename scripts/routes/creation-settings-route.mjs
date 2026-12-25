import { importWebReference } from '../creation/import-reference.mjs'
import { groupOf, readGroups, updateGroupCreation } from '../account-groups-core.mjs'
import { readProducts, updateProductReferences } from '../products-core.mjs'
import { activeConfigRoot } from '../user-workspace.mjs'
import { cleanProfile, editReferences } from '../creation/creation-context.mjs'

export function createCreationSettingsRoute({ root, readBody, json }) {
  return async function creationSettings(req, res, url) {
    const config = activeConfigRoot(root)
    const groupId = url.searchParams.get('group')
    const brandName = url.searchParams.get('brand')
    const group = groupId ? groupOf(readGroups(config), groupId) : null
    const brand = brandName ? readProducts(config).products.find((item) => item.name === brandName) : null
    res.setHeader('Cache-Control', 'no-store')
    if (Boolean(groupId) === Boolean(brandName) || (!group && !brand)) {
      return json(res, 404, { ok: false, error: '找不到分组或品牌，请刷新后重试' })
    }
    const current = group ? group.creation || {} : { references: brand.references || [] }
    if (req.method === 'GET') {
      return json(res, 200, { ok: true, profile: cleanProfile(current.profile), references: current.references || [] })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: '暂时无法操作，请刷新后重试' })
    let body
    try {
      body = JSON.parse(await readBody(req, 512 * 1024))
    } catch {
      return json(res, 400, { ok: false, error: '读取内容失败，请重新编辑后保存' })
    }
    if (group && body?.action === 'profile') {
      const profile = cleanProfile(body.profile)
      if (JSON.stringify(cleanProfile(body.previous)) !== JSON.stringify(cleanProfile(groupOf(readGroups(config), groupId)?.creation?.profile))) {
        return json(res, 409, { ok: false, error: '创作设置已更新，请重新打开后再编辑' })
      }
      updateGroupCreation(groupId, (value) => ({ ...value, profile }), config)
      return json(res, 200, { ok: true, profile })
    }
    if (body?.action === 'import-web') {
      try {
        return json(res, 200, { ok: true, reference: await importWebReference(body.url) })
      } catch {
        return json(res, 422, { ok: false, error: '网页解析失败，请检查公开网页链接，或粘贴正文' })
      }
    }
    if (!['save-reference', 'remove-reference'].includes(body?.action)) {
      return json(res, 400, { ok: false, error: '暂时无法保存，请刷新后重试' })
    }
    const apply = (list) => editReferences(list, body.action === 'remove-reference'
      ? { remove: String(body.id || '') } : { reference: body.reference })
    try {
      const references = group
        ? updateGroupCreation(groupId, (value) => ({ ...value, references: apply(value.references) }), config).references
        : updateProductReferences(brandName, apply, config)
      return json(res, 200, { ok: true, references })
    } catch (error) {
      const message = /^(资料缺少|资料已变更|资料已达到)/.test(error.message)
        ? error.message : '资料保存失败，请刷新后重试'
      return json(res, 400, { ok: false, error: message })
    }
  }
}
