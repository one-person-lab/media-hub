/**
 * 片工程的界面这一半：每一步往 /__film 发一条指令，服务端回整份状态。
 *
 * 配音、抽帧、出片在服务端起成一格活儿（scripts/run-jobs.mjs 里的 film），请求立刻回、
 * 进度靠轮 state 拿——一分钟的片子要渲几十秒，把请求挂住等于把这一屏钉死。
 * 每次调用都 holdSelfWrite()：出片会把「视频素材：」行写回主稿，那是界面自己发起的写，
 * 不该让 SSE 把整页刷掉。
 */
import { holdSelfWrite } from '../data/store'

export interface FilmLine {
  no: number
  text: string
  kind: string
  clip: string
  inSec: number
  note: string
}
export interface FilmCue { no: number; text: string; d: number; t0: number; t1: number }
export interface FilmClip { id: string; file: string; seconds: number }
export interface FilmState {
  slug: string
  exists: boolean
  brand: Record<string, string>
  script: FilmLine[]
  cues: FilmCue[]
  seconds: number
  stale: boolean
  voiced: boolean
  built: boolean
  stills: { no: number; file: string }[]
  film: { file: string; seconds: number; bytes: number } | null
  clips: FilmClip[]
}
export interface FilmJob {
  kind: string
  label: string
  running: boolean
  now: number
  total: number
  error: string
}
export interface FilmReply {
  action: string
  started?: boolean
  result?: unknown
  state: FilmState
  job: FilmJob | null
}

export async function filmCall(action: string, body: Record<string, unknown> = {}): Promise<FilmReply> {
  holdSelfWrite()
  const r = await fetch('/__film', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...body }),
  }).then((x) => x.json())
  if (!r.ok) throw new Error(r.error || '这一步没跑通')
  return r as FilmReply
}

/** 界面只递「一句一句 + 挂哪段素材」，镜型由位置推：首句起幅、末句落版、倒数第二句引导 */
export function lineKindAt(i: number, n: number, clip: string): string {
  if (clip) return 'pip'
  if (i === 0) return 'brand'
  if (i === n - 1) return 'sign'
  if (i === n - 2) return 'cta'
  return 'card'
}

/** 一句一行：把稿子摊成服务端那一份 script，空行不算一句 */
export function toScript(text: string, shots: Record<number, { clip: string; inSec: number; note: string }>) {
  const lines = String(text || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  return lines.map((t, i) => {
    const s = shots[i + 1] || { clip: '', inSec: 0, note: '' }
    return { text: t, kind: lineKindAt(i, lines.length, s.clip), clip: s.clip, inSec: s.inSec, note: s.note }
  })
}

/** 新建的片子从这条作品已有的文案起手：一句一行摊进口播稿，念的顺序就是画面的顺序。
 *  md 的痕迹（加粗、标题、#话题）在这一层抹掉，不然会跟着进配音。 */
export function seedToLines(copy: string): string {
  return String(copy || '')
    .replace(/^\uFEFF?---[\s\S]*?\n---/, '')
    .split(/\n+/)
    .map((s) => s.replace(/#[\p{L}\p{N}_-]+/gu, '').replace(/[*#>`_]/g, '').trim())
    .filter((s) => s && !/^标题[：:]/.test(s))
    .flatMap((s) => s.match(/[^。！？；!?;]+[。！？；!?;]?/g) || [])
    .map((s) => s.trim())
    .filter((s) => s.replace(/[^\p{L}\p{N}]/gu, '').length > 1)
    .join('\n')
}
