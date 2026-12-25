
import { createHash, randomBytes } from 'node:crypto'

export const GOOGLE_AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth'
export const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token'
export const GOOGLE_USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo'


export const GOOGLE_SCOPE = 'openid email profile'

export function googleConfigured(env = process.env) {
  return !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
}

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')


export function pkcePair() {
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  return { verifier, challenge }
}


export function authorizeUrl({ clientId, redirectUri, state, codeChallenge }) {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPE,
    state,
    prompt: 'select_account',
  })
  if (codeChallenge) {
    q.set('code_challenge', codeChallenge)
    q.set('code_challenge_method', 'S256')
  }
  return `${GOOGLE_AUTHORIZE}?${q}`
}


export async function exchangeCode({ code, redirectUri, clientId, clientSecret, codeVerifier, fetchImpl = fetch }) {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  })
  if (codeVerifier) body.set('code_verifier', codeVerifier)
  const res = await fetchImpl(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body,
    signal: AbortSignal.timeout(10_000),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || !json.access_token) {
    throw new Error(String(json.error_description || json.error || `Google 换 token 失败（HTTP ${res.status}）`))
  }
  return json.access_token
}


export async function googleIdentity(token, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(GOOGLE_USERINFO, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': 'media-hub' },
    signal: AbortSignal.timeout(10_000),
  })
  const me = await res.json().catch(() => ({}))
  if (!res.ok || !me.sub) throw new Error(`Google 没回身份（HTTP ${res.status}）`)
  const email = me.email_verified === false ? '' : String(me.email || '').trim()
  return { id: String(me.sub), email, name: String(me.name || '').trim(), picture: String(me.picture || '').trim() }
}
