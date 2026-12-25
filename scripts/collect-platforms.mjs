
const fs = await import('node:fs/promises')


const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const DATA_ROOT = process.env.MEDIA_HUB_USER_WORKSPACE || ROOT

const { step, progress, plan, stopRequested } = await import(`file://${ROOT}/scripts/sync-step.mjs`)
const { mergeSnapshot } = await import(`file://${ROOT}/scripts/raw-snapshot-core.mjs`)
const { localDay, shiftDay } = await import(`file://${ROOT}/scripts/day-core.mjs`)
const { parseMpDaily, parseSphDaily, sphFollowers } = await import(`file://${ROOT}/scripts/platform-daily-core.mjs`)
const { resolveCollectTargets, collectBaseKey } = await import(`file://${ROOT}/scripts/collect-targets.mjs`)
const { openAccountSpace, ensureAccountPage, prepareAccountPage } = await import(`file://${ROOT}/scripts/ego-space.mjs`)
const onlyAt = process.argv.indexOf('--only')
const only = onlyAt < 0 ? '' : String(process.argv[onlyAt + 1] || '')
const accounts = JSON.parse(await fs.readFile(`${DATA_ROOT}/config/accounts.json`, 'utf8'))
const TARGETS = resolveCollectTargets(accounts, only)


const DATE = localDay()


function num(s) {
  if (s == null) return null
  const t = String(s).replace(/,/g, '')
  const m = t.match(/-?\d+(?:\.\d+)?/)
  if (!m) return null
  const v = Number(m[0])
  return /万/.test(t) ? Math.round(v * 10000) : v
}


function pick(txt, keys) {
  const out = {}
  for (const k of keys) {
    const m = txt.match(new RegExp(k + '\\s*([-+]?[\\d,]+(?:\\.\\d+)?%?)'))
    if (m) out[k] = m[1]
  }
  return out
}




const HOOK = `(() => {
  window.__apiLog = []
  const push = (u, resp) => {
    try {
      if (typeof resp !== 'string' || resp.charCodeAt(0) !== 123) return
      window.__apiLog.push({ url: String(u).slice(0, 400), body: resp.slice(0, 400000) })
    } catch (e) {}
  }
  const oF = window.fetch
  window.fetch = async function (input, init) {
    const u = typeof input === 'string' ? input : input && input.url
    const res = await oF.apply(this, arguments)
    try { const c = res.clone(); c.text().then((t) => push(u, t)) } catch (e) {}
    return res
  }
  const oX = XMLHttpRequest.prototype.open
  const oS = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (m, u) { this.__u = u; return oX.apply(this, arguments) }
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', () => { try { push(this.__u, this.responseText) } catch (e) {} })
    return oS.apply(this, arguments)
  }
})()`

const DAILY_KEYS = ['views', 'exposure', 'likes', 'collects', 'comments', 'shares', 'new_followers']


async function grabDaily(page, urlPattern, parse) {
  const body = await page.evaluate(
    (pat) => (window.__apiLog || []).filter((c) => new RegExp(pat).test(c.url)).pop()?.body ?? null,
    urlPattern,
  )
  if (!body) return null
  try {
    return parse(JSON.parse(body))
  } catch {
    return null
  }
}


async function grabAllDaily(page, urlPattern, parse) {
  const bodies = await page.evaluate(
    (pat) => (window.__apiLog || []).filter((c) => new RegExp(pat).test(c.url)).map((c) => c.body),
    urlPattern,
  )
  const merged = {}
  for (const b of bodies) {
    let daily = null
    try { daily = parse(JSON.parse(b)) } catch {}
    for (const d of daily ?? []) {
      const cur = (merged[d.date] ??= { date: d.date })
      for (const k of DAILY_KEYS) if (d[k] != null) cur[k] = d[k]
    }
  }
  const arr = Object.values(merged).sort((a, b) => a.date.localeCompare(b.date))
  return arr.length ? arr : null
}


