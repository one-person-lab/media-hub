<script setup lang="ts">

import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import PlatformLogo from './PlatformLogo.vue'
import { accountLabel, type LaneState } from '../data/store'

const props = withDefaults(defineProps<{
  platform: string
  account: string
  state: LaneState
  size?: number
  onDark?: boolean
}>(), { size: 15, onDark: false })

const { t } = useI18n()
const tip = computed(() => `${accountLabel(props.account)}：${t(`common.laneState.${props.state}`)}`)

const dot = computed(() => {
  if (props.state === 'missing' || props.state === 'skipped') return ''
  if (props.state === 'published') return 'bg-emerald-500'
  if (props.state === 'drafted') return 'bg-sky-500'
  return props.onDark ? 'bg-[rgba(245,251,255,0.4)]' : 'bg-neutral-400'
})
const dim = computed(() =>
  props.state === 'pending' ? 'opacity-45' : props.state === 'missing' || props.state === 'skipped' ? 'opacity-25' : '')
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