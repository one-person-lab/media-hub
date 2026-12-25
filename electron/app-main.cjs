
const electron = require('electron')
const { app, dialog } = electron
const { appendFileSync, existsSync } = require('node:fs')
const { prepareInstallation } = require('./install.cjs')
const { join, delimiter } = require('node:path')
const { homedir } = require('node:os')
const { pathToFileURL } = require('node:url')

const NAME = '创作者增长平台'
const DATA_DIR_NAME = 'Loop'
const DATA = join(app.getPath('appData'), DATA_DIR_NAME)
app.setName(NAME)
app.setPath('userData', DATA)
if (!app.requestSingleInstanceLock()) {
  app.quit()
  return
}
const SEED = join(process.resourcesPath, 'seed')


function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`
  try {
    appendFileSync(join(DATA, 'app-boot.log'), `${line}\n`, { mode: 0o600 })
  } catch {  }
}
for (const k of ['log', 'warn', 'error']) {
  console[k] = (...args) => log(`[${k}] ${args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ')}`)
}
process.on('uncaughtException', (e) => log(`未捕获异常：${e?.stack || e}`))
process.on('unhandledRejection', (e) => log(`未处理的 Promise 失败：${e?.stack || e}`))


function fixPath() {
  const extras = [
    join(process.resourcesPath, 'seed', 'bin', `${process.platform}-${process.arch}`),
    join(DATA, 'bin', `${process.platform}-${process.arch}`),
    ...(process.platform === 'win32'
      ? [join(process.resourcesPath, 'app', 'runtime')]
      : [join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin']),
  ]
  const current = String(process.env.PATH || '').split(delimiter)
  process.env.PATH = [...new Set([...extras, ...current].filter(Boolean))].join(delimiter)
}

delete process.env.ELECTRON_RUN_AS_NODE
const PORT = Number(process.env.PORT) || 5173

let tabShell
let embeddedBrowser
app.on('second-instance', () => tabShell?.showMain())

let installation
app.whenReady().then(async () => {
  installation = prepareInstallation({ seed: SEED, data: DATA })
  process.chdir(DATA)
  process.env.MEDIA_HUB_ROOT = DATA
  process.env.MEDIA_HUB_DATA_ROOT = DATA
  fixPath()
  const appDir = join(process.resourcesPath, 'app')
  const { createTabShell } = await import(pathToFileURL(join(appDir, 'tab-shell.mjs')).href)
  const { createWorkbenchServer } = await import(pathToFileURL(join(DATA, 'scripts', 'serve.mjs')).href)

  tabShell = createTabShell({
    electron,
    appDir,
    title: NAME,
    onClosed: () => {
      embeddedBrowser?.close?.()
      embeddedBrowser = null
      app.quit()
    },
  })
  const embeddedPath = join(appDir, 'embedded-browser.mjs')
  if (existsSync(embeddedPath)) {
    const { startEmbeddedBrowser } = await import(pathToFileURL(embeddedPath).href)
    embeddedBrowser = await startEmbeddedBrowser({ electron, dataDir: DATA, tabShell, logger: { info: log } })
    process.env.MEDIA_HUB_EMBEDDED_BROWSER_URL = embeddedBrowser.url
    process.env.MEDIA_HUB_EMBEDDED_BROWSER_TOKEN = embeddedBrowser.token
  }

  const server = await createWorkbenchServer({ logger: { info: log } })
  installation.commit()
  let triedFallback = false
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && !triedFallback) {
      triedFallback = true
      log(`${PORT} 被占用（dev server 在跑？），改用随机端口`)
      server.listen(0, '127.0.0.1')
    } else {
      log(`本地服务启动失败：${e?.stack || e}`)
      app.quit()
    }
  })
  server.listen(PORT, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}`
    log(`工作台已启动：${url}（数据目录 ${DATA}）`)
    tabShell.loadLoop(url)
  })
}).catch((error) => {
  try { installation?.rollback() }
  catch { log('恢复旧版本未完成，下次启动将重试') }
  log(`客户端未能启动，错误代码 ${error.code || '未知'}`)
  dialog.showErrorBox(NAME, '客户端未能启动，请检查磁盘空间和文件权限后重试。如仍无法启动，请重新下载安装包。')
  app.quit()
})

app.on('before-quit', () => {
  embeddedBrowser?.close?.()
  embeddedBrowser = null
})

app.on('window-all-closed', () => app.quit())