async function grabDailyWait(page, urlPattern, parse, ms = 12000) {
  const dl = Date.now() + ms
  for (;;) {
    const r = await grabDaily(page, urlPattern, parse)
    if (r || Date.now() > dl) return r
    await page.waitForTimeout(2000)
  }
}
async function grabAllDailyWait(page, urlPattern, parse, ms = 12000) {
  const dl = Date.now() + ms
  for (;;) {
    const r = await grabAllDaily(page, urlPattern, parse)
    if (r || Date.now() > dl) return r
    await page.waitForTimeout(2000)
  }
}


async function collectResponses(page, urlPattern, sink, waitMs = 16000, stopWhen) {
  const re = new RegExp(urlPattern)
  const pending = new Map()
  const deadline = Date.now() + waitMs
  for (;;) {
    for (const e of await page.events()) {
      if (e.method === 'Network.responseReceived' && re.test(e.params.response.url)) {
        pending.set(e.params.requestId, e.params.response.url)
      }
      if (e.method === 'Network.loadingFinished' && pending.has(e.params.requestId)) {
        const url = pending.get(e.params.requestId)
        pending.delete(e.params.requestId)
        try {
          const b = await page.cdp('Network.getResponseBody', { requestId: e.params.requestId })
          if (b?.body) sink(url, b.base64Encoded ? Buffer.from(b.body, 'base64').toString('utf8') : b.body)
        } catch {  }
      }
    }
    if (stopWhen?.() || Date.now() > deadline) return
    await page.waitForTimeout(500)
  }
}

const dayStr = (v) => {
  if (v && typeof v === 'object' && v.year) return `${v.year}-${String(v.month).padStart(2, '0')}-${String(v.day).padStart(2, '0')}`
  
  if (typeof v === 'number') return new Date(v + 8 * 3600e3).toISOString().slice(0, 10)
  const m = String(v ?? '').match(/(\d{4})\D?(\d{2})\D?(\d{2})/)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

const toDaily = (byDate) =>
  Object.entries(byDate)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({ date, ...Object.fromEntries(DAILY_KEYS.map((k) => [k, v[k] ?? null])) }))


function parseXhsDaily(j) {
  const win = j?.data?.thirty ?? j?.data?.seven
  if (!win) return null
  const lists = {
    views: 'view_list', exposure: 'impl_count_list', likes: 'like_list', collects: 'collect_list',
    comments: 'comment_list', shares: 'share_list', new_followers: 'net_rise_fans_count_list',
  }
  const byDate = {}
  for (const [key, field] of Object.entries(lists)) {
    for (const e of Array.isArray(win[field]) ? win[field] : []) {
      const d = dayStr(e?.date)
      if (!d) continue
      const v = typeof e.count === 'number' ? e.count : num(String(e.count ?? ''))
      if (v != null) (byDate[d] ??= {})[key] = v
    }
  }
  return Object.keys(byDate).length ? toDaily(byDate) : null
}



const DY_ENG = {
  play_cnt: 'views', digg_cnt: 'likes', comment_cnt: 'comments',
  share_cnt: 'shares', collect_cnt: 'collects', net_fans_cnt: 'new_followers',
}
function parseDouyinDaily(j) {
  const arr = j?.metrics
  if (!Array.isArray(arr)) return null
  const byDate = {}
  for (const m of arr) {
    const key = DY_ENG[m?.english_metric_name]
    if (!key) continue
    for (const t of Array.isArray(m.trends) ? m.trends : []) {
      const d = dayStr(t?.date_time)
      if (!d) continue
      const v = typeof t.value === 'number' ? t.value : num(String(t.value ?? ''))
      if (v != null) (byDate[d] ??= {})[key] = v
    }
  }
  return Object.keys(byDate).length ? toDaily(byDate) : null
}




