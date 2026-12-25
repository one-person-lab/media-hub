<script setup lang="ts">

withDefaults(defineProps<{
  
  label: string
  
  at?: 'left' | 'right'
  
  tone?: 'ink' | 'warn'
  
  pill?: boolean
}>(), { at: 'left', tone: 'ink', pill: false })
</script>

<template>
  <span
    class="absolute top-3 inline-flex h-6 items-center justify-center rounded-full bg-[rgba(17,14,23,0.55)] backdrop-blur-[3px]"
    :class="[
      pill ? 'whitespace-nowrap px-2 text-xs font-medium leading-none' : 'w-6',
      at === 'left' ? 'left-3' : 'right-3',
      tone === 'warn'
        ? 'border border-[rgba(252,211,77,0.32)] text-amber-300'
        : 'border border-[rgba(245,251,255,0.2)] text-[#F5FBFF]',
    ]"
    :title="label"
  >
    <slot />
  </span>
</template>
