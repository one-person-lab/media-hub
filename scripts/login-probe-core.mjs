/** 登录态速检的判据：不开浏览器，拿号库里那套 cookie 直接问平台接口
 *
 * 为什么要这一份：授权页那颗「重新检测」原来只能叫发布核对发布结果——它开浏览器、逐号换登录态，
 * 一轮几分钟，人点完授权紧接着要做的下一件事就得等它。可这三个平台的后台有同域接口，
 * 带 cookie 就能问出「登没登着、是谁的、发布过几条」，这些不必碰浏览器。
 * 2026-11-05 实测直连可通：小红书 user/info、抖音 user/info 与 work_list、
 * 公众号首页 302 交出 token + appmsgpublish；小红书笔记列表要 x-s 签名，直连回 406，
 * 所以那一栏的条数仍由发布核对发布结果给，速检只补登录态。
 *
 * 快手与视频号判不了：快手的作品列表只出现在页面自己发的请求里，视频号的后台是 wujie 微前端、
 * 接口藏在子应用帧——这两个照旧走浏览器那一趟（publish-check 的 CHECKS）。
 *
 * 判据宁缺毋滥：只有接口明确把人弹回登录页/说会话失效才报「已失效」，其余一律「没测出来」，
 * 不拿一次读不到冒充掉线（同 publish-check 那把尺）。
 */
import { IDENTITY_URL, readIdentity, identityLabel, identityVerdict, identityMismatchError } from './account-identity-core.mjs'
import { classify, nextOf, labelOf } from './error-catalog.mjs'

/** 能直连判登录态的平台；不在表里的照旧走浏览器那趟核对发布结果 */
export const DIRECT_PLATFORMS = ['小红书', '抖音', '公众号']
export const isDirect = (platform) => DIRECT_PLATFORMS.includes(platform)

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const DOUYIN_LIST = 'https://creator.douyin.com/janus/douyin/creator/pc/work_list?status=0&count=50&max_cursor=0&scene=star_atlas&device_platform=android&aid=1128'
const MP_HOME = 'https://mp.weixin.qq.com/'
const mpPublishUrl = (token) => `https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&begin=0&count=20&token=${token}&lang=zh_CN&f=json&ajax=1`

const LOGIN_URL = /login|passport|signin|qrcode|qrconnect|sso/i
const LOGIN_TEXT = /扫码登录|请使用微信扫码|请登录|立即登录|微信扫一扫/

/** 号库里那套 cookie 里属于这个域名的部分，拼成 Cookie 头。
 *  值只在参数之间走，一个字节都不许进日志与界面（同 cookie-vault 的规矩）。 */
export function cookieHeaderFor(cookies, host) {
  return (cookies || [])
    .filter((c) => {
      const d = String(c.domain || '').replace(/^\./, '')
      return d && (host === d || host.endsWith(`.${d}`))
    })
    .map((c) => `${c.name}=${c.value}`)
    .join('; ')
}

/** 直连用的请求头：带这个账号那套登录态的 cookie、带后台地址当 referer（平台认这个），别的都不必。
 *  jar 是 readVaultFull 回来的那一套 `{ cookies, storage }`。 */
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

/** 这一跳/这一屏是不是登录页：地址落到 login/passport，或 HTML 里摆着扫码引导。
 *  只认这两样，读不到数不算掉线——改版、限流、签名缺失都会读不到。 */
export function loginWallOf(res) {
  const loc = String(res?.location || '')
  if (loc && LOGIN_URL.test(loc)) return `把人弹回了登录页（${loc.slice(0, 80)}）`
  const body = String(res?.body || '')
  if (!/json/i.test(String(res?.headers?.['content-type'] || '')) && LOGIN_TEXT.test(body.slice(0, 4000))) {
    return '这一屏摆的是扫码登录页（没登着）'
  }
  return ''
}

/** 读到身份：本人就把它当凭据，是别人就点名——接口回了数据只证明「有个账号登着」，不证明是这个账号 */
function identityRow(acct, who, rows, extra) {
  if (!who?.nickname) return { state: 'ok', ...extra }
  const verdict = identityVerdict(acct, who)
  if (verdict === 'mismatch') {
    return { state: 'error', error: identityMismatchError(acct, who, rows.filter((r) => r.id !== acct.id)) }
  }
  return { state: 'ok', account: identityLabel(who), ...(who.avatar ? { avatarUrl: who.avatar } : {}), ...extra }
}

/* ==================== 三个平台各怎么问 ==================== */

