#!/usr/bin/env node



export function toCount(s) {
  const t = String(s ?? '').trim()
  if (/^\d+$/.test(t)) return Number(t)
  const m = t.match(/([\d.]+)\s*([万千wW]?)/)
  if (!m) return 0
  const n = parseFloat(m[1])
  if (!Number.isFinite(n)) return 0
  const u = m[2]
  return Math.round(n * (u === '万' || u.toLowerCase() === 'w' ? 10000 : u === '千' ? 1000 : 1))
}


export function heatScore(item = {}) {
  return toCount(item.likes) + toCount(item.collects) * 2 + toCount(item.comments) * 3
}


export function hasHeatData(item = {}) {
  return [item.likes, item.collects, item.comments].some((v) => toCount(v) > 0)
}
