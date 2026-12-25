import { computed, ref } from 'vue'
import { accountGroups, DEFAULT_GROUP_ID } from '../data/store'
import { useAuth } from './useAuth'

export interface CreationSelection {
  groupId: string
  platform: string
  form: string
  brandName: string
}

export interface CreationRecord {
  group: { id: string; name: string } | null
  profile: Record<string, string>
  platform: string
  form: string
  brand: { name: string } | null
  references: Array<{ id: string; title: string; excerpt: string; scope: string; kind: string }>
}

export function useCreationGroup() {
  const { me } = useAuth()
  const selected = ref('')
  const key = computed(() => me.value?.id ? 'loop.creation.group.' + me.value.id : 'loop.creation.group.local')
  return computed({
    get: () => {
      const remembered = selected.value || localStorage.getItem(key.value)
      return accountGroups.some((group) => group.id === remembered)
        ? remembered! : (accountGroups[0]?.id || DEFAULT_GROUP_ID)
    },
    set: (group: string) => {
      selected.value = group
      localStorage.setItem(key.value, group)
    },
  })
}
