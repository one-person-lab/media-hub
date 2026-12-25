
export const INTENT_KEY = 'loop:openMembership'

export function parseMembershipSearch(search: string): { plan: 'founding' | null } | null {
  const raw = String(search || '')
  const q = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw)
  const open = q.get('open')
  if (open !== 'membership' && open !== 'credits') return null
  return { plan: q.get('plan') === 'founding' ? 'founding' : null }
}

export function stripMembershipSearch(search: string): string {
  const raw = String(search || '')
  const q = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw)
  q.delete('open')
  q.delete('plan')
  return q.toString()
}
