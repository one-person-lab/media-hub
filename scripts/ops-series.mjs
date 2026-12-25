

const BEIJING_MS = 8 * 3600 * 1000
const DAY_MS = 86400000

const round2 = (n) => Math.round(n * 100) / 100


function parseBeijingDay(value, fallback) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim())
  if (!m) return fallback
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - BEIJING_MS
}


function isoOfBeijing(ms) {
  return new Date(ms + BEIJING_MS).toISOString()
}

function bucketKey(ms, gran) {
  const iso = isoOfBeijing(ms)
  if (gran === 'month') return iso.slice(0, 7)
  if (gran === 'day') return iso.slice(0, 10)
  
  const d = new Date(iso)
  const year = d.getUTCFullYear()
  const jan1 = Date.UTC(year, 0, 1)
  const dayOfYear = Math.floor((d.getTime() - jan1) / DAY_MS)
  const jan1Dow = new Date(jan1).getUTCDay()
  const firstMonday = (8 - jan1Dow) % 7
  const week =
    dayOfYear < firstMonday ? 0 : Math.floor((dayOfYear - firstMonday) / 7) + 1
  return `${year}-W${String(week).padStart(2, '0')}`
}

function emptyBuckets(fromMs, toMs, gran) {
  const out = []
  if (gran === 'month') {
    const start = isoOfBeijing(fromMs)
    let year = Number(start.slice(0, 4))
    let month = Number(start.slice(5, 7))
    while (Date.UTC(year, month - 1, 1) - BEIJING_MS < toMs) {
      out.push(`${year}-${String(month).padStart(2, '0')}`)
      month += 1
      if (month > 12) {
        month = 1
        year += 1
      }
    }
  } else {
    const step = gran === 'week' ? 7 * DAY_MS : DAY_MS
    for (let t = fromMs; t < toMs; t += step) out.push(bucketKey(t, gran))
  }
  return out
}

const toMsOf = (iso) => {
  const t = Date.parse(iso || '')
  return Number.isFinite(t) ? t : undefined
}


export function buildLoopSeries({ orders = [], users = [], from, to, granularity }, now = Date.now()) {
  const gran = ['day', 'month', 'week'].includes(granularity) ? granularity : 'month'

  const todayIso = isoOfBeijing(now)
  const defaultFrom =
    Date.UTC(Number(todayIso.slice(0, 4)), Number(todayIso.slice(5, 7)) - 12, 1) - BEIJING_MS
  const fromMs = parseBeijingDay(from, defaultFrom)
  const toMs = parseBeijingDay(to, now) + DAY_MS
  if (toMs <= fromMs) return null

  const keys = emptyBuckets(fromMs, toMs, gran)
  const byKey = new Map()
  for (const key of keys) {
    byKey.set(key, {
      bucket: key,
      newUsers: 0,
      orders: 0,
      revenue: 0,
      testOrders: 0,
      testRevenue: 0,
    })
  }
  const bucketOf = (ms) =>
    ms >= fromMs && ms < toMs ? byKey.get(bucketKey(ms, gran)) : undefined

  for (const o of orders) {
    if (o.status !== 'paid') continue
    const ms = toMsOf(o.paidAt || o.createdAt)
    if (ms === undefined) continue
    const bucket = bucketOf(ms)
    if (!bucket) continue
    const amount = Number(o.price) || 0
    const isTest = amount <= 0.01 || o.kind === 'test' || /^co_test/i.test(o.id || '')
    if (isTest) {
      bucket.testOrders += 1
      bucket.testRevenue = round2(bucket.testRevenue + amount)
    } else {
      bucket.orders += 1
      bucket.revenue = round2(bucket.revenue + amount)
    }
  }

  for (const u of users) {
    const ms = toMsOf(u.createdAt)
    if (ms === undefined) continue
    const bucket = bucketOf(ms)
    if (bucket) bucket.newUsers += 1
  }

  return {
    buckets: keys.map((key) => byKey.get(key)),
    currency: 'CNY',
    from: isoOfBeijing(fromMs).slice(0, 10),
    granularity: gran,
    to: isoOfBeijing(toMs - DAY_MS).slice(0, 10),
  }
}
