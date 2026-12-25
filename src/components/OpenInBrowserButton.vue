<script setup lang="ts">
import { ref } from 'vue'
import { ExternalLink } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useAuth } from '../lib/useAuth'
import { useToast } from '../lib/useToast'
import { errLine } from '../utils/failText'

const { t } = useI18n()
const { me } = useAuth()
const { toast } = useToast()
const desktop = /Electron\//.test(navigator.userAgent)
const opening = ref(false)

async function openInBrowser() {
  opening.value = true
  try {
    const response = await fetch('/__local-browser/open', { method: 'POST' })
    const result = await response.json()
    if (!response.ok || typeof result.path !== 'string') throw new Error()
    const url = new URL(result.path, location.origin)
    url.hash = location.hash
    window.open(url.href, '_blank', 'noopener,noreferrer')
  } catch (error) {
    toast(errLine(error, t('topBar.openInBrowserFailed')), 'fail')
  } finally {
    opening.value = false
  }
}
</script>

<template>
  <button
    v-if="desktop && me"
    type="button"
    class="btn-ghost !size-8 shrink-0 !rounded-lg !p-0 disabled:opacity-50"
    :disabled="opening"
    :aria-label="t('topBar.openInBrowser')"
    :title="t('topBar.openInBrowser')"
    @click="openInBrowser"
  >
    <ExternalLink :size="18" />
  </button>
</template>
