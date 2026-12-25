import { onBeforeUnmount, ref } from 'vue'
import { isRemote, accountById, holdSelfWrite, resync } from '../data/store'
import { openAccountBackend } from './openBackend'

export function usePublishCheckOnReturn() {
  const checking = ref('')
  const pending = new Set<string>()
  const controller = new AbortController()
  let retry: number | undefined

  async function checkOnReturn(tryAgain = true) {
    if (isRemote.value || checking.value || !pending.size || document.visibilityState !== 'visible') return
    window.clearTimeout(retry)
    const keys = [...pending]
    checking.value = keys[0]!
    try {
      const started = await fetch('/__run-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: 'publish-check', arg: keys.join(',') }),
        signal: controller.signal,
      }).then((response) => response.json())
      if (!started.ok) {
        if (started.busy && tryAgain) retry = window.setTimeout(() => void checkOnReturn(false), 5000)
        return
      }
      for (const key of keys) pending.delete(key)
      const deadline = Date.now() + 12 * 60_000
      while (!controller.signal.aborted && Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 1500))
        if (controller.signal.aborted) return
        const { job } = await fetch(`/__run-script?startedAt=${started.startedAt}`, {
          signal: controller.signal,
        }).then((response) => response.json())
        if (job && !job.running) {
          holdSelfWrite()
          await resync()
          return
        }
      }
    } catch {
      // 发布日历的发布核对保留失败详情和手动重试入口。
    } finally {
      checking.value = ''
    }
  }

  async function openForPublishing(account: string, backend: string) {
    const key = accountById(account)?.key
    if (!isRemote.value && key) pending.add(key)
    if (!await openAccountBackend(account, backend) && key) pending.delete(key)
  }

  const onReturn = () => void checkOnReturn()
  window.addEventListener('focus', onReturn)
  window.addEventListener('loop:tab-return', onReturn)
  document.addEventListener('visibilitychange', onReturn)
  onBeforeUnmount(() => {
    controller.abort()
    window.clearTimeout(retry)
    window.removeEventListener('focus', onReturn)
    window.removeEventListener('loop:tab-return', onReturn)
    document.removeEventListener('visibilitychange', onReturn)
  })

  return { openForPublishing, checking }
}
