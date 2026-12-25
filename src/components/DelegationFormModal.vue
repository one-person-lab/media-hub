<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Bookmark, ChevronDown, LoaderCircle, Plus, Sparkles, X } from 'lucide-vue-next'
import type {
  CreationMethod,
  Delegation,
  DeliveryMode,
  ExecutionMode,
  ExecutorInfo,
  PostResult,
  ProductPlacement,
  TopicMode,
} from '../lib/useDelegation'
import {
  accounts,
  accountGroups,
  accountsInGroup,
  accountById, groupIdOf,
  cardTemplates,
  cardThemes,
  loginOf,
  productProfiles,
  videoTemplates,
  type Account,
  type CardTemplate,
} from '../data/store'
import {
  isFavoriteTemplate,
  isFrequentTemplate,
  rankTemplates,
  recordTemplateUse,
  toggleFavoriteTemplate,
} from '../lib/templatePreferences'
import CreationSelectors from './CreationSelectors.vue'
import { useCreationGroup, type CreationSelection } from '../lib/creationSelection'
import SelectMenu from './SelectMenu.vue'
import AccountAvatar from './AccountAvatar.vue'

const { t } = useI18n()

const props = defineProps<{
  open: boolean
  initial?: Delegation | null
  executors: ExecutorInfo[]
  onSave: (d: Partial<Delegation>, opts?: { runTrial?: boolean }) => Promise<PostResult>
  onParseIntent?: (prompt: string) => Promise<PostResult>
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'saved', res: PostResult, isCreate: boolean): void
}>()

const CONTENT_TYPES = ['观点共鸣', '知识科普', '实用教程', '清单合集', '场景故事', '产品种草'] as const

const TIMEZONE_OPTIONS = [
  { value: 'Asia/Shanghai', labelKey: 'shanghai' },
  { value: 'Asia/Tokyo', labelKey: 'tokyo' },
  { value: 'America/Los_Angeles', labelKey: 'la' },
  { value: 'America/New_York', labelKey: 'ny' },
  { value: 'UTC', labelKey: 'utc' },
].map((o) => ({ ...o, label: t(`delegation.formModal.tz.${o.labelKey}`) }))

const TOPIC_SOURCES = (['user', 'brand_kb', 'high_perf', 'benchmark', 'hot', 'original'] as const).map((id) => ({
  id,
  label: t(`delegation.formModal.source${id === 'user' ? 'User' : id === 'brand_kb' ? 'BrandKb' : id === 'high_perf' ? 'HighPerf' : id === 'benchmark' ? 'Benchmark' : id === 'hot' ? 'Hot' : 'Original'}`),
}))

const id = ref('')
const name = ref('')
const goal = ref('')
const executionMode = ref<ExecutionMode>('once')
const brand = ref('')
const form = ref<'image' | 'video'>('image')
const contentType = ref<string>('知识科普')
const productPlacement = ref<ProductPlacement>('none')
const productPromoDetails = ref('')
const creationMethod = ref<CreationMethod>('original')
const perAccountAdapt = ref(false)
const singleTopic = ref('')

const freqType = ref<'daily' | 'weekly' | 'interval'>('daily')
const intervalDays = ref(2)
const days = ref<number[]>([1, 2, 3, 4, 5, 6, 7])
const atList = ref<string[]>(['09:00'])
const newAt = ref('20:00')
const timezone = ref('Asia/Shanghai')

const templateMode = ref<'auto' | 'manual'>('auto')
const templateKey = ref('')
const templateTheme = ref('')
const templatePages = ref(5)
const includeClosing = ref(false)
const videoTemplateKey = ref('')

const pickedAccounts = ref<string[]>([])
const pickedGroups = ref<string[]>([])
const deliveryMode = ref<DeliveryMode>('studio')
const executorAgent = ref<'auto' | 'antigravity' | 'codebuddy' | 'codex' | 'claude'>('auto')

const topicMode = ref<TopicMode>('single_topic')
const fillEnabled = ref(false)
const sources = ref<('user' | 'brand_kb' | 'high_perf' | 'benchmark' | 'hot' | 'original')[]>([
  'user', 'brand_kb', 'high_perf', 'benchmark', 'hot', 'original',
])
const requireExternal = ref(false)
const keywords = ref('')
const limitMinutes = ref(40)
const maxRetries = ref(2)
const maxConsecutiveFailures = ref(3)
const catchupPolicy = ref<'merge' | 'skip'>('merge')

const parsingIntent = ref(false)
const intentNotice = ref('')
const intentHighlights = ref<string[]>([])
const err = ref('')
const saving = ref(false)

const isEditing = computed(() => !!id.value)

const brandOptions = computed(() =>
  productProfiles.map((p) => ({ value: p.name, label: p.name })),
)

const contentTypeOptions = computed(() =>
  CONTENT_TYPES.map((ct) => ({ value: ct, label: ct })),
)

