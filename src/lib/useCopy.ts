import { ref } from 'vue'
import { copyToClipboard } from '../utils/clipboard'


export function useCopy(ms = 1500) {
  const copied = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  async function copy(text: string): Promise<boolean> {
    try {
      await copyToClipboard(text)
    } catch {
      return false
    }
    copied.value = true
    clearTimeout(timer)
    timer = setTimeout(() => (copied.value = false), ms)
    return true
  }
  return { copied, copy }
}
