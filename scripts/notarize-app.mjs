#!/usr/bin/env node
/**
 * 把用 Developer ID Application 签过的 dmg 送苹果公证，回来把票据装订到文件上。
 *
 * 凭据二选一（都不放进仓库）：
 *   1) WORKBENCH_NOTARY_PROFILE —— 推荐。先跑一次
 *      xcrun notarytool store-credentials "media-hub-notary" --apple-id <Apple ID> --team-id <Team ID> --password <App 专用密码>
 *      之后只认钥匙串里的这个名字。
 *   2) APPLE_ID + APPLE_TEAM_ID + APPLE_APP_PASSWORD —— 直接给环境变量。
 *
 * 用法：node scripts/notarize-app.mjs release/mediahub-0.2.0-arm64.dmg
 * 由 build-app.mjs 在 WORKBENCH_NOTARIZE=1 时自动调用。
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const file = process.argv[2]
if (!file || !existsSync(file)) throw new Error('用法：node scripts/notarize-app.mjs <已签名的 dmg 路径>')

const submit = ['notarytool', 'submit', file, '--wait']
const profile = process.env.WORKBENCH_NOTARY_PROFILE
if (profile) {
  submit.push('--keychain-profile', profile)
} else {
  const { APPLE_ID, APPLE_TEAM_ID, APPLE_APP_PASSWORD } = process.env
  if (!APPLE_ID || !APPLE_TEAM_ID || !APPLE_APP_PASSWORD) {
    throw new Error('缺公证凭据：设 WORKBENCH_NOTARY_PROFILE，或 APPLE_ID / APPLE_TEAM_ID / APPLE_APP_PASSWORD')
  }
  submit.push('--apple-id', APPLE_ID, '--team-id', APPLE_TEAM_ID, '--password', APPLE_APP_PASSWORD)
}
execFileSync('xcrun', submit, { stdio: 'inherit' })
execFileSync('xcrun', ['stapler', 'staple', file], { stdio: 'inherit' })
console.log(`[notarize] 已公证并装订：${file}`)
