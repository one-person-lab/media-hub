<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref } from 'vue'
import type { ComputedRef } from 'vue'


defineProps<{ title: string; count?: number | string }>()

const sticky = inject<ComputedRef<boolean>>('headerSticky', computed(() => true))


const bar = ref<HTMLElement | null>(null)
let ro: ResizeObserver | null = null
onMounted(() => {
  const el = bar.value
  if (!el) return
  const write = () => document.documentElement.style.setProperty('--page-header-h', `${el.offsetHeight}px`)
  write()
  ro = new ResizeObserver(write)
  ro.observe(el)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  document.documentElement.style.removeProperty('--page-header-h')
})
</script>

<template>
  <header
    ref="bar"
    class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3"
    :class="sticky ? 'workbench-header sticky top-0 z-30 -mx-8 bg-canvas px-8 pb-4 pt-4' : 'mb-6'"
  >
    <div class="app-no-drag min-w-0">
      <h1 class="flex items-baseline gap-2 text-h1 text-ink">
        {{ title }}
        <span v-if="count !== undefined" class="text-sm font-normal text-ink-3 tabular-nums">{{ count }}</span>
      </h1>
      <div v-if="$slots.meta" class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-aux text-ink-3">
        <slot name="meta" />
      </div>
    </div>
    <div v-if="$slots.actions" class="flex max-w-full shrink-0 flex-wrap items-center gap-2" :class="sticky && 'pr-56'">
      <slot name="actions" />
    </div>
  </header>
</template>
