import type { Directive } from 'vue'



const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusables(el: HTMLElement) {
  
  return Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.getClientRects().length > 0)
}

function trap(e: KeyboardEvent) {
  if (e.key !== 'Tab') return
  const el = e.currentTarget as HTMLElement
  const active = document.activeElement as HTMLElement | null
  if (active && active.closest('.modal') !== el) return
  const items = focusables(el)
  if (!items.length) {
    e.preventDefault()
    el.focus()
    return
  }
  const first = items[0]
  const last = items[items.length - 1]
  if (e.shiftKey && (active === first || active === el)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && (active === last || active === el)) {
    e.preventDefault()
    first.focus()
  }
}

type DialogEl = HTMLElement & { __returnFocus?: HTMLElement | null }

export const vDialog: Directive<DialogEl, string | undefined> = {
  mounted(el, binding) {
    el.setAttribute('role', 'dialog')
    el.setAttribute('aria-modal', 'true')
    el.setAttribute('tabindex', '-1')
    if (binding.value) el.setAttribute('aria-label', binding.value)
    el.__returnFocus = document.activeElement as HTMLElement | null
    el.addEventListener('keydown', trap)
    
    requestAnimationFrame(() => el.focus())
  },
  updated(el, binding) {
    if (binding.value && binding.value !== binding.oldValue) el.setAttribute('aria-label', binding.value)
  },
  unmounted(el) {
    el.removeEventListener('keydown', trap)
    
    
    if (el.__returnFocus?.isConnected) el.__returnFocus.focus({ focusVisible: false })
  },
}
