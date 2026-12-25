<script setup lang="ts">

import { computed } from 'vue'
import { Check as IconCheck, Copy as IconCopy } from 'lucide-vue-next'
import { useCopy } from '../lib/useCopy'
import { useToast } from '../lib/useToast'
import { useI18n } from 'vue-i18n'

const { t: tt } = useI18n()
const props = withDefaults(defineProps<{
  text: string | (() => string | Promise<string>)
  title?: string
  disabled?: boolean
  size?: number
}>(), { title: '', size: 15 })

const { copied, copy } = useCopy()
const { toast } = useToast()

const empty = computed(() => typeof props.text === 'string' && !props.text)

async function onClick() {
  const t = typeof props.text === 'function' ? await props.text() : props.text
  if (!t) return
  if (!(await copy(t))) toast(tt('copyButton.fail'), 'fail')
}
</script>

<template>
  <button
    type="button"
    class="btn-ghost !px-1.5"
    :disabled="disabled || empty"
    :aria-label="title || tt('copyButton.title')"
    :title="title || tt('copyButton.title')"
    @click="onClick"
  >
    <IconCheck v-if="copied" :size="size" class="text-success" />
    <IconCopy v-else :size="size" />
  </button>
</template>