const KS_ENG = {
  PLAY: 'views', LIKE: 'likes', COMMENT: 'comments',
  SHARE: 'shares', PURE_INCREASE_FAN: 'new_followers',
}
function parseKuaishouDaily(j) {
  const arr = j?.data?.basicData
  if (!Array.isArray(arr)) return null
  const byDate = {}
  for (const m of arr) {
    const key = KS_ENG[m?.tab]
    if (!key) continue 
    for (const t of Array.isArray(m.trendData) ? m.trendData : []) {
      const d = dayStr(t?.date) 
      if (!d) continue
      const v = typeof t.count === 'number' ? t.count : num(String(t.count ?? ''))
      if (v != null) (byDate[d] ??= {})[key] = v
    }
  }
  return Object.keys(byDate).length ? toDaily(byDate) : null
}

async function gotoTolerant(page, url) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' })
  } catch (e) {
    
    const here = String(page.url?.() ?? '')
    if (!here.startsWith(new URL(url).origin)) {
      try { await page.goto(url) } catch {  }
    }
  }
}


async function text(page, url, waitMs, probe) {
  await gotoTolerant(page, url)
  const deadline = Date.now() + waitMs
  let txt = ''
  for (;;) {
    await page.waitForTimeout(1500)
    txt = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '))
    if (!probe || probe(txt) || Date.now() > deadline) return txt
  }
}

const result = { collectedAt: new Date().toISOString(), date: DATE, platforms: {}, errors: {} }
const stopNow = () => { if (stopRequested()) throw new Error('人工停止，该平台本轮未执行') }
plan(TARGETS.map((a) => a.key))

for (const acct of TARGETS) {
  const KEY = acct.key
  const BASE_KEY = collectBaseKey(acct)
  const platformOf = (p) => (BASE_KEY === p ? KEY : p)
  const fail = (p, e) => { result.errors[platformOf(p)] = String(e?.message ?? e).slice(0, 200) }
  const skipped = new Set()
  const acctTask = await openAccountSpace('collect-platforms', acct.key, { root: ROOT, profileName: acct.nickname ? `${acct.platform}·${acct.nickname}` : '' })
  try {
    const page = await ensureAccountPage(acctTask)
    await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: HOOK })
    const seed = await prepareAccountPage(acctTask, page, { accountKey: acct.key, platform: acct.platform, backend: acct.backend, root: ROOT })
    console.log(`[collect] ${acct.key} Profile：${seed.seeded ? `已播种 ${seed.source} ${seed.count} 条` : seed.reason}`)
    const skipNow = (p) => {
      if (p !== BASE_KEY) { skipped.add(p); return true }
      progress(KEY, '采集中')
      return false
    }
    const reportStep = (p) => {
      if (skipped.has(p)) return
      step(platformOf(p), result.errors[platformOf(p)] ? 'error' : 'ok', { note: result.errors[platformOf(p)] || '' })
    }
    const enterAccount = async () => { stopNow() }


