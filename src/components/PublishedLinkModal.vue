<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { X as IconX } from 'lucide-vue-next'
import PlatformLogo from './PlatformLogo.vue'
import { accountLabel, holdSelfWrite, platformOf, resync, type Article } from '../data/store'
import { errLine } from '../utils/failText'

const props = defineProps<{ article: Article }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const url = ref('')
const saving = ref(false)
const error = ref('')

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && !saving.value) emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

async function save() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    const result = await fetch('/__article-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'publish',
        rel: `content/${props.article.file}`,
        account: props.article.account,
        url: url.value.trim(),
      }),
    }).then((response) => response.json())
    if (!result.ok) {
      error.value = t(result.code === 'invalidLink' ? 'calendar.records.invalidLink'
        : result.code === 'articleUnavailable' ? 'calendar.records.articleUnavailable' : 'calendar.records.saveFailed')
      return
    }
    holdSelfWrite()
    await resync()
    emit('close')
  } catch (cause) {
    error.value = errLine(cause, t('calendar.records.saveFailed'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-dialog="t('calendar.records.linkAction')" class="modal modal--center">
    <div class="absolute inset-0" @click="!saving && emit('close')" />
    <div class="card modal-card relative z-10 max-w-md">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <span class="text-sm font-semibold">{{ t('calendar.records.linkAction') }}</span>
        <button type="button" class="btn-ghost !p-1.5" :disabled="saving"
          :title="t('common.close')" :aria-label="t('common.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <form class="flex flex-col gap-4 p-5" @submit.prevent="save">
        <div class="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
          <PlatformLogo :platform="platformOf(article.account)" :size="15" class="shrink-0" />
          <span class="shrink-0 font-medium">{{ accountLabel(article.account) }}</span>
          <span class="min-w-0 truncate text-ink-3">{{ article.title }}</span>
        </div>

        <label class="flex flex-col gap-1.5 text-sm">
          <span class="flex items-center gap-1.5">
            <span>{{ t('calendar.records.linkLabel') }}</span>
            <span class="text-xs text-ink-3">{{ t('calendar.records.linkOptional') }}</span>
          </span>
          <input v-model="url" class="input w-full" type="url"
            :placeholder="t('calendar.records.linkPlaceholder')" :disabled="saving" />
        </label>

        <p v-if="error" role="alert" class="text-sm text-red-600">{{ error }}</p>

        <div class="flex items-center justify-end gap-2 pt-1">
          <button type="button" class="btn-ghost" :disabled="saving" @click="emit('close')">
            {{ t('common.cancel') }}
          </button>
          <button class="btn btn-primary" type="submit" :disabled="saving">
            {{ t('calendar.records.linkConfirm') }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>
