const BASE_KEYS = ['xiaohongshu', 'douyin', 'kuaishou', 'sph', 'mp']


export const PLATFORM_BASE = {
  小红书: 'xiaohongshu',
  抖音: 'douyin',
  快手: 'kuaishou',
  视频号: 'sph',
  公众号: 'mp',
}

export function collectBaseKey(account) {
  return PLATFORM_BASE[account?.platform] || account?.key || ''
}

const byBaseOrder = (accounts) => {
  const rank = (a) => {
    const i = BASE_KEYS.indexOf(collectBaseKey(a))
    return i < 0 ? BASE_KEYS.length : i
  }
  return [...accounts].sort((a, b) => rank(a) - rank(b) || (a.__i ?? 0) - (b.__i ?? 0))
}


export function resolveCollectTargets(accounts, only = '') {
  const normalized = accounts.map((a, i) => ({ ...a, id: a.id || a.platform, __i: i }))
  if (!only) return byBaseOrder(normalized).map(({ __i, ...a }) => a)
  const wanted = new Set(only.split(',').map((key) => key.trim()).filter(Boolean))
  if (!wanted.size) throw new Error('未找到该账号，请重新选择')
  const targets = normalized.filter((a) => wanted.has(a.key) || wanted.has(a.id))
  if (targets.length !== wanted.size) throw new Error('未找到该账号，请重新选择')
  return byBaseOrder(targets).map(({ __i, ...a }) => a)
}
