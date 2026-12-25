import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})


import { candidateVideoTemplates, holdSelfWrite, selectableVideoTemplates, type ViralItem } from '../data/store'


export function harvestedVideoNoteIds(): Set<string> {
  return new Set(
    [...selectableVideoTemplates(), ...candidateVideoTemplates()]
      .map((t) => t.source?.noteId || '')
      .filter(Boolean),
  )
}


export function hasTimecodedScript(script: string): boolean {
  let n = 0
  for (const line of String(script || '').split('\n')) {
    if (/^\s*\[\d+(?:\.\d+)?s\]\s*\S/.test(line)) n++
    if (n >= 3) return true
  }
  return false
}


export function videoHarvestPool(items: ViralItem[]): ViralItem[] {
  const done = harvestedVideoNoteIds()
  return items
    .filter(
      (v) =>
        v.format !== 'image' &&
        hasTimecodedScript(v.script) &&
        v.durationSec >= 15 &&
        v.durationSec <= 300 &&
        !done.has(v.id),
    )
    .slice()
    .sort((a, b) => (b.heat || 0) - (a.heat || 0) || b.publishedAt.localeCompare(a.publishedAt))
}

export interface VideoHarvestResult {
  saved: { key: string; label: string }[]
  skipped: { id: string; why: string }[]
}


export async function harvestVideos(items: ViralItem[]): Promise<VideoHarvestResult> {
  holdSelfWrite()
  const r = await fetch('/__video-harvest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'save',
      items: items.map((v) => ({
        id: v.id,
        platform: v.platform,
        title: v.title,
        url: v.url,
        likes: v.likes,
        collects: v.collects,
        comments: v.comments,
        heat: v.heat || 0,
        script: v.script,
      })),
    }),
  }).then((x) => x.json())
  if (!r.ok) throw new Error(r.error || tt('err.addFail'))
  holdSelfWrite()
  return { saved: r.saved || [], skipped: r.skipped || [] }
}


export async function settleVideoCandidate(mode: 'promote' | 'drop', key: string): Promise<{ templateKey: string; label: string }> {
  holdSelfWrite()
  const r = await fetch('/__video-harvest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, template: key }),
  }).then((x) => x.json())
  if (!r.ok) throw new Error(r.error || tt('err.opFailRetry'))
  holdSelfWrite()
  return { templateKey: String(r.templateKey), label: String(r.label || '') }
}
