#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const file = process.argv[2]
if (!file || !existsSync(file)) throw new Error('用法：node scripts/notarize-app.mjs <已签名的 dmg 路径>')


if (!process.env.HTTPS_PROXY && !process.env.https_proxy && !process.env.ALL_PROXY) {
  try {
    const raw = execFileSync('/usr/sbin/scutil', ['--proxy'], { encoding: 'utf8' })
    const socksOn = /SOCKSEnable\s*:\s*1/.test(raw)
    const socksHost = raw.match(/SOCKSProxy\s*:\s*(\S+)/)?.[1]
    const socksPort = raw.match(/SOCKSPort\s*:\s*(\d+)/)?.[1]
    if (socksOn && socksHost && socksPort) {
      process.env.ALL_PROXY = `socks5://${socksHost}:${socksPort}`
      console.log(`[notarize] 使用系统 SOCKS ${process.env.ALL_PROXY}`)
    }
    const httpsOn = /HTTPSEnable\s*:\s*1/.test(raw)
    const httpOn = /HTTPEnable\s*:\s*1/.test(raw)
    const host = (httpsOn ? raw.match(/HTTPSProxy\s*:\s*(\S+)/)?.[1] : null) || (httpOn ? raw.match(/HTTPProxy\s*:\s*(\S+)/)?.[1] : null)
    const port = (httpsOn ? raw.match(/HTTPSPort\s*:\s*(\d+)/)?.[1] : null) || (httpOn ? raw.match(/HTTPPort\s*:\s*(\d+)/)?.[1] : null)
    if (host && port) {
      const url = `http://${host}:${port}`
      process.env.HTTPS_PROXY = process.env.https_proxy = process.env.HTTP_PROXY = process.env.http_proxy = url
      console.log(`[notarize] 使用系统代理 ${url}`)
    }
  } catch {  }
}

const submit = ['notarytool', 'submit', file, '--wait']
const profile = process.env.WORKBENCH_NOTARY_PROFILE || 'media-hub-notary'
if (process.env.WORKBENCH_NOTARY_PROFILE || !process.env.APPLE_ID) {
  submit.push('--keychain-profile', profile)
} else {
  const { APPLE_ID, APPLE_TEAM_ID, APPLE_APP_PASSWORD } = process.env
  if (!APPLE_ID || !APPLE_TEAM_ID || !APPLE_APP_PASSWORD) {
    throw new Error('缺公证凭据：设 WORKBENCH_NOTARY_PROFILE，或 APPLE_ID / APPLE_TEAM_ID / APPLE_APP_PASSWORD')
  }
  submit.push('--apple-id', APPLE_ID, '--team-id', APPLE_TEAM_ID, '--password', APPLE_APP_PASSWORD)
}
execFileSync('xcrun', submit, { stdio: 'inherit', env: process.env })
execFileSync('xcrun', ['stapler', 'staple', file], { stdio: 'inherit' })
console.log(`[notarize] 已公证并装订：${file}`)
