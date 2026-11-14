/**
 * 微信网站应用登录：扫码页 → code 换网页授权 access_token → 拉这个人。
 *
 * 只碰网络不碰 http 服务端——授权跳转、cookie 那一层在 server-core，这里给的是能测的三步。
 * 凭据只从环境变量读（WECHAT_APP_ID / WECHAT_APP_SECRET），没配就别出登录获取方式。
 *
 * 为什么和 GitHub、Google 写法不一样：微信这一套是 GET 带 query、失败也回 HTTP 200 只给 errcode，
 * 而且拿回来的是 openid/unionid 不是邮箱——所以认人只能按微信的身份键，别处不能照抄。
 */
export const WECHAT_AUTHORIZE = 'https://open.weixin.qq.com/connect/qrconnect'
export const WECHAT_TOKEN = 'https://api.weixin.qq.com/sns/oauth2/access_token'
export const WECHAT_USERINFO = 'https://api.weixin.qq.com/sns/userinfo'
export const WECHAT_SCOPE = 'snsapi_login'

export function wechatConfigured(env = process.env) {
  return !!(env.WECHAT_APP_ID && env.WECHAT_APP_SECRET)
}

/** 扫码那张页。微信要求结尾带 #wechat_redirect，且 redirect_uri 的域名必须是添加过的那个授权回调域 */
export function authorizeUrl({ appId, redirectUri, state }) {
  const q = new URLSearchParams({
    appid: appId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: WECHAT_SCOPE,
    state,
  })
  return `${WECHAT_AUTHORIZE}?${q}#wechat_redirect`
}

/**
 * code 换网页授权 token。微信这里回的不只是 token：openid 和 unionid 也在这一步，
 * 后面拉身份要带 openid，所以整个 body 交回上层，别只抠 access_token。
 * 失败是 HTTP 200 + errcode，所以判据得看 errcode 和 access_token，不能只看 res.ok。
 */
export async function exchangeCode({ code, appId, appSecret, fetchImpl = fetch }) {
  const q = new URLSearchParams({ appid: appId, secret: appSecret, code, grant_type: 'authorization_code' })
  const res = await fetchImpl(`${WECHAT_TOKEN}?${q}`, { signal: AbortSignal.timeout(10_000) })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.errcode || !body.access_token) {
    throw new Error(String(body.errmsg || `微信换 token 失败（HTTP ${res.status}）`))
  }
  return body
}

/**
 * 拉这个人。身份键优先 unionid——同一个开放平清单号下的多个应用拿到的 unionid 是同一个，
 * 而 openid 换一款就换一个；只有 unionid 没下来（没绑开放平清单号那几种）才退回 openid。
 * 微信不给邮箱，所以这里没有 email 这个字段，上层按微信身份建号。
 */
export async function wechatIdentity({ accessToken, openid, unionid }, { fetchImpl = fetch } = {}) {
  const q = new URLSearchParams({ access_token: accessToken, openid: String(openid || ''), lang: 'zh_CN' })
  const res = await fetchImpl(`${WECHAT_USERINFO}?${q}`, { signal: AbortSignal.timeout(10_000) })
  const me = await res.json().catch(() => ({}))
  if (!res.ok || me.errcode || !me.openid) {
    throw new Error(String(me.errmsg || `微信没回身份（HTTP ${res.status}）`))
  }
  const uid = String(me.unionid || unionid || '')
  return {
    id: uid || String(me.openid),
    openid: String(me.openid),
    unionid: uid,
    name: String(me.nickname || ''),
    picture: String(me.headimgurl || ''),
  }
}
