<script setup lang="ts" generic="T">
/**
 * 封面墙：真瀑布流分列。
 *
 * 以前各站都用 `columns-*`（CSS 多列），那是把内容按列切段做高度平衡：碰上一张高卡就
 * 把它单独塞进某一列、前面几列整片留白，看着像一张卡被单独丢在边上。这里改成每张卡
 * 进当前最矮的列，一路连续往下填；等高时等价于按行铺满。
 *
 * 列数与全站封面墙的断点一致：2 / 3 / 4 / 5（md / xl / 2xl）。
 * 卡片纵向间距由 NoteCard 自带的 mb-3 撑，这里只给列间距。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{
  items: T[]
  /** 每张卡的稳定 key，分列后卡片身份不变 */
  itemKey: (item: T) => string
  /** 估高：返回相对高度。封面比例不齐的站按比例给，默认每张一样高 */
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
