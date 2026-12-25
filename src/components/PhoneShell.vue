<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  width?: number
  statusTone?: 'auto' | 'light'
}>(), {
  width: 280,
  statusTone: 'auto',
})

const BW = 71.5, BH = 149.6, RAIL = 2.0
const R_BODY = 12.2, R_SCREEN = 10.2
const ISLAND = { w: 18.6, h: 5.0 }
const k = computed(() => props.width / BW)
const p = (mm: number) => +(mm * k.value).toFixed(2)

const bodyStyle = computed(() => ({
  width: `${p(BW)}px`,
  height: `${p(BH)}px`,
  padding: `${p(RAIL)}px`,
  borderRadius: `${p(R_BODY)}px`,
  // 深空钛金属极窄边框
  background: 'linear-gradient(145deg, #4b4e57 0%, #2a2c32 24%, #5c606b 48%, #23252a 76%, #454851 100%)',
  boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.22), 0 24px 48px -16px rgba(0,0,0,0.55)',
}))

const screenStyle = computed(() => ({
  width: `${p(BW - RAIL * 2)}px`,
  height: `${p(BH - RAIL * 2)}px`,
  borderRadius: `${p(R_SCREEN)}px`,
}))

const islandStyle = computed(() => ({
  width: `${p(ISLAND.w)}px`,
  height: `${p(ISLAND.h)}px`,
}))

const statusBarStyle = computed(() => ({
  height: `${p(9.2)}px`,
  paddingLeft: `${p(4.6)}px`,
  paddingRight: `${p(4.2)}px`,
  paddingTop: `${p(1.4)}px`,
}))

const buttons = computed(() => [
  { side: 'left', top: 30, h: 6.5 },
  { side: 'left', top: 42, h: 12 },
  { side: 'left', top: 57, h: 12 },
  { side: 'right', top: 46, h: 19 },
].map((b) => ({
  side: b.side,
  style: {
    [b.side === 'left' ? 'left' : 'right']: `${-p(0.95)}px`,
    top: `${p(b.top)}px`,
    height: `${p(b.h)}px`,
    width: `${p(1.2)}px`,
    borderRadius: `${p(0.6)}px`,
  },
})))

const surfaceClass = computed(() => (
  props.statusTone === 'light'
    ? 'bg-[#000] text-[#f5f5f7]'
    : 'bg-surface text-ink'
))
</script>

<template>
  <div class="relative shrink-0 select-none" :style="{ width: `${p(BW)}px` }">
    <span
      v-for="(b, i) in buttons"
      :key="i"
      class="absolute"
      :class="b.side === 'left' ? 'rounded-l-[2px]' : 'rounded-r-[2px]'"
      :style="{ ...b.style, background: 'linear-gradient(180deg, #6b6f7a, #3e4149 50%, #686c77)' }"
    />
    <div class="relative" :style="bodyStyle">
      <div class="relative flex flex-col overflow-hidden" :class="surfaceClass" :style="screenStyle">
        <!-- iOS 状态栏 + 灵动岛 -->
        <div
          class="relative z-10 flex shrink-0 items-center justify-between"
          :class="surfaceClass"
          :style="statusBarStyle"
          aria-hidden="true"
        >
          <span class="w-[46px] text-center text-[11px] font-semibold leading-none tracking-[-0.02em] tabular-nums">
            9:41
          </span>

          <span
            class="relative flex shrink-0 items-center justify-end rounded-full bg-[#050507] pr-[5px] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
            :style="islandStyle"
          >
            <span class="h-[6px] w-[6px] rounded-full bg-[#151822] shadow-[inset_0_0_0_1px_rgba(92,116,184,0.35)]" />
          </span>

          <span class="flex w-[46px] items-center justify-center gap-[3.5px]">
            <!-- 蜂窝信号 -->
            <svg width="13" height="9" viewBox="0 0 14 10" fill="currentColor" class="shrink-0">
              <rect x="0.5" y="6.5" width="2.2" height="3" rx="0.7" />
              <rect x="4" y="4.5" width="2.2" height="5" rx="0.7" />
              <rect x="7.5" y="2.5" width="2.2" height="7" rx="0.7" />
              <rect x="11" y="0.5" width="2.2" height="9" rx="0.7" />
            </svg>
            <!-- Wi-Fi -->
            <svg width="11" height="9" viewBox="0 0 13 10" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" class="shrink-0">
              <path d="M1.2 3.2a7.8 7.8 0 0 1 10.6 0" />
              <path d="M3.2 5.6a5 5 0 0 1 6.6 0" />
              <circle cx="6.5" cy="8.2" r="0.9" fill="currentColor" stroke="none" />
            </svg>
            <!-- 电量 -->
            <svg width="18" height="9" viewBox="0 0 21 10" fill="none" class="shrink-0">
              <rect x="0.75" y="0.75" width="16.5" height="8.5" rx="2.4" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.1" />
              <rect x="2.2" y="2.2" width="12.6" height="5.6" rx="1.2" fill="currentColor" />
              <path d="M18.6 3.4v3.2a1.4 1.4 0 0 0 0-3.2Z" fill="currentColor" fill-opacity="0.5" />
            </svg>
          </span>
        </div>

        <!-- 屏幕主内容区 -->
        <div class="flex min-h-0 flex-1 flex-col">
          <slot />
        </div>

        <!-- iOS 底部 Home 指示条安全区 -->
        <div class="flex h-[16px] shrink-0 items-center justify-center" :class="surfaceClass" aria-hidden="true">
          <span
            class="h-[3.5px] w-[35%] rounded-full"
            :class="statusTone === 'light' ? 'bg-white/40' : 'bg-ink/30'"
          />
        </div>
      </div>
    </div>
  </div>
</template>
