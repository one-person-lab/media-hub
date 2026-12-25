#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { migratePg, resetPgPool, getPool } from './pg-core.mjs'
import { pgConfigured, storeDir } from './data-root.mjs'

function loadUsersFromJson() {
  const p = join(storeDir(), 'users.json')
  if (!existsSync(p)) return null
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8'))
    if (!raw || typeof raw !== 'object') return null
    return raw
  } catch {
    return null
  }
}

async function loadUsers() {
  const fromJson = loadUsersFromJson()
  if (fromJson && Object.keys(fromJson).length) return fromJson
  try {
    const { readUsersMap, resetUsersDbForTests } = await import('./users-db.mjs')
    const map = readUsersMap()
    resetUsersDbForTests()
    return map
  } catch (e) {
    if (String(e?.message || e).includes('node:sqlite') || e?.code === 'ERR_UNKNOWN_BUILTIN_MODULE') {
      console.warn('本机 Node 无 node:sqlite，且没有 users.json，只建表不导用户')
      return {}
    }
    throw e
  }
}

async function main() {
  if (!pgConfigured()) {
    console.error('未配置 DATABASE_URL')
    process.exit(1)
  }
  console.log('迁移 schema…')
  await migratePg()
  const users = await loadUsers()
  const entries = Object.entries(users)
  console.log(`导入用户 ${entries.length} 个 → Postgres…`)
  const client = await getPool().connect()
  try {
    await client.query('begin')
    for (const [storeKey, u] of entries) {
      if (!u || typeof u !== 'object' || !u.id) continue
      await client.query(
        `insert into users (
          store_key, id, email, name, created_at,
          github_id, google_id, wechat_id, wechat_open_id
        ) values ($1,$2,$3,$4,$5::timestamptz,$6,$7,$8,$9)
        on conflict (store_key) do update set
          id = excluded.id,
          email = excluded.email,
          name = excluded.name,
          created_at = excluded.created_at,
          github_id = excluded.github_id,
          google_id = excluded.google_id,
          wechat_id = excluded.wechat_id,
          wechat_open_id = excluded.wechat_open_id`,
        [
          storeKey,
          String(u.id),
          String(u.email || ''),
          String(u.name || ''),
          String(u.createdAt || new Date().toISOString()),
          u.githubId || null,
          u.googleId || null,
          u.wechatId || null,
          u.wechatOpenId || null,
        ],
      )
    }
    await client.query('commit')
  } catch (e) {
    await client.query('rollback')
    throw e
  } finally {
    client.release()
  }
  const n = await getPool().query('select count(*)::int as n from users')
  console.log(`完成。Postgres users = ${n.rows[0].n}`)
  await resetPgPool()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
