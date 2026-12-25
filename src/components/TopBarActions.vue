<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Gem, Moon, Search, Sun } from 'lucide-vue-next'
import { entitlementTier } from '../data/store'
import { useTheme } from '../lib/useTheme'
import { paletteOpen } from '../lib/palette'
import { creditsView, openUpgradeGate } from '../lib/useCredits'

const { t } = useI18n()
const { isDark, toggleMode } = useTheme()
const hasPro = computed(() => creditsView.value
  ? !!creditsView.value.member?.active
  : entitlementTier.value === 'pro')
const membershipLabel = computed(() => hasPro.value ? 'Pro' : t('topBar.upgradePro'))
</script>

<template>
  <div class="flex shrink-0 items-center gap-2">
    <button
      type="button"
      class="btn-ghost !size-8 !rounded-lg !p-0"
      :aria-label="t('topBar.palette')"
      :title="t('topBar.paletteTip')"
      @click="paletteOpen = true"
    >
      <Search :size="18" />
    </button>
    <button
      type="button"
      class="btn-ghost !size-8 !rounded-lg !p-0"
      :aria-label="isDark ? t('topBar.toLight') : t('topBar.toDark')"
      :title="isDark ? t('topBar.toLight') : t('topBar.toDark')"
      @click="toggleMode"
    >
      <component :is="isDark ? Moon : Sun" :size="18" />
    </button>
    <button
      type="button"
      class="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-accent/30 bg-accent-soft/75 px-3 text-xs font-semibold text-accent transition-colors hover:bg-accent-soft"
      :aria-label="hasPro ? t('topBar.memberCenter') : membershipLabel"
      :title="hasPro ? t('topBar.memberCenter') : membershipLabel"
      aria-haspopup="dialog"
      @click="openUpgradeGate()"
    >
      <Gem :size="13" />
      {{ membershipLabel }}
    </button>
  </div>
</template>
