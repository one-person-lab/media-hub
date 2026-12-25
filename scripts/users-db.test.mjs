import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'mh-users-db-'))
process.env.MEDIA_HUB_STORE_DIR = dir

writeFileSync(
  join(dir, 'users.json'),
  JSON.stringify({
    'a@x.com': {
      id: 'u_a',
      email: 'a@x.com',
      name: 'A',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  }),
)

const {
  deleteUserById,
  findUserByEmail,
  findUserById,
  readUsersMap,
  resetUsersDbForTests,
  writeUsersMap,
} = await import('./users-db.mjs')

test('从 users.json 迁入 SQLite，并按邮箱 / id 可查', () => {
  const map = readUsersMap()
  assert.equal(map['a@x.com']?.id, 'u_a')
  assert.equal(findUserById('u_a')?.email, 'a@x.com')
  assert.equal(findUserByEmail('a@x.com')?.name, 'A')
})

test('writeUsersMap / deleteUserById 读写一致', () => {
  writeUsersMap({
    'b@x.com': {
      id: 'u_b',
      email: 'b@x.com',
      name: 'B',
      createdAt: '2026-02-01T00:00:00.000Z',
      githubId: '99',
    },
  })
  assert.equal(findUserById('u_a'), null)
  assert.equal(findUserById('u_b')?.githubId, '99')
  assert.equal(deleteUserById('u_b'), true)
  assert.equal(findUserById('u_b'), null)
  resetUsersDbForTests()
})
