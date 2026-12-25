<script setup lang="ts">

import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { computed, onMounted, ref } from 'vue'
import DetailModal from './DetailModal.vue'
import { useToast } from '../lib/useToast'
import { CircleAlert as IconWarn, LoaderCircle as IconSpin } from 'lucide-vue-next'

defineProps<{ stages: string[] }>()
const emit = defineEmits<{ close: []; added: [] }>()
const { t } = useI18n()
const { toast } = useToast()

type Candidate = { ref: string; label: string; desc: string }
const mode = ref<'create' | 'import'>('create')
const loading = ref(true)
const busy = ref('')
const msg = ref('')
const candidates = ref<Candidate[]>([])
const stage = ref('创作')
const form = ref({ label: '', desc: '', prompt: '' })

const canCreate = computed(
  () => !busy.value && !!form.value.label.trim() && !!form.value.desc.trim() && !!form.value.prompt.trim(),
)

onMounted(async () => {
  try {
    const o = await (await fetch('/__skills')).json()
    if (!o.ok) throw new Error(o.error || t('addSkill.errRead'))
    candidates.value = o.candidates || []
    if (!o.stages?.includes(stage.value)) stage.value = o.stages?.[0] || stage.value
  } catch (e) {
    msg.value = errLine(e, t('addSkill.errLoad'))
  } finally {
    loading.value = false
  }
})

async function submit(body: Record<string, unknown>, who: string) {
  busy.value = who
  msg.value = ''
  try {
    const o = await (await fetch('/__skills', { method: 'POST', body: JSON.stringify(body) })).json()
    if (!o.ok) throw new Error(o.error || t('addSkill.errSave'))
    toast(t('addSkill.toastAdded', { name: o.added.label }))
    emit('added')
    emit('close')
  } catch (e) {
    msg.value = errLine(e, t('addSkill.errFail'))
    busy.value = ''
  }
}


function importOne(c: Candidate) {
  submit({ mode: 'import', ref: c.ref, stage: stage.value, label: c.label, desc: c.desc || c.label }, c.ref)
}
</script>

<template>
  <DetailModal @close="emit('close')">
    <template #title>{{ t('addSkill.title') }}</template>
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center gap-1.5">
        <button class="seg" :class="mode === 'create' && 'is-selected'" @click="mode = 'create'">{{ t('addSkill.modeCreate') }}</button>
        <button class="seg" :class="mode === 'import' && 'is-selected'" @click="mode = 'import'">{{ t('addSkill.modeImport') }}</button>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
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

      <p v-if="msg" class="flex items-center gap-1.5 text-sm text-red-600">
        <IconWarn :size="15" />{{ msg }}
      </p>

      <form
        v-if="mode === 'create'"
        class="flex flex-col gap-3"
        @submit.prevent="canCreate && submit({ mode: 'create', ...form, stage }, form.label.trim())"
      >
        <label class="flex flex-col gap-1.5">
          <span class="text-aux text-ink-3">{{ t('addSkill.nameLabel') }}</span>
          <input v-model="form.label" class="input" :placeholder="t('addSkill.namePlaceholder')" maxlength="24" />
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-aux text-ink-3">{{ t('addSkill.descLabel') }}</span>
          <input v-model="form.desc" class="input" maxlength="60" />
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-aux text-ink-3">{{ t('addSkill.promptLabel') }}</span>
          <textarea
            v-model="form.prompt"
            class="input min-h-[9rem] resize-y leading-6"
          />
        </label>
        <button type="submit" class="btn btn-primary self-start !px-3.5 !py-1.5 flex items-center gap-1.5" :disabled="!canCreate">
          <IconSpin v-if="busy" :size="15" class="animate-spin" />{{ t('addSkill.create') }}
        </button>
      </form>

      <div v-else class="flex flex-col gap-2">
        <div v-if="loading" class="flex items-center gap-2 py-6 text-sm text-ink-3">
          <IconSpin :size="15" class="animate-spin" />{{ t('addSkill.loading') }}
        </div>
        <template v-else-if="candidates.length">
          <div
            v-for="c in candidates"
            :key="c.ref"
            class="flex items-center gap-3 rounded-bento border border-line bg-surface px-3.5 py-3"
          >
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium text-ink">{{ c.label }}</p>
              <p v-if="c.desc" class="line-clamp-1 text-aux text-ink-3">{{ c.desc }}</p>
            </div>
            <button class="btn shrink-0 !px-3 !py-1.5 text-xs" :disabled="!!busy" @click="importOne(c)">
              {{ busy === c.ref ? t('addSkill.adding') : t('addSkill.add') }}
            </button>
          </div>
        </template>
        <p v-else class="py-6 text-center text-sm text-ink-3">{{ t('addSkill.allImported') }}</p>
      </div>
    </div>
  </DetailModal>
</template>
