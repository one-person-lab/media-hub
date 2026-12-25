import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})

import { ref } from 'vue'
import { creditsBalance } from './useCredits'


export interface AuthUser {
  id: string
  email: string
  name: string
  createdAt: string
  wechatBound?: boolean
  hasEmail?: boolean
  avatar?: string
}
export interface AuthResult {
  ok: boolean
  user?: AuthUser
  error?: string
  
  resendIn?: number
  
  resendSec?: number
  
  mailSent?: boolean
  reason?: string
  cancelled?: boolean
}

const me = ref<AuthUser | null>(null)


const SIGNUP_SOURCE_KEY = 'loop:signupSource'

export function signupSource(): Record<string, string> | null {
  try {
    const raw = sessionStorage.getItem(SIGNUP_SOURCE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}


export function captureSignupSource() {
  try {
    const q = new URLSearchParams(location.search)
    const pick = (k: string) => String(q.get(k) || '').trim().slice(0, 120)
    const row: Record<string, string> = {}
    for (const [k, v] of [['source', pick('utm_source')], ['medium', pick('utm_medium')], ['campaign', pick('utm_campaign')], ['content', pick('utm_content')], ['ref', pick('ref')], ['landingPath', location.pathname]]) {
      if (v) row[k] = v
    }
    if (Object.keys(row).length > 1) sessionStorage.setItem(SIGNUP_SOURCE_KEY, JSON.stringify(row))
  } catch {  }
}


export const authOpen = ref(false)
export const authLoaded = ref(false)
export const isDesktopClient = ref(false)
export const onboardingOpen = ref(false)

const ONBOARDING_KEY_PREFIX = 'loop:onboarding:v2:'

export function onboardingDone(userId?: string | null) {
  if (!userId) return true
  try {
    return localStorage.getItem(`${ONBOARDING_KEY_PREFIX}${userId}`) === 'done'
  } catch {
    return true
  }
}

export function completeOnboarding(userId?: string | null) {
  const id = userId || me.value?.id
  if (id) {
    try {
      localStorage.setItem(`${ONBOARDING_KEY_PREFIX}${id}`, 'done')
    } catch {  }
  }
  onboardingOpen.value = false
}

export function openOnboarding() {
  onboardingOpen.value = true
}


export const authFlash = ref('')

const FAILED_SAY: Record<string, string> = {
  state: tt('auth.state'),
  denied: tt('auth.denied'),
  nocode: tt('auth.nocode'),
  noid: tt('auth.noid'),
  notallowed: tt('auth.notallowed'),
  github: tt('auth.github'),
  g_state: tt('auth.g_state'),
  g_denied: tt('auth.g_denied'),
  g_nocode: tt('auth.g_nocode'),
  g_noid: tt('auth.g_noid'),
  gg_net: tt('auth.gg_net'),
  google: tt('auth.google'),
  w_state: tt('auth.w_state'),
  w_denied: tt('auth.w_denied'),
  w_nocode: tt('auth.w_nocode'),
  w_noid: tt('auth.w_noid'),
  w_notallowed: tt('auth.w_notallowed'),
  w_bind: tt('auth.w_bind'),
  wechat: tt('auth.wechat'),
}

async function post(path: string, body: Record<string, unknown>): Promise<AuthResult> {
  try {
    const r = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return await r.json()
  } catch {
    return { ok: false, error: tt('err.noResponse') }
  }
}


export const authReady = (async () => {
  captureSignupSource()
  try {
    const o = await (await fetch('/__auth/me', { cache: 'no-store' })).json()
    isDesktopClient.value = !!o?.desktop
    me.value = o?.user ?? null
    if (isDesktopClient.value && o?.user?.id && !onboardingDone(o.user.id)) {
      onboardingOpen.value = true
    }
    
    if (typeof o?.credits === 'number') creditsBalance.value = o.credits
  } catch {  } finally {
    authLoaded.value = true
  }
  const q = new URLSearchParams(location.search)
  const failed = q.get('login_failed')
  if (failed) {
    authFlash.value = FAILED_SAY[failed] || tt('auth.loginFail')
    
    q.delete('login_failed')
    const qs = q.toString()
    history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
  }
})()


export function installLoginGuard() {
  const native = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
    native(input, init).then((r) => {
      const method = String(init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      if (r.status === 401 && method !== 'GET') authOpen.value = true
      return r
    })
}

export function useAuth() {
  async function sendCode(email: string) {
    return await post('/__auth/code', { email })
  }
  async function verifyCode(email: string, code: string, inviteOrChannel = '') {
    const o = await post('/__auth/verify', { email, code, inviteOrChannel, source: signupSource() || undefined })
    if (o.ok) {
      me.value = o.user ?? null
      authOpen.value = false
      location.reload()
    }
    return o
  }
  
  function githubLogin() {
    location.href = '/__auth/github'
  }
  
  function googleLogin() {
    location.href = '/__auth/google'
  }
  
  function wechatLogin() {
    location.href = '/__auth/wechat'
  }
  
  function bindWechat() {
    location.href = '/__auth/bind/wechat'
  }
  async function bindEmailSendCode(email: string) {
    return await post('/__auth/bind/email/code', { email })
  }
  async function bindEmailVerify(email: string, code: string) {
    const o = await post('/__auth/bind/email/verify', { email, code })
    if (o.ok) me.value = o.user ?? me.value
    return o
  }
  async function cloudSendCode(email: string) {
    return await post('/__cloud/code', { email })
  }
  async function cloudVerifyCode(email: string, code: string, inviteOrChannel = '') {
    const o = await post('/__cloud/verify', {
      email, code, inviteOrChannel,
      source: signupSource() || undefined,
      clientSource: 'desktop',
    })
    if (o.ok) {
      if (isDesktopClient.value && o.user?.id && !onboardingDone(o.user.id)) onboardingOpen.value = true
      me.value = o.user ?? null
      authOpen.value = false
      location.reload()
    }
    return o
  }
  async function cloudOAuthLogin(provider: 'wechat' | 'github' | 'google') {
    const o = await post('/__cloud/oauth', { provider })
    if (o.ok) {
      if (isDesktopClient.value && o.user?.id && !onboardingDone(o.user.id)) onboardingOpen.value = true
      me.value = o.user ?? null
      authOpen.value = false
      location.reload()
    }
    return o
  }
  async function updateProfileName(name: string) {
    const o = await post('/__auth/profile', { name })
    if (o.ok && o.user) me.value = { ...(me.value || o.user), ...o.user }
    return o
  }
  async function logout() {
    await post('/__auth/logout', {})
    me.value = null
    onboardingOpen.value = false
    location.reload()
  }
  return {
    me, authOpen, authFlash, isDesktopClient, authLoaded, onboardingOpen,
    onboardingDone, completeOnboarding, openOnboarding,
    sendCode, verifyCode, cloudSendCode, cloudVerifyCode, cloudOAuthLogin,
    githubLogin, googleLogin, wechatLogin, bindWechat,
    bindEmailSendCode, bindEmailVerify, updateProfileName, logout,
  }
}
