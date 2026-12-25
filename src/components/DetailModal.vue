<script setup lang="ts">
import { onMounted, onBeforeUnmount } from 'vue'
import { X as IconX } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'


const { t } = useI18n()
const emit = defineEmits<{ close: [] }>()
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-dialog="t('detailModal.dialog')" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-4xl">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div class="min-w-0 truncate text-sm font-medium"><slot name="title" /></div>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="t('detailModal.closeEsc')" :aria-label="t('common.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>
      <div class="modal-body p-5"><slot /></div>
    </div>
  </div>
</template>
