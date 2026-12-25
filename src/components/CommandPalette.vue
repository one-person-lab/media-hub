<script setup lang="ts">

import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { navItems } from '../lib/nav'
import { Search as IconSearch } from 'lucide-vue-next'

const { t } = useI18n()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'go', id: string): void
}>()

interface Item {
  id: string
  label: string
  
  group: string
}

const items = computed<Item[]>(() =>
  navItems.flatMap((n) =>
    n.children?.length
      ? n.children.map((c) => ({ id: c.id, label: t(c.label), group: t(n.label) }))
      : [{ id: n.id, label: t(n.label), group: '' }],
  ),
)

const q = ref('')
const active = ref(0)
const list = computed(() => {
  const kw = q.value.trim().toLowerCase()
  if (!kw) return items.value
  return items.value.filter(
    (i) => i.label.toLowerCase().includes(kw) || i.group.toLowerCase().includes(kw),
  )
})
watch(q, () => (active.value = 0))
watch(list, (l) => {
  if (active.value >= l.length) active.value = Math.max(0, l.length - 1)
})

const input = ref<HTMLInputElement | null>(null)
nextTick(() => input.value?.focus())

function pick(i: number) {
  const it = list.value[i]
  if (it) emit('go', it.id)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    active.value = (active.value + 1) % Math.max(1, list.value.length)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    active.value = (active.value - 1 + list.value.length) % Math.max(1, list.value.length)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    pick(active.value)
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-[2300] flex items-start justify-center bg-black/40 px-4 pt-[14vh]" @click.self="emit('close')">
      <div class="w-full max-w-[520px] overflow-hidden rounded-2xl border border-line bg-surface shadow-neo-lg" role="dialog" :aria-label="t('commandPalette.dialog')">
        <div class="flex items-center gap-2.5 border-b border-line px-4">
          <IconSearch :size="15" class="shrink-0 text-ink-3" />
          <input
            ref="input"
            v-model="q"
            class="h-12 w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-3"
            :placeholder="t('commandPalette.placeholder')"
            :aria-label="t('commandPalette.inputLabel')"
            @keydown="onKey"
          />
        </div>
        <ul class="max-h-[46vh] overflow-y-auto p-1.5">
          <li v-for="(it, i) in list" :key="it.id">
            <button
              type="button"
              class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors"
              :class="i === active ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2/60'"
              @mouseenter="active = i"
              @click="pick(i)"
            >
              <span class="min-w-0 flex-1 truncate">{{ it.label }}</span>
              <span v-if="it.group" class="shrink-0 text-xs text-ink-3">{{ it.group }}</span>
            </button>
          </li>
          <li v-if="!list.length" class="px-3 py-6 text-center text-sm text-ink-3">{{ t('commandPalette.empty') }}</li>
        </ul>
        <div class="border-t border-line px-4 py-2 text-xs text-ink-3">{{ t('commandPalette.hint') }}</div>
      </div>
    </div>
  </Teleport>
</template>
