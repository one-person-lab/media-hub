
import { IDENTITY_URL, readIdentity, identityLabel, identityVerdict, identityMismatchError } from './account-identity-core.mjs'
import { classify, nextOf, labelOf } from './error-catalog.mjs'


export const DIRECT_PLATFORMS = ['小红书', '抖音', '公众号']
export const isDirect = (platform) => DIRECT_PLATFORMS.includes(platform)

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const DOUYIN_LIST = 'https://creator.douyin.com/janus/douyin/creator/pc/work_list?status=0&count=50&max_cursor=0&scene=star_atlas&device_platform=android&aid=1128'
const MP_HOME = 'https://mp.weixin.qq.com/'
const mpPublishUrl = (token) => `https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&begin=0&count=20&token=${token}&lang=zh_CN&f=json&ajax=1`

const LOGIN_URL = /login|passport|signin|qrcode|qrconnect|sso/i
const LOGIN_TEXT = /扫码登录|请使用微信扫码|请登录|立即登录|微信扫一扫/


export function cookieHeaderFor(cookies, host) {
  return (cookies || [])
    .filter((c) => {
      const d = String(c.domain || '').replace(/^\./, '')
      return d && (host === d || host.endsWith(`.${d}`))
    })
    .map((c) => `${c.name}=${c.value}`)
    .join('; ')
}


export function headersFor(jar, url, referer) {
  const host = new URL(url).host
  return {
    cookie: cookieHeaderFor(jar?.cookies, host),
    'user-agent': UA,
    accept: 'application/json, text/plain, */*',
    ...(referer ? { referer } : {}),
  }
}

const jsonOf = (r) => {
  try { return JSON.parse(String(r?.body || '')) } catch { return null }
}


export function loginWallOf(res) {
  const loc = String(res?.location || '')
  if (loc && LOGIN_URL.test(loc)) return `已跳转回登录页（${loc.slice(0, 80)}）`
  const body = String(res?.body || '')
  if (!/json/i.test(String(res?.headers?.['content-type'] || '')) && LOGIN_TEXT.test(body.slice(0, 4000))) {
    return '当前是扫码登录页，还未登录'
  }
  return ''
}


function identityRow(acct, who, rows, extra) {
  if (!who?.nickname) return { state: 'ok', ...extra }
  const verdict = identityVerdict(acct, who)
  if (verdict === 'mismatch') {
    return { state: 'error', error: identityMismatchError(acct, who, rows.filter((r) => r.id !== acct.id)) }
  }
  return { state: 'ok', account: identityLabel(who), ...(who.avatar ? { avatarUrl: who.avatar } : {}), ...extra }
}



async function probeXhs(acct, { get, jar, rivals }) {
  const url = IDENTITY_URL[acct.platform]
  const res = await get(url, { headers: headersFor(jar, url, acct.backend) })
  const wall = loginWallOf(res)
  if (wall) return { state: 'out', error: `小红书${wall}` }
  const j = jsonOf(res)
  if (!j) return { state: 'error', error: `小红书账号信息读取失败（HTTP ${res.status}），页面可能改版或被限流` }
  const who = readIdentity('小红书', j)
  if (!who) return { state: 'error', error: '小红书账号名称读取失败，请重新检测' }
  
  return identityRow(acct, who, rivals, {})
}

async function probeDouyin(acct, { get, jar, rivals }) {
  const url = IDENTITY_URL[acct.platform]
  const [info, list] = await Promise.all([
    get(url, { headers: headersFor(jar, url, acct.backend) }),
    get(DOUYIN_LIST, { headers: headersFor(jar, DOUYIN_LIST, acct.backend) }),
  ])
  const wall = loginWallOf(info) || loginWallOf(list)
  if (wall) return { state: 'out', error: `抖音${wall}` }
  const lj = jsonOf(list)
  const items = lj?.aweme_list || []
  const who = readIdentity('抖音', jsonOf(info)) || readIdentity('抖音', lj)
  if (!who && !items.length) {
    return { state: 'error', error: `抖音账号信息读取失败（HTTP ${info.status}/${list.status}）` }
  }
  return identityRow(acct, who, rivals, { count: items.length, evidence: `${items.length} 条已发布` })
}

