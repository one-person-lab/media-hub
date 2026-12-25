<script setup lang="ts">
import { clientDownloadUrl, downloadOpen, downloads } from '../data/store'
import { Download as IconDownload } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'


const { t } = useI18n()
defineProps<{ what: string }>()
</script>

<template>
  <button
    class="chip inline-flex shrink-0 items-center gap-1 !py-1 text-sm text-ink-2"
    :title="t('clientOnly.tip', { what })"
    @click="downloadOpen = true"
  >
    <IconDownload :size="13" />
    {{ t('clientOnly.go') }}<span v-if="clientDownloadUrl || downloads.length"> · {{ t('clientOnly.downloadSuffix') }}</span>
  </button>
</template>