const x = BASE_KEY === 'xiaohongshu' ? (result.platforms[KEY] = {
  nickname: null, following: null, followers: null, likesCollects: null,
  period: null, metrics: {}, daily: null, notes: [],
}) : null
if (!skipNow('xiaohongshu')) try {
  await enterAccount('xiaohongshu')
  
  const XHS_HOME = await text(page, 'https://creator.xiaohongshu.com/new/home', 20000, (t) => {
    const m = t.match(/关注数\s+([\d,]+)\s+粉丝数\s+([\d,]+)\s+获赞与收藏\s+([\d,]+)/)
    return m && m[1] !== '0' && m[3] !== '0'
  })
  
  x.daily = await grabDailyWait(page, 'datacenter/account/base', parseXhsDaily)
  const xhsAcc = XHS_HOME.match(/(\S+)\s+([\d,]+)\s+关注数\s+([\d,]+)\s+粉丝数\s+([\d,]+)\s+获赞与收藏/)
  Object.assign(x, {
    nickname: xhsAcc ? xhsAcc[1] : null,
    following: xhsAcc ? num(xhsAcc[2]) : null,
    followers: xhsAcc ? num(xhsAcc[3]) : null,
    likesCollects: xhsAcc ? num(xhsAcc[4]) : null,
    period: (XHS_HOME.match(/统计周期\s*([\d-]+\s*至\s*[\d-]+)/) || [])[1] || null,
    metrics: pick(XHS_HOME, [
      '曝光数', '观看数', '封面点击率', '视频完播率',
      '点赞数', '评论数', '收藏数', '分享数',
      '净涨粉', '新增关注', '取消关注', '主页访客',
    ]),
  })

  
  await gotoTolerant(page, 'https://creator.xiaohongshu.com/statistics/data-analysis')
  const gridDeadline = Date.now() + 20000
  let grid = []
  for (;;) {
    grid = await page.evaluate(() => {
      const trs = [...document.querySelectorAll('table tr')]
      return trs.map((tr) =>
        [...tr.querySelectorAll('td,th')].map((c) => (c.innerText || '').replace(/\s+/g, ' ').trim()),
      )
    })
    if (grid.length > 1 || Date.now() > gridDeadline) break
    await page.waitForTimeout(2000)
  }
  const head = grid[0] || []
  if (head.length) {
    x.notes = grid
      .slice(1)
      .map((row) => {
        const o = {}
        head.forEach((h, i) => { o[h] = row[i] ?? null })
        return o
      })
      .filter((o) => o[head[0]])
  }
} catch (e) { fail('xiaohongshu', e) }
reportStep('xiaohongshu')


const d = BASE_KEY === 'douyin' ? (result.platforms[KEY] = {
  nickname: null, douyinId: null, following: null, followers: null, likes: null,
  period: null, metrics: {}, daily: null,
}) : null
if (!skipNow('douyin')) try {
  await enterAccount('douyin')
  const DY_HOME = await text(page, 'https://creator.douyin.com/creator-micro/home', 20000, (t) => /获赞\s+[\d,.万]+/.test(t))
  const dyAcc = DY_HOME.match(/(\S+)\s+抖音号：\s*(\d+)/)
  const dyCnt = DY_HOME.match(/关注\s+([\d,.万]+)\s+粉丝(?:指数)?\s+([\d,.万]+)\s+获赞\s+([\d,.万]+)/)
  Object.assign(d, {
    nickname: dyAcc ? dyAcc[1] : null,
    douyinId: dyAcc ? dyAcc[2] : null,
    following: dyCnt ? num(dyCnt[1]) : null,
    followers: dyCnt ? num(dyCnt[2]) : null,
    likes: dyCnt ? num(dyCnt[3]) : null,
  })

  const DY_DATA = await text(page, 'https://creator.douyin.com/creator-micro/data-center/operation', 20000, (t) => {
    const m = t.match(/播放量\s+([\d,.万]+)/)
    return /统计周期：/.test(t) && m && m[1] !== '0'
  })
  
  d.daily = await grabAllDailyWait(page, 'douyin/creator/data/overview/dashboard', parseDouyinDaily)
  d.period = ((DY_DATA.match(/统计周期：([\d.\-\s至]+)/) || [])[1] || '').trim() || null
  d.metrics = pick(DY_DATA, [
    '播放量', '互动率', '完播率', '作品数', '粉丝净增',
    '投稿量', '总播放量', '总点赞量', '总分享量', '总评论量',
    '5秒完播率', '2秒跳出率', '封面点击率', '平均播放时长',
    '总粉丝量', '吸粉量', '脱粉量', '回访粉丝量',
  ])
} catch (e) { fail('douyin', e) }
reportStep('douyin')


