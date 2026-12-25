<script setup lang="ts">

import { computed, ref } from 'vue'
import { Check as IconCheck, ChevronDown as IconChevronDown } from 'lucide-vue-next'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

const props = defineProps<{
  modelValue: string
  options: SelectOption[]
  
  placeholder?: string
  label?: string
  disabled?: boolean
}>()

const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>()

const open = ref(false)
const trigger = ref<HTMLButtonElement | null>(null)
const opensUp = ref(false)
const menuHeight = ref<number>()
const active = ref(-1)

const current = computed(() => props.options.find((o) => o.value === props.modelValue) ?? null)

function toggle() {
  if (props.disabled) return
  if (!open.value && trigger.value) {
    const { top, bottom } = trigger.value.getBoundingClientRect()
    const above = top - 12
    const below = window.innerHeight - bottom - 12
    opensUp.value = below < Math.min(240, props.options.length * 36 + 12) && above > below
    menuHeight.value = Math.min(240, Math.max(opensUp.value ? above : below, 0))
    active.value = Math.max(0, props.options.findIndex((o) => o.value === props.modelValue))
  }
  open.value = !open.value
}

function close() {
  open.value = false
  trigger.value?.focus()
}

function pick(v: string) {
  close()
  emit('update:modelValue', v)
}

function onKey(e: KeyboardEvent) {
  if (!open.value) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
      e.preventDefault()
      toggle()
    }
    return
  }
  const enabled = props.options.map((o, i) => ({ o, i })).filter((x) => !x.o.disabled)
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const at = enabled.findIndex((x) => x.i === active.value)
    const next = enabled[(at + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length]
    if (next) active.value = next.i
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const o = props.options[active.value]
    if (o && !o.disabled) pick(o.value)
  }
}
</script>

<template>
  <div class="relative min-w-0" @keydown="onKey">
    <button
      ref="trigger"
      type="button"
      class="input flex w-full items-center justify-between gap-2 text-left"
      :class="disabled && 'opacity-50'"
      :aria-label="label"
      :aria-disabled="disabled || undefined"
      :aria-expanded="open"
      @click="toggle"
    >
      <span class="min-w-0 flex-1 truncate" :class="!current && 'text-ink-3'">{{ current?.label || placeholder }}</span>
      <IconChevronDown :size="14" class="shrink-0 text-ink-3 transition-transform" :class="open && 'rotate-180'" />
    </button>
    <template v-if="open">
      <div class="fixed inset-0 z-20" @click="open = false" />
      <div
        class="absolute right-0 z-30 flex w-full min-w-[10rem] flex-col gap-0.5 overflow-y-auto rounded-lg border border-line bg-surface p-1.5 shadow-neo-lg"
        :class="opensUp ? 'bottom-full mb-1' : 'top-full mt-1'"
        :style="{ maxHeight: `${menuHeight}px` }"
        role="listbox"
      >
        <button
          v-for="(o, i) in options"
          :key="o.value"
          type="button"
          class="flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors"
          :class="[
            i === active ? 'bg-surface-2' : '',
            o.value === modelValue ? 'text-ink' : 'text-ink-2',
            o.disabled ? 'opacity-40' : 'hover:bg-surface-2',
          ]"
          role="option"
          :aria-selected="o.value === modelValue"
          :disabled="o.disabled"
          @click="pick(o.value)"
          @mouseenter="active = i"
        >
          <span class="min-w-0 flex-1 truncate">{{ o.label }}</span>
          <IconCheck v-if="o.value === modelValue" :size="13" class="shrink-0" />
        </button>
      </div>
    </template>
  </div>
</template>
