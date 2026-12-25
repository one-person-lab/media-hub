<script setup lang="ts">

import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { PLATFORM_META, absorbBroadcasts, viral, type ViralItem } from '../data/store'
import { countText } from '../utils/count'
import { harvestPool, harvestOne } from '../lib/harvestTemplates'
import { Flame as IconFlame, Images as IconImages, LoaderCircle as IconLoaderCircle, X as IconX } from 'lucide-vue-next'

const { t } = useI18n()
const emit = defineEmits<{ (e: 'close'): void; (e: 'done', saved: number, dup: number): void }>()

const labelOf = (p: string) => PLATFORM_META[p]?.label ?? p

const covered = ref<string[]>([])
const pool = computed(() => harvestPool(viral).filter((v) => !covered.value.includes(v.id)))
const picked = ref<string[]>([])


let releaseAbsorb: (() => void) | null = null

onMounted(() => {
  releaseAbsorb = absorbBroadcasts()
  picked.value = pool.value.slice(0, 6).map((v) => v.id)
})
onBeforeUnmount(() => {
  releaseAbsorb?.()
  releaseAbsorb = null
})

function toggle(id: string) {
  picked.value = picked.value.includes(id) ? picked.value.filter((x) => x !== id) : [...picked.value, id]
}

const rows = computed(() => pool.value.slice(0, 40))
const chosen = computed(() => pool.value.filter((v) => picked.value.includes(v.id)))

const running = ref(false)
const step = ref('')
const err = ref('')
const doneCount = ref(0)

const dupCount = ref(0)

async function run() {
  if (running.value || !chosen.value.length) return
  running.value = true
  err.value = ''
  doneCount.value = 0
  dupCount.value = 0
  const list: ViralItem[] = [...chosen.value]
  for (const [i, v] of list.entries()) {
    step.value = t('harvest.stepProgress', { cur: i + 1, total: list.length })
    try {
      const r = await harvestOne(v, labelOf)
      if (r.duplicate) {
        dupCount.value++
        covered.value = [...covered.value, v.id]
      } else {
        doneCount.value++
      }
    } catch (e) {
      err.value = t('harvest.errItem', { n: i + 1, error: errLine(e, t('harvest.errFallback')) })
      break
    }
  }
  step.value = ''
  running.value = false
  emit('done', doneCount.value, dupCount.value)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && !running.value) emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-dialog="t('harvest.dialogLabel')" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="!running && emit('close')" />
    <div class="card modal-card relative z-10 max-w-2xl">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div class="flex items-center gap-2 text-sm font-medium">
          <IconFlame :size="15" />
          {{ t('harvest.title') }}
          <span class="text-ink-3">{{ t('harvest.sortedByHeat') }}</span>
        </div>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="t('harvest.closeEsc')" :aria-label="t('harvest.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body p-5">
        <p v-if="!rows.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
          <IconImages :size="28" class="mx-auto text-ink-3" />
          <span class="mt-3 block text-sm text-ink-2">{{ t('harvest.allImported') }}</span>
        </p>

        <ul v-else class="flex flex-col divide-y divide-line rounded-inset border border-line">
          <li v-for="v in rows" :key="v.id">
            <button class="flex w-full items-center gap-3 px-3 py-2.5 text-left" @click="toggle(v.id)">
              <input
                type="checkbox"
                class="h-3.5 w-3.5 shrink-0 accent-accent"
                :checked="picked.includes(v.id)"
                @click.stop="toggle(v.id)"
              />
              <img :src="v.coverImage" :alt="v.title" class="h-12 w-9 shrink-0 rounded border border-line object-cover" loading="lazy" />
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="truncate text-sm text-ink">{{ v.title }}</span>
                <span class="truncate text-aux text-ink-3">
                  {{ labelOf(v.platform) }} · {{ t('harvest.pages', { n: v.images.length }) }} · {{ v.publishedAt }}
                </span>
              </span>
              <span class="shrink-0 text-right font-metric text-aux tabular-nums text-ink-2">
                {{ t('harvest.likes', { n: countText(v.likes) || '—' }) }}<template v-if="v.comments">{{ t('harvest.comments', { n: countText(v.comments) }) }}</template>
              </span>
            </button>
          </li>
        </ul>
      </div>

      <div class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        <button class="btn btn-primary !px-3 !py-1.5 flex items-center gap-1.5" :disabled="running || !picked.length" @click="run">
          <IconLoaderCircle v-if="running" :size="13" class="animate-spin" />
          {{ running ? step : t('harvest.addN', { n: picked.length }) }}
        </button>
        <span v-if="err" class="min-w-0 flex-1 truncate text-sm font-medium text-red-600">{{ err }}</span>
        <span v-else-if="!running && dupCount" class="min-w-0 flex-1 truncate text-sm text-ink-3">{{ t('harvest.dupNote', { n: dupCount }) }}</span>
      </div>
    </div>
  </div>
</template>