const themeOptions = computed(() => [
  { value: '', label: t('delegation.formModal.themeDefault') },
  ...((cardThemes?.themes || []).map((th) => ({ value: th.key, label: th.label || th.key }))),
])

const rankedCardTemplates = computed<CardTemplate[]>(() => {
  const usable = (cardTemplates.templates || []).filter(
    (tpl) => (!tpl.status || tpl.status === 'active') && tpl.kind !== 'reference',
  )
  return rankTemplates(usable)
})

const videoTplOptions = computed(() => [
  { value: '', label: t('delegation.formModal.videoTemplateAuto') },
  ...((videoTemplates?.templates || []).map((v) => ({ value: v.key, label: v.label || v.key }))),
])

const executorOptions = computed(() => {
  const list = props.executors.map((e) => ({
    value: e.id,
    label: `${e.label} · ${e.online ? t('delegation.formModal.executorStateOnline') : e.installed ? t('delegation.formModal.executorStateOffline') : t('delegation.formModal.executorStateNotInstalled')}`,
  }))
  return [{ value: 'auto', label: t('delegation.formModal.executorAuto') }, ...list]
})

const recentGroup = useCreationGroup()
const selectedCreationGroup = ref('')
const delegationCreation = computed<CreationSelection>({
  get: () => ({
    groupId: selectedCreationGroup.value || pickedGroups.value[0]
      || (pickedAccounts.value[0] ? groupIdOf(accountById(pickedAccounts.value[0])) : recentGroup.value),
    platform: '', form: form.value, brandName: brand.value,
  }),
  set: (value) => { selectedCreationGroup.value = value.groupId; recentGroup.value = value.groupId },
})
const showPerAccountToggle = computed(() => {
  const set = new Set<string>()
  for (const accId of pickedAccounts.value) set.add(accId)
  for (const gid of pickedGroups.value) {
    for (const a of accountsInGroup(gid)) set.add(a.id)
  }
  return set.size >= 2
})

const avatarOf = (a: Account) => loginOf(a.id)?.avatar || ''

function initFrom(src?: Delegation | null) {
  err.value = ''
  intentNotice.value = ''
  intentHighlights.value = []
  selectedCreationGroup.value = src?.creationGroupId || ''
  if (src) {
    id.value = src.id
    name.value = src.name
    goal.value = src.goal || src.brief || ''
    executionMode.value = src.executionMode === 'once' || src.frequency?.type === 'once' ? 'once' : 'recurring'
    brand.value = src.brand || ''
    form.value = src.form === 'video' ? 'video' : 'image'
    creationMethod.value = src.creationConfig?.creationMethod || 'original'
    contentType.value = src.creationConfig?.contentType || '知识科普'
    productPlacement.value = src.creationConfig?.productPlacement || (src.brand ? 'natural' : 'none')
    productPromoDetails.value = src.creationConfig?.productPromoDetails || ''
    perAccountAdapt.value = !!src.creationConfig?.perAccountAdapt
    singleTopic.value = src.creationConfig?.singleTopic || ''

    freqType.value = src.frequency?.type && src.frequency.type !== 'once'
      ? src.frequency.type
      : ((src.days?.length || 7) === 7 ? 'daily' : 'weekly')
    intervalDays.value = src.frequency?.intervalDays || 2
    days.value = [...(src.frequency?.days?.length ? src.frequency.days : src.days?.length ? src.days : [1, 2, 3, 4, 5, 6, 7])]
    atList.value = [...(src.frequency?.at?.length ? src.frequency.at : src.at?.length ? src.at : ['09:00'])]
    timezone.value = src.timezone || src.frequency?.timezone || 'Asia/Shanghai'

    templateMode.value = src.template?.mode || 'auto'
    templateKey.value = src.template?.key || ''
    templateTheme.value = src.template?.theme || src.card?.theme || ''
    templatePages.value = src.template?.pages || src.card?.pages || 5
    includeClosing.value = src.template?.includeClosing !== false
    videoTemplateKey.value = src.template?.videoTemplateKey || ''

    pickedAccounts.value = [...(src.accounts || [])]
    pickedGroups.value = [...(src.accountGroups || [])]
    deliveryMode.value = src.deliveryMode === 'platform_draft' || src.deliveryMode === 'auto_publish'
      ? 'platform_draft'
      : 'studio'
    executorAgent.value = src.executor?.agent || 'auto'

    topicMode.value = src.topicMode || (executionMode.value === 'once' ? 'single_topic' : 'auto')
    fillEnabled.value = !!src.topicPolicy?.fillEnabled
    sources.value = [...(src.topicPolicy?.sources || ['user', 'brand_kb', 'high_perf', 'benchmark', 'hot', 'original'])]
    requireExternal.value = !!src.topicPolicy?.requireExternal
    keywords.value = (src.topicPolicy?.keywords || src.queue?.keywords || []).join('、')
    limitMinutes.value = src.advanced?.limitMinutes ?? src.limitMinutes ?? 40
    maxRetries.value = src.advanced?.maxRetries ?? 2
    maxConsecutiveFailures.value = src.advanced?.maxConsecutiveFailures ?? 3
    catchupPolicy.value = src.advanced?.catchupPolicy || 'merge'
  } else {
    id.value = ''
    name.value = ''
    goal.value = ''
    executionMode.value = 'once'
    brand.value = ''
    form.value = 'image'
    creationMethod.value = 'original'
    contentType.value = '知识科普'
    productPlacement.value = 'none'
    productPromoDetails.value = ''
    perAccountAdapt.value = false
    singleTopic.value = ''
    freqType.value = 'daily'
    intervalDays.value = 2
    days.value = [1, 2, 3, 4, 5, 6, 7]
    atList.value = ['09:00']
    timezone.value = 'Asia/Shanghai'
    templateMode.value = 'auto'
    templateKey.value = rankedCardTemplates.value[0]?.key || ''
    templateTheme.value = ''
    templatePages.value = 5
    includeClosing.value = false
    videoTemplateKey.value = ''
    pickedAccounts.value = []
    pickedGroups.value = []
    deliveryMode.value = 'studio'
    executorAgent.value = 'auto'
    topicMode.value = 'single_topic'
    fillEnabled.value = false
    sources.value = ['user', 'brand_kb', 'high_perf', 'benchmark', 'hot', 'original']
    requireExternal.value = false
    keywords.value = ''
    limitMinutes.value = 40
    maxRetries.value = 2
    maxConsecutiveFailures.value = 3
    catchupPolicy.value = 'merge'
  }
}

