<script setup lang="ts">
/** 一个账号的发布状态标记：官方 logo + 右下角一颗状态点。
 *  已发布=绿点、已存草稿=蓝点（离发布不远）、没存草稿=灰点且 logo 压暗、还没写=更暗无点。
 *  卡面压在固定深渐变上（不跟主题翻转），所以 onDark 那套点与描边用固定色，免得暗色主题里 tone 翻深看不见。 */
import { computed } from 'vue'
import PlatformLogo from './PlatformLogo.vue'
import { accountLabel, type LaneState } from '../data/store'

const props = withDefaults(defineProps<{
  platform: string
  account: string
  state: LaneState
  size?: number
  onDark?: boolean
}>(), { size: 15, onDark: false })

const TEXT: Record<LaneState, string> = {
  published: '已发布', drafted: '已存草稿', pending: '没存草稿', missing: '还没写',
}
const tip = computed(() => `${accountLabel(props.account)}：${TEXT[props.state]}`)

const dot = computed(() => {
  if (props.state === 'missing') return ''
  if (props.state === 'published') return 'bg-emerald-500'
  if (props.state === 'drafted') return 'bg-sky-500'
  return props.onDark ? 'bg-[rgba(245,251,255,0.4)]' : 'bg-neutral-400'
})
const dim = computed(() =>
  props.state === 'pending' ? 'opacity-45' : props.state === 'missing' ? 'opacity-25' : '')
const ring = computed(() => (props.onDark ? 'ring-[rgba(17,14,23,0.5)]' : 'ring-surface'))
</script>

<template>
  <span class="relative inline-flex shrink-0" :class="dim" :title="tip">
    <PlatformLogo :platform="platform" :size="size" />
    <span
      v-if="dot"
      class="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-1"
      :class="[dot, ring]"
      aria-hidden="true"
    />
  </span>
</template>