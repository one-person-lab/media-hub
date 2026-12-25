import { setTimeout as delay } from 'node:timers/promises'
import { creators, readPlatformIdentity } from './platform-identity.mjs'
import { validPartition } from './desktop-accounts.mjs'

const hosts = {
  小红书: ['creator.xiaohongshu.com', 'www.xiaohongshu.com', 'passport.xiaohongshu.com'],
  抖音: ['creator.douyin.com', 'www.douyin.com', 'passport.douyin.com', 'sso.douyin.com'],
  快手: ['cp.kuaishou.com', 'passport.kuaishou.com', 'sso.kuaishou.com'],
  公众号: ['mp.weixin.qq.com', 'open.weixin.qq.com', 'login.weixin.qq.com'],
  视频号: ['channels.weixin.qq.com', 'open.weixin.qq.com', 'login.weixin.qq.com'],
}

export function allowedNavigation(platform, url) {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      !!hosts[platform]?.includes(u.hostname)
  } catch { return false }
}

export function createElectronBrowser({ BrowserWindow, session }, { visible = true } = {}) {
  const windows = new Map()
  function partition(id) {
    if (!validPartition(id)) throw new Error('请选择已授权的账号')
    return session.fromPartition('persist:loop-account-' + id)
  }
  function open(id, platform, show) {
    const ses = partition(id)
    ses.setPermissionRequestHandler((_wc, _permission, respond) => respond(false))
    ses.setPermissionCheckHandler(() => false)
    ses.setDevicePermissionHandler(() => false)
    if (!ses.listenerCount('will-download')) ses.on('will-download', event => event.preventDefault())
    const win = new BrowserWindow({
      show: show && visible, width: 1120, height: 800, minWidth: 800, minHeight: 600,
      autoHideMenuBar: true, title: platform,
      webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
    })
    const wc = win.webContents
    const guard = (event, url) => { if (!allowedNavigation(platform, url)) event.preventDefault() }
    wc.on('will-navigate', guard)
    wc.on('will-redirect', guard)
    wc.setWindowOpenHandler(({ url }) => {
      if (allowedNavigation(platform, url)) void wc.loadURL(url).catch(() => {})
      return { action: 'deny' }
    })
    const page = {
      evaluate(fn, arg) {
        if (!allowedNavigation(platform, wc.getURL())) return Promise.resolve(null)
        return wc.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + fn + ')(' + JSON.stringify(arg) + ')' }])
      },
    }
    // 公众号资料由后台页面初始化，隔离环境不能读取该页面的全局变量。
    if (platform === '公众号') page.evaluate = (fn, arg) => {
      if (!allowedNavigation(platform, wc.getURL())) return Promise.resolve(null)
      return wc.executeJavaScript('(' + fn + ')(' + JSON.stringify(arg) + ')')
    }
    const item = { win, page, ses, platform }
    windows.set(win, id)
    win.once('closed', () => windows.delete(win))
    return item
  }

  async function visit({ id, platform, signal, progress, show = false, login = false, use }) {
    const { win, page, ses } = open(id, platform, show || login)
    const wc = win.webContents
    let keep = false
    const destroy = () => { if (!win.isDestroyed()) win.destroy() }
    const raise = () => {
      if (!win.isDestroyed() && visible) { win.show(); win.focus() }
    }
    const deadline = setTimeout(destroy, login ? 300_000 : 45_000)
    const started = Date.now()
    let networkError = false
    let phase = ''
    const report = value => {
      if (phase === value) return
      phase = value
      progress?.(value, raise)
    }
    signal?.addEventListener('abort', destroy, { once: true })
    try {
      if (signal?.aborted) return { cancelled: true }
      report(login ? '平台登录' : '检查登录状态')
      await wc.loadURL(creators[platform]).catch(error => {
        if (error.code !== 'ERR_ABORTED') networkError = true
      })
      let attempts = 0
      while (!win.isDestroyed() && !signal?.aborted) {
        if (networkError) return { code: 'account_network' }
        const state = await page.evaluate(() => {
          const text = (document.body?.innerText || '').slice(0, 2000)
          if (/请完成.{0,4}验证|拖动滑块|安全验证|安全校验|请进行验证/.test(text)) return 'verify'
          if (/扫码登录|扫码登陆|扫一扫登录|登录视频号助手|账号密码登录|手机号登录|请先登录|登录创作者|短信登录/.test(text) ||
              /\/(login|passport|signin|qrconnect)(\/|$)/i.test(location.pathname)) return 'login'
          return text ? 'ready' : 'pending'
        }).catch(() => null)
        if (state === 'verify') {
          if (!show && !login) return { code: 'risk_verify' }
          report('安全验证')
          raise()
        } else if (state === 'login') {
          if (!login) return { code: 'login_expired' }
          report('平台登录')
        } else if (state === 'ready') {
          let who
          try { who = await readPlatformIdentity(page, platform) }
          catch { if (++attempts >= 3 && !login) return { code: 'account_network' } }
          if (who) {
            report('确认登录')
            ses.flushStorageData()
            await ses.cookies.flushStore()
            if (signal?.aborted || win.isDestroyed()) break
            if (use) {
              const result = await use({ page, win, who, raise })
              keep = !!result.keep
              return result
            }
            keep = show && !login
            return { who }
          }
          if (!login && ++attempts >= 4) return { code: 'identity_unknown' }
          if (login && Date.now() - started > 15_000) report('核实账号')
        }
        await delay(1500, null, { signal })
      }
      return { code: Date.now() - started >= (login ? 299_000 : 44_000) ? 'account_timeout' : 'account_closed' }
    } catch {
      return signal?.aborted ? { cancelled: true } : { code: win.isDestroyed() ? 'account_closed' : 'account_network' }
    } finally {
      signal?.removeEventListener('abort', destroy)
      clearTimeout(deadline)
      if (!keep) destroy()
    }
  }

  function close(id) {
    for (const [win, key] of windows) if (!id || key === id) win.destroy()
  }
  async function clear(id) {
    const ses = partition(id)
    close(id)
    await ses.closeAllConnections()
    await ses.clearData()
    await ses.clearCache()
    await ses.cookies.flushStore()
  }
  return { login: options => visit({ ...options, login: true }), inspect: visit, close, clear }
}
