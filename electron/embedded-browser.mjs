import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const HIDDEN_SPACE_RE = /render|thumb|preview|card/i

const SPECIAL_KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r', commands: ['insertNewline'] },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8, commands: ['deleteBackward'] },
  Delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46, nativeVirtualKeyCode: 46, commands: ['deleteForward'] },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32, text: ' ', unmodifiedText: ' ' },
}

function cleanChromeUserAgent(raw) {
  const s = String(raw || '')
    .replace(/\s*Electron\/[^\s]+/g, '')
    .replace(/\s*创作者增长平台\/[^\s]+/g, '')
    .replace(/\s*MediaHub\/[^\s]+/g, '')
    .replace(/\s*media-hub-app\/[^\s]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return s || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36'
}

// 统一解析选择器（支持 CSS、loc=css:、text=、loc=role:button[name='...']、xpath=）
const RESOLVE_ELEMENT_FN = `function __mhQuery(sel) {
  const direct = document.querySelector(sel);
  if (direct) return direct;
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) {
        const hit = el.shadowRoot.querySelector(sel) || walk(el.shadowRoot);
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(document);
}
function __mhFind(selector) {
  const raw = String(selector || '').trim();
  if (!raw) return null;
  if (raw.startsWith('loc=css:')) {
    return __mhQuery(raw.slice('loc=css:'.length));
  }
  if (raw.startsWith('xpath=')) {
    const r = document.evaluate(raw.slice('xpath='.length), document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
    return r.singleNodeValue;
  }
  if (raw.startsWith('text=')) {
    const want = raw.slice('text='.length).trim();
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    const all = [...document.querySelectorAll('button,a,span,div,label,p,li')].filter(visible);
    const exact = all.reverse().find((el) => (el.textContent || '').trim() === want);
    if (exact) return exact;
    return all.find((el) => (el.textContent || '').includes(want)) || null;
  }
  if (raw.startsWith('loc=role:')) {
    const m = raw.match(/^loc=role:([a-zA-Z0-9_-]+)(?:\\[name=['"]([^'"]+)['"]\\])?/);
    if (m) {
      const role = m[1];
      const name = m[2] || '';
      const sel = role === 'button' ? 'button,[role="button"],a,input[type="button"],input[type="submit"]' : '[role="' + role + '"]';
      const nodes = [...document.querySelectorAll(sel)].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      if (!name) return nodes[0] || null;
      return nodes.find((el) => (el.getAttribute('aria-label') || el.textContent || '').trim() === name)
        || nodes.find((el) => (el.getAttribute('aria-label') || el.textContent || '').includes(name))
        || null;
    }
  }
  return __mhQuery(raw);
}`

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch (e) {
        reject(new Error(`JSON 解析失败: ${e.message}`))
      }
    })
    req.on('error', reject)
  })
}

