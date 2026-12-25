<script setup lang="ts">
import { agentChoice, agentModel, agentEffort } from '../lib/agentChoice'
import { startCloneJob, type CloneFailHint } from '../lib/useCloneJob'
import AgentSelect from './AgentSelect.vue'
import CreationSelectors from './CreationSelectors.vue'
import { useCreationGroup, type CreationSelection } from '../lib/creationSelection'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { accounts, isGuest, isRemote, lessonEntries, platformLabel, products, productByName, selectableCardTemplates, settingsPanel, type ReadingAnalysis } from '../data/store'
import { useI18n } from 'vue-i18n'
import { isFavoriteTemplate, isFrequentTemplate, rankTemplates } from '../lib/templatePreferences'
import { buildClonePrompt } from '../lib/clonePrompt'
import { useToast } from '../lib/useToast'
import { copyToClipboard } from '../utils/clipboard'
import PlatformLogo from './PlatformLogo.vue'
import SelectMenu from './SelectMenu.vue'
import {
  Check as IconCheck,
  ChevronDown as IconChevronDown,
  ChevronLeft as IconChevronLeft,
  ChevronRight as IconChevronRight,
  CircleAlert as IconCircleAlert,
  Copy as IconCopy,
  ImageOff as IconImageOff,
  LoaderCircle as IconLoaderCircle,
  Settings2 as IconSettings2,
  WandSparkles as IconWandSparkles,
  X as IconX,
} from 'lucide-vue-next'


type Form = 'image' | 'video'

const props = defineProps<{
  recreate?: {
    topicRel: string
    draftRels: string[]
    form: Form
    product: string
    template: string
    goal?: string
    fidelity?: string
  }
  source: {
    file: string
    title: string
    platform: string
    
    format?: string
    author?: string
    likes?: string | null
    collects?: string | null
    comments?: string | null
    coverImage?: string
    images?: string[]
    
    video?: string
    
    script?: string
    analysis?: ReadingAnalysis | null
  }
}>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'applied'): void }>()
const { t } = useI18n()

const failHint = ref<CloneFailHint | null>(null)
const isQuotaIssue = computed(() => failHint.value?.code === 'llm_balance')
const starting = ref(false)
const modalTitle = computed(() => props.recreate ? t('cloneViral.titleRecreate') : t('cloneViral.title'))

function openModelSettings() {
  settingsPanel.value = 'engine'
  emit('close')
}

const pick = ref({
  product: props.recreate?.product || '',
  
  noBrand: !props.recreate?.product,
  form: props.recreate?.form || (props.source.format === 'video' ? 'video' : 'image'),
  goal: props.recreate?.goal === 'sale' || props.recreate?.goal === 'trust' ? props.recreate.goal : 'lead',
  fidelity: props.recreate?.fidelity === 'loose' ? 'loose' : 'align',
  
  template: props.recreate?.template || '',
})

const FORMS = computed<[Form, string][]>(() => [['image', t('cloneViral.formImage')], ['video', t('cloneViral.formVideo')]])
const GOALS = computed(() => [['lead', t('cloneViral.goalLead')], ['sale', t('cloneViral.goalSale')], ['trust', t('cloneViral.goalTrust')]] as const)
const FIDELITY = computed(() => [
  ['align', t('cloneViral.fidelityAlign'), '纯内容保留原题重点和段落顺序，正文重新写'],
  ['loose', t('cloneViral.fidelityLoose'), '只学它为什么有效，段落自己重排'],
] as const)


const scope = ref('all')
const cloneGroup = useCreationGroup()
const cloneCreation = computed<CreationSelection>({
  get: () => ({ groupId: cloneGroup.value, platform: scope.value === 'all' ? props.source.platform : scope.value, form: pick.value.form, brandName: pick.value.product }),
  set: (value) => { cloneGroup.value = value.groupId },
})
const platformOptions = computed(() => [...new Set(accounts.map((a) => a.platform).filter(Boolean))])
const scopeOptions = computed(() => [
  { value: 'all', label: t('cloneViral.scopeAll') },
  ...platformOptions.value.map((p) => ({ value: p, label: p })),
])
const scopeAccountIds = computed(() => {
  if (props.recreate) {
    return [...new Set(props.recreate.draftRels.map((rel) => rel.split('/')[3]).filter(Boolean))]
  }
  if (scope.value === 'all') return accounts.map((a) => a.id)
  return accounts.filter((a) => a.platform === scope.value).map((a) => a.id)
})


