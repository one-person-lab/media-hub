<script setup lang="ts">
import { Search as IconSearch, X as IconX } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
defineProps<{ modelValue: string; placeholder: string; label: string }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>()
</script>

<template>
  <div class="relative w-full min-w-[220px] max-w-[420px]">
    <IconSearch :size="14" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-field-placeholder" />
    <input
      :value="modelValue"
      class="input input-search h-9 w-full !py-0 !pl-9 !pr-9"
      :placeholder="placeholder"
      :aria-label="label"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    />
    <button
      v-if="modelValue"
      class="absolute right-2 top-1/2 flex h-[22px] w-[22px] -translate-y-1/2 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-neutral-200 hover:text-ink"
      :aria-label="t('common.clearSearch')"
      :title="t('common.clearSearch')"
      @click="emit('update:modelValue', '')"
    >
      <IconX :size="13" />
    </button>
  </div>
</template>