const k = BASE_KEY === 'kuaishou' ? (result.platforms[KEY] = {
  nickname: null, followers: null, period: null, metrics: {}, daily: null,
}) : null
if (!skipNow('kuaishou')) try {
  await enterAccount('kuaishou')
  await gotoTolerant(page, 'https://cp.kuaishou.com/profile')
  const acc = await grabDailyWait(page, 'creator/pc/home/userInfo', (j) => j?.data?.coreUserInfo ?? null)
  k.nickname = acc?.userName ? String(acc.userName).trim() : null
  k.followers = acc?.fansNum != null ? num(String(acc.fansNum)) : null

  const ov = await grabDailyWait(page, 'creator/analysis/pc/home/author/overview', (j) => j?.data ?? null)
  if (ov) {
    k.metrics = Object.fromEntries(
      (ov.basicData || []).filter((m) => m?.name && m.sumCount != null).map((m) => [m.name, m.sumCount]),
    )
    k.daily = await grabDaily(page, 'creator/analysis/pc/home/author/overview', parseKuaishouDaily)
    
    const days = (k.daily || []).map((p) => p.date).sort()
    k.period = days.length ? `${days[0]} 至 ${days[days.length - 1]}` : null
  }
} catch (e) { fail('kuaishou', e) }
reportStep('kuaishou')




const s = BASE_KEY === 'sph' ? (result.platforms[KEY] = {
  nickname: null, followers: null, period: null, metrics: {}, daily: null,
}) : null
if (!skipNow('sph')) try {
  await enterAccount('sph')
  await page.cdp('Network.enable')
  const sphResp = []
  const sink = (url, body) => sphResp.push({ url, body })
  const SPH_API = 'mmfinderassistant-bin/statistic/(fans_trend|new_post_total_data)'
  const sevenDay = (body, kind) => {
    try {
      const d = JSON.parse(body)?.data
      const a = kind === 'fans' ? d?.netAdd : d?.totalData?.browse
      return Array.isArray(a) && a.length >= 7
    } catch { return false }
  }
  await gotoTolerant(page, 'https://channels.weixin.qq.com/platform/statistic/follower')
  await collectResponses(page, SPH_API, sink, 16000,
    () => sphResp.some((r) => /fans_trend/.test(r.url) && sevenDay(r.body, 'fans')))
  await gotoTolerant(page, 'https://channels.weixin.qq.com/platform/statistic/post')
  await collectResponses(page, SPH_API, sink, 16000,
    () => sphResp.some((r) => /new_post_total_data/.test(r.url) && sevenDay(r.body, 'post')))

  
  const asOf = shiftDay(DATE, -1)
  s.daily = parseSphDaily(sphResp, asOf)
  s.followers = sphFollowers(sphResp)
  if (s.daily?.length) {
    s.period = `${s.daily[0].date} 至 ${s.daily[s.daily.length - 1].date}`
    const net = s.daily[s.daily.length - 1].new_followers
    if (net != null) s.metrics = { 净增粉丝量: net }
  }
} catch (e) { fail('sph', e) }
reportStep('sph')




