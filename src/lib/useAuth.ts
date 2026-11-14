import { ref } from 'vue'
import { creditsBalance } from './useCredits'

/**
 * 人的登录态（不是平清单号那套扫码授权）。
 * 会话 cookie 是 httpOnly 的，前端经手不到、也不该经手：这里只拿「我是谁」这一份展示用的信息，
 * 浏览器自己在请求里带 cookie。所以这个单例只做两件事——回显当前用户、把动作转成一次 POST。
 *
 * 登录法就这几条：邮箱收 6 位码，或 GitHub、Google、微信授权。没有口令，也就没有「注册」这一步——
 * 发得出验证码的邮箱就是号主，第一次登录同时就是注册。
 */
export interface AuthUser {
  id: string
  email: string
  name: string
  createdAt: string
}
export interface AuthResult {
  ok: boolean
  user?: AuthUser
  error?: string
  /** 服务端说这码多久能再发一次（秒）：界面拿它起倒计时，别让人连点六次 */
  resendIn?: number
  /** 发成功时服务端给的冷却秒数（和 resendIn 一个是「还要等多久」、一个是「这封的冷却多长」） */
  resendSec?: number
  /** false = 这台机器未配置邮件服务，码在服务端日志里，不在收件箱里 */
  mailSent?: boolean
  reason?: string
}

const me = ref<AuthUser | null>(null)

/** 登录弹层开在哪：顶栏那个按钮和未登录时那一屏用的是同一个，别各开各的 */
export const authOpen = ref(false)

/** OAuth 回调把人送回工作台时带的条子（?login_failed=…）：界面据此在弹层里说一句为什么没登进来 */
export const authFlash = ref('')

const FAILED_SAY: Record<string, string> = {
  state: 'GitHub 登录信息不匹配，请重试',
  denied: 'GitHub 授权被拒绝，登录失败',
  nocode: '未获取到 GitHub 授权码，请重试',
  noid: '未获取到 GitHub 用户信息，请重试',
  notallowed: '该邮箱不在白名单内',
  github: 'GitHub 登录失败，请稍后重试或改用邮箱',
  g_state: 'Google 登录信息不匹配，请重试',
  g_denied: 'Google 授权被拒绝，登录失败',
  g_nocode: '未获取到 Google 授权码，请重试',
  g_noid: '未获取到 Google 用户信息，请重试',
  gg_net: '无法连接 Google，请检查网络代理或改用验证码登录',
  google: 'Google 登录失败，请稍后重试或改用邮箱',
  w_state: '微信登录信息不匹配，请重试',
  w_denied: '微信授权被拒绝，登录失败',
  w_nocode: '未获取到微信授权码，请重试',
  w_noid: '未获取到微信用户信息，请重试',
  w_notallowed: '该微信号不在白名单内',
  wechat: '微信登录失败，请稍后重试或改用邮箱',
}

async function post(path: string, body: Record<string, string>): Promise<AuthResult> {
  try {
    const r = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return await r.json()
  } catch {
    return { ok: false, error: '服务无响应，请重试' }
  }
}

/** 开局问一次我是谁。纯静态托管没这个端点：那种机器上也没有墙，失败就当没登录。 */
export const authReady = (async () => {
  try {
    const o = await (await fetch('/__auth/me', { cache: 'no-store' })).json()
    me.value = o?.user ?? null
    // 远程那份在登录回执里顺带把积分余额带回来：顶栏那颗读数不另打端点
    if (typeof o?.credits === 'number') creditsBalance.value = o.credits
  } catch { /* 没有这个端点，按未登录处理 */ }
  const q = new URLSearchParams(location.search)
  const failed = q.get('login_failed')
  if (failed) {
    authFlash.value = FAILED_SAY[failed] || '登录失败，请重试'
    // 地址栏留着这个条子，刷新一次就把同一条报错再演一遍
    history.replaceState(null, '', `${location.pathname}${location.hash}`)
  }
})()

/**
 * 未登录点到一个要登录的动作 → 后端回 401 → 这里接成一次登录弹层。
 * 装在 fetch 这一层而不是各个按钮里：界面往服务端写东西的调用点有四十多处、各写各的 fetch，
 * 逐处加「先登录」判据等于把同一条规则抄四十遍，还漏掉以后新加的那一处。
 * 只认写操作：游客读的是演示数据，某个读数没拉到不该半路把人拦下来。
 */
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
  async function verifyCode(email: string, code: string) {
    const o = await post('/__auth/verify', { email, code })
    if (o.ok) {
      me.value = o.user ?? null
      authOpen.value = false
    }
    return o
  }
  /** 跳去 GitHub：整页走服务端那条 302，回调与 state 都由服务端管，前端不经手 token */
  function githubLogin() {
    location.href = '/__auth/github'
  }
  /** 跳去 Google：同上，授权码、PKCE 与回调都在服务端那一段 */
  function googleLogin() {
    location.href = '/__auth/google'
  }
  /** 跳去微信：同上，扫码页、授权码与回调都在服务端那一段 */
  function wechatLogin() {
    location.href = '/__auth/wechat'
  }
  async function logout() {
    await post('/__auth/logout', {})
    me.value = null
  }
  return { me, authOpen, authFlash, sendCode, verifyCode, githubLogin, googleLogin, wechatLogin, logout }
}
