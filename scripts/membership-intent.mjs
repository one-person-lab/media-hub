

export const INTENT_KEY = 'loop:openMembership'


export function parseMembershipSearch(search) {
  const raw = String(search || '')
  const q = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw)
  const open = q.get('open')
  if (open !== 'membership' && open !== 'credits') return null
  return { plan: q.get('plan') === 'founding' ? 'founding' : null }
}


export function stripMembershipSearch(search) {
  const raw = String(search || '')
  const q = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw)
  q.delete('open')
  q.delete('plan')
  return q.toString()
}
