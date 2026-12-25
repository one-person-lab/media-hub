<script setup lang="ts">

import { computed, onBeforeUnmount, onMounted } from 'vue'
import { Download as IconDownload, MonitorDown as IconMonitorDown, X as IconX } from 'lucide-vue-next'
import { clientDownloadUrl, downloads } from '../data/store'
import { vDialog } from '../lib/useDialog'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const emit = defineEmits<{ close: [] }>()
const items = computed(() => downloads.value.filter((i) => i.available && i.url))

const gridClass = computed(() =>
  items.value.length > 2 ? '!max-w-[1040px] sm:grid-cols-3'
    : items.value.length > 1 ? '!max-w-[720px] sm:grid-cols-2' : '',
)

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-dialog="t('clientDownload.dialog')" class="modal modal--center z-[2110]" @click.self="emit('close')">
    <div class="card modal-card relative z-10 max-w-[1100px] !rounded-[20px]">
      <div class="relative flex h-14 shrink-0 items-center justify-center px-5">
        <span class="text-[15px] font-medium text-ink">{{ t('clientDownload.title') }}</span>
        <button
          class="btn-ghost absolute right-3 !h-9 !w-9 !rounded-[10px] !px-0 !py-0"
          :aria-label="t('common.close')" :title="t('common.close')" @click="emit('close')"
        >
          <IconX :size="18" />
        </button>
      </div>

      <div class="modal-body bg-surface-2/40 p-6">
        <div v-if="items.length" class="mx-auto grid max-w-[340px] gap-4" :class="gridClass">
          <div
            v-for="it in items" :key="it.id"
            class="flex flex-col items-center rounded-[16px] border border-line bg-surface px-6 py-8"
          >
            <div class="grid h-[88px] w-[88px] place-items-center rounded-[22px] border border-line bg-surface-2">
              <img src="/favicon.svg" alt="" class="h-14 w-14" />
            </div>
            <div class="mt-5 text-[15px] font-medium text-ink">{{ t('nav.brand') }}</div>
            <div class="mt-1.5 text-sm text-ink-2">{{ [it.minOS || it.os, it.arch].filter(Boolean).join(' · ') }}</div>
            <div class="mt-0.5 text-sm text-ink-3">
              {{ ['v' + it.version, it.sizeText].filter(Boolean).join(' · ') }}
            </div>
            <a
              :href="it.url" download
              class="btn btn-primary mt-6 flex h-11 w-full items-center justify-center gap-2 !rounded-full"
            >
              <IconDownload :size="15" />
              {{ t('clientDownload.download') }}
            </a>
          </div>
        </div>

        <div v-else class="flex flex-col items-center py-12">
          <IconMonitorDown :size="28" class="text-ink-3" />
          <div class="mt-4 text-[15px] text-ink-2">{{ t('clientDownload.notReady') }}</div>
          <a
            v-if="clientDownloadUrl" :href="clientDownloadUrl" target="_blank" rel="noopener"
            class="btn-ghost mt-3 !px-3 !py-1.5 text-sm"
          >
            {{ t('clientDownload.repo') }}
          </a>
        </div>
      </div>
    </div>
  </div>
</template>