const m = BASE_KEY === 'mp' ? (result.platforms[KEY] = {
  nickname: null, followers: null, period: null, metrics: {}, daily: null,
}) : null
if (!skipNow('mp')) try {
  await enterAccount('mp')
  await page.cdp('Network.enable')
  const mpResp = []
  const sink = (url, body) => mpResp.push({ url, body })
  const MP_API = 'mp\\.weixin\\.qq\\.com/misc/(appmsganalysis|useranalysis)\\?'
  await gotoTolerant(page, 'https://mp.weixin.qq.com/')
  let token = ''
  for (let i = 0; i < 20 && !token; i++) {
    await page.waitForTimeout(500)
    const here = String(typeof page.url === 'function' ? await page.url() : page.url)
    if (/\/wxamp|\/cgi-bin\/login/.test(here)) throw new Error('公众号后台登的是小程序或已退出登录：先在 Ego Lite 里把身份切回公众号')
    token = (here.match(/token=(\d+)/) || [])[1] || ''
  }
  if (!token) throw new Error('公众号后台未登录，请重新扫码登录')
  await gotoTolerant(page, `https://mp.weixin.qq.com/misc/appmsganalysis?action=report&type=daily_v2&token=${token}&lang=zh_CN`)
  await collectResponses(page, MP_API, sink, 16000,
    () => mpResp.some((r) => /get_article_stat_tendency_and_source/.test(r.url)))
  await gotoTolerant(page, `https://mp.weixin.qq.com/misc/useranalysis?token=${token}&lang=zh_CN`)
  await collectResponses(page, MP_API, sink, 16000,
    () => mpResp.some((r) => /begin_date=/.test(r.url) && /netgain_user/.test(r.body)))
  m.daily = parseMpDaily(mpResp)
  if (m.daily?.length) m.period = `${m.daily[0].date} 至 ${m.daily[m.daily.length - 1].date}`
  for (const r of mpResp) {
    if (!/begin_date=/.test(r.url)) continue
    let j
    try { j = JSON.parse(r.body) } catch { continue }
    const all = (j?.category_list || []).find((c) => Number(c?.user_source) === 99999999) || j?.category_list?.[0]
    const f = all?.list?.at(-1) ? num(all.list.at(-1).cumulate_user) : null
    if (f != null) m.followers = f
  }
} catch (e) { fail('mp', e) }
reportStep('mp')

    
    const cur = result.platforms[KEY] || {}
    if (!skipped.has(BASE_KEY)) {
      if (BASE_KEY === 'xiaohongshu' && cur.nickname && !Object.keys(cur.metrics || {}).length) fail(BASE_KEY, '首页指标均未读取到（页面可能未加载完成）')
      if (BASE_KEY === 'douyin' && cur.nickname && !Object.keys(cur.metrics || {}).length) fail(BASE_KEY, '数据中心指标未读取到')
      if (BASE_KEY === 'kuaishou' && cur.nickname && !Array.isArray(cur.daily)) fail(BASE_KEY, '数据中心逐日数据未读取到（页面可能没加载完或改版）')
      if (BASE_KEY === 'sph' && !cur.daily && cur.followers == null && !result.errors[KEY]) fail(BASE_KEY, '数据中心的逐日数据未读取到（页面可能没加载完或改版）')
      if (BASE_KEY === 'mp' && !cur.daily && !result.errors[KEY]) fail(BASE_KEY, '内容分析与用户分析的逐日数据未读取到（页面可能没加载完或改版）')
    }
  } finally {
    await acctTask.finish({ keep: [] }).catch(() => {})
  }
}


await fs.mkdir(`${DATA_ROOT}/metrics/raw`, { recursive: true })
const outPath = `${DATA_ROOT}/metrics/raw/${DATE}.json`

let prev = null
try {
  prev = JSON.parse(await fs.readFile(outPath, 'utf8'))
} catch {  }
const doc = mergeSnapshot(prev, result)
await fs.writeFile(outPath, JSON.stringify(doc, null, 2) + '\n')



const landed = Object.fromEntries(TARGETS.map((a) => [a.key, doc.platforms[a.key] || {}]))
console.log(JSON.stringify({
  date: DATE,
  file: `metrics/raw/${DATE}.json`,
  accounts: TARGETS.map((a) => {
    const p = landed[a.key] || {}
    return {
      key: a.key,
      账号: p.nickname ?? null,
      粉丝: p.followers ?? null,
      指标: Object.keys(p.metrics || {}).length,
      日序列: (p.daily || []).length,
      已发布: (p.publishedList || []).length,
    }
  }),
  ...(Object.keys(result.errors).length ? { errors: result.errors } : {}),
}, null, 1))
if (Object.keys(result.errors).length) process.exitCode = 2

if (stopRequested()) process.exitCode = 3
