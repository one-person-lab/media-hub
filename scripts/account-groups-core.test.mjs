import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readGroups, addGroup, renameGroup, deleteGroup, accountCountByGroup, DEFAULT_GROUP } from './account-groups-core.mjs'
import { addAccount, readAccounts, setAccountGroup } from './accounts-core.mjs'

const TEMPLATES = [
  { platform: '抖音', key: 'douyin', script: './scripts/publish-douyin.mjs', backend: 'b' },
  { platform: '小红书', key: 'xiaohongshu', script: './scripts/publish-xhs.mjs', backend: 'b' },
]

function fixture({ accounts = [], groups } = {}) {
  const root = join(tmpdir(), `groups-${Math.random().toString(36).slice(2)}`)
  const w = (rel, text) => {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  w('config/platforms.json', JSON.stringify({ platforms: TEMPLATES }))
  w('config/accounts.json', JSON.stringify(accounts))
  if (groups) w('config/account-groups.json', JSON.stringify(groups))
  return root
}

const onDisk = (root, rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'))

test('还没建过组：读出来就是默认分组那一条，左栏不会空着', () => {
  assert.deepEqual(readGroups(fixture()), [DEFAULT_GROUP])
})

test('新建分组：id 往后排，名字写进表里', () => {
  const root = fixture()
  const g = addGroup({ name: '母婴号矩阵' }, root)
  assert.equal(g.name, '母婴号矩阵')
  assert.match(g.id, /^g\d+$/)
  assert.deepEqual(readGroups(root).map((x) => x.id), [DEFAULT_GROUP.id, g.id])
})

test('组名空着不许存，和已有的组重名也不许存', () => {
  const root = fixture({ groups: [DEFAULT_GROUP, { id: 'g1', name: '增长号' }] })
  assert.throws(() => addGroup({ name: '  ' }, root), /分组名不能空着/)
  assert.throws(() => addGroup({ name: '增长号' }, root), /已经有叫「增长号」的分组/)
  assert.throws(() => addGroup({ name: 'x'.repeat(25) }, root), /最长 24 字/)
})

test('改名只动 name：号上那个 group 键认的还是原来那条', () => {
  const root = fixture({
    accounts: [{ id: '抖音', platform: '抖音', key: 'douyin', nickname: '醒醒', group: 'g1' }],
    groups: [DEFAULT_GROUP, { id: 'g1', name: '旧名' }],
  })
  renameGroup({ id: 'g1', name: '新名' }, root)
  assert.equal(readGroups(root).find((g) => g.id === 'g1').name, '新名')
  assert.equal(readAccounts(root)[0].group, 'g1')
})

test('删组：组里的号先回默认分组，再删这条——不许留一个账号指向没了的组', () => {
  const root = fixture({
    accounts: [
      { id: '抖音', platform: '抖音', key: 'douyin', nickname: '醒醒', group: 'g1' },
      { id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '醒醒', group: 'default' },
    ],
    groups: [DEFAULT_GROUP, { id: 'g1', name: '要删的组' }],
  })
  const r = deleteGroup({ id: 'g1' }, root)
  assert.deepEqual(r, { id: 'g1', moved: 1 })
  assert.deepEqual(readGroups(root), [DEFAULT_GROUP])
  assert.deepEqual(readAccounts(root).map((a) => a.group), ['default', 'default'])
})

test('默认分组不许删：没归组的号都落在它上面', () => {
  const root = fixture({ groups: [DEFAULT_GROUP] })
  assert.throws(() => deleteGroup({ id: DEFAULT_GROUP.id }, root), /默认分组不能删除/)
})

test('表里少了默认那条（手删过）也补回来，规矩不靠人守', () => {
  const root = fixture({ groups: [{ id: 'g1', name: '增长号' }] })
  assert.deepEqual(readGroups(root).map((g) => g.name), ['默认分组', '增长号'])
})

test('新添加的号带上当时选中的分组；没写分组的老添加读出来算默认分组', () => {
  const root = fixture({ accounts: [{ id: '抖音', platform: '抖音', key: 'douyin', nickname: '醒醒' }] })
  const g = addGroup({ name: '增长号' }, root)
  const second = addAccount({ platform: '抖音', nickname: '第二个账号', group: g.id }, root)
  assert.equal(second.group, g.id)
  assert.equal(readAccounts(root)[0].group, DEFAULT_GROUP.id)
})

test('移组：只动 group，id/key 不碰；每组几个账号一眼数得出', () => {
  const root = fixture({ groups: [DEFAULT_GROUP, { id: 'g1', name: '增长号' }] })
  const a = addAccount({ platform: '小红书', nickname: '醒醒' }, root)
  const moved = setAccountGroup({ id: a.id, group: 'g1' }, root)
  assert.equal(moved.group, 'g1')
  assert.equal(moved.key, 'xiaohongshu')
  assert.deepEqual(accountCountByGroup(root), { g1: 1 })
})
