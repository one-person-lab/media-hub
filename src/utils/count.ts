
export function countText(v?: string | number): string {
  const s = String(v ?? '')
  if (!/^\d{5,}$/.test(s)) return s
  const n = Number(s)
  return n >= 1e8 ? `${Math.round((n / 1e8) * 10) / 10}亿` : `${Math.round((n / 1e4) * 10) / 10}万`
}
