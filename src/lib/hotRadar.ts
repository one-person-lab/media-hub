
import type { ViralItem } from '../data/store'

export interface HotRow {
  item: ViralItem
  
  factor: number
  
  baseline: number
}


export const DARK_HORSE = 2

function median(nums: number[]): number {
  if (!nums.length) return 0
  const a = [...nums].sort((x, y) => x - y)
  const m = a.length >> 1
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

export function radarRows(items: ViralItem[]): HotRow[] {
  const baseline = median(items.map((v) => v.heat || 0))
  return items.map((item) => ({
    item,
    baseline,
    factor: baseline > 0 ? (item.heat || 0) / baseline : 0,
  }))
}


export function heatText(n: number): string {
  if (!n) return '—'
  return n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万` : String(n)
}

export function factorText(f: number): string {
  if (!f) return '—'
  return `${f >= 10 ? f.toFixed(0) : f.toFixed(1)} 倍`
}


export function publishedWithin(v: ViralItem, n: number): boolean {
  const t = Date.parse(v.publishedAt || '')
  return Number.isFinite(t) && Date.now() - t <= n * 864e5
}
