
import electron, { app } from 'electron'
import { join } from 'node:path'
import { createTabShell } from './tab-shell.mjs'
import { startEmbeddedBrowser } from './embedded-browser.mjs'
import { createWorkbenchServer } from '../scripts/serve.mjs'

const PORT = Number(process.env.PORT) || 5173
const ROOT = join(import.meta.dirname, '..')
let embeddedBrowser = null
let tabShell = null

app.setName('创作者增长平台')


if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => tabShell?.showMain())

app.whenReady().then(async () => {
  tabShell = createTabShell({
    electron,
    appDir: import.meta.dirname,
    title: '创作者增长平台',
    onClosed: () => {
      embeddedBrowser?.close?.()
      embeddedBrowser = null
      app.quit()
    },
  })
  embeddedBrowser = await startEmbeddedBrowser({ electron, dataDir: ROOT, tabShell, logger: console })
  process.env.MEDIA_HUB_EMBEDDED_BROWSER_URL = embeddedBrowser.url
  process.env.MEDIA_HUB_EMBEDDED_BROWSER_TOKEN = embeddedBrowser.token

  const server = await createWorkbenchServer({
    
    
    liveBuild: {
      onRebuilt: () => tabShell?.reloadLoop?.(),
    },
  })
  let triedFallback = false
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && !triedFallback) {
      triedFallback = true
      console.log(`[app] ${PORT} 被占用（dev server 在跑？），改用随机端口`)
      server.listen(0, '127.0.0.1')
    } else {
      console.error('[app] 本地服务启动失败：', e)
      app.quit()
    }
  })
  
  server.listen(PORT, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}`
    console.log(`[app] 工作台已启动：${url}`)
    tabShell.loadLoop(url)
  })
})

app.on('before-quit', () => {
  embeddedBrowser?.close?.()
  embeddedBrowser = null
})

app.on('window-all-closed', () => app.quit())
