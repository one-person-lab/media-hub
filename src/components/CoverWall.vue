<script setup lang="ts" generic="T">

import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{
  items: T[]
  
  itemKey: (item: T) => string
  
  weight?: (item: T) => number
}>(), { weight: () => 1 })

function colsForWidth(w: number) {
  return w >= 1536 ? 5 : w >= 1280 ? 4 : w >= 768 ? 3 : 2
}
const cols = ref(typeof window === 'undefined' ? 2 : colsForWidth(window.innerWidth))
function sync() {
  cols.value = colsForWidth(window.innerWidth)
}

const buckets = computed(() => {
  const out: T[][] = Array.from({ length: cols.value }, () => [])
  const heights: number[] = new Array(cols.value).fill(0)
  for (const item of props.items) {
    const i = heights.indexOf(Math.min(...heights))
    out[i].push(item)
    heights[i] += props.weight?.(item) ?? 1
  }
  return out
})

onMounted(() => {
  sync()
  window.addEventListener('resize', sync)
})
onBeforeUnmount(() => window.removeEventListener('resize', sync))
</script>

<template>
  <div class="flex items-start gap-3">
    <div v-for="(bucket, i) in buckets" :key="i" class="flex min-w-0 flex-1 flex-col">
      <template v-for="item in bucket" :key="itemKey(item)">
        <slot :item="item" />
      </template>
    </div>
  </div>
</template>
