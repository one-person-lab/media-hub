
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function loadEnvFile(root) {
  let raw = ''
  try {
    raw = readFileSync(join(root, '.env'), 'utf8')
  } catch {
    return { loaded: false, keys: [] }
  }
  const keys = []
  for (const line of raw.split('\n')) {
    const s = line.trim()
    if (!s || s.startsWith('#')) continue
    const i = s.indexOf('=')
    if (i < 1) continue
    const key = s.slice(0, i).trim()
    let val = s.slice(i + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (process.env[key] === undefined && val !== '') {
      process.env[key] = val
      keys.push(key)
    }
  }
  return { loaded: true, keys }
}
