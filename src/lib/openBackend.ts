import { accountById, accounts, isRemote } from '../data/store'

type AccountRef = string | { id?: string; key?: string; backend?: string } | null | undefined

function resolveTarget(ref: AccountRef, fallbackUrl = '') {
  if (!ref) return { key: '', url: fallbackUrl }
  if (typeof ref === 'string') {
    const hit = accountById(ref) || accounts.find((a) => a.key === ref || a.platform === ref)
    return { key: hit?.key || '', url: fallbackUrl || hit?.backend || '' }
  }
  const hit = (ref.id ? accountById(ref.id) : null) || (ref.key ? accounts.find((a) => a.key === ref.key) : null)
  return {
    key: ref.key || hit?.key || '',
    url: fallbackUrl || ref.backend || hit?.backend || '',
  }
}

// 桌面客户端下优先用账号专属隔离浏览器打开后台，避免用系统默认浏览器串号
export async function openAccountBackend(ref: AccountRef, fallbackUrl = ''): Promise<boolean> {
  const { key, url } = resolveTarget(ref, fallbackUrl)
  if (!isRemote.value && key) {
    try {
      const res = await fetch('/__run-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: 'open-backend', arg: key }),
      }).then((x) => x.json())
      if (res?.ok) return true
    } catch {
      // 兜底退回外链打开
    }
  }
  if (url) {
    window.open(url, '_blank', 'noopener')
    return true
  }
  return false
}
