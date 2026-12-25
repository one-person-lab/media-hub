
import { shiftDay } from './day-core.mjs'

export const DAILY_KEYS = ['views', 'exposure', 'likes', 'collects', 'comments', 'shares', 'new_followers']

function num(v) {
  if (v == null || v === '') return null
  const n = Number(String(v).replace(/,/g, '').replace(/[^\d.+-]/g, ''))
  return Number.isFinite(n) ? n : null
}


function dayStr(v) {
  if (typeof v === 'number') return new Date(v + 8 * 3600e3).toISOString().slice(0, 10)
  const m = String(v ?? '').match(/(\d{4})\D?(\d{2})\D?(\d{2})/)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

function toDaily(byDate) {
  return Object.entries(byDate)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({ date, ...Object.fromEntries(DAILY_KEYS.map((k) => [k, v[k] ?? null])) }))
}

function jsonOf(body) {
  if (!body) return null
  if (typeof body === 'object') return body
  try { return JSON.parse(body) } catch { return null }
}


export function parseMpDaily(responses) {
  const byDate = {}
  for (const r of responses || []) {
    const u = String(r?.url ?? '')
    const j = jsonOf(r?.body)
    if (!j) continue

    
    if (/action=get_article_stat_tendency_and_source/.test(u)) {
      const rows = j?.all_article_stat_tendency?.list
      if (!Array.isArray(rows)) continue
      const totals = rows.filter((x) => Number(x?.scene) === 9999)
      const use = totals.length ? totals : rows
      for (const x of use) {
        const date = dayStr(Number(x?.date) * 1000) 
        if (!date) continue
        const o = (byDate[date] ??= {})
        for (const [key, field] of [['views', 'read_uv'], ['shares', 'share_uv'], ['collects', 'collection_uv']]) {
          const v = num(x?.[field])
          if (v != null) o[key] = (o[key] ?? 0) + v
        }
      }
    }

    
    if (/\/misc\/useranalysis\?/.test(u) && /begin_date=/.test(u)) {
      const list = j?.category_list
      if (!Array.isArray(list)) continue
      const all = list.find((c) => Number(c?.user_source) === 99999999) || list[0]
      for (const x of all?.list || []) {
        const date = dayStr(x?.date)
        if (!date) continue
        const net = num(x?.netgain_user) ?? (num(x?.new_user) != null && num(x?.cancel_user) != null
          ? num(x.new_user) - num(x.cancel_user) : null)
        if (net != null) (byDate[date] ??= {}).new_followers = net
      }
    }
  }
  return Object.keys(byDate).length ? toDaily(byDate) : null
}


export function parseSphDaily(responses, asOf) {
  let fans = null
  let post = null
  for (const r of responses || []) {
    const u = String(r?.url ?? '')
    const d = jsonOf(r?.body)?.data
    if (!d) continue
    
    if (Array.isArray(d.netAdd) && Array.isArray(d.total) && (!fans || d.netAdd.length > fans.netAdd.length)) {
      fans = d
    }
    const td = d.totalData
    if (Array.isArray(td?.browse)) {
      
      const preferred = !/finderNewLife/i.test(u)
      const better = !post || (preferred && !post.preferred) || (preferred === post.preferred && td.browse.length > post.total.browse.length)
      if (better) post = { preferred, total: td }
    }
  }
  if (!fans && !post) return null

  const byDate = {}
  const put = (arrays, key, date, i) => {
    for (const a of arrays) {
      const v = Array.isArray(a) && a[i] != null ? num(a[i]) : null
      if (v != null) { (byDate[date] ??= {})[key] = v; return }
    }
  }
  const rowsFor = (len) => Array.from({ length: len }, (_, i) => ({ date: shiftDay(asOf, -(len - 1 - i)), i }))
  if (fans) {
    for (const { date, i } of rowsFor(fans.netAdd.length)) put([fans.netAdd], 'new_followers', date, i)
  }
  if (post) {
    const t = post.total
    for (const { date, i } of rowsFor(t.browse.length)) {
      put([t.browse], 'views', date, i)
      put([t.like], 'likes', date, i)
      put([t.comment], 'comments', date, i)
      put([t.forward, t.forwardAggregation], 'shares', date, i)
      put([t.fav], 'collects', date, i)
    }
  }
  return Object.keys(byDate).length ? toDaily(byDate) : null
}


export function sphFollowers(responses) {
  let best = null
  for (const r of responses || []) {
    const t = jsonOf(r?.body)?.data?.total
    if (Array.isArray(t) && (!best || t.length > best.length)) best = t
  }
  return best?.length ? num(best[best.length - 1]) : null
}
