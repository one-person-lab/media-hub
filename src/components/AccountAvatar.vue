<script setup lang="ts">

import { computed, ref, watch } from 'vue'
import PlatformLogo from './PlatformLogo.vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const props = withDefaults(defineProps<{ src?: string; platform: string; size?: number }>(), { size: 36 })
const broken = ref(false)
watch(() => props.src, () => { broken.value = false })
const photo = computed(() => (props.src && !broken.value ? props.src : ''))
</script>

<template>
  <span class="relative inline-block shrink-0" :style="{ width: `${size}px`, height: `${size}px` }">
    <img
      v-if="photo"
      :src="photo"
      :alt="t('accountAvatar.alt', { platform })"
      class="h-full w-full rounded-full object-cover"
      @error="broken = true"
    >
    <PlatformLogo v-if="!photo" :platform="platform" :size="size" />
    <span v-if="photo" class="absolute -bottom-1 -left-1 rounded-full bg-surface p-[2px]">
      <PlatformLogo :platform="platform" :size="Math.max(12, Math.round(size * 0.34))" />
    </span>
  </span>
</template>
