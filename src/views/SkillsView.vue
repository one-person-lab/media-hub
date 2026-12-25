<script setup lang="ts">

import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  absorbBroadcasts, capStages, holdSelfWrite, readings, resync, type CapItem,
} from '../data/store'
import SkillCover from '../components/SkillCover.vue'
import SkillDetailModal from '../components/SkillDetailModal.vue'
import PageHeader from '../components/PageHeader.vue'
import SearchField from '../components/SearchField.vue'
import AddSkillModal from '../components/AddSkillModal.vue'
import { useToast } from '../lib/useToast'
import { copyToClipboard } from '../utils/clipboard'
import { CircleAlert as IconWarn, Plus as IconPlus } from 'lucide-vue-next'

const emit = defineEmits<{ go: [id: string] }>()
const { t } = useI18n()
const { toast } = useToast()


interface Row extends CapItem {
  stage: string
}
const rows = computed<Row[]>(() =>
  capStages.flatMap((s) => s.items.filter((i) => i.kind === 'skill').map((i) => ({ ...i, stage: s.stage }))),
)

const q = ref('')
const stage = ref('')
const addOpen = ref(false)


const stages = computed(() => capStages.map((s) => s.stage).filter((st) => rows.value.some((i) => i.stage === st)))

const allStages = computed(() => capStages.map((s) => s.stage))

const matches = (it: Row, kw: string) =>
  `${it.label} ${it.desc} ${it.ref || ''} ${it.model || ''}`.toLowerCase().includes(kw)


const flat = computed(() => {
  const kw = q.value.trim().toLowerCase()
  return rows.value.filter((it) => (!stage.value || it.stage === stage.value) && (!kw || matches(it, kw)))
})
const filtered = computed(() => !!(stage.value || q.value.trim()))


const torn = computed(() => readings.filter((r) => r.analysis))


const madeOf = (it: Row) => (it.ref === 'viral-teardown' ? t('skills.madeOf', { n: torn.value.length }) : '')


async function useSkill(it: Row) {
  const cmd = `用「${it.label}」这份技能：${it.desc}\n先把 .agents/skills/${it.ref}/SKILL.md 读一遍再动手，结果写进原来的文件。`
  try {
    await copyToClipboard(cmd)
    toast(t('skills.toastCopied'))
    emit('go', 'chat')
  } catch {
    toast(t('skills.toastCopyFail'), 'fail')
  }
}


const openKey = ref('')
const open = computed(() => flat.value.find((i) => i.label === openKey.value) || null)

const nameFromHash = () => decodeURIComponent(location.hash.replace(/^#\/?/, '').split('/')[1] || '')
function onHash() {
  const name = nameFromHash()
  if (!name) openKey.value = ''
  else if (name !== openKey.value && rows.value.some((i) => i.label === name)) openKey.value = name
}
watch(openKey, (label) => {
  const want = label ? `/skills/${encodeURIComponent(label)}` : '/skills'
  if (location.hash.replace(/^#/, '') !== want) location.hash = want
})

let releaseAbsorb: (() => void) | null = null
watch(
  () => !!openKey.value || addOpen.value,
  (on) => {
    if (on && !releaseAbsorb) releaseAbsorb = absorbBroadcasts()
    else if (!on && releaseAbsorb) {
      releaseAbsorb()
      releaseAbsorb = null
    }
  },
)
onMounted(() => {
  window.addEventListener('hashchange', onHash)
  const name = nameFromHash()
  if (name && rows.value.some((i) => i.label === name)) openKey.value = name
})
onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHash)
  if (releaseAbsorb) {
    releaseAbsorb()
    releaseAbsorb = null
  }
})


async function added() {
  holdSelfWrite()
  await resync()
}
</script>

<template>
  <div class="flex flex-col gap-4 pb-10">
    <PageHeader :title="t('skills.title')" />

    <div class="station-toolbar top-[var(--page-header-h,0px)]">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" :placeholder="t('skills.searchPlaceholder')" :label="t('skills.searchPlaceholder')" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <button class="btn btn-primary !px-3 !py-1.5 flex items-center gap-1.5" @click="addOpen = true">
            <IconPlus :size="15" />{{ t('skills.add') }}
          </button>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <button class="seg" :class="!stage && 'is-selected'" @click="stage = ''">{{ t('skills.all') }}</button>
        <button
          v-for="s in stages"
          :key="s"
          class="seg"
          :class="stage === s && 'is-selected'"
          @click="stage = s"
        >
          {{ s }}
        </button>
      </div>
    </div>

    <div v-if="!rows.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
      <IconWarn :size="28" class="mx-auto text-ink-3" />
      <p class="mt-3 text-sm text-ink-2">{{ t('skills.loadFail') }}</p>
    </div>

    <div v-else-if="!flat.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
      <p class="text-sm text-ink-2">{{ filtered ? t('skills.emptyNoMatch') : t('skills.emptyNone') }}</p>
      <button v-if="!filtered" class="btn btn-primary mt-4 !px-3 !py-1.5" @click="addOpen = true">{{ t('skills.add') }}</button>
    </div>

    <div v-else class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:gap-5">
      <article
        v-for="it in flat"
        :key="it.label"
        class="group flex cursor-pointer flex-col overflow-hidden rounded-bento border bg-surface transition-colors hover:border-line-strong"
        :class="it.status === 'ok' ? 'border-line' : 'border-red-300'"
        @click="openKey = it.label"
      >
        <div class="relative aspect-[4/3] w-full overflow-hidden">
          <SkillCover
            :label="it.label"
            :stage="it.stage"
            :skill-key="it.ref || it.home || ''"
          />

          
          <div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-200 group-hover:bg-black/25 group-hover:opacity-100">
            <button
              class="btn pointer-events-none !rounded-full !bg-white/95 !px-3.5 !py-1.5 text-xs !text-ink hover:!bg-white group-hover:pointer-events-auto"
              @click.stop="useSkill(it)"
            >
              {{ t('skills.useSkill') }}
            </button>
          </div>
        </div>

        <div class="flex min-w-0 flex-col gap-1 px-4 py-3.5">
          <p class="truncate text-[15px] font-medium text-ink">{{ it.label }}</p>
          <p class="line-clamp-2 text-aux leading-5 text-ink-2">{{ it.desc }}</p>
          <p v-if="it.status !== 'ok'" class="flex items-center gap-1 text-aux text-red-600">
            <IconWarn :size="13" />{{ t('skills.missingFile') }}
          </p>
          <p v-else-if="madeOf(it)" class="text-aux tabular-nums text-ink-3">{{ madeOf(it) }}</p>
        </div>
      </article>
    </div>

    <SkillDetailModal
      v-if="open"
      :items="flat"
      :current="open.label"
      @close="openKey = ''"
      @select="(label) => (openKey = label)"
      @filter="(s) => { stage = s; openKey = '' }"
      @go="(id) => emit('go', id)"
    />

    <AddSkillModal v-if="addOpen" :stages="allStages" @close="addOpen = false" @added="added" />
  </div>
</template>
