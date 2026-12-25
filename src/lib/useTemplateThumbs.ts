import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})


import { holdSelfWrite } from '../data/store'

export type ThumbRenderResult = { rendered: string[]; failed: { key: string; error: string }[] }

export async function renderTemplateThumbs(keys: string[]): Promise<ThumbRenderResult> {
  if (!keys.length) return { rendered: [], failed: [] }
  holdSelfWrite()
  const r = await fetch('/__template-thumb', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ templates: keys }),
  }).then((x) => x.json())
  if (!r.ok && !r.rendered?.length) throw new Error(r.error || tt('err.previewFail'))
  return { rendered: r.rendered || [], failed: r.failed || [] }
}
