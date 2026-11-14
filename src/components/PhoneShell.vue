<script setup lang="ts">
/** iPhone 18 Pro 机身：按实机尺寸等比换算（机身 150 × 71.9 × 8.75 mm、6.3" 屏 2622 × 1206、灵动岛比上代窄约三成）。
 *  只画机身与岛，屏里放什么由调用方给。 */
import { computed } from 'vue'

const props = withDefaults(defineProps<{ width?: number }>(), { width: 280 })

const BW = 71.9, BH = 150, RAIL = 2.5
const R_BODY = 12.4, R_SCREEN = 9.6
const ISLAND = { w: 14.2, h: 3.6, top: 3.4 }
const k = computed(() => props.width / BW)
const p = (mm: number) => +(mm * k.value).toFixed(2)

const bodyStyle = computed(() => ({
  width: `${p(BW)}px`,
  height: `${p(BH)}px`,
  padding: `${p(RAIL)}px`,
  borderRadius: `${p(R_BODY)}px`,
  // 钛金属边框：斜向一条亮一段暗，才不像塑料
  background: 'linear-gradient(145deg, #b9bcc2 0%, #f1f2f4 12%, #8d9096 34%, #d0d3d8 55%, #7e8188 78%, #e5e7ea 100%)',
  boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.4), 0 24px 48px -14px rgba(0,0,0,0.45)',
}))

const screenStyle = computed(() => ({
  width: `${p(BW - RAIL * 2)}px`,
  height: `${p(BH - RAIL * 2)}px`,
  borderRadius: `${p(R_SCREEN)}px`,
}))

const islandStyle = computed(() => ({
  width: `${p(ISLAND.w)}px`,
  height: `${p(ISLAND.h)}px`,
  top: `${p(ISLAND.top)}px`,
}))

/** 按键位置也是实机比例：左侧键帽在上半段（操作键 + 两颗音量），右侧电源键 */
const buttons = computed(() => [
  { side: 'left', top: 58, h: 11 },
  { side: 'left', top: 75, h: 20 },
  { side: 'left', top: 100, h: 20 },
  { side: 'right', top: 78, h: 32 },
].map((b) => ({
  side: b.side,
  style: {
    [b.side === 'left' ? 'left' : 'right']: `${-p(1.5)}px`,
    top: `${p(b.top)}px`,
    height: `${p(b.h)}px`,
    width: `${p(2.6)}px`,
    borderRadius: `${p(1.1)}px`,
  },
})))
</script>

<template>
  <div class="relative shrink-0" :style="{ width: `${p(BW)}px` }">
    <span
      v-for="(b, i) in buttons"
      :key="i"
      class="absolute"
      :class="b.side === 'left' ? 'rounded-l-[2px]' : 'rounded-r-[2px]'"
      :style="{ ...b.style, background: 'linear-gradient(90deg, #9ea1a7, #d4d7db)' }"
    />
    <div class="relative" :style="bodyStyle">
      <div class="relative overflow-hidden bg-[#000]" :style="screenStyle">
        <div class="flex h-full min-h-0 flex-col">
          <slot />
        </div>
        <span class="absolute left-1/2 -translate-x-1/2 rounded-full bg-[#0b0b0e] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]" :style="islandStyle" />
      </div>
    </div>
  </div>
</template>
