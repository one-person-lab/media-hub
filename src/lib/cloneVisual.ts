import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})


import { holdSelfWrite } from '../data/store'

export async function settleCloneVisual(mode: 'promote' | 'drop', template: string): Promise<string> {
  holdSelfWrite()
  const r = await fetch('/__clone-visual', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, template }),
  }).then((x) => x.json())
  if (!r.ok) throw new Error(r.error || tt('err.noChanges'))
  return String(r.templateKey || template)
}
