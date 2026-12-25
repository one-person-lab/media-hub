
export const WECHAT_AUTHORIZE = 'https://open.weixin.qq.com/connect/qrconnect'
export const WECHAT_TOKEN = 'https://api.weixin.qq.com/sns/oauth2/access_token'
export const WECHAT_USERINFO = 'https://api.weixin.qq.com/sns/userinfo'
export const WECHAT_SCOPE = 'snsapi_login'

export function wechatConfigured(env = process.env) {
  return !!(env.WECHAT_APP_ID && env.WECHAT_APP_SECRET)
}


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


export async function exchangeCode({ code, appId, appSecret, fetchImpl = fetch }) {
  const q = new URLSearchParams({ appid: appId, secret: appSecret, code, grant_type: 'authorization_code' })
  const res = await fetchImpl(`${WECHAT_TOKEN}?${q}`, { signal: AbortSignal.timeout(10_000) })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.errcode || !body.access_token) {
    throw new Error(String(body.errmsg || `微信换 token 失败（HTTP ${res.status}）`))
  }
  return body
}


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