watch(
  () => [props.open, props.initial?.id],
  () => {
    if (props.open) initFrom(props.initial)
  },
  { immediate: true },
)

async function handleSmartParse() {
  if (!goal.value.trim() || !props.onParseIntent) return
  parsingIntent.value = true
  intentNotice.value = ''
  err.value = ''
  try {
    const res = await props.onParseIntent(goal.value.trim())
    const rec = res?.recommendation
    if (!res?.ok || !rec) {
      intentNotice.value = t('delegation.formModal.smartFailed')
      return
    }
    if (rec.name) name.value = rec.name
    if (rec.executionMode) executionMode.value = rec.executionMode
    if (rec.form) form.value = rec.form
    if (rec.creationConfig?.contentType) contentType.value = rec.creationConfig.contentType
    if (rec.creationConfig?.creationMethod) creationMethod.value = rec.creationConfig.creationMethod
    if (rec.creationConfig?.productPlacement) productPlacement.value = rec.creationConfig.productPlacement
    if (rec.brand) brand.value = rec.brand
    if (rec.creationConfig?.singleTopic) singleTopic.value = rec.creationConfig.singleTopic
    if (rec.frequency && rec.executionMode === 'recurring') {
      freqType.value = rec.frequency.type === 'weekly' || rec.frequency.type === 'interval' ? rec.frequency.type : 'daily'
      if (rec.frequency.at?.length) atList.value = [...rec.frequency.at]
      if (rec.frequency.days?.length) days.value = [...rec.frequency.days]
      if (rec.frequency.intervalDays) intervalDays.value = rec.frequency.intervalDays
    }
    if (rec.template?.key) {
      templateMode.value = 'manual'
      templateKey.value = rec.template.key
    }
    if (rec.template?.videoTemplateKey) {
      videoTemplateKey.value = rec.template.videoTemplateKey
    }
    if (rec.template?.includeClosing !== undefined) {
      includeClosing.value = !!rec.template.includeClosing
    }
    if (Array.isArray(rec.accounts)) pickedAccounts.value = [...rec.accounts]
    if (rec.deliveryMode) deliveryMode.value = rec.deliveryMode
    if (rec.topicMode) topicMode.value = rec.topicMode
    intentHighlights.value = Array.isArray(rec.highlights) ? rec.highlights : []
    intentNotice.value = t('delegation.formModal.smartApplied')
  } finally {
    parsingIntent.value = false
  }
}

function selectExecutionMode(m: ExecutionMode) {
  executionMode.value = m
  if (m === 'recurring' && topicMode.value === 'single_topic') {
    topicMode.value = 'auto'
  } else if (m === 'once' && topicMode.value === 'auto') {
    topicMode.value = 'single_topic'
  }
}

function selectPlacement(p: ProductPlacement) {
  productPlacement.value = p
  if (p !== 'none' && !brand.value && productProfiles[0]?.name) {
    brand.value = productProfiles[0].name
  }
  includeClosing.value = p !== 'none'
}

function toggleDay(d: number) {
  const s = new Set(days.value)
  if (s.has(d)) s.delete(d)
  else s.add(d)
  days.value = [...s].sort((a, b) => a - b)
}

