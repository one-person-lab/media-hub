import { onBeforeUnmount, ref } from 'vue'


export function useSize() {
  const size = ref({ w: 0, h: 0 })
  let ro: ResizeObserver | null = null
  let observed: HTMLElement | null = null

  const setEl = (el: unknown) => {
    if (!(el instanceof HTMLElement) || el === observed) return
    ro?.disconnect()
    observed = el
    ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width)
      const h = Math.round(entry.contentRect.height)
      if (w !== size.value.w || h !== size.value.h) size.value = { w, h }
    })
    ro.observe(el)
  }

  onBeforeUnmount(() => ro?.disconnect())
  return { setEl, size }
}
