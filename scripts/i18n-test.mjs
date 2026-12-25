import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../src/locales/zh-CN')
const messages = {}
for (const f of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
  const mod = await import(join(dir, f))
  Object.assign(messages, mod.default)
}

function lookup(key) {
  return key.split('.').reduce((o, k) => (o == null ? o : o[k]), messages)
}

export function t(key, params) {
  let msg = lookup(key)
  if (msg == null) return key
  if (Array.isArray(msg)) msg = msg.join('')
  if (params) for (const [k, v] of Object.entries(params)) msg = String(msg).replaceAll(`{${k}}`, String(v))
  return msg
}

export const useI18n = () => ({ t })
