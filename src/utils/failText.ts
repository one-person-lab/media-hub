import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})



const TECHNICAL = /(?:^|\n)\s*at\s+\S+\s*\(|file:\/\/|(?:scripts|src|config)\/[^\s]+\.(?:mjs|ts|json)|exited with code|\b(?:TypeError|ReferenceError|SyntaxError|ENOENT)\b/i
const NETWORK = /fetch|network|econn|etimedout|timeout|abort|err_|socket|dns|premature close|load fail/i

export function errLine(e: unknown, fallback = tt('failText.opFail')): string {
  const raw = String(e instanceof Error ? e.message : e ?? '').trim()
  if (!raw || TECHNICAL.test(raw)) return fallback
  if (/[一-龥]/.test(raw)) return raw
  return NETWORK.test(raw) ? tt('failText.noResponse') : fallback
}

export function errText(e: unknown, label: string): string {
  const line = errLine(e, tt('failText.withLabel', { label }))
  return line.startsWith(label) ? line : `${label}：${line}`
}
