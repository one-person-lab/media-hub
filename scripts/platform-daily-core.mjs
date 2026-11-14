/**
 * 公众号 / 视频号逐日读数解析：把后台接口响应还原成 daily 数组。
 *
 * 纯函数，不碰浏览器，能在 Node 里单测；采集脚本只负责把响应递进来。
 * 数据源（2026-11-07 实测）：
 *   公众号 内容分析 /misc/appmsganalysis?action=get_article_stat_tendency_and_source
 *          用户分析 /misc/useranalysis?&begin_date=...&end_date=...
 *   视频号 数据中心 /micro/statistic/.../statistic/fans_trend、new_post_total_data
 *
 * 只写后台真给了的指标，缺的留 null：看板对缺数的天不补 0，不能拿汇总值假装逐日值。
 */
import { shiftDay } from './day-core.mjs'

export const DAILY_KEYS = ['views', 'exposure', 'likes', 'collects', 'comments', 'shares', 'new_followers']

function num(v) {
  if (v == null || v === '') return null
  const n = Number(String(v).replace(/,/g, '').replace(/[^\d.+-]/g, ''))
  return Number.isFinite(n) ? n : null
}

/** 后台日序列按中国日历日给：毫秒时间戳加 8 小时再截，秒时间戳由调用方乘 1000 */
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

/** 公众号：内容趋势给阅读/分享/收藏，用户分析给净增关注，两份按日期合并 */
export function parseMpDaily(responses) {
  const byDate = {}
  for (const r of responses || []) {
    const u = String(r?.url ?? '')
    const j = jsonOf(r?.body)
    if (!j) continue

    // 内容分析：scene=9999 是「全部渠道」汇总行，一条就是一天
    if (/action=get_article_stat_tendency_and_source/.test(u)) {
      const rows = j?.all_article_stat_tendency?.list
      if (!Array.isArray(rows)) continue
      const totals = rows.filter((x) => Number(x?.scene) === 9999)
      const use = totals.length ? totals : rows
      for (const x of use) {
        const date = dayStr(Number(x?.date) * 1000) // 接口给的是秒
        if (!date) continue
        const o = (byDate[date] ??= {})
        for (const [key, field] of [['views', 'read_uv'], ['shares', 'share_uv'], ['collects', 'collection_uv']]) {
          const v = num(x?.[field])
          if (v != null) o[key] = (o[key] ?? 0) + v
        }
      }
    }

    // 用户分析：user_source=99999999 是「全部来源」，逐日一行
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

/** 视频号：接口只给数组不给日期，实测末位 = 后台统计截止日（昨天），往前推对齐 */
export function parseSphDaily(responses, asOf) {
  let fans = null
  let post = null
  for (const r of responses || []) {
    const u = String(r?.url ?? '')
    const d = jsonOf(r?.body)?.data
    if (!d) continue
    // 首页那份只有 2 天；数据中心页给 7 天，取最长的一条
    if (Array.isArray(d.netAdd) && Array.isArray(d.total) && (!fans || d.netAdd.length > fans.netAdd.length)) {
      fans = d
    }
    const td = d.totalData
    if (Array.isArray(td?.browse)) {
      // 「图文数据」页是另一套数据域，账号总览以「视频数据」页为准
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

/** 视频号粉丝存量：取最全那条 total 的末位，不再回退到几天前的旧值 */
export function sphFollowers(responses) {
  let best = null
  for (const r of responses || []) {
    const t = jsonOf(r?.body)?.data?.total
    if (Array.isArray(t) && (!best || t.length > best.length)) best = t
  }
  return best?.length ? num(best[best.length - 1]) : null
}
