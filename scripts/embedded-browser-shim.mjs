import { writeFileSync } from 'node:fs'

const BASE_URL = String(process.env.MEDIA_HUB_EMBEDDED_BROWSER_URL || '').replace(/\/+$/, '')
const TOKEN = String(process.env.MEDIA_HUB_EMBEDDED_BROWSER_TOKEN || '')

async function rpc(op, body = {}) {
  if (!BASE_URL) throw new Error('客户端内置浏览器未就绪')
  const res = await fetch(`${BASE_URL}/${op}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-embedded-browser-token': TOKEN,
    },
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (!data?.ok) throw new Error(data?.error || `内置浏览器调用失败：${op}`)
  return data.data
}

function makePage(spaceId, { label, targetId }) {
  const page = {
    label,
    targetId,
    async goto(url, opts = {}) {
      return await rpc('pageGoto', { spaceId, label, url, opts })
    },
    async reload(opts = {}) {
      const current = await page.url()
      if (!current) return null
      return await rpc('pageGoto', { spaceId, label, url: current, opts })
    },
    async url() {
      const r = await rpc('pageUrl', { spaceId, label })
      return String(r?.url || '')
    },
    async evaluate(fn, ...args) {
      const fnSrc = typeof fn === 'function' ? fn.toString() : `() => (${String(fn)})`
      const r = await rpc('pageEvaluate', { spaceId, label, fn: fnSrc, args })
      return r?.value
    },
    async cdp(method, params = {}) {
      const r = await rpc('pageCdp', { spaceId, label, method, params })
      return r?.data
    },
    async fetch(url, opts = {}) {
      return await rpc('pageFetch', { spaceId, label, url, opts })
    },
    async waitForTimeout(ms) {
      await new Promise((r) => setTimeout(r, Math.max(0, Number(ms) || 0)))
    },
    async waitForSelector(selector, opts = {}) {
      return await rpc('pageWaitForSelector', { spaceId, label, selector, opts })
    },
    async waitForFunction(fn, arg, opts) {
      const hasArg = arguments.length >= 2 && (arguments.length >= 3 || !(arg && typeof arg === 'object' && ('timeout' in arg || 'polling' in arg)))
      const realOpts = hasArg ? (opts || {}) : (arg || {})
      const fnSrc = typeof fn === 'function' ? fn.toString() : `() => (${String(fn)})`
      return await rpc('pageWaitForFunction', { spaceId, label, fn: fnSrc, hasArg, arg: hasArg ? arg : undefined, opts: realOpts })
    },
    async click(selector, opts = {}) {
      return await rpc('pageClick', { spaceId, label, selector, opts })
    },
    async focus(selector, opts = {}) {
      return await rpc('pageFocus', { spaceId, label, selector, opts })
    },
    async fill(selector, value, opts = {}) {
      return await rpc('pageFill', { spaceId, label, selector, value, opts })
    },
    async selectOption(selector, value) {
      return await rpc('pageSelectOption', { spaceId, label, selector, value })
    },
    async setInputFiles(selector, files) {
      return await rpc('pageSetInputFiles', { spaceId, label, selector, files })
    },
    async waitForFileChooser(opts = {}) {
      const timeout = typeof opts === 'number' ? opts : (opts?.timeout || 15_000)
      await rpc('pagePrepareFileChooser', { spaceId, label })
      const hit = await rpc('pageWaitFileChooser', { spaceId, label, timeout })
      return {
        async setFiles(files) {
          await rpc('pageSetFileChooserFiles', { spaceId, label, backendNodeId: hit?.backendNodeId, files })
        },
      }
    },
    async screenshot(opts = {}) {
      const r = await rpc('pageScreenshot', { spaceId, label, opts })
      const buf = Buffer.from(String(r?.base64 || ''), 'base64')
      if (opts?.path) writeFileSync(opts.path, buf)
      return buf
    },
    async acceptDialog(promptText = '') {
      return await rpc('pageDialog', { spaceId, label, accept: true, promptText })
    },
    async dismissDialog() {
      return await rpc('pageDialog', { spaceId, label, accept: false })
    },
    mouse: {
      async click(x, y) {
        return await rpc('pageMouse', { spaceId, label, action: 'click', x, y })
      },
      async move(x, y) {
        return await rpc('pageMouse', { spaceId, label, action: 'move', x, y })
      },
      async down(x = 0, y = 0) {
        return await rpc('pageMouse', { spaceId, label, action: 'down', x, y })
      },
      async up(x = 0, y = 0) {
        return await rpc('pageMouse', { spaceId, label, action: 'up', x, y })
      },
      async wheel(dx, dy) {
        return await rpc('pageMouse', { spaceId, label, action: 'wheel', dx, dy })
      },
    },
    keyboard: {
      async insertText(text) {
        return await rpc('pageKeyboard', { spaceId, label, action: 'insertText', text })
      },
      async paste(text) {
        return await rpc('pageKeyboard', { spaceId, label, action: 'paste', text })
      },
      async type(text, opts = {}) {
        return await rpc('pageKeyboard', { spaceId, label, action: 'type', text, delay: opts?.delay || 0 })
      },
      async press(key) {
        return await rpc('pageKeyboard', { spaceId, label, action: 'press', key })
      },
      async down(key) {
        return await rpc('pageKeyboard', { spaceId, label, action: 'down', key })
      },
      async up(key) {
        return await rpc('pageKeyboard', { spaceId, label, action: 'up', key })
      },
    },
  }
  return page
}

function makeSpace(meta) {
  const spaceId = meta.spaceId
  const pageMap = new Map()
  for (const p of meta.pages || []) {
    pageMap.set(p.label, makePage(spaceId, p))
  }
  return {
    spaceId,
    name: meta.name,
    ownership: meta.ownership || 'agent',
    profileId: meta.profileId || 'Default',
    page(label) {
      if (pageMap.has(label)) return pageMap.get(label)
      const p = makePage(spaceId, { label, targetId: '' })
      pageMap.set(label, p)
      return p
    },
    async pages() {
      const list = await rpc('spacePages', { spaceId })
      return (list || []).map((p) => {
        const obj = makePage(spaceId, p)
        pageMap.set(p.label, obj)
        return obj
      })
    },
    async tabs() {
      return await rpc('spaceTabs', { spaceId })
    },
    async newPage() {
      const p = await rpc('spaceNewPage', { spaceId })
      const obj = makePage(spaceId, p)
      pageMap.set(p.label, obj)
      return obj
    },
    async adopt(p) {
      return p?.label ? this.page(p.label) : (await this.pages())[0]
    },
    async finish({ keep = [] } = {}) {
      return await rpc('spaceFinish', { spaceId, keep })
    },
    async handOff(note = '') {
      return await rpc('spaceHandOff', { spaceId, note })
    },
  }
}

export function installEmbeddedBrowserGlobals() {
  if (!BASE_URL) return false

  const egoApi = {
    isEmbedded: true,
    async listProfiles() {
      return await rpc('listProfiles')
    },
    async createProfile(name) {
      return await rpc('createProfile', { name })
    },
    async deleteProfile(profileId) {
      return await rpc('deleteProfile', { profileId })
    },
    async listTaskSpaces() {
      return await rpc('listTaskSpaces')
    },
    async createTaskSpace(name, opts = {}) {
      const meta = await rpc('createTaskSpace', { name, ...(opts || {}) })
      return makeSpace(meta)
    },
    async claimTaskSpace(id) {
      const meta = await rpc('claimTaskSpace', { id })
      return makeSpace(meta)
    },
    async takeOverTaskSpace(id) {
      const meta = await rpc('takeOverTaskSpace', { id })
      return makeSpace(meta)
    },
    async useTaskSpace(id) {
      const meta = await rpc('useTaskSpace', { id })
      return makeSpace(meta)
    },
    async deleteSpaces(ids) {
      return await rpc('deleteSpaces', { ids })
    },
    async closeTaskSpace(id) {
      return await rpc('closeTaskSpace', { id })
    },
  }

  globalThis.ego = egoApi
  globalThis.profiles = async () => {
    const r = await egoApi.listProfiles()
    return Array.isArray(r) ? r : (r?.profiles || [])
  }
  globalThis.listTaskSpaces = () => egoApi.listTaskSpaces()
  globalThis.createTaskSpace = (name, opts) => egoApi.createTaskSpace(name, opts)
  globalThis.taskSpace = (name, opts) => egoApi.createTaskSpace(name, opts)
  globalThis.claimTaskSpace = (id) => egoApi.claimTaskSpace(id)
  globalThis.takeOverTaskSpace = (id) => egoApi.takeOverTaskSpace(id)
  globalThis.useTaskSpace = (id) => egoApi.useTaskSpace(id)
  return true
}

if (BASE_URL) {
  installEmbeddedBrowserGlobals()
}
