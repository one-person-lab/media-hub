
export interface DiffSeg { t: 'same' | 'del' | 'ins'; s: string }


function tokenize(s: string): string[] {
  return s.match(/[A-Za-z0-9À-ÿ_]+(?:['’\-][A-Za-z0-9À-ÿ_]+)*|[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\s\uD800-\uDBFF\uDC00-\uDFFF]|\s+/g) || []
}


function middle(a: string[], b: string[]): DiffSeg[] {
  if (!a.length || !b.length) {
    const out: DiffSeg[] = []
    if (a.length) out.push({ t: 'del', s: a.join('') })
    if (b.length) out.push({ t: 'ins', s: b.join('') })
    return out
  }
  if (a.length * b.length > 4_000_000) {
    return [{ t: 'del', s: a.join('') }, { t: 'ins', s: b.join('') }]
  }
  const n = a.length
  const m = b.length
  const dp = new Uint32Array((n + 1) * (m + 1))
  const at = (i: number, j: number) => i * (m + 1) + j
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[at(i, j)] = a[i] === b[j] ? dp[at(i + 1, j + 1)] + 1 : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)])
    }
  }
  const out: DiffSeg[] = []
  const push = (t: DiffSeg['t'], s: string) => {
    const last = out[out.length - 1]
    if (last && last.t === t) last.s += s
    else out.push({ t, s })
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { push('same', a[i]); i++; j++ }
    else if (dp[at(i + 1, j)] >= dp[at(i, j + 1)]) { push('del', a[i]); i++ }
    else { push('ins', b[j]); j++ }
  }
  while (i < n) push('del', a[i++])
  while (j < m) push('ins', b[j++])
  return out
}

export function diffWords(before: string, after: string): DiffSeg[] {
  const a = tokenize(before)
  const b = tokenize(after)
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  let s = 0
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  const out: DiffSeg[] = []
  const push = (t: DiffSeg['t'], v: string) => {
    const last = out[out.length - 1]
    if (last && last.t === t) last.s += v
    else out.push({ t, s: v })
  }
  if (p) push('same', a.slice(0, p).join(''))
  for (const seg of middle(a.slice(p, a.length - s), b.slice(p, b.length - s))) push(seg.t, seg.s)
  if (s) push('same', a.slice(a.length - s).join(''))
  return out
}


export function diffRatio(before: string, after: string): number {
  const segs = diffWords(before, after)
  const len = (t: DiffSeg['t']) => segs.filter((x) => x.t === t).reduce((n, x) => n + x.s.length, 0)
  const changed = Math.max(len('del'), len('ins'))
  return Math.round((changed / Math.max(before.length, after.length, 1)) * 100)
}
