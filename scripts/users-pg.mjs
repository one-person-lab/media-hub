
import { withPg } from './pg-core.mjs'

function rowToUser(row) {
  if (!row) return null
  const u = {
    id: row.id,
    email: row.email || '',
    name: row.name || '',
    createdAt: row.created_at instanceof Date
      ? row.created_at.toISOString()
      : String(row.created_at || ''),
  }
  if (row.github_id) u.githubId = row.github_id
  if (row.google_id) u.googleId = row.google_id
  if (row.wechat_id) u.wechatId = row.wechat_id
  if (row.wechat_open_id) u.wechatOpenId = row.wechat_open_id
  if (row.avatar) u.avatar = row.avatar
  return u
}


export async function pgReadUsersMap() {
  return withPg(async (c) => {
    const r = await c.query('select * from users')
    const out = {}
    for (const row of r.rows) out[row.store_key] = rowToUser(row)
    return out
  })
}


export async function pgWriteUsersMap(users) {
  return withPg(async (c) => {
    await c.query('begin')
    try {
      await c.query('delete from users')
      for (const [storeKey, u] of Object.entries(users || {})) {
        if (!u || typeof u !== 'object' || !u.id) continue
        await c.query(
          `insert into users (
            store_key, id, email, name, created_at,
            github_id, google_id, wechat_id, wechat_open_id, avatar
          ) values ($1,$2,$3,$4,$5::timestamptz,$6,$7,$8,$9,$10)`,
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
            u.avatar || null,
          ],
        )
      }
      await c.query('commit')
    } catch (e) {
      await c.query('rollback')
      throw e
    }
  })
}

export async function pgUpsertUser(storeKey, u) {
  if (!u?.id) return
  return withPg(async (c) => {
    await c.query(
      `insert into users (
        store_key, id, email, name, created_at,
        github_id, google_id, wechat_id, wechat_open_id, avatar
      ) values ($1,$2,$3,$4,$5::timestamptz,$6,$7,$8,$9,$10)
      on conflict (store_key) do update set
        id = excluded.id,
        email = excluded.email,
        name = excluded.name,
        created_at = excluded.created_at,
        github_id = excluded.github_id,
        google_id = excluded.google_id,
        wechat_id = excluded.wechat_id,
        wechat_open_id = excluded.wechat_open_id,
        avatar = excluded.avatar`,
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
        u.avatar || null,
      ],
    )
  })
}

export async function pgDeleteUserById(id) {
  return withPg(async (c) => {
    const r = await c.query('delete from users where id = $1', [String(id || '')])
    return r.rowCount > 0
  })
}