async function probeXhs(acct, { get, jar, rivals }) {
  const url = IDENTITY_URL[acct.platform]
  const res = await get(url, { headers: headersFor(jar, url, acct.backend) })
  const wall = loginWallOf(res)
  if (wall) return { state: 'out', error: `小红书${wall}` }
  const j = jsonOf(res)
  if (!j) return { state: 'error', error: `小红书身份接口返回非 JSON（HTTP ${res.status}）：多半是改版或限流` }
  const who = readIdentity('小红书', j)
  if (!who) return { state: 'error', error: `小红书身份接口没报出昵称（code=${j.code ?? j.success ?? '-'}）` }
  // 笔记列表要 x-s 签名，直连拿不到条数：这一栏的条数沿用上一次的，由发布核对发布结果刷新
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
    return { state: 'error', error: `抖音两个接口都没报出人（HTTP ${info.status}/${list.status}）：没读到后台作品读数` }
  }
  return identityRow(acct, who, rivals, { count: items.length, evidence: `${items.length} 条已发布` })
}

async function probeMp(acct, { get, jar, rivals }) {
  const home = await get(MP_HOME, { headers: headersFor(jar, MP_HOME), redirect: 'manual' })
  const loc = String(home.location || '')
  if (/^\/wxamp/.test(loc)) {
    return { state: 'error', error: `后台现在登的是小程序，不是公众号「${acct.nickname || acct.id}」：在 Ego Lite 里把身份切回公众号再扫一次码` }
  }
  const wall = loginWallOf(home)
  if (wall) return { state: 'out', error: `公众号${wall}` }
  const token = (loc.match(/token=(\d+)/) || [])[1] || ''
  if (!token) return { state: 'error', error: `公众号首页没交出 token（HTTP ${home.status}）` }
  const url = mpPublishUrl(token)
  const res = await get(url, { headers: headersFor(jar, url, `${MP_HOME}cgi-bin/home?t=home/index&lang=zh_CN&token=${token}`) })
  const j = jsonOf(res)
  if (!j) return { state: 'error', error: `发表记录接口返回非 JSON（HTTP ${res.status}）：多半是改版` }
  const ret = j.base_resp?.ret
  if (ret !== 0) {
    const msg = String(j.base_resp?.errmsg || '')
    if (/session|登录|过期|invalid/i.test(msg)) return { state: 'out', error: `公众号会话已失效（ret=${ret}：${msg}）` }
    return { state: 'error', error: `发表记录接口 ret=${ret}：${msg || '未知错误'}` }
  }
  let page
  try { page = JSON.parse(j.publish_page || '{}') } catch { return { state: 'error', error: '发表记录里的 publish_page 不是 JSON（改版）' } }
  const notes = (page.publish_list || []).flatMap((p) => {
    let info
    try { info = JSON.parse(p.publish_info || '{}') } catch { return [] }
    return (info.appmsg_info || []).filter((m) => m.title && !m.is_deleted)
  })
  return identityRow(acct, null, rivals, { count: notes.length, evidence: `${notes.length} 条已发布` })
}

const PROBES = { 小红书: probeXhs, 抖音: probeDouyin, 公众号: probeMp }

/** 问一个账号：`get` 由调用方给（脚本给真 fetch，测试给假的），jar 是号库里那套 cookie。
 *  判不了的平台返回 skip，调用方据此把它交回浏览器那一趟。 */
export async function probeAccount(acct, { get, jar, rivals = [] }) {
  const probe = PROBES[acct.platform]
  if (!probe) return { state: 'skip' }
  if (!jar?.cookies?.length) return { state: 'error', error: `这台机器上还没有${acct.platform}的登录态` }
  try {
    return await probe(acct, { get, jar, rivals })
  } catch (e) {
    return { state: 'error', error: `${acct.platform}速检没问成：${String(e?.message ?? e).slice(0, 160)}` }
  }
}

/* ==================== 落回 metrics/login-state.json ==================== */

/** 一条读数：与 publish-check 写的那份同形，界面与创作台照旧只认这一份。
 *  - 没读到条数时沿用上一次的 evidence：条数是上一趟浏览器核对发布结果的真实读数，不该被一次速检抹成空
 *  - avatar 同理：这一轮没带来新头像就留着旧的，别把界面上那张圆图抹破
 *  - 报错带上 error-catalog 的类名与那句「该做什么」：这条读数直接摆在授权页上 */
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
        : { state: 'error', error: row.error || '接口没读到' }
  const code = row.error ? classify(row.error) : ''
  const action = code ? nextOf(code) : ''
  const label = code ? labelOf(code) : ''
  return {
    ...seen, ...entry,
    ...(code ? { code } : {}), ...(label ? { label } : {}), ...(action ? { action } : {}),
    checkedAt,
  }
}

/** 合并：只换点名跑过的那几个账号，没测过的号保持原读数与时间（同 publish-check 的 --only 规矩）。
 *  速检没跑成的平台（skip）一律不动。 */
export function mergeLoginDoc(doc, rows, checkedAt) {
  const next = { ...(doc || {}), platforms: { ...(doc?.platforms || {}) } }
  for (const { acct, row } of rows) {
    if (row.state === 'skip') continue
    next.platforms[acct.id] = loginEntry(acct, next.platforms[acct.id], row, checkedAt)
  }
  next.checkedAt = checkedAt
  return next
}