function addTime() {
  const v = newAt.value.trim()
  if (!/^\d{2}:\d{2}$/.test(v)) return
  if (!atList.value.includes(v)) {
    atList.value = [...atList.value, v].sort()
  }
}

function removeTime(tm: string) {
  if (atList.value.length <= 1) return
  atList.value = atList.value.filter((x) => x !== tm)
}

function toggleAccount(accId: string) {
  const s = new Set(pickedAccounts.value)
  if (s.has(accId)) s.delete(accId)
  else s.add(accId)
  pickedAccounts.value = [...s]
}

function toggleGroup(gId: string) {
  const s = new Set(pickedGroups.value)
  if (s.has(gId)) s.delete(gId)
  else s.add(gId)
  pickedGroups.value = [...s]
}

function toggleSource(sId: 'user' | 'brand_kb' | 'high_perf' | 'benchmark' | 'hot' | 'original') {
  const s = new Set(sources.value)
  if (s.has(sId)) {
    if (s.size <= 1) return
    s.delete(sId)
  } else {
    s.add(sId)
  }
  sources.value = [...s]
}

async function submit(runTrial = false) {
  err.value = ''
  if (!goal.value.trim()) {
    err.value = t('delegation.formModal.errGoal')
    return
  }
  const finalName = name.value.trim() || goal.value.trim().slice(0, 18)
  if (!finalName) {
    err.value = t('delegation.formModal.errName')
    return
  }
  if (productPlacement.value !== 'none' && !brand.value) {
    err.value = t('delegation.formModal.errBrand')
    return
  }
  if (deliveryMode.value === 'platform_draft' && !pickedAccounts.value.length && !pickedGroups.value.length) {
    err.value = t('delegation.formModal.errAccounts')
    return
  }

  saving.value = true
  try {
    if (form.value === 'image' && templateMode.value === 'manual' && templateKey.value) {
      recordTemplateUse(templateKey.value)
    }

    const effectiveDays = executionMode.value === 'once'
      ? []
      : (freqType.value === 'weekly' ? days.value : [1, 2, 3, 4, 5, 6, 7])
    const kw = keywords.value.split(/[\s、,，]+/).map((x) => x.trim()).filter(Boolean)

    const payload: Partial<Delegation> = {
      ...(id.value ? { id: id.value } : {}),
      name: finalName.slice(0, 24),
      goal: goal.value.trim(),
      brief: goal.value.trim(),
      executionMode: executionMode.value,
      brand: productPlacement.value === 'none' ? '' : brand.value,
      form: form.value,
      status: id.value ? (props.initial?.status || 'paused') : 'paused',
      enabled: id.value ? props.initial?.enabled !== false : false,
      timezone: timezone.value,
      frequency: executionMode.value === 'once'
        ? { type: 'once', at: [], days: [], intervalDays: 1, timezone: timezone.value }
        : {
            type: freqType.value,
            at: atList.value,
            days: effectiveDays,
            intervalDays: freqType.value === 'interval' ? Math.max(1, intervalDays.value) : 1,
            timezone: timezone.value,
          },
      at: executionMode.value === 'once' ? [] : atList.value,
      days: effectiveDays,
      template: {
        mode: templateMode.value,
        key: templateMode.value === 'manual' ? templateKey.value : '',
        layout: '',
        theme: templateTheme.value,
        pages: Math.max(1, Math.min(12, Number(templatePages.value) || 5)),
        includeClosing: includeClosing.value,
        videoTemplateKey: videoTemplateKey.value,
      },
      creationConfig: {
        creationMethod: creationMethod.value,
        contentType: contentType.value,
        productPlacement: productPlacement.value,
        productPromoDetails: productPromoDetails.value.trim(),
        contentTemplateKey: contentType.value,
        perAccountAdapt: perAccountAdapt.value,
        singleTopic: singleTopic.value.trim(),
      },
      creationGroupId: delegationCreation.value.groupId,
      accounts: pickedAccounts.value,
      accountGroups: pickedGroups.value,
      deliveryMode: deliveryMode.value,
      executor: { agent: executorAgent.value },
      topicMode: topicMode.value,
      topicPolicy: {
        sources: requireExternal.value ? sources.value.filter((s) => s !== 'original') : sources.value,
        allowOriginal: !requireExternal.value && sources.value.includes('original'),
        requireExternal: requireExternal.value,
        keywords: kw,
        fillEnabled: fillEnabled.value,
      },
      advanced: {
        limitMinutes: limitMinutes.value,
        maxRetries: maxRetries.value,
        maxConsecutiveFailures: maxConsecutiveFailures.value,
        catchupPolicy: catchupPolicy.value,
      },
    }

    const res = await props.onSave(payload, { runTrial })
    if (!res?.ok) {
      err.value = res?.error || t('delegation.formModal.errSave')
      return
    }
    emit('saved', res, !id.value)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="open" class="modal modal--center" @click.self="emit('close')">
    <div class="card modal-card relative z-10 max-w-2xl max-h-[88vh]">
      <header class="flex shrink-0 items-center justify-between border-b border-line px-6 py-4">
        <h3 class="text-[15px] font-semibold text-ink">{{ isEditing ? t('delegation.formModal.titleEdit') : t('delegation.formModal.titleCreate') }}</h3>
        <button type="button" class="btn-ghost !h-8 !w-8 !p-0" :title="t('common.close')" :aria-label="t('common.close')" @click="emit('close')">
          <X :size="18" />
        </button>
      </header>

      <div class="modal-body space-y-5 px-6 py-5">
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.goalLabel') }}</span>
            <button
              v-if="onParseIntent"
              type="button"
              class="btn !h-7 !px-2.5 text-xs"
              :disabled="parsingIntent || !goal.trim()"
              @click="handleSmartParse"
            >
              <LoaderCircle v-if="parsingIntent" :size="13" class="animate-spin" />
              <Sparkles v-else :size="13" />
              {{ parsingIntent ? t('delegation.formModal.smartParsing') : t('delegation.formModal.smartParseBtn') }}
            </button>
          </div>
          <textarea
            v-model="goal"
            rows="3"
            class="input w-full resize-none leading-relaxed"
            :placeholder="t('delegation.formModal.goalPlaceholder')"
          />
          <div v-if="intentNotice" class="flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
            <span class="font-medium text-accent">{{ intentNotice }}</span>
            <span v-for="hi in intentHighlights" :key="hi" class="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-ink-2">{{ hi }}</span>
          </div>
        </div>

        <div class="grid gap-3.5 sm:grid-cols-3">
          <div>
            <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.execModeLabel') }}</span>
            <div class="mt-1.5 flex gap-1.5">
              <button type="button" class="seg flex-1 !py-2" :class="executionMode === 'once' && 'is-selected'" @click="selectExecutionMode('once')">
                {{ t('delegation.execMode.once') }}
              </button>
              <button type="button" class="seg flex-1 !py-2" :class="executionMode === 'recurring' && 'is-selected'" @click="selectExecutionMode('recurring')">
                {{ t('delegation.execMode.recurring') }}
              </button>
            </div>
          </div>

          <label>
            <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.nameLabel') }}</span>
            <input v-model="name" class="input mt-1.5 w-full" :placeholder="t('delegation.formModal.namePlaceholder')" />
          </label>

          <div>
            <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.formLabel') }}</span>
            <div class="mt-1.5 flex gap-1.5">
              <button type="button" class="seg flex-1 !py-2" :class="form === 'image' && 'is-selected'" @click="form = 'image'">{{ t('delegation.form.text') }}</button>
              <button type="button" class="seg flex-1 !py-2" :class="form === 'video' && 'is-selected'" @click="form = 'video'">{{ t('delegation.form.video') }}</button>
            </div>
          </div>
        </div>

        <div class="grid gap-3.5 sm:grid-cols-12">
          <div class="sm:col-span-4">
            <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.contentTypeLabel') }}</span>
            <SelectMenu v-model="contentType" class="mt-1.5 w-full" :options="contentTypeOptions" :label="t('delegation.formModal.contentTypeLabel')" />
          </div>

          <div class="sm:col-span-8">
            <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.placementLabel') }}</span>
            <div class="mt-1.5 flex gap-1">
              <button type="button" class="seg flex-1 whitespace-nowrap !px-2 !py-2 text-xs" :class="productPlacement === 'none' && 'is-selected'" @click="selectPlacement('none')">{{ t('delegation.placement.none') }}</button>
              <button type="button" class="seg flex-1 whitespace-nowrap !px-2 !py-2 text-xs" :class="productPlacement === 'natural' && 'is-selected'" @click="selectPlacement('natural')">{{ t('delegation.placement.natural') }}</button>
              <button type="button" class="seg flex-1 whitespace-nowrap !px-2 !py-2 text-xs" :class="productPlacement === 'focused' && 'is-selected'" @click="selectPlacement('focused')">{{ t('delegation.placement.focused') }}</button>
            </div>
          </div>

          <div v-if="productPlacement !== 'none'" class="sm:col-span-12">
            <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.brandLabel') }}</span>
            <SelectMenu v-model="brand" class="mt-1.5 w-full" :options="brandOptions" :placeholder="t('delegation.formModal.brandPlaceholder')" :label="t('delegation.formModal.brandLabel')" />
          </div>
        </div>

        <section v-if="executionMode === 'recurring'" class="space-y-3 border-t border-line pt-5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-section text-ink">{{ t('delegation.formModal.freqTitle') }}</span>
            <SelectMenu v-model="timezone" class="w-56" :options="TIMEZONE_OPTIONS" :label="t('delegation.formModal.timezoneLabel')" />
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <div class="flex gap-1">
              <button type="button" class="seg" :class="freqType === 'daily' && 'is-selected'" @click="freqType = 'daily'">{{ t('delegation.formModal.freqDaily') }}</button>
              <button type="button" class="seg" :class="freqType === 'weekly' && 'is-selected'" @click="freqType = 'weekly'">{{ t('delegation.formModal.freqWeekly') }}</button>
              <button type="button" class="seg" :class="freqType === 'interval' && 'is-selected'" @click="freqType = 'interval'">{{ t('delegation.formModal.freqInterval') }}</button>
            </div>
            <label v-if="freqType === 'interval'" class="ml-2 flex items-center gap-1.5 text-sm text-ink-2">
              {{ t('delegation.formModal.intervalPrefix') }}
              <input v-model.number="intervalDays" type="number" min="1" max="30" class="input !w-16 !px-2 text-center tabular-nums" />
              {{ t('delegation.formModal.intervalSuffix') }}
            </label>
          </div>

          <div v-if="freqType === 'weekly'" class="flex flex-wrap gap-1.5">
            <button
              v-for="i in 7" :key="i" type="button"
              class="chip" :class="days.includes(i) && 'is-selected'"
              @click="toggleDay(i)"
            >
              {{ t('delegation.formModal.dayLabel', { d: t(`delegation.dow.${i}`) }) }}
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span v-for="tm in atList" :key="tm" class="chip is-selected gap-1.5 tabular-nums">
              {{ tm }}
              <button v-if="atList.length > 1" type="button" class="text-ink-3 hover:text-ink" :aria-label="t('delegation.formModal.removeTimeLabel')" @click="removeTime(tm)">
                <X :size="13" />
              </button>
            </span>
            <div class="flex items-center gap-1.5">
              <input v-model="newAt" type="time" class="input !w-28 !px-2.5 !py-1.5 text-xs tabular-nums" />
              <button type="button" class="btn-ghost !h-8 !w-8 !p-0" :title="t('delegation.formModal.addTimeTitle')" :aria-label="t('delegation.formModal.addTimeTitle')" @click="addTime">
                <Plus :size="13" />
              </button>
            </div>
          </div>
        </section>

        <section class="space-y-3 border-t border-line pt-5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-section text-ink">{{ form === 'image' ? t('delegation.formModal.imageTemplate') : t('delegation.formModal.videoTemplate') }}</span>
            <div v-if="form === 'image'" class="flex gap-1">
              <button type="button" class="seg" :class="templateMode === 'auto' && 'is-selected'" @click="templateMode = 'auto'">{{ t('delegation.formModal.templateAuto') }}</button>
              <button type="button" class="seg" :class="templateMode === 'manual' && 'is-selected'" @click="templateMode = 'manual'">{{ t('delegation.formModal.templateManual') }}</button>
            </div>
          </div>

          <template v-if="form === 'image'">
            <div v-if="templateMode === 'manual'" class="grid max-h-48 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
              <button
                v-for="tpl in rankedCardTemplates" :key="tpl.key" type="button"
                class="flex flex-col rounded-lg border p-2.5 text-left transition-colors"
                :class="templateKey === tpl.key ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface-2 hover:border-line-strong'"
                @click="templateKey = tpl.key"
              >
                <div class="flex items-center justify-between gap-1">
                  <span class="truncate text-xs font-medium text-ink">{{ tpl.label }}</span>
                  <span class="flex items-center gap-1">
                    <span v-if="isFrequentTemplate(tpl.key)" class="rounded bg-surface px-1.5 py-0.5 text-[10px] text-ink-3">{{ t('delegation.formModal.frequent') }}</span>
                    <button
                      type="button"
                      class="p-0.5 text-ink-3 hover:text-ink"
                      :title="isFavoriteTemplate(tpl.key) ? t('delegation.formModal.unfavorite') : t('delegation.formModal.favorite')"
                      @click.stop="toggleFavoriteTemplate(tpl.key)"
                    >
                      <Bookmark :size="13" :style="isFavoriteTemplate(tpl.key) ? { color: 'var(--app-chart-3)' } : undefined" />
                    </button>
                  </span>
                </div>
                <span class="mt-1 text-aux text-ink-3">{{ t('delegation.formModal.templateMeta', { pages: tpl.pages || 5, shape: tpl.shape?.[0] || tpl.contentType }) }}</span>
              </button>
            </div>

            <div class="grid gap-3.5 sm:grid-cols-3">
              <div>
                <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.themeLabel') }}</span>
                <SelectMenu v-model="templateTheme" class="mt-1.5 w-full" :options="themeOptions" :label="t('delegation.formModal.themeLabel')" />
              </div>
              <label>
                <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.pagesLabel') }}</span>
                <input v-model.number="templatePages" type="number" min="1" max="12" class="input mt-1.5 w-full tabular-nums" />
              </label>
              <label class="flex cursor-pointer items-center gap-2 pt-6 text-sm text-ink-2">
                <input v-model="includeClosing" type="checkbox" class="h-4 w-4 accent-[var(--app-accent)]" />
                {{ t('delegation.formModal.closingLabel') }}
              </label>
            </div>
          </template>

          <template v-else>
            <SelectMenu v-model="videoTemplateKey" class="w-full" :options="videoTplOptions" :placeholder="t('delegation.formModal.videoTemplatePlaceholder')" :label="t('delegation.formModal.videoTemplate')" />
          </template>
        </section>

        <section class="space-y-3 border-t border-line pt-5">
          <span class="text-section text-ink">{{ t('delegation.formModal.accountsDeliveryTitle') }}</span>

          <div class="grid gap-3.5 sm:grid-cols-2">
            <div>
              <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.deliveryLabel') }}</span>
              <div class="mt-1.5 flex gap-1">
                <button type="button" class="seg flex-1 !px-2 text-xs" :class="deliveryMode === 'studio' && 'is-selected'" @click="deliveryMode = 'studio'">{{ t('delegation.formModal.deliveryStudio') }}</button>
                <button type="button" class="seg flex-1 !px-2 text-xs" :class="deliveryMode === 'platform_draft' && 'is-selected'" @click="deliveryMode = 'platform_draft'">{{ t('delegation.formModal.deliveryDraft') }}</button>
              </div>
            </div>
            <div>
              <span class="text-xs font-medium text-ink-2">{{ t('delegation.formModal.executorLabel') }}</span>
              <SelectMenu v-model="executorAgent" class="mt-1.5 w-full" :options="executorOptions" :label="t('delegation.formModal.executorLabel')" />
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span class="text-sm">{{ t('creationSettings.creationGroup') }}</span>
            <CreationSelectors v-model="delegationCreation" fixed-form fixed-brand fixed-platform />
          </div>
          <span class="text-sm">{{ t('creationSettings.publishAccount') }}</span>
          <div v-if="accountGroups.length" class="flex flex-wrap gap-1.5 pt-1">
            <button
              v-for="g in accountGroups" :key="g.id" type="button"
              class="chip" :class="pickedGroups.includes(g.id) && 'is-selected'"
              @click="toggleGroup(g.id)"
            >
              {{ t('delegation.formModal.groupChip', { name: g.name, n: accountsInGroup(g.id).length }) }}
            </button>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="a in accounts" :key="a.id" type="button"
              class="chip" :class="pickedAccounts.includes(a.id) && 'is-selected'"
              @click="toggleAccount(a.id)"
            >
              <AccountAvatar :src="avatarOf(a)" :platform="a.platform" :size="18" />
              {{ a.nickname || a.platform }}
            </button>
          </div>

          <label v-if="showPerAccountToggle" class="flex cursor-pointer items-center gap-2 text-xs text-ink-2">
            <input v-model="perAccountAdapt" type="checkbox" class="h-3.5 w-3.5 accent-[var(--app-accent)]" />
            {{ t('delegation.formModal.perAccountAdaptLabel') }}
          </label>
        </section>

        <details class="rounded-lg bg-surface-2 px-4 py-3">
          <summary class="flex cursor-pointer items-center justify-between text-xs font-medium text-ink-2">
            <span>{{ t('delegation.formModal.advancedTitle') }}</span>
            <ChevronDown :size="15" />
          </summary>
          <div class="mt-3.5 space-y-3.5 border-t border-line pt-3.5">
            <div class="grid gap-3 sm:grid-cols-2">
              <div>
                <span class="text-aux text-ink-3">{{ t('delegation.formModal.creationMethodLabel') }}</span>
                <div class="mt-1 flex gap-1">
                  <button type="button" class="seg flex-1 !py-1.5 text-xs" :class="creationMethod === 'original' && 'is-selected'" @click="creationMethod = 'original'">{{ t('delegation.creationMethod.original') }}</button>
                  <button type="button" class="seg flex-1 !py-1.5 text-xs" :class="creationMethod === 'reference' && 'is-selected'" @click="creationMethod = 'reference'">{{ t('delegation.creationMethod.reference') }}</button>
                  <button type="button" class="seg flex-1 !py-1.5 text-xs" :class="creationMethod === 'adapt' && 'is-selected'" @click="creationMethod = 'adapt'">{{ t('delegation.creationMethod.adapt') }}</button>
                </div>
              </div>
              <div>
                <span class="text-aux text-ink-3">{{ t('delegation.formModal.topicModeLabel') }}</span>
                <div class="mt-1 flex gap-1">
                  <button type="button" class="seg flex-1 !py-1.5 text-xs" :class="topicMode === 'single_topic' && 'is-selected'" @click="topicMode = 'single_topic'">{{ t('delegation.topicMode.single_topic') }}</button>
                  <button type="button" class="seg flex-1 !py-1.5 text-xs" :class="topicMode === 'queue' && 'is-selected'" @click="topicMode = 'queue'">{{ t('delegation.topicMode.queue') }}</button>
                  <button type="button" class="seg flex-1 !py-1.5 text-xs" :class="topicMode === 'auto' && 'is-selected'" @click="topicMode = 'auto'">{{ t('delegation.topicMode.auto') }}</button>
                </div>
              </div>
            </div>

            <label v-if="productPlacement !== 'none'" class="block">
              <span class="text-aux text-ink-3">{{ t('delegation.formModal.promoDetailsLabel') }}</span>
              <input v-model="productPromoDetails" class="input mt-1 w-full text-xs" :placeholder="t('delegation.formModal.promoDetailsPlaceholder')" />
            </label>

            <div>
              <span class="text-aux text-ink-3">{{ t('delegation.formModal.sourcesLabel') }}</span>
              <div class="mt-1.5 flex flex-wrap gap-1.5">
                <button
                  v-for="src in TOPIC_SOURCES" :key="src.id" type="button"
                  class="chip" :class="sources.includes(src.id) && 'is-selected'"
                  @click="toggleSource(src.id)"
                >
                  {{ src.label }}
                </button>
              </div>
              <div class="mt-2.5 space-y-1.5">
                <label class="flex cursor-pointer items-center gap-2 text-xs text-ink-2">
                  <input v-model="fillEnabled" type="checkbox" class="h-3.5 w-3.5 accent-[var(--app-accent)]" />
                  {{ t('delegation.formModal.fillEnabledLabel') }}
                </label>
                <label class="flex cursor-pointer items-center gap-2 text-xs text-ink-2">
                  <input v-model="requireExternal" type="checkbox" class="h-3.5 w-3.5 accent-[var(--app-accent)]" />
                  {{ t('delegation.formModal.requireExternal') }}
                </label>
              </div>
            </div>

            <label class="block">
              <span class="text-aux text-ink-3">{{ t('delegation.formModal.keywordsLabel') }}</span>
              <input v-model="keywords" class="input mt-1 w-full text-xs" :placeholder="t('delegation.formModal.keywordsPlaceholder')" />
            </label>

            <div class="grid gap-3 sm:grid-cols-4">
              <label>
                <span class="text-aux text-ink-3">{{ t('delegation.formModal.limitLabel') }}</span>
                <input v-model.number="limitMinutes" type="number" min="15" max="120" class="input mt-1 w-full text-xs tabular-nums" />
              </label>
              <label>
                <span class="text-aux text-ink-3">{{ t('delegation.formModal.retriesLabel') }}</span>
                <input v-model.number="maxRetries" type="number" min="0" max="5" class="input mt-1 w-full text-xs tabular-nums" />
              </label>
              <label>
                <span class="text-aux text-ink-3">{{ t('delegation.formModal.failThreshold') }}</span>
                <input v-model.number="maxConsecutiveFailures" type="number" min="1" max="10" class="input mt-1 w-full text-xs tabular-nums" />
              </label>
              <div>
                <span class="text-aux text-ink-3">{{ t('delegation.formModal.catchupLabel') }}</span>
                <div class="mt-1 flex gap-1">
                  <button type="button" class="seg flex-1 !py-1.5 text-xs" :class="catchupPolicy === 'merge' && 'is-selected'" @click="catchupPolicy = 'merge'">{{ t('delegation.formModal.catchupMerge') }}</button>
                  <button type="button" class="seg flex-1 !py-1.5 text-xs" :class="catchupPolicy === 'skip' && 'is-selected'" @click="catchupPolicy = 'skip'">{{ t('delegation.formModal.catchupSkip') }}</button>
                </div>
              </div>
            </div>
          </div>
        </details>
      </div>

      <footer class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-6 py-4">
        <p v-if="err" class="w-full text-xs text-[var(--app-danger-text)]">{{ err }}</p>
        <button
          v-if="!isEditing"
          type="button"
          class="btn btn-primary"
          :disabled="saving"
          @click="submit(true)"
        >
          <LoaderCircle v-if="saving" :size="15" class="animate-spin" />
          {{ saving ? t('delegation.formModal.submitting') : t('delegation.formModal.submitTrial') }}
        </button>
        <button
          type="button"
          :class="isEditing ? 'btn btn-primary' : 'btn'"
          :disabled="saving"
          @click="submit(false)"
        >
          <LoaderCircle v-if="saving && isEditing" :size="15" class="animate-spin" />
          {{ isEditing ? t('delegation.formModal.saveSettings') : t('delegation.formModal.saveConfig') }}
        </button>
        <button type="button" class="btn-ghost ml-auto" @click="emit('close')">{{ t('common.cancel') }}</button>
      </footer>
    </div>
  </div>
</template>
