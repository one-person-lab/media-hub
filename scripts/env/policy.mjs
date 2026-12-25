
import { readAccounts } from '../accounts-core.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()


export function platformAccountCount(platform, root = ROOT) {
  return readAccounts(root).filter((a) => a.platform === platform).length
}

export function platformNeedsEnv(platform, root = ROOT) {
  return platformAccountCount(platform, root) >= 2
}


export function accountUsesEnv(_accountOrId, _root = ROOT) {
  return false
}


export function syncTaskUsesEnv(_task, _arg, _root = ROOT) {
  return false
}


export function accountKeyOf(accountId, root = ROOT) {
  const a = readAccounts(root).find((x) => x.id === accountId)
  return a?.key || ''
}


export const ENV_STAGGER_MS = { min: 8_000, max: 15_000 }

export function staggerMs() {
  const { min, max } = ENV_STAGGER_MS
  return min + Math.round(Math.random() * (max - min))
}
