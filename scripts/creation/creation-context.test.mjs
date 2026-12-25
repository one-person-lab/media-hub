import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { addGroup, deleteGroup, updateGroupCreation } from '../account-groups-core.mjs'
import { addCreationSnapshot, editReferences, formatCreationContext, readCreationSnapshot, resolveCreationContext, stripCreationSnapshot } from './creation-context.mjs'

function fixture(t, groups = []) {
  const root = mkdtempSync(join(tmpdir(), 'loop-creation-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'config'))
  const write = (name, value) => writeFileSync(join(root, 'config', name), JSON.stringify(value))
  write('accounts.json', [
    { id: 'xhs', platform: '小红书', group: 'g1' },
    { id: 'dy', platform: '抖音', group: 'g1' },
    { id: 'mp', platform: '公众号', group: 'g2' },
  ])
  write('account-groups.json', groups)
  write('products.json', { products: [
    { name: '烘焙品牌', facts: ['自带发酵计时'], references: [{ id: 'a', title: '吐司发酵', text: '蓝色台面演示' }] },
    { name: '另一个品牌', references: [{ id: 'b', title: '吐司发酵', text: '红色台面演示' }] },
  ] })
  return root
}

test('同组账号共享设置，发布账号与创作分组可以独立选择', (t) => {
  const root = fixture(t, [
    { id: 'g1', name: '烘焙', creation: { profile: { style: '用短句写做法' }, references: [
      { id: '1', title: '吐司发酵', text: '测量面团温度', enabled: true },
      { id: '2', title: '吐司发酵', text: '停用资料', enabled: false },
      { id: '3', title: '骑行导航', text: '查看坡度', enabled: true },
    ] } },
    { id: 'g2', name: '摄影', creation: { profile: { style: '描述光线' }, references: [{ id: '4', title: '吐司发酵', text: '桌边布光' }] } },
  ])
  const forAccount = (accountId) => resolveCreationContext(root, { accountId, topic: '吐司发酵' })
  assert.deepEqual(forAccount('xhs').profile, forAccount('dy').profile)
  assert.deepEqual(forAccount('xhs').references.map(({ id }) => id), ['1'])
  assert.deepEqual(forAccount('mp').references.map(({ id }) => id), ['4'])
  assert.deepEqual(resolveCreationContext(root, { groupId: 'g1', accountId: 'mp' }).profile, forAccount('xhs').profile)
  assert.notEqual(forAccount('xhs').platform, forAccount('dy').platform)
})

test('只加载所选品牌，历史记录不随设置、资料和分组删除变化', (t) => {
  const root = fixture(t)
  const group = addGroup({ name: '烘焙' }, root)
  updateGroupCreation(group.id, () => ({ profile: { style: '短句' }, references: editReferences([], {
    reference: { title: '吐司发酵', text: '轻按面团查回弹', enabled: true },
  }) }), root)
  const context = resolveCreationContext(root, { groupId: group.id, topic: '吐司发酵', brandName: '烘焙品牌' })
  assert.match(formatCreationContext(context), /蓝色台面演示/)
  assert.doesNotMatch(formatCreationContext(context), /红色台面演示/)
  assert.doesNotMatch(formatCreationContext(resolveCreationContext(root, { topic: '吐司发酵' })), /烘焙品牌|台面演示/)
  const original = '# 作品\n\n正文'
  const written = addCreationSnapshot(original, context)
  assert.equal(stripCreationSnapshot(written), original)
  deleteGroup({ id: group.id }, root)
  assert.notEqual(addGroup({ name: '烘焙' }, root).id, group.id)
  assert.equal(resolveCreationContext(root, { groupId: group.id, topic: '吐司发酵' }).group, null)
  assert.deepEqual(readCreationSnapshot(written), context)
})
