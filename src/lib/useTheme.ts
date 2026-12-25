import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})

import { computed, ref, watch } from 'vue'

export type ThemeId = 'pro' | 'neo' | 'dark'

export interface ThemeMeta {
  id: ThemeId
  label: string
  hint: string
}


export const THEMES: ThemeMeta[] = [
  { id: 'dark', label: tt('theme.dark'), hint: tt('theme.darkHint') },
  { id: 'pro', label: tt('theme.pro'), hint: tt('theme.proHint') },
  { id: 'neo', label: tt('theme.neo'), hint: tt('theme.neoHint') },
]


const DEFAULT_THEME: ThemeId = 'dark'

const KEY = 'media-hub-theme'

const LIGHT_KEY = 'media-hub-theme-light'

const lastLight = () => ((localStorage.getItem(LIGHT_KEY) as ThemeId) || 'pro')

const current = ref<ThemeId>((localStorage.getItem(KEY) as ThemeId) || DEFAULT_THEME)


if (current.value !== 'dark' && !localStorage.getItem(LIGHT_KEY)) localStorage.setItem(LIGHT_KEY, current.value)


if (typeof document !== 'undefined') document.documentElement.dataset.theme = current.value

watch(current, (v) => {
  localStorage.setItem(KEY, v)
  if (v !== 'dark') localStorage.setItem(LIGHT_KEY, v)
  document.documentElement.dataset.theme = v
})

const isDark = computed(() => current.value === 'dark')


export function useTheme() {
  return {
    current,
    themes: THEMES,
    isDark,
    set: (t: ThemeId) => {
      current.value = t
    },
    toggleMode: () => {
      current.value = isDark.value ? lastLight() : 'dark'
    },
  }
}
