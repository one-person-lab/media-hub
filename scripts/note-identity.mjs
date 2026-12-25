

const PLATFORM_ALIAS = {
  '小红书': 'xiaohongshu',
  xiaohongshu: 'xiaohongshu',
  '抖音': 'douyin',
  douyin: 'douyin',
}


export function noteKey(card) {
  const raw = String(card?.platform || '').trim()
  const platform = PLATFORM_ALIAS[raw.toLowerCase()] || raw.toLowerCase()
  const url = String(card?.url || '').trim()
  if (!platform || !url) return ''
  let u
  try {
    u = new URL(url)
  } catch {
    return ''
  }
  const xhs = u.pathname.match(/\/(?:explore|discovery\/item)\/([0-9a-f]{24})/i)
  if (xhs) return `${platform}:note:${xhs[1]}`
  const dy = u.pathname.match(/\/video\/(\d+)/) || u.search.match(/[?&]modal_id=(\d+)/)
  if (dy) return `${platform}:note:${dy[1]}`
  return `${platform}:url:${u.host}${u.pathname.replace(/\/+$/, '')}`
}

export function propagateUsedTopics(cards) {
  const used = new Map()
  for (const card of cards) {
    if (!card.convertedTopic) continue
    const key = noteKey(card)
    if (key && !used.has(key)) used.set(key, card.convertedTopic)
  }
  for (const card of cards) {
    if (!card.convertedTopic) {
      const topic = used.get(noteKey(card))
      if (!topic) continue
      card.convertedTopic = topic
    }
    
    if (!card.converted) card.converted = card.convertedTopic
  }
}
