
import pg from 'pg'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pgConfigured } from './data-root.mjs'

const { Pool } = pg
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS_DIR = join(ROOT, 'scripts', 'pg-migrations')

let pool = null

export function getDatabaseUrl(env = process.env) {
  return String(env.DATABASE_URL || '').trim() || null
}

export function getPool(env = process.env) {
  const url = getDatabaseUrl(env)
  if (!url) throw new Error('未配置 DATABASE_URL')
  if (!pool) {
    pool = new Pool({
      connectionString: url,
      max: Number(env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
    })
  }
  return pool
}


export async function resetPgPool() {
  if (pool) {
    await pool.end().catch(() => {})
    pool = null
  }
}

export async function withPg(fn, env = process.env) {
  const client = await getPool(env).connect()
  try {
    return await fn(client)
  } finally {
    client.release()
  }
}

export async function pgHealth(env = process.env) {
  if (!pgConfigured(env)) return { ok: false, reason: 'not_configured' }
  try {
    const r = await withPg((c) => c.query('select 1 as ok'), env)
    return { ok: r.rows[0]?.ok === 1, reason: null }
  } catch (e) {
    return { ok: false, reason: e?.message || String(e) }
  }
}

const MIGRATION_FILES = [
  '001_users.sql',
  '002_credits_orders.sql',
  '003_control_json.sql',
  '004_users_avatar.sql',
]

export async function migratePg(env = process.env) {
  if (!pgConfigured(env)) throw new Error('未配置 DATABASE_URL，无法迁移')
  return withPg(async (client) => {
    await client.query(`
      create table if not exists schema_migrations (
        id text primary key,
        applied_at timestamptz not null default now()
      )
    `)
    for (const file of MIGRATION_FILES) {
      const id = file
      const done = await client.query('select 1 from schema_migrations where id = $1', [id])
      if (done.rowCount) continue
      const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8')
      await client.query('begin')
      try {
        await client.query(sql)
        await client.query('insert into schema_migrations (id) values ($1)', [id])
        await client.query('commit')
      } catch (e) {
        await client.query('rollback')
        throw e
      }
    }
    return { ok: true, applied: MIGRATION_FILES }
  }, env)
}