const brandOpen = ref(false)
const brandOptions = computed(() => products.map((name) => ({ name, logo: productByName(name)?.logo || '' })))
const brandLabel = computed(() => (pick.value.noBrand ? t('cloneViral.brandNo') : pick.value.product || t('cloneViral.brandAuto')))
const brandLogo = computed(() => (pick.value.noBrand ? '' : productByName(pick.value.product)?.logo || ''))
const logoSrc = (path: string) => `/__chat-image?f=${encodeURIComponent(path)}`
function selectBrand(product: string, noBrand: boolean) {
  pick.value.product = product
  pick.value.noBrand = noBrand
  brandOpen.value = false
}


const templateView = ref('frequent')
const templateOptions = computed(() => rankTemplates(selectableCardTemplates()
  .filter((t) => t.kind !== 'reference' && (!t.brand || (!pick.value.noBrand && t.brand.name === pick.value.product)))))
const visibleTemplates = computed(() => {
  const rows = templateOptions.value
  if (templateView.value === 'all') return rows
  if (templateView.value === 'favorites') return rows.filter((t) => isFavoriteTemplate(t.key))
  const used = rows.filter((t) => isFrequentTemplate(t.key))
  const preferred = used.length ? rankTemplates(used, true) : rows.slice(0, 5)
  const selected = rows.find((t) => t.key === pick.value.template)
  return selected && !preferred.includes(selected) ? [selected, ...preferred] : preferred
})
watch(templateOptions, (rows) => {
  if (pick.value.template && !rows.some((t) => t.key === pick.value.template)) pick.value.template = ''
}, { immediate: true })
const templateLabel = computed(() =>
  templateOptions.value.find((t) => t.key === pick.value.template)?.label || t('cloneViral.brandAuto'),
)


const clip = computed(() => props.source.video || '')
const pages = computed(() => {
  const list = (props.source.images || []).filter(Boolean)
  if (list.length) return list
  return props.source.coverImage ? [props.source.coverImage] : []
})
const page = ref(0)
const shownPage = computed(() => pages.value[Math.min(page.value, pages.value.length - 1)] || '')
const flip = (d: number) => { page.value = Math.max(0, Math.min(pages.value.length - 1, page.value + d)) }


const { toast } = useToast()
const promptCopied = ref(false)
let promptCopiedTimer: ReturnType<typeof setTimeout> | undefined

async function copyPrompt() {
  const script = String(props.source.script || '').trim()
  if (!script) {
    toast(t('cloneViral.toastNoScript'), 'fail')
    return
  }
  const goalText = GOALS.value.find(([v]) => v === pick.value.goal)?.[1] || ''
  const fid = FIDELITY.value.find(([v]) => v === pick.value.fidelity) || FIDELITY.value[0]
  const noBrand = pick.value.noBrand
  const brand = noBrand ? '' : pick.value.product.trim()
  const facts = (!noBrand && brand ? productByName(brand)?.facts : undefined) || []
  const accountIds = scopeAccountIds.value
  try {
    await copyToClipboard(buildClonePrompt({
      script,
      title: props.source.title,
      platform: props.source.platform,
      likes: props.source.likes,
      collects: props.source.collects,
      comments: props.source.comments,
      analysis: props.source.analysis || null,
      notePath: props.source.file,
      form: pick.value.form,
      goal: goalText,
      fidelity: fid[1],
      fidelityHint: fid[2],
      noBrand,
      product: brand,
      productFacts: facts.map(String),
      template: pick.value.form === 'image' ? templateOptions.value.find((t) => t.key === pick.value.template) : undefined,
      accountIds,
      recreate: props.recreate,
      recentLessons: accountIds.flatMap((id) => {
        const lesson = lessonEntries.find((item) => item.account === id && item.nextAction)
        return lesson ? [`- ${id}｜${lesson.title} · ${lesson.nextAction}`] : []
      }),
    }))
    promptCopied.value = true
    clearTimeout(promptCopiedTimer)
    promptCopiedTimer = setTimeout(() => (promptCopied.value = false), 1800)
  } catch {
    toast(t('cloneViral.toastCopyFail'), 'fail')
  }
}

