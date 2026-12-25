import vue from '@vitejs/plugin-vue'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { createApiHandler, isRemoteMode, watchDataDirs, writeEndpointFile } from './scripts/server-core.mjs'
import { startScheduled } from './scripts/auto-run.mjs'
import { createDelegationService } from './scripts/delegation/service.mjs'
import { markBuildInfo } from './scripts/build-info-core.mjs'

const USER_ASSET_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.json': 'application/json',
}


function markBuildTime(): Plugin {
  return {
    name: 'mark-build-info',
    apply: 'build',
    writeBundle: () => { markBuildInfo(import.meta.dirname) },
  }
}


function workbenchServer(): Plugin {
  return {
    name: 'workbench-server',
    configureServer(server) {
      const logger = server.config.logger
      
      let delegate: ReturnType<typeof createDelegationService> | null = null
      const api = createApiHandler({
        logger: { info: (m) => logger.info(m) },
        getDelegate: () => delegate,
      })
      server.middlewares.use((req, res, next) => api.handle(req, res, () => {
        const path = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname)
        if (!api.assetAllowed(req, path)) {
          res.statusCode = 401
          res.setHeader('Cache-Control', 'no-store')
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ ok: false, error: '请先登录' }))
          return
        }
        const userPub = api.userPublicDir?.(req)
        if (userPub && req.method === 'GET') {
          const candidate = normalize(join(userPub, path))
          if (candidate.startsWith(userPub + sep) && existsSync(candidate) && !statSync(candidate).isDirectory()) {
            res.setHeader('Content-Type', USER_ASSET_MIME[extname(candidate)] || 'application/octet-stream')
            createReadStream(candidate).pipe(res)
            return
          }
        }
        return next()
      }))
      const stopWatching = watchDataDirs(() => api.refresh(), { info: (m) => logger.info(m) })
      let scheduled: { stop?: () => void } | null = null
      server.httpServer?.once('listening', () => {
        if (server.config.command !== 'serve' || process.env.VITEST) return
        const addr = server.httpServer?.address()
        const port = typeof addr === 'object' && addr ? addr.port : server.config.server.port
        if (!port) return
        
        
        const ep = writeEndpointFile(port, { info: (m: string) => logger.info(m) })
        
        if (isRemoteMode()) {
          logger.info('[vite] 网页版：不定时，创作委托运行时也不建')
          return
        }
        delegate = createDelegationService({
          root: process.cwd(),
          port,
          token: ep?.token || api.localToken?.() || '',
          refresh: () => api.refresh(),
          logger: { info: (m: string) => logger.info(m) },
        })
        
        
        scheduled = startScheduled({ root: process.cwd(), port, logger: { info: (m: string) => logger.info(m) }, run: delegate.scheduledRun, extraJobs: delegate.extraJobs })
      })
      
      
      server.httpServer?.on('close', () => { scheduled?.stop?.(); delegate?.stop?.(); stopWatching() })
      process.once('SIGTERM', () => scheduled?.stop?.())
      process.once('SIGINT', () => scheduled?.stop?.())
    },
  }
}


export default defineConfig({
  plugins: [vue(), workbenchServer(), markBuildTime()],
  
  
  
  
  server: {
    
    
    host: '127.0.0.1',
    watch: {
      ignored: [
        '**/content/**',
        '**/metrics/**',
        '**/config/**',
        '**/generated.json',
        '**/cards/**/manifest.json',
      ],
    },
  },
})