async function probeMp(acct, { get, jar, rivals }) {
  const home = await get(MP_HOME, { headers: headersFor(jar, MP_HOME), redirect: 'manual' })
  const loc = String(home.location || '')
  if (/^\/wxamp/.test(loc)) {
    return { state: 'error', error: `当前登录的是小程序，不是公众号「${acct.nickname || acct.id}」：请在 Ego Lite 里切换到公众号后重新扫码` }
  }
  const wall = loginWallOf(home)
  if (wall) return { state: 'out', error: `公众号${wall}` }
  const token = (loc.match(/token=(\d+)/) || [])[1] || ''
  if (!token) return { state: 'error', error: `公众号首页读不到登录信息（HTTP ${home.status}），可能已退出登录` }
  const url = mpPublishUrl(token)
  const res = await get(url, { headers: headersFor(jar, url, `${MP_HOME}cgi-bin/home?t=home/index&lang=zh_CN&token=${token}`) })
  const j = jsonOf(res)
  if (!j) return { state: 'error', error: `公众号发表记录读取失败（HTTP ${res.status}），页面可能改版了` }
  const ret = j.base_resp?.ret
  if (ret !== 0) {
    const msg = String(j.base_resp?.errmsg || '')
    if (/session|登录|过期|invalid/i.test(msg)) return { state: 'out', error: '公众号登录已失效，请重新扫码' }
    return { state: 'error', error: `公众号发表记录读取失败：${msg || '未知错误'}` }
  }
  let page
  try { page = JSON.parse(j.publish_page || '{}') } catch { return { state: 'error', error: '公众号发表记录读取失败，页面可能改版了' } }
  const notes = (page.publish_list || []).flatMap((p) => {
    let info
    try { info = JSON.parse(p.publish_info || '{}') } catch { return [] }
    return (info.appmsg_info || []).filter((m) => m.title && !m.is_deleted)
  })
  return identityRow(acct, null, rivals, { count: notes.length, evidence: `${notes.length} 条已发布` })
}

const PROBES = { 小红书: probeXhs, 抖音: probeDouyin, 公众号: probeMp }


export async function probeAccount(acct, { get, jar, rivals = [] }) {
  const probe = PROBES[acct.platform]
  if (!probe) return { state: 'skip' }
  if (!jar?.cookies?.length) return { state: 'error', error: `这台机器上还没有${acct.platform}的登录信息，请先扫码授权` }
  try {
    return await probe(acct, { get, jar, rivals })
  } catch (e) {
    return { state: 'error', error: `${acct.platform}登录检查失败：${String(e?.message ?? e).slice(0, 160)}` }
  }
}




export function loginEntry(acct, prev, row, checkedAt) {
  const seen = {}
  if (row.account) seen.account = row.account
  const avatar = row.avatar || prev?.avatar
  if (avatar) seen.avatar = avatar
  const entry =
    row.state === 'ok'
      ? { state: 'ok', evidence: row.evidence || prev?.evidence }
      : row.state === 'out'
        ? { state: 'out', error: row.error }
        : { state: 'error', error: row.error || '未读取到数据' }
  const code = row.error ? classify(row.error) : ''
  const action = code ? nextOf(code) : ''
  const label = code ? labelOf(code) : ''
  return {
    ...seen, ...entry,
    ...(code ? { code } : {}), ...(label ? { label } : {}), ...(action ? { action } : {}),
    checkedAt,
  }
}


export function mergeLoginDoc(doc, rows, checkedAt) {
  const next = { ...(doc || {}), platforms: { ...(doc?.platforms || {}) } }
  for (const { acct, row } of rows) {
    if (row.state === 'skip') continue
    next.platforms[acct.id] = loginEntry(acct, next.platforms[acct.id], row, checkedAt)
  }
  next.checkedAt = checkedAt
  return next
}