export async function startEmbeddedBrowser({ electron, dataDir, tabShell = null, logger = console }) {
  const { BrowserWindow, WebContentsView, session } = electron
  const token = randomBytes(24).toString('hex')
  const profileFile = join(dataDir, 'metrics', 'embedded-profiles.json')

  function readProfiles() {
    try {
      const doc = JSON.parse(readFileSync(profileFile, 'utf8'))
      if (Array.isArray(doc?.profiles)) return doc.profiles
    } catch {  }
    return [{ id: 'Default', name: '默认环境', isDefault: true }]
  }

  function writeProfiles(list) {
    mkdirSync(join(dataDir, 'metrics'), { recursive: true })
    const tmp = `${profileFile}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify({ profiles: list }, null, 2) + '\n')
    renameSync(tmp, profileFile)
  }

  let nextSpaceId = 1
  const spaces = new Map() // spaceId -> Space
  let activeOAuthCancel = null

  async function runCloudOAuth({ provider = 'wechat', cloudUrl = 'https://media.buildhub.cn' } = {}) {
    if (!['wechat', 'github', 'google'].includes(provider)) {
      throw new Error(`不支持的登录方式：${provider}`)
    }
    const base = String(cloudUrl || 'https://media.buildhub.cn').replace(/\/+$/, '')
    const cloudOrigin = new URL(base).origin
    if (activeOAuthCancel) {
      try { activeOAuthCancel() } catch {  }
      activeOAuthCancel = null
    }
    const tabId = `cloud-oauth-${Date.now().toString(36)}`
    const part = `cloud-oauth-${Date.now().toString(36)}`
    const ses = session.fromPartition(part)
    const cleanUa = cleanChromeUserAgent(ses.getUserAgent())
    ses.setUserAgent(cleanUa)
    const labelMap = { wechat: '微信登录', github: 'GitHub 登录', google: 'Google 登录' }
    const title = labelMap[provider] || '账号登录'

    return await new Promise((resolve) => {
      let settled = false
      let win = null
      let view = null
      let wc = null

      const finish = (result) => {
        if (settled) return
        settled = true
        clearTimeout(killer)
        if (activeOAuthCancel === cancel) activeOAuthCancel = null
        if (tabShell && tabShell.hasTab(tabId)) {
          tabShell.removeTab(tabId, { notify: false })
          tabShell.activateTab('loop')
        }
        if (win && !win.isDestroyed()) win.destroy()
        ses.clearStorageData().catch(() => {})
        resolve(result)
      }

      const cancel = () => finish({ ok: false, cancelled: true })
      activeOAuthCancel = cancel
      const killer = setTimeout(() => finish({ ok: false, error: '登录超时，请重试' }), 5 * 60_000)

      if (tabShell && WebContentsView) {
        view = new WebContentsView({
          webPreferences: {
            partition: part,
            contextIsolation: true,
            sandbox: true,
            backgroundThrottling: false,
          },
        })
        wc = view.webContents
        wc.setUserAgent(cleanUa)
        tabShell.addTab({
          id: tabId,
          view,
          title,
          profileName: 'Loop 账号',
          activate: true,
          onClose: () => finish({ ok: false, cancelled: true }),
        })
      } else {
        win = new BrowserWindow({
          width: 980,
          height: 720,
          title,
          autoHideMenuBar: true,
          webPreferences: {
            partition: part,
            contextIsolation: true,
            sandbox: true,
          },
        })
        wc = win.webContents
        wc.setUserAgent(cleanUa)
        win.on('closed', () => finish({ ok: false, cancelled: true }))
      }

      const inspectUrl = async (rawUrl) => {
        if (settled || !rawUrl) return
        let u
        try { u = new URL(rawUrl) } catch { return }
        if (u.origin !== cloudOrigin) return
        if (u.pathname.startsWith('/__auth/')) return
        const failed = u.searchParams.get('login_failed')
        if (failed) return finish({ ok: false, failed })
        try {
          const cookies = await ses.cookies.get({ url: base, name: 'mh_session' })
          const tok = cookies?.[0]?.value || ''
          if (tok) return finish({ ok: true, token: tok })
        } catch {  }
      }

      wc.setWindowOpenHandler(({ url: nextUrl }) => {
        if (nextUrl && /^https?:\/\//.test(nextUrl)) wc.loadURL(nextUrl).catch(() => {})
        return { action: 'deny' }
      })
      wc.on('did-navigate', (_e, nextUrl) => { void inspectUrl(nextUrl) })
      wc.on('did-navigate-in-page', (_e, nextUrl) => { void inspectUrl(nextUrl) })
      wc.on('did-finish-load', () => { void inspectUrl(wc.getURL()) })
      wc.loadURL(`${base}/__auth/${provider}`).catch((e) => {
        finish({ ok: false, error: `无法打开登录页：${e?.message || e}` })
      })
    })
  }

  function partitionFor(profileId) {
    const clean = String(profileId || 'Default').replace(/[^a-zA-Z0-9_-]/g, '_')
    return `persist:ego-${clean}`
  }

  function findProfile(profileId) {
    return readProfiles().find((p) => String(p.id) === String(profileId)) || null
  }

  function createProfile(name) {
    const list = readProfiles()
    let maxN = 0
    for (const p of list) {
      const m = /^Profile (\d+)$/.exec(String(p.id || ''))
      if (m) maxN = Math.max(maxN, Number(m[1]))
    }
    const id = `Profile ${maxN + 1}`
    const entry = { id, name: String(name || id).trim() || id, isDefault: false }
    list.push(entry)
    writeProfiles(list)
    return entry
  }

  async function deleteProfile(profileId) {
    const target = String(profileId || '')
    if (!target || target === 'Default') return false
    for (const space of [...spaces.values()]) {
      if (String(space.profileId) === target) {
        destroySpace(space.id)
      }
    }
    try {
      const ses = session.fromPartition(partitionFor(target))
      await ses.clearStorageData().catch(() => {})
      await ses.clearCache().catch(() => {})
    } catch {  }
    const list = readProfiles().filter((p) => String(p.id) !== target)
    writeProfiles(list)
    return true
  }

  function destroyPage(p) {
    if (!p) return
    if (p.inTab && tabShell) {
      tabShell.removeTab(p.targetId, { notify: false })
      return
    }
    if (p.win && !p.win.isDestroyed()) p.win.destroy()
  }

  function focusPage(p) {
    if (!p || p.isDestroyed()) return
    if (p.inTab && tabShell) {
      tabShell.activateTab(p.targetId)
      tabShell.showMain()
      return
    }
    if (p.win && !p.win.isDestroyed() && !p.hidden) {
      p.win.show()
      p.win.focus()
    }
  }

  function createPageInSpace(space, { hidden = space.hidden, url = '', activate = false } = {}) {
    const label = `p${space.nextPageNum++}`
    const targetId = `emb-${space.id}-${label}-${Date.now().toString(36)}`
    const part = partitionFor(space.profileId)
    const ses = session.fromPartition(part)
    const cleanUa = cleanChromeUserAgent(ses.getUserAgent())
    ses.setUserAgent(cleanUa)

    const displayTitle = space.profileName || space.name || '账号页签'
    const useTab = !hidden && !!tabShell && !!WebContentsView

    let win = null
    let view = null
    let wc = null

    if (useTab) {
      view = new WebContentsView({
        webPreferences: {
          partition: part,
          contextIsolation: true,
          sandbox: true,
          backgroundThrottling: false,
        },
      })
      wc = view.webContents
      wc.setUserAgent(cleanUa)
      tabShell.addTab({
        id: targetId,
        view,
        title: displayTitle,
        profileName: space.profileName || '',
        activate,
        onClose: () => {
          space.pages.delete(label)
          if (space.pages.size === 0) spaces.delete(space.id)
        },
      })
    } else {
      win = new BrowserWindow({
        width: hidden ? 1200 : 1280,
        height: hidden ? 1600 : 840,
        show: !hidden,
        title: displayTitle,
        autoHideMenuBar: true,
        webPreferences: {
          partition: part,
          contextIsolation: true,
          sandbox: true,
          backgroundThrottling: false,
        },
      })
      wc = win.webContents
      wc.setUserAgent(cleanUa)
      win.on('closed', () => {
        space.pages.delete(label)
        if (space.pages.size === 0) spaces.delete(space.id)
      })
    }

    const pageRec = {
      label,
      targetId,
      win,
      view,
      wc,
      inTab: useTab,
      hidden: !!hidden,
      spaceId: space.id,
      debuggerAttached: false,
      openDialog: null,
      fileChooserResolvers: [],
      lastFileChooser: null,
      isDestroyed() {
        if (this.inTab) return !this.wc || this.wc.isDestroyed() || (tabShell ? !tabShell.hasTab(this.targetId) : false)
        return !this.win || this.win.isDestroyed() || !this.wc || this.wc.isDestroyed()
      },
      getTitle() {
        if (this.isDestroyed()) return ''
        return this.wc.getTitle() || this.wc.getURL() || ''
      },
    }

    function ensureDebugger() {
      if (pageRec.isDestroyed()) throw new Error('浏览器页签已关闭')
      if (pageRec.debuggerAttached) return
      wc.debugger.attach('1.3')
      pageRec.debuggerAttached = true
      wc.debugger.on('detach', () => {
        pageRec.debuggerAttached = false
      })
      wc.debugger.on('message', (_event, method, params) => {
        if (method === 'Page.javascriptDialogOpening') {
          pageRec.openDialog = { type: params?.type || 'alert', message: String(params?.message || '') }
        } else if (method === 'Page.javascriptDialogClosed') {
          pageRec.openDialog = null
        } else if (method === 'Page.fileChooserOpened') {
          pageRec.lastFileChooser = params || {}
          const waiter = pageRec.fileChooserResolvers.shift()
          if (waiter) waiter(pageRec.lastFileChooser)
        }
      })
      wc.debugger.sendCommand('Page.enable').catch(() => {})
    }

    pageRec.ensureDebugger = ensureDebugger

    // 页签内弹出的新页面也在同一个客户端内以同账号隔离页签打开，不新开独立客户端窗口
    wc.setWindowOpenHandler(({ url: nextUrl }) => {
      if (!nextUrl || nextUrl === 'about:blank') return { action: 'deny' }
      try {
        const child = createPageInSpace(space, { hidden: false, url: nextUrl, activate: true })
        focusPage(child)
      } catch {  }
      return { action: 'deny' }
    })

    space.pages.set(label, pageRec)
    if (url) {
      wc.loadURL(url).catch(() => {})
    } else {
      wc.loadURL('about:blank').catch(() => {})
    }
    return pageRec
  }

  function destroySpace(spaceId) {
    const space = spaces.get(Number(spaceId))
    if (!space) return false
    for (const p of [...space.pages.values()]) destroyPage(p)
    space.pages.clear()
    spaces.delete(space.id)
    return true
  }

  function spaceSummary(space) {
    const titles = []
    for (const p of space.pages.values()) {
      if (!p.isDestroyed()) titles.push(p.getTitle())
    }
    return {
      id: space.id,
      name: space.name,
      ownership: space.ownership,
      profileId: space.profileId,
      profileName: space.profileName,
      recentTabTitles: titles,
      createdBy: 'agent',
    }
  }

  function getSpaceOrThrow(spaceId) {
    const s = spaces.get(Number(spaceId))
    if (!s) throw new Error(`任务空间 ${spaceId} 不存在或已关闭`)
    return s
  }

  function getPageOrThrow(spaceId, label) {
    const s = getSpaceOrThrow(spaceId)
    const p = s.pages.get(String(label || 'p1')) || [...s.pages.values()][0]
    if (!p || p.isDestroyed()) throw new Error('浏览器页签已关闭')
    return p
  }

  async function gotoPage(p, url, { waitUntil = 'domcontentloaded', timeout = 25_000 } = {}) {
    if (p.isDestroyed()) throw new Error('浏览器页签已关闭')
    const wc = p.wc
    const eventName = waitUntil === 'load' || waitUntil === 'networkidle' ? 'did-finish-load' : 'dom-ready'
    await new Promise((resolve, reject) => {
      let done = false
      const finish = (err) => {
        if (done) return
        done = true
        clearTimeout(timer)
        wc.removeListener(eventName, onReady)
        wc.removeListener('did-finish-load', onReady)
        wc.removeListener('did-fail-load', onFail)
        if (err) reject(err)
        else resolve()
      }
      const onReady = () => finish()
      const onFail = (_e, code, desc, _url, isMainFrame) => {
        if (!isMainFrame || code === -3) return
        finish(new Error(`页面加载失败 (${code}): ${desc}`))
      }
      const timer = setTimeout(() => finish(), Math.max(1000, Number(timeout) || 25_000))
      wc.once(eventName, onReady)
      if (eventName !== 'did-finish-load') wc.once('did-finish-load', onReady)
      wc.on('did-fail-load', onFail)
      wc.loadURL(String(url)).catch((e) => {
        if (String(e?.code || '') === 'ERR_ABORTED' || /ERR_ABORTED/i.test(String(e?.message || ''))) return
        finish(e)
      })
    })
    return { url: wc.getURL() }
  }

  async function evalInPage(p, fnSrc, args = []) {
    if (p.isDestroyed()) throw new Error('浏览器页签已关闭')
    if (p.openDialog) {
      throw new Error(`JavaScript ${p.openDialog.type} dialog ("${p.openDialog.message}") is open`)
    }
    const call = `(async () => {
      const __fn = (${fnSrc});
      return await __fn(...${JSON.stringify(args)});
    })()`
    return await p.wc.executeJavaScript(call, true)
  }

  async function waitForSelectorInPage(p, selector, { state = 'visible', timeout = 15_000 } = {}) {
    const deadline = Date.now() + Math.max(200, Number(timeout) || 15_000)
    while (Date.now() < deadline) {
      const ok = await evalInPage(p, `(sel, want) => {
        ${RESOLVE_ELEMENT_FN}
        const el = __mhFind(sel);
        if (want === 'hidden' || want === 'detached') {
          if (!el) return true;
          const r = el.getBoundingClientRect();
          return r.width === 0 && r.height === 0;
        }
        if (!el) return false;
        if (want === 'attached') return true;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      }`, [selector, state]).catch(() => false)
      if (ok) return true
      await sleep(200)
    }
    throw new Error(`等待元素超时：${selector}`)
  }

  async function clickSelectorInPage(p, selector, { timeout = 8000 } = {}) {
    await waitForSelectorInPage(p, selector, { state: 'visible', timeout })
    const box = await evalInPage(p, `(sel) => {
      ${RESOLVE_ELEMENT_FN}
      const el = __mhFind(sel);
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    }`, [selector])
    if (!box) throw new Error(`找不到可点击元素：${selector}`)
    await mouseClick(p, box.x, box.y)
    return true
  }

  async function mouseClick(p, x, y) {
    p.ensureDebugger()
    const dbg = p.wc.debugger
    const px = Math.round(Number(x) || 0)
    const py = Math.round(Number(y) || 0)
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py })
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button: 'left', clickCount: 1 })
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button: 'left', clickCount: 1 })
  }

  async function keyPress(p, key) {
    p.ensureDebugger()
    const dbg = p.wc.debugger
    const spec = SPECIAL_KEYS[key]
    if (spec) {
      const { text, unmodifiedText, commands, ...upSpec } = spec
      let beforeSnap = null
      if (key === 'Enter') {
        beforeSnap = await evalInPage(p, `() => {
          let el = document.activeElement;
          while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
          if (!el) return null;
          if (el.tagName === 'TEXTAREA') return { kind: 'ta', len: el.value.length };
          if (el.isContentEditable) return { kind: 'ce', html: el.innerHTML };
          return null;
        }`, []).catch(() => null)
      }
      await dbg.sendCommand('Input.dispatchKeyEvent', {
        type: text ? 'keyDown' : 'rawKeyDown',
        ...upSpec,
        ...(text ? { text, unmodifiedText: unmodifiedText ?? text } : {}),
        ...(commands ? { commands } : {}),
      })
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...upSpec })
      if (key === 'Enter' && beforeSnap) {
        // 后台标签页未聚焦时，CDP dispatchKeyEvent 可能被 Chromium 忽略；检测 DOM 未变化时兜底触发换行
        const changed = await evalInPage(p, `(prev) => {
          let el = document.activeElement;
          while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
          if (!el) return true;
          if (prev.kind === 'ta') return el.value.length !== prev.len;
          if (prev.kind === 'ce') return el.innerHTML !== prev.html;
          return true;
        }`, [beforeSnap]).catch(() => true)
        if (!changed) {
          if (beforeSnap.kind === 'ta') {
            await dbg.sendCommand('Input.insertText', { text: '\n' })
          } else {
            const fixed = await evalInPage(p, `(prevHtml) => {
              let el = document.activeElement;
              while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
              if (!el || !el.isContentEditable) return true;
              const ev = new KeyboardEvent('keydown', {
                key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
                bubbles: true, cancelable: true,
              });
              el.dispatchEvent(ev);
              if (el.innerHTML !== prevHtml) return true;
              try { document.execCommand('insertParagraph'); } catch {}
              if (el.innerHTML !== prevHtml) return true;
              try { document.execCommand('insertLineBreak'); } catch {}
              return el.innerHTML !== prevHtml;
            }`, [beforeSnap.html]).catch(() => false)
            if (!fixed) {
              await dbg.sendCommand('Input.insertText', { text: '\n' })
            }
          }
        }
      }
      return
    }
    if (String(key).includes('+')) {
      const parts = String(key).split('+')
      const main = parts.pop()
      const mods = parts.reduce((acc, m) => {
        const low = m.toLowerCase()
        if (low === 'alt') return acc | 1
        if (low === 'control' || low === 'ctrl') return acc | 2
        if (low === 'meta' || low === 'command' || low === 'cmd') return acc | 4
        if (low === 'shift') return acc | 8
        return acc
      }, 0)
      const vk = main.length === 1 ? main.toUpperCase().charCodeAt(0) : (SPECIAL_KEYS[main]?.windowsVirtualKeyCode || 0)
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', modifiers: mods, key: main, windowsVirtualKeyCode: vk })
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: mods, key: main, windowsVirtualKeyCode: vk })
      return
    }
    await dbg.sendCommand('Input.insertText', { text: String(key) })
  }

  async function setInputFilesInPage(p, selector, files) {
    p.ensureDebugger()
    const dbg = p.wc.debugger
    const fileList = (Array.isArray(files) ? files : [files]).map(String).filter(Boolean)
    await dbg.sendCommand('DOM.enable').catch(() => {})
    const doc = await dbg.sendCommand('DOM.getDocument', { depth: -1, pierce: true })
    let nodeId = 0
    let backendNodeId = 0
    try {
      const q = await dbg.sendCommand('DOM.querySelector', { nodeId: doc.root.nodeId, selector })
      nodeId = q?.nodeId || 0
    } catch {  }
    if (!nodeId) {
      const ev = await dbg.sendCommand('Runtime.evaluate', {
        expression: `(() => { ${RESOLVE_ELEMENT_FN}; return __mhFind(${JSON.stringify(selector)}); })()`,
      })
      if (ev?.result?.objectId) {
        try {
          const desc = await dbg.sendCommand('DOM.describeNode', { objectId: ev.result.objectId })
          backendNodeId = desc?.node?.backendNodeId || 0
        } catch {  }
        if (!backendNodeId) {
          const req = await dbg.sendCommand('DOM.requestNode', { objectId: ev.result.objectId }).catch(() => null)
          nodeId = req?.nodeId || 0
        }
      }
    }
    if (!nodeId && !backendNodeId) throw new Error(`找不到上传输入框：${selector}`)
    await dbg.sendCommand('DOM.setFileInputFiles', backendNodeId ? { backendNodeId, files: fileList } : { nodeId, files: fileList })
    await evalInPage(p, `(sel) => {
      ${RESOLVE_ELEMENT_FN}
      const el = __mhFind(sel);
      if (el) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }`, [selector]).catch(() => {})
    return true
  }

  async function runCapture(p, fn) {
    if (p.inTab && tabShell) {
      return await tabShell.withViewCapturable(p.targetId, fn)
    }
    return await fn()
  }

  async function handleRpc(op, body) {
    switch (op) {
      case 'listProfiles':
        return { profiles: readProfiles() }
      case 'createProfile':
        return createProfile(body.name)
      case 'deleteProfile':
        return { ok: await deleteProfile(body.profileId) }
      case 'profileCookies': {
        const profileId = String(body.profileId || '').trim()
        if (!profileId) return { cookies: [] }
        const ses = session.fromPartition(partitionFor(profileId))
        const cookies = await ses.cookies.get({})
        return {
          cookies: cookies.map((c) => ({
            name: c.name,
            value: c.value,
            domain: c.domain,
            path: c.path || '/',
            secure: !!c.secure,
            httpOnly: !!c.httpOnly,
            expires: typeof c.expirationDate === 'number' ? c.expirationDate : -1,
          })),
        }
      }
      case 'listTaskSpaces':
        return [...spaces.values()].map(spaceSummary)
      case 'createTaskSpace': {
        const name = String(body.name || `space-${nextSpaceId}`)
        const profileId = String(body.profileId || 'Default')
        const profile = findProfile(profileId)
        const hidden = body.hidden ?? HIDDEN_SPACE_RE.test(name)
        const space = {
          id: nextSpaceId++,
          name,
          profileId,
          profileName: profile?.name || name,
          ownership: 'agent',
          hidden: !!hidden,
          nextPageNum: 1,
          pages: new Map(),
        }
        spaces.set(space.id, space)
        const p1 = createPageInSpace(space, { hidden: space.hidden, activate: false })
        return {
          spaceId: space.id,
          name: space.name,
          ownership: space.ownership,
          profileId: space.profileId,
          pages: [{ label: p1.label, targetId: p1.targetId }],
        }
      }
      case 'claimTaskSpace':
      case 'takeOverTaskSpace':
      case 'useTaskSpace': {
        const target = typeof body.id === 'number'
          ? spaces.get(body.id)
          : [...spaces.values()].find((s) => s.id === Number(body.id) || s.name === String(body.id))
        if (!target) throw new Error(`找不到任务空间：${body.id}`)
        if (op !== 'useTaskSpace') target.ownership = 'agent'
        const first = [...target.pages.values()][0]
        if (op === 'useTaskSpace' && first && !first.hidden) {
          focusPage(first)
        }
        return {
          spaceId: target.id,
          name: target.name,
          ownership: target.ownership,
          profileId: target.profileId,
          pages: [...target.pages.values()].map((p) => ({ label: p.label, targetId: p.targetId })),
        }
      }
      case 'deleteSpaces': {
        for (const id of body.ids || []) destroySpace(id)
        return { ok: true }
      }
      case 'closeTaskSpace':
        return { ok: destroySpace(body.id) }
      case 'spacePages':
      case 'spaceTabs': {
        const s = getSpaceOrThrow(body.spaceId)
        const list = [...s.pages.values()].filter((p) => !p.isDestroyed())
        return list.map((p, idx) => ({
          label: p.label,
          targetId: p.targetId,
          url: p.wc.getURL(),
          title: p.getTitle(),
          active: idx === 0,
        }))
      }
      case 'spaceNewPage': {
        const s = getSpaceOrThrow(body.spaceId)
        const p = createPageInSpace(s, { hidden: s.hidden, activate: false })
        return { label: p.label, targetId: p.targetId }
      }
      case 'spaceFinish': {
        const s = getSpaceOrThrow(body.spaceId)
        const keep = new Set(Array.isArray(body.keep) ? body.keep : [])
        for (const [lbl, p] of [...s.pages.entries()]) {
          if (!keep.has(lbl)) {
            destroyPage(p)
            s.pages.delete(lbl)
          }
        }
        if (s.pages.size === 0) {
          spaces.delete(s.id)
        } else {
          s.ownership = 'user'
        }
        return { ok: true }
      }
      case 'spaceHandOff': {
        const s = getSpaceOrThrow(body.spaceId)
        s.ownership = 'agentDelegatedToUser'
        const first = [...s.pages.values()].find((p) => !p.isDestroyed())
        if (first) {
          first.hidden = false
          focusPage(first)
        }
        return { ok: true }
      }
      case 'pageGoto': {
        const p = getPageOrThrow(body.spaceId, body.label)
        return await gotoPage(p, body.url, body.opts || {})
      }
      case 'pageUrl': {
        const p = getPageOrThrow(body.spaceId, body.label)
        return { url: p.wc.getURL() }
      }
      case 'pageEvaluate': {
        const p = getPageOrThrow(body.spaceId, body.label)
        return { value: await evalInPage(p, body.fn, body.args || []) }
      }
      case 'pageCdp': {
        const p = getPageOrThrow(body.spaceId, body.label)
        p.ensureDebugger()
        if (body.method === 'Page.bringToFront' && !p.hidden) {
          focusPage(p)
        }
        if (body.method === 'Page.captureScreenshot') {
          const data = await runCapture(p, () => p.wc.debugger.sendCommand(body.method, body.params || {}))
          return { data }
        }
        const data = await p.wc.debugger.sendCommand(body.method, body.params || {})
        return { data }
      }
      case 'pageFetch': {
        const p = getPageOrThrow(body.spaceId, body.label)
        const res = await evalInPage(p, `async (url, opts) => {
          const r = await fetch(url, { credentials: 'include', ...(opts || {}) });
          const body = await r.text();
          return { status: r.status, ok: r.ok, url: r.url, body, headers: Object.fromEntries(r.headers.entries()) };
        }`, [body.url, body.opts || {}])
        return res
      }
      case 'pageWaitForSelector': {
        const p = getPageOrThrow(body.spaceId, body.label)
        await waitForSelectorInPage(p, body.selector, body.opts || {})
        return { ok: true }
      }
      case 'pageWaitForFunction': {
        const p = getPageOrThrow(body.spaceId, body.label)
        const timeout = Math.max(200, Number(body.opts?.timeout) || 15_000)
        const deadline = Date.now() + timeout
        while (Date.now() < deadline) {
          const val = await evalInPage(p, body.fn, body.hasArg ? [body.arg] : []).catch(() => false)
          if (val) return { ok: true, value: val }
          await sleep(250)
        }
        throw new Error('waitForFunction 超时')
      }
      case 'pageClick': {
        const p = getPageOrThrow(body.spaceId, body.label)
        await clickSelectorInPage(p, body.selector, body.opts || {})
        return { ok: true }
      }
      case 'pageFocus': {
        const p = getPageOrThrow(body.spaceId, body.label)
        await evalInPage(p, `(sel) => {
          ${RESOLVE_ELEMENT_FN}
          const el = __mhFind(sel);
          if (el) el.focus();
        }`, [body.selector])
        return { ok: true }
      }
      case 'pageFill': {
        const p = getPageOrThrow(body.spaceId, body.label)
        await waitForSelectorInPage(p, body.selector, { state: 'visible', timeout: body.opts?.timeout || 8000 })
        await evalInPage(p, `(sel, val) => {
          ${RESOLVE_ELEMENT_FN}
          const el = __mhFind(sel);
          if (!el) throw new Error('找不到输入框');
          el.focus();
          if ('value' in el) {
            const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(el, val);
            else el.value = val;
          } else if (el.isContentEditable) {
            el.textContent = val;
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }`, [body.selector, String(body.value ?? '')])
        return { ok: true }
      }
      case 'pageSelectOption': {
        const p = getPageOrThrow(body.spaceId, body.label)
        await evalInPage(p, `(sel, val) => {
          ${RESOLVE_ELEMENT_FN}
          const el = __mhFind(sel);
          if (!el) throw new Error('找不到下拉框');
          el.value = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }`, [body.selector, String(body.value ?? '')])
        return { ok: true }
      }
      case 'pageSetInputFiles': {
        const p = getPageOrThrow(body.spaceId, body.label)
        await setInputFilesInPage(p, body.selector, body.files)
        return { ok: true }
      }
      case 'pagePrepareFileChooser': {
        const p = getPageOrThrow(body.spaceId, body.label)
        p.ensureDebugger()
        await p.wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
        p.lastFileChooser = null
        return { ok: true }
      }
      case 'pageWaitFileChooser': {
        const p = getPageOrThrow(body.spaceId, body.label)
        p.ensureDebugger()
        await p.wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
        if (p.lastFileChooser) {
          const hit = p.lastFileChooser
          p.lastFileChooser = null
          return hit
        }
        const timeout = Math.max(500, Number(body.timeout) || 15_000)
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            const i = p.fileChooserResolvers.indexOf(onHit)
            if (i >= 0) p.fileChooserResolvers.splice(i, 1)
            reject(new Error('等待文件选择器超时'))
          }, timeout)
          const onHit = (params) => {
            clearTimeout(timer)
            p.lastFileChooser = null
            resolve(params)
          }
          p.fileChooserResolvers.push(onHit)
        })
      }
      case 'pageSetFileChooserFiles': {
        const p = getPageOrThrow(body.spaceId, body.label)
        p.ensureDebugger()
        const files = (Array.isArray(body.files) ? body.files : [body.files]).map(String).filter(Boolean)
        await p.wc.debugger.sendCommand('DOM.setFileInputFiles', {
          backendNodeId: Number(body.backendNodeId),
          files,
        })
        return { ok: true }
      }
      case 'pageScreenshot': {
        const p = getPageOrThrow(body.spaceId, body.label)
        p.ensureDebugger()
        const opts = body.opts || {}
        const cdpOpts = {
          format: opts.type === 'jpeg' ? 'jpeg' : 'png',
          ...(opts.quality ? { quality: opts.quality } : {}),
          ...(opts.clip ? { clip: { ...opts.clip, scale: opts.clip.scale || 1 } } : {}),
          ...(opts.fullPage ? { captureBeyondViewport: true } : {}),
        }
        const shot = await runCapture(p, () => p.wc.debugger.sendCommand('Page.captureScreenshot', cdpOpts))
        return { base64: shot?.data || '' }
      }
      case 'pageMouse': {
        const p = getPageOrThrow(body.spaceId, body.label)
        p.ensureDebugger()
        const dbg = p.wc.debugger
        if (body.action === 'click') {
          await mouseClick(p, body.x, body.y)
        } else if (body.action === 'move') {
          await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(body.x || 0), y: Math.round(body.y || 0) })
        } else if (body.action === 'down') {
          await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(body.x || 0), y: Math.round(body.y || 0), button: 'left', clickCount: 1 })
        } else if (body.action === 'up') {
          await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(body.x || 0), y: Math.round(body.y || 0), button: 'left', clickCount: 1 })
        } else if (body.action === 'wheel') {
          await dbg.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x: Math.round(body.x || 400),
            y: Math.round(body.y || 400),
            deltaX: Number(body.dx || 0),
            deltaY: Number(body.dy || 0),
          })
        }
        return { ok: true }
      }
      case 'pageKeyboard': {
        const p = getPageOrThrow(body.spaceId, body.label)
        p.ensureDebugger()
        const dbg = p.wc.debugger
        if (body.action === 'insertText' || body.action === 'paste') {
          await dbg.sendCommand('Input.insertText', { text: String(body.text ?? '') })
        } else if (body.action === 'type') {
          const delay = Number(body.delay || 0)
          const text = String(body.text ?? '')
          if (delay <= 0) {
            await dbg.sendCommand('Input.insertText', { text })
          } else {
            for (const ch of text) {
              await dbg.sendCommand('Input.insertText', { text: ch })
              await sleep(delay)
            }
          }
        } else if (body.action === 'press') {
          await keyPress(p, String(body.key || ''))
        } else if (body.action === 'down') {
          const spec = SPECIAL_KEYS[body.key] || { key: String(body.key || '') }
          await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...spec })
        } else if (body.action === 'up') {
          const spec = SPECIAL_KEYS[body.key] || { key: String(body.key || '') }
          await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...spec })
        }
        return { ok: true }
      }
      case 'pageDialog': {
        const p = getPageOrThrow(body.spaceId, body.label)
        p.ensureDebugger()
        await p.wc.debugger.sendCommand('Page.handleJavaScriptDialog', {
          accept: !!body.accept,
          ...(body.promptText ? { promptText: String(body.promptText) } : {}),
        })
        p.openDialog = null
        return { ok: true }
      }
      case 'cloudOAuth': {
        return await runCloudOAuth({ provider: body.provider, cloudUrl: body.cloudUrl })
      }
      default:
        throw new Error(`未知内置浏览器操作：${op}`)
    }
  }

  const server = createServer(async (req, res) => {
    const send = (code, obj) => {
      res.statusCode = code
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify(obj))
    }
    if (req.headers['x-embedded-browser-token'] !== token) {
      return send(401, { ok: false, error: 'unauthorized' })
    }
    if (req.method !== 'POST') return send(405, { ok: false, error: 'POST only' })
    const op = String(req.url || '').replace(/^\/+/, '').split('?')[0]
    try {
      const body = await readJsonBody(req)
      const data = await handleRpc(op, body)
      send(200, { ok: true, data })
    } catch (e) {
      send(200, { ok: false, error: String(e?.message || e) })
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  const url = `http://127.0.0.1:${port}`
  logger.info?.(`[embedded-browser] 客户端内置多页签隔离浏览器已就绪：${url}`)

  return {
    url,
    token,
    closeAll() {
      for (const id of [...spaces.keys()]) destroySpace(id)
    },
    close() {
      for (const id of [...spaces.keys()]) destroySpace(id)
      try { server.close() } catch {  }
    },
  }
}
