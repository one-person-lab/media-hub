
export const GITHUB_AUTHORIZE = 'https://github.com/login/oauth/authorize'
export const GITHUB_TOKEN = 'https://github.com/login/oauth/access_token'
export const GITHUB_API = 'https://api.github.com'

export function githubConfigured(env = process.env) {
  return !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET)
}


export function authorizeUrl({ clientId, redirectUri, state }) {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'read:user user:email',
    state,
  })
  return `${GITHUB_AUTHORIZE}?${q}`
}


const isTransientNetError = (err) => {
  const name = String(err?.name || '')
  const code = String(err?.cause?.code || err?.code || '')
  return name === 'TimeoutError' || name === 'AbortError' || name === 'TypeError'
    || /ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_SOCKET/i.test(code)
}

async function fetchGithub(fetchImpl, url, init, { retries = 1, timeoutMs = 15_000, retry5xx = false } = {}) {
  let lastErr = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
      if (retry5xx && res.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)))
        continue
      }
      return res
    } catch (e) {
      lastErr = e
      if (attempt < retries && isTransientNetError(e)) {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)))
        continue
      }
      throw e
    }
  }
  throw lastErr
}

export async function exchangeCode({ code, redirectUri, clientId, clientSecret, fetchImpl = fetch }) {
  const res = await fetchGithub(fetchImpl, GITHUB_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }),
  }, { retries: 1, timeoutMs: 15_000 })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body.access_token) {
    throw new Error(String(body.error_description || body.error || `GitHub 换 token 失败（HTTP ${res.status}）`))
  }
  return body.access_token
}


export async function githubIdentity(token, { fetchImpl = fetch } = {}) {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'media-hub' }
  const meRes = await fetchGithub(fetchImpl, `${GITHUB_API}/user`, { headers }, { retries: 2, timeoutMs: 15_000, retry5xx: true })
  const me = await meRes.json()
  let email = String(me.email || '').trim()
  if (!email) {
    const emailRes = await fetchGithub(fetchImpl, `${GITHUB_API}/user/emails`, { headers }, { retries: 2, timeoutMs: 15_000, retry5xx: true })
    const list = await emailRes.json()
    const rows = Array.isArray(list) ? list : []
    email = String((rows.find((r) => r.primary && r.verified) || rows.find((r) => r.verified) || {}).email || '').trim()
  }
  return { id: String(me.id || ''), login: String(me.login || ''), email, avatar: String(me.avatar_url || '') }
}
