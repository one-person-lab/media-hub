#!/usr/bin/env node

import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const script = process.argv[2]
if (!script) {
  console.error('用法: node scripts/run-ego.mjs <script.mjs> [ego 参数...] [--args 脚本参数...]')
  process.exit(1)
}

const sep = process.argv.indexOf('--args')
const egoArgs = ['nodejs', ...(sep < 0 ? process.argv.slice(3) : process.argv.slice(3, sep))]
const scriptArgs = sep < 0 ? [] : process.argv.slice(sep + 1)

// 客户端内置隔离浏览器就绪时，直接用内置 Node + 客户端 Chromium 跑，免装外部 ego-browser
const useEmbedded = !!process.env.MEDIA_HUB_EMBEDDED_BROWSER_URL && process.env.MEDIA_HUB_FORCE_EGO !== '1'

if (useEmbedded) {
  const shimUrl = pathToFileURL(join(import.meta.dirname, 'embedded-browser-shim.mjs')).href
  const scriptAbs = resolve(process.cwd(), script)
  const nodeBin = process.env.MEDIA_HUB_NODE || process.execPath
  const child = spawn(nodeBin, ['--import', shimUrl, scriptAbs, ...scriptArgs], {
    cwd: process.cwd(),
    stdio: 'inherit',
    env: {
      ...process.env,
      MEDIA_HUB_NODE: nodeBin,
      EGO_TASK: process.env.MEDIA_HUB_TASK || process.env.EGO_TASK || '',
    },
  })
  child.on('error', (e) => {
    console.error(`[run-ego] 启动内置浏览器脚本失败: ${e.message}`)
    process.exit(1)
  })
  child.on('exit', (code) => process.exit(code ?? 1))
} else {
  const child = spawn(process.env.EGO_BIN || 'ego-browser', egoArgs, { stdio: ['pipe', 'inherit', 'inherit'] })

  child.stdin.write(`process.chdir(${JSON.stringify(process.cwd())});\n`)

  const extraEnv = [
    'MEDIA_HUB_ROOT', 'MEDIA_HUB_DATA_ROOT', 'MEDIA_HUB_USER_WORKSPACE',
    'MEDIA_HUB_LOGIN_SIGNAL', 'MEDIA_HUB_LOGIN_QR', 'MEDIA_HUB_PROGRESS_FILE',
  ]
    .filter((k) => process.env[k])
    .map((k) => `process.env.${k}=${JSON.stringify(process.env[k])};`)
    .join('')
  child.stdin.write(
    `process.env.MEDIA_HUB_NODE=${JSON.stringify(process.execPath)};process.env.PATH=${JSON.stringify(process.env.PATH || '')};` +
    `process.env.EGO_TASK=${JSON.stringify(process.env.MEDIA_HUB_TASK || '')};${extraEnv}\n`,
  )
  if (scriptArgs.length) child.stdin.write(`process.argv.push(${scriptArgs.map(JSON.stringify).join(', ')});\n`)
  child.stdin.write(readFileSync(script, 'utf8'))
  child.stdin.end()

  child.on('error', (e) => {
    console.error(`[run-ego] 启动 ego-browser 失败: ${e.message}`)
    process.exit(1)
  })
  child.on('exit', (code) => process.exit(code ?? 1))
}
