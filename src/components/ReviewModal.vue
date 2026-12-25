<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  articles, works, reviewTopics, lessonEntries, versionKeyOf, gotoStudio,
  type Article,
} from '../data/store'
import { useToast } from '../lib/useToast'
import { ArrowRight as IconArrowRight, CircleAlert as IconCircleAlert, CircleCheck as IconCircleCheck, LoaderCircle as IconLoaderCircle, Sparkles as IconSparkles, X as IconX } from 'lucide-vue-next'


const { t } = useI18n()
const emit = defineEmits<{ (e: 'close'): void }>()
const { toast } = useToast()

interface Row {
  key: string
  title: string
  date: string | null
  days: number
  files: string[]
  vers: Article[]
  primaryFile: string
  noDataVers: Article[]
  performanceScore: number | null
  potentialScore: number | null
  pattern: string
  scoreNote: string
}

const num = (v: number | null | undefined) => (v == null ? '—' : v >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(v))

const readout = (a: Article) => {
  const parts = [
    [t('reviewModal.metricViews'), a.metrics.views], [t('reviewModal.metricLikes'), a.metrics.likes], [t('reviewModal.metricCollects'), a.metrics.collects],
    [t('reviewModal.metricComments'), a.metrics.comments], [t('reviewModal.metricShares'), a.metrics.shares], [t('reviewModal.metricFollows'), a.metrics.follows],
  ].filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k} ${num(v as number)}`)
  return parts.length ? parts.join(' · ') : t('reviewModal.noDataShort')
}

const primaryComments = (row: Row) => row.vers.find((v) => v.file === row.primaryFile)?.commentsText || ''

const rows = computed<Row[]>(() => reviewTopics.map((t) => {
  const vers = t.files
    .map((f) => articles.find((a) => a.file === f))
    .filter((a): a is Article => !!a)
  const primary = vers.find((a) => a.file === t.primary) || vers[0]
  const w = primary ? works.find((x) => x.article?.file === primary.file) || null : null
  return {
    key: primary ? primary.file : t.files[0],
    title: t.title,
    date: t.date,
    days: t.days,
    files: t.files,
    vers,
    primaryFile: primary?.file || t.files[0],
    noDataVers: vers.filter((a) => a.dataState !== 'filled'),
    performanceScore: w?.performanceScore ?? null,
    potentialScore: w?.potentialScore ?? null,
    pattern: w?.pattern || '',
    scoreNote: w?.scoreNote ?? '',
  }
}))

const open = ref('')
const draft = ref('')
const busy = ref<'' | 'run' | 'save'>('')
const err = ref('')
const written = ref(0)

function toggle(row: Row) {
  if (open.value === row.key) {
    open.value = ''
    return
  }
  open.value = row.key
  draft.value = row.vers.find((a) => a.lesson)?.lesson || ''
  err.value = ''
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

const current = computed(() => rows.value.find((r) => r.key === open.value) || null)

async function runInsight(commit = true) {
  const row = current.value
  if (!row) return
  busy.value = 'run'
  err.value = ''
  try {
    const r = await fetch('/__review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rel: `content/${row.primaryFile}`,
        performanceScore: row.performanceScore,
        scoreNote: row.scoreNote,
        pattern: row.pattern,
        commit,
      }),
    })
    const o = await r.json()
    if (!o.ok) throw new Error(o.error || t('reviewModal.errNoResult'))
    draft.value = o.draft
    if (commit) {
      written.value += o.written ?? 0
      toast(t('reviewModal.toastWritten', { n: (o.files || []).length }), 'ok')
      open.value = ''
    } else {
      toast(t('reviewModal.toastPreview', 'ok'))
    }
  } catch (e) {
    err.value = errLine(e, t('reviewModal.errFail'))
  } finally {
    busy.value = ''
  }
}

async function save() {
  const row = current.value
  if (!row) return
  busy.value = 'save'
  err.value = ''
  try {
    const r = await fetch('/__lesson', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: row.files.map((f) => `content/${f}`), text: draft.value }),
    })
    const o = await r.json()
    if (!o.ok) throw new Error(o.error || t('reviewModal.errSave'))
    written.value += o.written ?? 0
    toast(t('reviewModal.toastSaved', 'ok'))
    open.value = ''
    draft.value = ''
  } catch (e) {
    err.value = errLine(e, t('reviewModal.errSave'))
  } finally {
    busy.value = ''
  }
}

const ledger = computed(() =>
  lessonEntries.slice(0, 20).map((l) => {
    const a = articles.find((x) => `content/${x.file}` === l.rel)
    return { ...l, key: a ? versionKeyOf(a) : '' }
  }),
)
</script>

<template>
  <div v-dialog="t('reviewModal.dialogLabel')" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-3xl">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div class="flex items-center gap-2 text-sm font-medium">
          {{ t('reviewModal.title') }}
          <span class="text-ink-3">{{ t('reviewModal.topicCount', { n: rows.length }) }}</span>
        </div>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="t('reviewModal.closeEsc')" :aria-label="t('reviewModal.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body space-y-4 p-5">
        <p v-if="!rows.length" class="card !p-4 text-sm text-ink-2">
          {{ t('reviewModal.empty') }}{{ written ? t('reviewModal.emptyWritten', { n: written }) : '' }}。
        </p>

        <div v-for="row in rows" :key="row.key" class="card !p-0">
          <button class="flex w-full items-start gap-3 px-4 py-3 text-left" @click="toggle(row)">
            <span class="mt-1 shrink-0 text-xs tabular-nums text-ink-3" :title="t('reviewModal.daysSince', { n: row.days })">
              {{ t('reviewModal.days', { n: row.days }) }}
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium text-ink">{{ row.title }}</span>
              <span class="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-2">
                <span class="tabular-nums">{{ row.date || t('reviewModal.noDate') }}</span>
                <span>{{ row.vers.map((v) => v.account).join('、') }}</span>
                <span v-if="row.pattern" class="chip !px-1.5 !py-0">{{ row.pattern }}</span>
                <span v-if="row.performanceScore != null" class="tabular-nums" :title="row.scoreNote">
                  {{ t('reviewModal.perfScore', { n: row.performanceScore }) }}
                </span>
                <span v-if="row.potentialScore != null" class="tabular-nums">{{ t('reviewModal.potentialScore', { n: row.potentialScore }) }}</span>
                <span v-if="row.noDataVers.length === row.vers.length" class="text-ink-3">{{ t('reviewModal.noData') }}</span>
              </span>
            </span>
            <IconArrowRight :size="15" class="mt-1 shrink-0 text-ink-3" />
          </button>

          <div v-if="open === row.key" class="space-y-3 border-t border-line px-4 py-3">
            <div class="grid gap-1 text-xs text-ink-2">
              <div v-for="v in row.vers" :key="v.file" class="flex gap-2">
                <span class="w-20 shrink-0 truncate text-ink">{{ v.account }}</span>
                <span class="tabular-nums">{{ readout(v) }}</span>
              </div>
            </div>
            <p v-if="primaryComments(row)" class="text-xs leading-5 text-ink-2">
              <span class="text-ink-3">{{ t('reviewModal.commentsLabel') }}</span>{{ primaryComments(row) }}
            </p>
            <textarea v-model="draft" rows="6" class="input w-full leading-6"
              :placeholder="t('reviewModal.placeholder')" />
            <div class="flex flex-wrap items-center gap-2">
              <button class="btn btn-primary !px-3 !py-1 text-xs" :disabled="busy !== ''" @click="runInsight(true)">
                <IconLoaderCircle v-if="busy === 'run'" :size="13" class="animate-spin" />
                <IconSparkles v-else :size="13" />
                {{ busy === 'run' ? t('reviewModal.generating') : t('reviewModal.runAndSave') }}
              </button>
              <button class="btn !px-3 !py-1 text-xs" :disabled="busy !== '' || !draft.trim()" @click="save">
                <IconLoaderCircle v-if="busy === 'save'" :size="13" class="animate-spin" />
                {{ busy === 'save' ? t('reviewModal.saving') : t('reviewModal.save') }}
              </button>
              <button class="btn-ghost !px-2.5 !py-1 text-xs" :disabled="busy !== ''" @click="open = ''">{{ t('reviewModal.collapse') }}</button>
              <span v-if="err" class="flex min-w-0 items-center gap-1.5 text-xs font-medium text-red-600">
                <IconCircleAlert :size="15" class="shrink-0" />
                <span class="min-w-0">{{ err }}</span>
              </span>
            </div>
          </div>
        </div>

        <div v-if="ledger.length" class="border-t border-line pt-4">
          <div class="mb-2 flex items-center gap-2 text-sm font-medium text-ink-2">
            <IconCircleCheck :size="15" class="text-green-700" />
            {{ t('reviewModal.ledgerTitle', { n: lessonEntries.length }) }}
          </div>
          <div class="space-y-2">
            <div v-for="l in ledger" :key="l.rel" class="text-xs leading-5">
              <button v-if="l.key" class="font-medium text-ink underline-offset-2 hover:underline"
                @click="gotoStudio(l.key)">
                {{ l.title }}
              </button>
              <span v-else class="font-medium text-ink">{{ l.title }}</span>
              <span class="ml-2 text-ink-3">{{ l.account }} · {{ l.date }} · {{ l.metricsText }}</span>
              <p v-if="l.nextAction || l.pattern" class="mt-0.5 text-ink-2">
                <span v-if="l.pattern">{{ l.pattern }}｜</span>{{ l.nextAction || l.lesson.replace(/\s+/g, ' ').slice(0, 120) }}
              </p>
              <p v-else class="mt-0.5 text-ink-2">{{ l.lesson.replace(/\s+/g, ' ').slice(0, 160) }}…</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
