
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const EGO_PROFILES_REL = 'metrics/ego-profiles.json'

export function egoProfilesPath(root = process.cwd()) {
  return join(root, EGO_PROFILES_REL)
}

export function readEgoProfiles(root = process.cwd()) {
  try {
    const j = JSON.parse(readFileSync(egoProfilesPath(root), 'utf8'))
    return j && typeof j === 'object' ? j : {}
  } catch {
    return {}
  }
}

export function egoProfileBinding(key, root = process.cwd()) {
  return readEgoProfiles(root)[key] || null
}

export function writeEgoProfileBinding(key, entry, root = process.cwd()) {
  const all = readEgoProfiles(root)
  all[key] = { ...entry, updatedAt: new Date().toISOString() }
  const p = egoProfilesPath(root)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(`${p}.tmp`, JSON.stringify(all, null, 2) + '\n')
  renameSync(`${p}.tmp`, p)
  return all[key]
}

export function removeEgoProfileBinding(key, root = process.cwd()) {
  const all = readEgoProfiles(root)
  if (!Object.prototype.hasOwnProperty.call(all, key)) return false
  delete all[key]
  const p = egoProfilesPath(root)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(`${p}.tmp`, JSON.stringify(all, null, 2) + '\n')
  renameSync(`${p}.tmp`, p)
  return true
}


export function egoProfileLabel(key, root = process.cwd()) {
  const b = egoProfileBinding(key, root)
  return b?.profileName || b?.profileId || ''
}
