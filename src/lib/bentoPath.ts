export type Pt = [number, number]


export function smooth(P: Pt[]): string {
  const n = P.length
  if (n < 2) return ''
  const g = (i: number) => P[Math.max(0, Math.min(n - 1, i))]
  const clamp = (v: number, a: number, b: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), v))
  let d = `M${P[0][0]},${P[0][1]}`
  for (let i = 0; i < n - 1; i++) {
    const p0 = g(i - 1)
    const p1 = g(i)
    const p2 = g(i + 1)
    const p3 = g(i + 2)
    const k = 0.18
    // 夹紧控制点 Y 到相邻两数据点之间，避免三次样条过冲跌穿 0 轴或出现虚假波峰
    const cp1x = p1[0] + (p2[0] - p0[0]) * k
    const cp1y = clamp(p1[1] + (p2[1] - p0[1]) * k, p1[1], p2[1])
    const cp2x = p2[0] - (p3[0] - p1[0]) * k
    const cp2y = clamp(p2[1] - (p3[1] - p1[1]) * k, p1[1], p2[1])
    d += `C${cp1x.toFixed(2)},${cp1y.toFixed(2)} ${cp2x.toFixed(2)},${cp2y.toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`
  }
  return d
}

export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)


export function niceStep(lo: number, hi: number, target = 4): number {
  const raw = (hi - lo) / target
  if (raw <= 0) return 1
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
}


export function compactNumber(v: number, step: number): string {
  if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(step < 1000 ? 1 : 0)}K`
  return String(Math.round(v * 10) / 10)
}
