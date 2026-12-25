import { computed, ref } from 'vue'
import { useAuth } from './useAuth'
import { articles, type CardTemplate } from '../data/store'

type Preference = { favorite?: boolean; uses?: number; last?: number }
const { me } = useAuth()
const key = computed(() => `loop:image-templates:${me.value?.id || 'local'}`)
const revision = ref(0)
const preferences = computed<Record<string, Preference>>(() => {
  void revision.value
  try {
    return JSON.parse(localStorage.getItem(key.value) || '{}') || {}
  } catch {
    return {}
  }
})

const renderedUses = computed(() => {
  const drafts = new Map<string, Set<string>>()
  for (const article of articles) {
    const card = article.card
    const template = card?.data?.template
    if (!template || !card?.urls.length) continue
    if (!drafts.has(template)) drafts.set(template, new Set())
    drafts.get(template)?.add(card.slug)
  }
  return drafts
})
const usesOf = (key: string) => Math.max(preferences.value[key]?.uses || 0, renderedUses.value.get(key)?.size || 0)

function update(template: string, patch: Preference) {
  const next = { ...preferences.value, [template]: { ...preferences.value[template], ...patch } }
  try {
    localStorage.setItem(key.value, JSON.stringify(next))
    revision.value++
  } catch {
    
  }
}

export const isFavoriteTemplate = (key: string) => !!preferences.value[key]?.favorite
export const isFrequentTemplate = (key: string) => usesOf(key) > 0

export function toggleFavoriteTemplate(key: string) {
  update(key, { favorite: !isFavoriteTemplate(key) })
}

export function recordTemplateUse(key: string) {
  update(key, { uses: (preferences.value[key]?.uses || 0) + 1, last: Date.now() })
}

export function rankTemplates(rows: CardTemplate[], frequent = false) {
  const sorted = [...rows].sort((a, b) => {
    const x = preferences.value[a.key] || {}
    const y = preferences.value[b.key] || {}
    if (!frequent && !!x.favorite !== !!y.favorite) return Number(!!y.favorite) - Number(!!x.favorite)
    return usesOf(b.key) - usesOf(a.key) || (y.last || 0) - (x.last || 0) || (a.order ?? 99) - (b.order ?? 99)
  })
  return sorted
}
