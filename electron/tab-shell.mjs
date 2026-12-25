import { join } from 'node:path'

const STRIP_H = 38
const TOOLBAR_H = 40

export function createTabShell({ electron, appDir, title = '创作者增长平台', onClosed }) {
  const { BaseWindow, WebContentsView, ipcMain, shell } = electron
  const isMac = process.platform === 'darwin'
  const isWin = process.platform === 'win32'

  const win = new BaseWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title,
    autoHideMenuBar: true,
    backgroundColor: '#0e0e12',
    ...(isMac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 15 } } : {}),
    ...(isWin ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#0e0e12', symbolColor: '#c7c7d1', height: STRIP_H } } : {}),
  })

  const chromeView = new WebContentsView({
    webPreferences: {
      preload: join(appDir, 'tab-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  const loopView = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  loopView.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  win.contentView.addChildView(chromeView)
  win.contentView.addChildView(loopView)

  const tabs = new Map() // id -> { id, view, title, profileName, closable, url, loading, onClose }
  tabs.set('loop', {
    id: 'loop',
    view: loopView,
    title: 'Loop 工作台',
    profileName: '',
    closable: false,
    url: '',
    loading: false,
    onClose: null,
  })

  let activeId = 'loop'
  let chromeReady = false

  function chromeHeight() {
    if (tabs.size <= 1) return isWin ? STRIP_H : 0
    return activeId === 'loop' ? STRIP_H : STRIP_H + TOOLBAR_H
  }

  function syncLoopShellClass() {
    if (loopView.webContents.isDestroyed()) return
    const hasTabs = tabs.size > 1
    loopView.webContents.executeJavaScript(
      `document.documentElement.classList.toggle('is-mac-desktop', ${isMac});` +
      `document.documentElement.classList.toggle('has-tab-strip', ${hasTabs});`,
      true,
    ).catch(() => {})
  }

  loopView.webContents.on('did-finish-load', syncLoopShellClass)

  function layout() {
    if (win.isDestroyed()) return
    const { width, height } = win.getContentBounds()
    const ch = chromeHeight()
    chromeView.setBounds({ x: 0, y: 0, width, height: ch })
    chromeView.setVisible(ch > 0)

    const contentBounds = { x: 0, y: ch, width, height: Math.max(0, height - ch) }
    for (const [id, tab] of tabs.entries()) {
      if (!tab.view || tab.view.webContents.isDestroyed()) continue
      tab.view.setBounds(contentBounds)
      tab.view.setVisible(id === activeId)
    }
    const active = tabs.get(activeId)
    if (active?.view && !active.view.webContents.isDestroyed()) {
      // 确保当前页签处于最上层
      win.contentView.addChildView(active.view)
    }
    if (ch > 0) {
      win.contentView.addChildView(chromeView)
    }
    syncLoopShellClass()
  }

  function pushState() {
    if (!chromeReady || chromeView.webContents.isDestroyed()) return
    const list = []
    for (const t of tabs.values()) {
      const wc = t.view?.webContents
      const alive = wc && !wc.isDestroyed()
      list.push({
        id: t.id,
        title: t.title,
        profileName: t.profileName,
        favicon: t.favicon || '',
        closable: t.closable,
        url: alive ? (wc.getURL() || t.url) : t.url,
        loading: t.loading,
        canGoBack: alive ? wc.navigationHistory.canGoBack() : false,
        canGoForward: alive ? wc.navigationHistory.canGoForward() : false,
      })
    }
    chromeView.webContents.send('tab-shell:state', { activeId, tabs: list, platform: process.platform })
  }

  function notifyLoopReturn(previousId) {
    if (previousId !== 'loop' && activeId === 'loop' && !loopView.webContents.isDestroyed()) {
      void loopView.webContents.executeJavaScript("window.dispatchEvent(new Event('loop:tab-return'))").catch(() => {})
    }
  }

  function activateTab(id) {
    if (!tabs.has(id)) return false
    const previousId = activeId
    activeId = id
    layout()
    pushState()
    const tab = tabs.get(id)
    if (tab?.view && !tab.view.webContents.isDestroyed()) {
      tab.view.webContents.focus()
    }
    notifyLoopReturn(previousId)
    return true
  }

  function removeTab(id, { notify = true } = {}) {
    if (id === 'loop') return false
    const tab = tabs.get(id)
    if (!tab) return false
    tabs.delete(id)
    try {
      if (!win.isDestroyed()) win.contentView.removeChildView(tab.view)
    } catch {  }
    try {
      if (tab.view?.webContents && !tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close({ waitForBeforeUnload: false })
      }
    } catch {  }
    const previousId = activeId
    if (activeId === id) {
      const remaining = [...tabs.keys()]
      activeId = remaining[remaining.length - 1] || 'loop'
    }
    layout()
    pushState()
    notifyLoopReturn(previousId)
    if (notify && typeof tab.onClose === 'function') {
      try { tab.onClose() } catch {  }
    }
    return true
  }

  function addTab({ id, view, title: tabTitle = '新标签页', profileName = '', activate = false, onClose = null }) {
    if (win.isDestroyed()) throw new Error('客户端主窗口已关闭')
    win.contentView.addChildView(view)
    const rec = {
      id,
      view,
      title: tabTitle,
      profileName,
      favicon: '',
      closable: true,
      url: '',
      loading: true,
      onClose,
    }
    tabs.set(id, rec)

    const wc = view.webContents
    const sync = () => pushState()
    wc.on('page-title-updated', (_e, nextTitle) => {
      if (nextTitle && nextTitle !== 'about:blank') rec.title = String(nextTitle).slice(0, 40)
      sync()
    })
    wc.on('page-favicon-updated', (_e, favicons) => {
      if (Array.isArray(favicons) && favicons[0]) {
        rec.favicon = String(favicons[0])
        sync()
      }
    })
    wc.on('did-start-loading', () => { rec.loading = true; sync() })
    wc.on('did-stop-loading', () => { rec.loading = false; sync() })
    wc.on('did-navigate', (_e, nextUrl) => { rec.url = nextUrl; sync() })
    wc.on('did-navigate-in-page', (_e, nextUrl) => { rec.url = nextUrl; sync() })

    if (activate) activeId = id
    layout()
    pushState()
    if (activate) {
      if (!win.isDestroyed()) { win.show(); win.focus() }
      wc.focus()
    }
    return rec
  }

  // 在非当前激活页签上做截图时，临时让其处于主内容下方可见一帧，保证 Chromium 合成器出图且界面零闪烁
  async function withViewCapturable(id, fn) {
    const tab = tabs.get(id)
    if (!tab?.view || tab.view.webContents.isDestroyed()) return await fn()
    if (id === activeId) return await fn()
    const { width, height } = win.getContentBounds()
    const ch = chromeHeight()
    tab.view.setBounds({ x: 0, y: ch, width, height: Math.max(0, height - ch) })
    tab.view.setVisible(true)
    const active = tabs.get(activeId)
    if (active?.view && !active.view.webContents.isDestroyed()) {
      win.contentView.addChildView(active.view)
    }
    if (ch > 0) win.contentView.addChildView(chromeView)
    await new Promise((r) => setTimeout(r, 40))
    try {
      return await fn()
    } finally {
      if (tabs.has(id) && id !== activeId && !tab.view.webContents.isDestroyed()) {
        tab.view.setVisible(false)
      }
    }
  }

  const onReady = (e) => {
    if (e.sender !== chromeView.webContents) return
    chromeReady = true
    pushState()
  }
  const onActivate = (e, id) => {
    if (e.sender !== chromeView.webContents) return
    activateTab(id)
  }
  const onClose = (e, id) => {
    if (e.sender !== chromeView.webContents) return
    removeTab(id, { notify: true })
  }
  const onNav = (e, action) => {
    if (e.sender !== chromeView.webContents) return
    const tab = tabs.get(activeId)
    if (!tab?.closable || !tab.view || tab.view.webContents.isDestroyed()) return
    const wc = tab.view.webContents
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
    else if (action === 'reload') wc.reload()
  }

  ipcMain.on('tab-shell:ready', onReady)
  ipcMain.on('tab-shell:activate', onActivate)
  ipcMain.on('tab-shell:close', onClose)
  ipcMain.on('tab-shell:nav', onNav)

  win.on('resize', layout)
  win.on('closed', () => {
    ipcMain.removeListener('tab-shell:ready', onReady)
    ipcMain.removeListener('tab-shell:activate', onActivate)
    ipcMain.removeListener('tab-shell:close', onClose)
    ipcMain.removeListener('tab-shell:nav', onNav)
    for (const id of [...tabs.keys()]) {
      if (id !== 'loop') removeTab(id, { notify: false })
    }
    onClosed?.()
  })

  chromeView.webContents.loadFile(join(appDir, 'tab-chrome.html')).catch(() => {})
  layout()

  return {
    win,
    loopView,
    chromeView,
    addTab,
    activateTab,
    removeTab,
    withViewCapturable,
    hasTab: (id) => tabs.has(id),
    activeTabId: () => activeId,
    listTabs: () => [...tabs.values()].map((t) => ({ id: t.id, title: t.title, closable: t.closable })),
    showMain() {
      if (!win.isDestroyed()) {
        win.show()
        win.focus()
      }
    },
    loadLoop(url) {
      loopView.webContents.session.webRequest.onBeforeSendHeaders({ urls: [`${url}/*`] }, (details, cb) => {
        details.requestHeaders['x-desktop-client'] = '1'
        cb({ requestHeaders: details.requestHeaders })
      })
      loopView.webContents.loadURL(url)
    },
    reloadLoop() {
      if (!loopView.webContents.isDestroyed()) loopView.webContents.reloadIgnoringCache()
    },
  }
}
