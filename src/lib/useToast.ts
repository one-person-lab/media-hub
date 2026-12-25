import { ref } from 'vue'


export type ToastKind = 'ok' | 'fail' | 'info'

const toastMsg = ref('')
const toastKind = ref<ToastKind>('info')
let timer: ReturnType<typeof setTimeout> | undefined


export function useToast() {
  const toast = (m: string, kind: ToastKind = 'info') => {
    toastMsg.value = m
    toastKind.value = kind
    clearTimeout(timer)
    timer = setTimeout(() => (toastMsg.value = ''), 2600)
  }
  return { toast, toastMsg, toastKind }
}
