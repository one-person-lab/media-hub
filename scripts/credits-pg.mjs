
import { withPg } from './pg-core.mjs'

export async function pgLoadControlJson(name) {
  return withPg(async (c) => {
    const r = await c.query('select body, updated_at from control_json where name = $1', [name])
    if (!r.rowCount) return { body: null, updatedAt: null }
    return { body: r.rows[0].body, updatedAt: r.rows[0].updated_at }
  })
}

export async function pgSaveControlJson(name, body) {
  return withPg(async (c) => {
    await c.query(
      `insert into control_json (name, body, updated_at) values ($1, $2::jsonb, now())
       on conflict (name) do update set body = excluded.body, updated_at = now()`,
      [name, JSON.stringify(body && typeof body === 'object' ? body : {})],
    )
  })
}
