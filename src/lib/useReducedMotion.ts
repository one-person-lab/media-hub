import { onBeforeUnmount, onMounted, ref } from 'vue'


export function useReducedMotion() {
  const reduce = ref(typeof window === 'undefined' ? false : window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  let mql: MediaQueryList | null = null
  const on = (e: MediaQueryListEvent) => (reduce.value = e.matches)
  onMounted(() => {
    mql = window.matchMedia('(prefers-reduced-motion: reduce)')
    reduce.value = mql.matches
    mql.addEventListener('change', on)
  })
  onBeforeUnmount(() => mql?.removeEventListener('change', on))
  return reduce
}
