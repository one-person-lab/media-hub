
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { pgConfigured, storeDir } from './data-root.mjs'

let db = null

function openDb() {
  if (db) return db
  const dir = storeDir()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, 'users.sqlite')
  db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      store_key TEXT PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      github_id TEXT,
      google_id TEXT,
      wechat_id TEXT,
      wechat_open_id TEXT,
      avatar TEXT
    );
    CREATE INDEX IF NOT EXISTS users_email ON users(email);
    CREATE INDEX IF NOT EXISTS users_github_id ON users(github_id);
    CREATE INDEX IF NOT EXISTS users_google_id ON users(google_id);
    CREATE INDEX IF NOT EXISTS users_wechat_id ON users(wechat_id);
  `)
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name)
  if (!cols.includes('avatar')) db.exec('ALTER TABLE users ADD COLUMN avatar TEXT')
  migrateFromJsonIfNeeded(db, dir)
  return db
}

function rowToUser(row) {
  if (!row) return null
  const u = {
    id: row.id,
    email: row.email || '',
    name: row.name || '',
    createdAt: row.created_at,
  }
  if (row.github_id) u.githubId = row.github_id
  if (row.google_id) u.googleId = row.google_id
  if (row.wechat_id) u.wechatId = row.wechat_id
  if (row.wechat_open_id) u.wechatOpenId = row.wechat_open_id
  if (row.avatar) u.avatar = row.avatar
  return u
}

function migrateFromJsonIfNeeded(database, dir) {
  const jsonPath = join(dir, 'users.json')
  if (!existsSync(jsonPath)) return
  const count = database.prepare('select count(*) as n from users').get().n
  if (count > 0) return
  let raw = {}
  try {
    raw = JSON.parse(readFileSync(jsonPath, 'utf8'))
  } catch {
    return
  }
  if (!raw || typeof raw !== 'object') return
  const insert = database.prepare(`
    insert into users (
      store_key, id, email, name, created_at,
      github_id, google_id, wechat_id, wechat_open_id, avatar
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  database.exec('BEGIN')
  try {
    for (const [storeKey, u] of Object.entries(raw)) {
      if (!u || typeof u !== 'object' || !u.id) continue
      insert.run(
        storeKey,
        String(u.id),
        String(u.email || ''),
        String(u.name || ''),
        String(u.createdAt || new Date().toISOString()),
        u.githubId ? String(u.githubId) : null,
        u.googleId ? String(u.googleId) : null,
        u.wechatId ? String(u.wechatId) : null,
        u.wechatOpenId ? String(u.wechatOpenId) : null,
        u.avatar ? String(u.avatar) : null,
      )
    }
    database.exec('COMMIT')
  } catch (e) {
    database.exec('ROLLBACK')
    throw e
  }
  try {
    renameSync(jsonPath, join(dir, 'users.json.bak'))
  } catch {
    
  }
}


export function readUsersMap() {
  const rows = openDb().prepare('select * from users').all()
  const out = {}
  for (const row of rows) out[row.store_key] = rowToUser(row)
  return out
}

function writeUsersMapLocal(users) {
  const d = openDb()
  const insert = d.prepare(`
    insert into users (
      store_key, id, email, name, created_at,
      github_id, google_id, wechat_id, wechat_open_id, avatar
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  d.exec('BEGIN')
  try {
    d.prepare('delete from users').run()
    for (const [storeKey, u] of Object.entries(users || {})) {
      if (!u || typeof u !== 'object' || !u.id) continue
      insert.run(
        storeKey,
        String(u.id),
        String(u.email || ''),
        String(u.name || ''),
        String(u.createdAt || new Date().toISOString()),
        u.githubId ? String(u.githubId) : null,
        u.googleId ? String(u.googleId) : null,
        u.wechatId ? String(u.wechatId) : null,
        u.wechatOpenId ? String(u.wechatOpenId) : null,
        u.avatar ? String(u.avatar) : null,
      )
    }
    d.exec('COMMIT')
  } catch (e) {
    d.exec('ROLLBACK')
    throw e
  }
}


export function writeUsersMap(users) {
  writeUsersMapLocal(users)
}


export async function writeUsersMapAsync(users) {
  writeUsersMapLocal(users)
  if (!pgConfigured()) return
  const { pgWriteUsersMap } = await import('./users-pg.mjs')
  await pgWriteUsersMap(users)
}

export function findUserById(id) {
  if (!id) return null
  return rowToUser(
    openDb().prepare('select * from users where id = ?').get(String(id)),
  )
}

export function findUserByEmail(email) {
  if (!email) return null
  return rowToUser(
    openDb().prepare('select * from users where email = ?').get(String(email)),
  )
}

export function deleteUserById(id) {
  const info = openDb().prepare('delete from users where id = ?').run(String(id || ''))
  return info.changes > 0
}

export async function deleteUserByIdAsync(id) {
  const ok = deleteUserById(id)
  if (!pgConfigured()) return ok
  const { pgDeleteUserById } = await import('./users-pg.mjs')
  await pgDeleteUserById(id)
  return ok
}


export async function hydrateUsersFromPg() {
  if (!pgConfigured()) return { ok: true, skipped: true }
  const { migratePg } = await import('./pg-core.mjs')
  const { pgReadUsersMap } = await import('./users-pg.mjs')
  await migratePg()
  const map = await pgReadUsersMap()
  writeUsersMapLocal(map)
  return { ok: true, count: Object.keys(map).length }
}


export function resetUsersDbForTests() {
  if (db) {
    try {
      db.close()
    } catch {
      
    }
  }
  db = null
}
