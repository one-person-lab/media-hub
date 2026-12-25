<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { CircleAlert, LoaderCircle, RefreshCw } from 'lucide-vue-next'

defineOptions({ inheritAttrs: false })
defineProps<{ error?: Error }>()
const { t } = useI18n()
const retry = () => location.reload()
</script>

<template>
  <div
    class="fixed left-1/2 top-16 z-[2200] flex -translate-x-1/2 items-center gap-2 rounded-xl border border-line bg-surface px-4 py-2 text-sm text-ink shadow-neo"
    :role="error ? 'alert' : 'status'"
  >
    <template v-if="error">
      <CircleAlert :size="15" />
      {{ t('app.pageLoadError') }}
      <button type="button" class="btn-ghost" :aria-label="t('app.retry')" :title="t('app.retry')" @click="retry">
        <RefreshCw :size="15" />
      </button>
    </template>
    <template v-else>
      <LoaderCircle :size="15" class="animate-spin" />
      {{ t('common.loading') }}
    </template>
  </div>
</template>
