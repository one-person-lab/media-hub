<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { NavChild } from '../lib/nav'

const props = defineProps<{ items: NavChild[]; current: string }>()
const { t: tt } = useI18n()
defineEmits<{ (e: 'select', id: string): void }>()


const bar = ref<HTMLElement | null>(null)
let ro: ResizeObserver | null = null
onMounted(() => {
  const el = bar.value
  if (!el) return
  const write = () => document.documentElement.style.setProperty('--station-tabs-h', `${el.offsetHeight}px`)
  write()
  ro = new ResizeObserver(write)
  ro.observe(el)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  document.documentElement.style.removeProperty('--station-tabs-h')
})
</script>

<template>
  
  <div ref="bar" class="workbench-header sticky top-0 z-40 -mx-8 bg-canvas px-8 pb-3 pt-4">
    <div class="flex flex-wrap items-center gap-x-8 gap-y-3 pr-56">
      <button
        v-for="t in items"
        :key="t.id"
        class="utab"
        :class="t.id === props.current ? 'is-active' : ''"
        @click="$emit('select', t.id)"
      >
        <span>{{ tt(t.label) }}</span>
        <span class="utab-mark" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
