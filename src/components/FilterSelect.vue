<script setup lang="ts">

import { computed, ref } from 'vue'
import { Check as IconCheck, ChevronDown as IconChevronDown } from 'lucide-vue-next'
import PlatformLogo from './PlatformLogo.vue'

export type FilterOption = { value: string; label: string; logo?: string; disabled?: boolean }

const props = defineProps<{
  
  placeholder: string
  modelValue: string
  options: FilterOption[]
  label?: string
  stretch?: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>()

const open = ref(false)
const trigger = ref<HTMLButtonElement | null>(null)
const opensUp = ref(false)
const alignRight = ref(false)
const menuHeight = ref<number>()
const currentOpt = computed(() => props.options.find((o) => o.value === props.modelValue && o.value !== '') ?? null)
const isSet = computed(() => !!props.modelValue)

function toggle() {
  if (props.disabled) return
  if (!open.value && trigger.value) {
    const { top, bottom, left, width } = trigger.value.getBoundingClientRect()
    const above = top - 12
    const below = window.innerHeight - bottom - 12
    opensUp.value = below < Math.min(240, props.options.length * 36 + 12) && above > below
    menuHeight.value = Math.min(240, Math.max(opensUp.value ? above : below, 0))
    const menuWidth = Math.max(width, 160)
    alignRight.value = left + menuWidth > window.innerWidth - 12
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
</script>

<template>
  <div class="relative min-w-0" @keydown.esc="open && close()">
    <button ref="trigger" type="button" class="seg max-w-full shrink-0"
      :class="[isSet && !stretch && 'is-selected', stretch && 'min-h-11 w-full !justify-between']"
      :aria-label="label ? `${label}：${currentOpt?.label || placeholder}` : undefined"
      :aria-disabled="disabled || undefined" :aria-expanded="open" @click="toggle">
      <span class="flex min-w-0 items-center gap-1.5">
        <PlatformLogo v-if="currentOpt?.logo" :platform="currentOpt.logo" :size="14" />
        <slot v-else name="icon" />
        <span class="truncate">{{ currentOpt?.label || placeholder }}</span>
      </span>
      <IconChevronDown :size="13" class="shrink-0 transition-transform" :class="open && 'rotate-180'" />
    </button>
    <template v-if="open">
      <div class="fixed inset-0 z-20" @click="open = false" />
      <div class="absolute z-30 flex w-full min-w-[10rem] flex-col gap-0.5 overflow-y-auto rounded-lg border border-line bg-surface p-1.5 shadow-neo-lg"
        :class="[alignRight ? 'right-0' : 'left-0', opensUp ? 'bottom-full mb-1' : 'top-full mt-1']" :style="{ maxHeight: `${menuHeight}px` }">
        <button
          v-for="o in options"
          :key="o.value"
          type="button"
          class="seg shrink-0 !justify-between !gap-3 !px-2.5 !py-1.5 text-sm"
          :class="o.value === modelValue && 'is-selected'" :disabled="o.disabled"
          :aria-pressed="o.value === modelValue"
          @click="pick(o.value)"
        >
          <span class="flex min-w-0 items-center gap-1.5">
            <PlatformLogo v-if="o.logo" :platform="o.logo" :size="14" />
            <span class="truncate">{{ o.label }}</span>
          </span>
          <IconCheck v-if="o.value === modelValue" :size="13" class="shrink-0" />
        </button>
      </div>
    </template>
  </div>
</template>