async function start() {
  if (starting.value) return
  starting.value = true
  failHint.value = null
  const payload = {
    file: props.source.file,
    ...pick.value,
    agentChoice: agentChoice.value,
    agentModel: agentModel.value,
    agentEffort: agentEffort.value,
    groupId: cloneCreation.value.groupId,
    platform: cloneCreation.value.platform,
    accountIds: scopeAccountIds.value,
    recreate: props.recreate && {
      topicRel: props.recreate.topicRel,
      draftRels: props.recreate.draftRels,
    },
  }
  const recreateTopicKey = props.recreate?.topicRel
    ? String(props.recreate.topicRel).split('/').pop()?.replace(/\.md$/, '') || ''
    : ''
  const res = await startCloneJob({
    payload,
    mode: props.recreate ? 'recreate' : 'clone',
    sourceTitle: props.source.title,
    recreateTopicKey,
  })
  starting.value = false
  if (!res.ok) {
    failHint.value = res.hint
    return
  }
  // 启动后立即收起配置弹窗，由全局右下角悬浮条接管进度与结果流转
  emit('close')
}

function requestClose() {
  if (starting.value) return
  emit('close')
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') requestClose()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <div v-dialog="modalTitle" class="modal">
      <div class="absolute inset-0 bg-black/35" @click="requestClose" />
      <div class="card modal-card relative z-10 max-w-5xl">
        <div class="flex shrink-0 items-center justify-between gap-3 px-6 pt-4 pb-2">
          <div class="flex min-w-0 items-center gap-2 text-sm font-medium">
            {{ modalTitle }}
          </div>
          <button class="btn shrink-0 !px-2.5 !py-1" :title="t('cloneViral.closeEsc')" :aria-label="t('cloneViral.closeEsc')" @click="requestClose">
            <IconX :size="15" />
          </button>
        </div>

        <div class="modal-body px-6 pb-5">
          <div v-if="failHint" class="mb-4 flex items-center gap-2.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm">
            <IconCircleAlert :size="15" class="shrink-0 text-red-500" />
            <div class="min-w-0 flex-1">
              <span class="font-medium text-ink">{{ failHint.note }}</span>
              <span v-if="failHint.action" class="ml-1.5 text-ink-2">{{ failHint.action }}</span>
            </div>
            <button v-if="isQuotaIssue" type="button" class="btn shrink-0 !px-2.5 !py-1 text-xs" @click="openModelSettings">
              <IconSettings2 :size="13" />
              {{ t('cloneViral.openModelSettings') }}
            </button>
          </div>

          <div class="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
            <section class="flex min-w-0 flex-col gap-3">
              <div class="grid min-h-[360px] flex-1 place-items-center">
                <video
                  v-if="clip"
                  :src="clip"
                  controls
                  playsinline
                  preload="metadata"
                  class="max-h-[58vh] w-auto max-w-full rounded-xl bg-[#101014]"
                />
                <img v-else-if="shownPage" :src="shownPage" :alt="t('cloneViral.pageN', { n: page + 1 })" class="max-h-[58vh] w-auto max-w-full rounded-xl object-contain" />
                <div v-else class="flex flex-col items-center gap-2 text-ink-3">
                  <IconImageOff :size="28" />
                  <span class="text-sm">{{ t('cloneViral.noSourceImage') }}</span>
                </div>
              </div>

              <div v-if="!clip && pages.length > 1" class="flex items-center justify-center gap-2">
                <button class="btn shrink-0 !px-2 !py-1" :disabled="page === 0" :title="t('cloneViral.prevPage')" :aria-label="t('cloneViral.prevPage')" @click="flip(-1)">
                  <IconChevronLeft :size="15" />
                </button>
                <button
                  v-for="(u, i) in pages"
                  :key="u"
                  class="size-1.5 shrink-0 rounded-full transition-colors"
                  :class="i === page ? 'bg-accent' : 'bg-line-strong hover:bg-ink-3'"
                  :title="t('cloneViral.pageN', { n: i + 1 })"
                  :aria-label="t('cloneViral.viewPageN', { n: i + 1 })"
                  @click="page = i"
                />
                <button class="btn shrink-0 !px-2 !py-1" :disabled="page >= pages.length - 1" :title="t('cloneViral.nextPage')" :aria-label="t('cloneViral.nextPage')" @click="flip(1)">
                  <IconChevronRight :size="15" />
                </button>
              </div>

              <div class="mt-1">
                <p class="line-clamp-2 text-sm font-medium leading-6 text-ink">{{ source.title }}</p>
                <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-3">
                  <span class="flex items-center gap-1.5"><PlatformLogo :platform="platformLabel(source.platform)" :size="14" />{{ platformLabel(source.platform) }}</span>
                  <span v-if="source.author">{{ source.author }}</span>
                  <span v-if="source.likes" class="tabular-nums">{{ t('cloneViral.likes', { n: source.likes }) }}</span>
                </div>
              </div>
            </section>

            <section class="flex min-w-0 flex-col gap-5">
              <CreationSelectors v-model="cloneCreation" fixed-form fixed-platform fixed-brand :disabled="starting" />
              <div>
                <div class="mb-2 text-sm text-ink-3">{{ t('cloneViral.sectionForm') }}</div>
                <div class="flex flex-wrap gap-2">
                  <button
                    v-for="[v, lbl] in FORMS"
                    :key="v"
                    class="opt"
                    :class="pick.form === v && 'is-selected'"
                    :aria-pressed="pick.form === v"
                    @click="pick.form = v"
                  >{{ lbl }}</button>
                </div>
              </div>

              <div v-if="pick.form === 'image'">
                <div class="mb-2 flex items-baseline justify-between gap-2">
                  <span class="text-sm text-ink-3">{{ t('cloneViral.sectionTemplate') }}</span>
                  <span class="truncate text-sm text-ink-3">{{ templateLabel }}</span>
                </div>
                <div class="mb-2 flex items-center gap-1.5">
                  <button v-for="[key, label] in [['frequent', t('cloneViral.tplFrequent')], ['favorites', t('cloneViral.tplFavorites')], ['all', t('cloneViral.tplAll')]]"
                    :key="key" class="seg" :class="templateView === key && 'is-selected'"
                    :aria-pressed="templateView === key" @click="templateView = key || 'frequent'">{{ label }}</button>
                </div>
                <div class="hscroll flex gap-2 overflow-x-auto pb-2">
                  <button
                    class="tpl-tile shrink-0"
                    :class="!pick.template && 'is-selected'"
                    :title="t('cloneViral.brandAuto')"
                    :aria-label="t('cloneViral.autoTplAria')"
                    :aria-pressed="!pick.template"
                    @click="pick.template = ''"
                  >
                    <IconWandSparkles :size="18" class="text-ink-3" />
                    <span class="text-sm text-ink-3">{{ t('cloneViral.autoShort') }}</span>
                  </button>
                  <button
                    v-for="tpl in visibleTemplates"
                    :key="tpl.key"
                    class="tpl-tile shrink-0"
                    :class="pick.template === tpl.key && 'is-selected'"
                    :title="tpl.label"
                    :aria-label="t('cloneViral.tplAria', { label: tpl.label })"
                    :aria-pressed="pick.template === tpl.key"
                    @click="pick.template = tpl.key"
                  >
                    <img
                      v-if="tpl.thumb?.status === 'ready'"
                      :src="tpl.coverThumb || tpl.thumb?.url"
                      :alt="tpl.label"
                      class="size-full object-cover object-top"
                      loading="lazy"
                    />
                    <IconImageOff v-else :size="18" class="text-ink-3" />
                    <span v-if="pick.template === tpl.key" class="tpl-check"><IconCheck :size="13" /></span>
                  </button>
                </div>
              </div>

              <div>
                <div class="mb-2 text-sm text-ink-3">{{ t('cloneViral.sectionGoal') }}</div>
                <div class="flex flex-wrap gap-2">
                  <button
                    v-for="[v, lbl] in GOALS"
                    :key="v"
                    class="opt"
                    :class="pick.goal === v && 'is-selected'"
                    :aria-pressed="pick.goal === v"
                    @click="pick.goal = v"
                  >{{ lbl }}</button>
                </div>
              </div>

              <div>
                <div class="mb-2 text-sm text-ink-3">{{ t('cloneViral.sectionFidelity') }}</div>
                <div class="flex flex-wrap gap-2">
                  <button
                    v-for="[v, lbl] in FIDELITY"
                    :key="v"
                    class="opt"
                    :class="pick.fidelity === v && 'is-selected'"
                    :aria-pressed="pick.fidelity === v"
                    @click="pick.fidelity = v"
                  >{{ lbl }}</button>
                </div>
              </div>

              <div>
                <div class="mb-2 text-sm text-ink-3">{{ t('cloneViral.sectionBrand') }}</div>
                <div class="relative" @keydown.esc.stop.prevent="brandOpen = false">
                  <button
                    class="brand-trigger"
                    :class="brandOpen && 'is-open'"
                    aria-haspopup="listbox"
                    :aria-expanded="brandOpen"
                    @click="brandOpen = !brandOpen"
                  >
                    <img v-if="brandLogo" :src="logoSrc(brandLogo)" :alt="brandLabel" class="size-4 shrink-0 rounded object-contain" />
                    <IconWandSparkles v-else-if="!pick.noBrand && !pick.product" :size="15" class="shrink-0 text-ink-3" />
                    <span class="truncate">{{ brandLabel }}</span>
                    <IconChevronDown :size="13" class="ml-auto shrink-0 text-ink-3 transition-transform" :class="brandOpen && 'rotate-180'" />
                  </button>
                  <template v-if="brandOpen">
                    <div class="fixed inset-0 z-20" @click="brandOpen = false" />
                    <div
                      class="brand-menu absolute bottom-full left-0 right-0 z-30 mb-1 flex flex-col gap-0.5 rounded-lg border border-line bg-surface p-1.5 shadow-neo-lg"
                      role="listbox"
                      :aria-label="t('cloneViral.sectionBrand')"
                    >
                      <button
                        class="seg w-full !justify-start !gap-2 !px-2.5 !py-1.5 text-sm"
                        :class="pick.noBrand && 'is-selected'"
                        role="option"
                        :aria-selected="pick.noBrand"
                        @click="selectBrand('', true)"
                      >
                        <span class="truncate">{{ t('cloneViral.brandNo') }}</span>
                        <IconCheck v-if="pick.noBrand" :size="13" class="ml-auto shrink-0" />
                      </button>
                      <div class="brand-sep" />
                      <button
                        v-for="b in brandOptions"
                        :key="b.name"
                        class="seg w-full !justify-start !gap-2 !px-2.5 !py-1.5 text-sm"
                        :class="!pick.noBrand && pick.product === b.name && 'is-selected'"
                        role="option"
                        :aria-selected="!pick.noBrand && pick.product === b.name"
                        @click="selectBrand(b.name, false)"
                      >
                        <img v-if="b.logo" :src="logoSrc(b.logo)" :alt="b.name" class="size-4 shrink-0 rounded object-contain" />
                        <span class="truncate">{{ b.name }}</span>
                        <IconCheck v-if="!pick.noBrand && pick.product === b.name" :size="13" class="ml-auto shrink-0" />
                      </button>
                    </div>
                  </template>
                </div>
              </div>

              <div v-if="!recreate">
                <div class="mb-2 text-sm text-ink-3">{{ t('cloneViral.sectionPlatform') }}</div>
                <SelectMenu v-model="scope" class="w-full !py-1.5 text-sm" :options="scopeOptions" :label="t('cloneViral.sectionPlatform')" />
              </div>
            </section>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-2 border-t border-line px-6 py-3">
          <AgentSelect v-if="!isRemote && !isGuest" :disabled="starting" />
          <span class="flex-1" />
          <button
            class="btn shrink-0 !px-2.5 !py-1.5"
            :title="recreate ? t('cloneViral.copyRecreatePrompt') : t('cloneViral.copyPrompt')"
            :aria-label="recreate ? t('cloneViral.copyRecreatePrompt') : t('cloneViral.copyPrompt')"
            @click="copyPrompt"
          >
            <IconCheck v-if="promptCopied" :size="15" class="text-success" />
            <IconCopy v-else :size="15" />
          </button>
          <button class="btn btn-primary !px-4 !py-1.5" :disabled="starting" @click="start">
            <IconLoaderCircle v-if="starting" :size="15" class="animate-spin" />
            <IconWandSparkles v-else :size="15" />
            {{ t('cloneViral.start') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* 选项只有一套语言：细边圆角 pill，选中交给全站统一的 .is-selected。
   模板小卡与它同宽同高同圆角，混排时不出现第二种控件形状。 */
.opt {
  border: var(--app-border-w) solid var(--app-line);
  border-radius: 9999px;
  padding: 0.375rem 0.875rem;
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
  color: var(--app-ink-2);
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.12s ease, border-color 0.12s ease;
}
.opt:hover {
  color: var(--app-ink);
  border-color: var(--app-line-strong);
}

/* 品牌下拉：触发器是一条带边框的字段行，菜单往上开（品牌是右栏最后一项，往下会被弹层底裁掉） */
.brand-trigger {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 0.5rem;
  border: var(--app-border-w) solid var(--app-line);
  border-radius: var(--app-radius-md);
  padding: 0.375rem 0.75rem;
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
  color: var(--app-ink-2);
  cursor: pointer;
  transition: color 0.12s ease, border-color 0.12s ease;
}
.brand-trigger:hover,
.brand-trigger.is-open {
  color: var(--app-ink);
  border-color: var(--app-line-strong);
}
.brand-menu {
  max-height: 320px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--app-line-strong) transparent;
}
.brand-menu::-webkit-scrollbar {
  width: 4px;
}
.brand-menu::-webkit-scrollbar-thumb {
  border-radius: 9999px;
  background: var(--app-line-strong);
}
.brand-menu::-webkit-scrollbar-track {
  background: transparent;
}
.brand-sep {
  height: var(--app-border-w);
  margin: 0.25rem 0.375rem;
  background: var(--app-line);
}

.tpl-tile {
  position: relative;
  display: flex;
  width: 4rem;
  height: 5rem;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  overflow: hidden;
  border: var(--app-border-w) solid var(--app-line);
  border-radius: var(--app-radius-md);
  background: var(--app-surface-2);
  cursor: pointer;
}
.tpl-tile:hover {
  border-color: var(--app-line-strong);
}

/* 模板条能横着滑，给一条常驻细轨，别让人以为只有眼前这四张 */
.hscroll {
  scrollbar-width: thin;
  scrollbar-color: var(--app-line-strong) transparent;
}
.hscroll::-webkit-scrollbar {
  height: 4px;
}
.hscroll::-webkit-scrollbar-thumb {
  border-radius: 9999px;
  background: var(--app-line-strong);
}
.hscroll::-webkit-scrollbar-track {
  background: transparent;
}
.tpl-check {
  position: absolute;
  right: 0.25rem;
  top: 0.25rem;
  display: grid;
  width: 1.125rem;
  height: 1.125rem;
  place-items: center;
  border-radius: 9999px;
  background: var(--app-accent);
  color: var(--app-surface);
}
</style>
