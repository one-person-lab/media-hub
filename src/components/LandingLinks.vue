<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Landing } from '../data/store'
import { copyToClipboard } from '../utils/clipboard'
import { Check as IconCheck, ChevronDown as IconChevronDown, Link as IconLink } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const props = defineProps<{ landing?: Landing }>()

const open = ref(false)
const copied = ref('')

const rows = computed(() => {
  const l = props.landing
  if (!l) return []
  const out: { key: string; label: string; note: string; url: string }[] = []
  if (l.primary) out.push({ key: 'primary', label: t('landingLinks.primary'), note: t('landingLinks.primaryNote'), url: l.primary })
  for (const [pf, v] of Object.entries(l.byPlatform || {})) {
    out.push({ key: pf, label: pf, note: v.placement || '', url: v.url || '' })
  }
  return out
})
const count = computed(() => rows.value.length)

const summary = computed(() => {
  const plats = rows.value.filter((r) => r.key !== 'primary').length
  return plats ? t('landingLinks.platforms', { n: plats }) : t('landingLinks.generic')
})

async function copy(text: string, key: string) {
  if (!text) return
  try {
    await copyToClipboard(text)
    copied.value = key
    setTimeout(() => { if (copied.value === key) copied.value = '' }, 1500)
  } catch {}
}
</script>

<template>
  
  <div v-if="count" class="relative flex flex-wrap items-center gap-x-1 text-sm">
    <button class="btn-ghost !px-2 !py-0.5" :title="t('landingLinks.tip', { summary })" @click="open = !open">
      <IconLink :size="13" class="-mt-px inline-block shrink-0" />
      {{ t('landingLinks.title') }}
      <span class="text-ink-3">{{ summary }}</span>
      <IconChevronDown :size="13" class="shrink-0 transition-transform" :class="open ? 'rotate-180' : ''" />
    </button>
    <template v-if="open">
      <div class="fixed inset-0 z-20" @click="open = false" />
      <div class="absolute bottom-full left-0 z-30 mb-1 w-72 rounded-lg border border-line bg-surface p-1.5 shadow-neo">
        <button v-for="r in rows" :key="r.key" class="btn-ghost !justify-start !px-2 !py-1 text-sm"
          :title="r.url ? t('landingLinks.copyThis') : t('landingLinks.noLink')" :disabled="!r.url" @click="copy(r.url, r.key)">
          <IconCheck v-if="copied === r.key" :size="13" class="shrink-0" />
          <span class="w-16 shrink-0 text-left">{{ r.label }}</span>
          <span class="min-w-0 flex-1 truncate text-left text-ink-3">{{ r.note || r.url }}</span>
        </button>
      </div>
    </template>
  </div>
</template>
