import { readFileSync } from 'node:fs'


export function readIfThere(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (e) {
    if (e?.code === 'ENOENT') return null
    throw e
  }
}
