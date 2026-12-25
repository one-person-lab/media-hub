<script setup lang="ts">
import { errLine } from '../utils/failText'
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { PLATFORM_META, holdSelfWrite } from '../data/store'
import { CircleAlert as IconCircleAlert, CircleCheck as IconCircleCheck, LoaderCircle as IconLoaderCircle, Plus as IconPlus, UserRoundX as IconUserRoundX, X as IconX } from 'lucide-vue-next'
import PlatformLogo from './PlatformLogo.vue'
import SyncButton from './SyncButton.vue'


const { t } = useI18n()
const emit = defineEmits<{ (e: 'close'): void }>()
const props = defineProps<{ scope?: 'viral' | 'benchmark'; runAt?: string | null }>()
const isBench = computed(() => props.scope === 'benchmark')
const cfgUrl = computed(() => (isBench.value ? '/__benchmark-config' : '/__viral-config'))
const runCn = computed(() => t(isBench.value ? 'viral.scope.runBenchmark' : 'viral.scope.runViral'))

interface Loaded {
  keywords: string[]
  platforms: string[]
  minLikes: number
  minComments: number
  withinDays: number
  minFollowers: number
  maxInactiveDays: number
  dailyLimitPerPlatform: number
  skipFaces: boolean
}

const loading = ref(true)
const saving = ref(false)
const msg = ref('')
const msgOk = ref(true)
const supported = ref<string[]>([])
const form = ref<Loaded>({
  keywords: [], platforms: [], minLikes: 0, minComments: 0, withinDays: 0,
  minFollowers: 0, maxInactiveDays: 0, dailyLimitPerPlatform: 0, skipFaces: true,
})
const kwInput = ref('')

onMounted(async () => {
  try {
    const o = await (await fetch(cfgUrl.value)).json()
    if (!o.ok) throw new Error(o.error || t('viral.scope.readFail'))
    supported.value = o.supportedPlatforms || []
    form.value = { ...form.value, ...o.config }
  } catch (e) {
    msg.value = errLine(e, t('viral.scope.loadFail'))
    msgOk.value = false
  } finally {
    loading.value = false
  }
})

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

const platLabel = (p: string) => PLATFORM_META[p]?.label ?? p


function togglePlatform(p: string) {
  form.value.platforms = form.value.platforms.includes(p)
    ? form.value.platforms.filter((x) => x !== p)
    : [...form.value.platforms, p]
}


function addKeyword() {
  const t = kwInput.value.trim()
  if (!t) return
  if (!form.value.keywords.includes(t)) form.value.keywords.push(t)
  kwInput.value = ''
}
function removeKeyword(kw: string) {
  form.value.keywords = form.value.keywords.filter((k) => k !== kw)
}

const numOf = (v: string | number) => (v === '' ? NaN : Number(v))


const numBad = computed(() => {
  const { dailyLimitPerPlatform } = form.value
  if (!Number.isInteger(dailyLimitPerPlatform) || dailyLimitPerPlatform < 1) return t('viral.scope.errDailyLimit')
  if (isBench.value) {
    const { minFollowers, maxInactiveDays } = form.value
    if (!Number.isInteger(minFollowers) || minFollowers < 0) return t('viral.scope.errMinFollowers')
    if (!Number.isInteger(maxInactiveDays) || maxInactiveDays < 1) return t('viral.scope.errMaxInactive')
    return ''
  }
  const { minLikes, minComments, withinDays } = form.value
  if (!Number.isInteger(minLikes) || minLikes < 0) return t('viral.scope.errMinLikes')
  if (!Number.isInteger(minComments) || minComments < 0) return t('viral.scope.errMinComments')
  if (!Number.isInteger(withinDays) || withinDays < 1) return t('viral.scope.errWithinDays')
  return ''
})

const canSave = computed(() =>
  !saving.value &&
  !loading.value &&
  !numBad.value &&
  form.value.keywords.length > 0 &&
  form.value.platforms.length > 0,
)

async function save() {
  saving.value = true
  msg.value = ''
  const base = { keywords: form.value.keywords, platforms: form.value.platforms, dailyLimitPerPlatform: numOf(form.value.dailyLimitPerPlatform) }
  const gate = isBench.value
    ? { minFollowers: numOf(form.value.minFollowers), maxInactiveDays: numOf(form.value.maxInactiveDays) }
    : {
        minLikes: numOf(form.value.minLikes),
        minComments: numOf(form.value.minComments),
        withinDays: numOf(form.value.withinDays),
        skipFaces: form.value.skipFaces,
      }
  try {
    const o = await (await fetch(cfgUrl.value, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base, ...gate }),
    })).json()
    if (!o.ok) throw new Error(o.error || t('viral.scope.saveFail'))
    msg.value = t('viral.scope.saved')
    msgOk.value = true
    
    holdSelfWrite()
    setTimeout(() => emit('close'), 600)
  } catch (e) {
    msg.value = errLine(e, t('viral.scope.saveFailRetry'))
    msgOk.value = false
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-dialog="t('viral.scope.title')" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-xl">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 class="text-[17px] font-semibold text-ink">{{ t('viral.scope.title') }}</h2>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="t('viral.scope.closeTitle')" :aria-label="t('common.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body flex flex-col gap-6 px-5 py-5">
        <p v-if="loading" class="text-sm text-ink-2">{{ t('viral.scope.loading') }}</p>

        <template v-else>
          
          <section class="flex flex-col gap-2.5">
            <h3 class="text-section text-ink">{{ t('viral.scope.platforms') }}</h3>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="p in supported"
                :key="p"
                class="seg"
                :class="form.platforms.includes(p) && 'is-selected'"
                @click="togglePlatform(p)"
              >
                <PlatformLogo :platform="platLabel(p)" :size="14" />
                {{ platLabel(p) }}
              </button>
            </div>
          </section>

          
          <section class="flex flex-col gap-2.5">
            <div class="flex items-baseline gap-2">
              <h3 class="text-section text-ink">{{ t('viral.scope.keywords') }}</h3>
              <span class="ml-auto font-metric text-aux tabular-nums text-ink-3">{{ form.keywords.length }}</span>
            </div>
            <div class="rounded-inset border border-line bg-surface-2/50 p-3">
              <div class="flex flex-wrap gap-1.5">
                <span v-for="kw in form.keywords" :key="kw" class="chip !pr-1.5">
                  {{ kw }}
                  <button class="ml-0.5 font-medium text-ink-3 hover:text-red-600" :title="t('viral.scope.removeKeyword')" @click="removeKeyword(kw)">×</button>
                </span>
                <span v-if="!form.keywords.length" class="text-sm text-ink-3">{{ t('viral.scope.noKeywords') }}</span>
              </div>
              <div class="mt-3 flex gap-2">
                <input
                  v-model="kwInput"
                  class="input min-w-0 flex-1 !px-3 !py-1.5"
                  :placeholder="t('viral.scope.kwPlaceholder')"
                  @keyup.enter="addKeyword"
                />
                <button class="btn btn-ghost shrink-0 !px-2.5" :disabled="!kwInput.trim()" @click="addKeyword">
                  <IconPlus :size="13" />
                  {{ t('common.add') }}
                </button>
              </div>
            </div>
          </section>

          
          <section class="flex flex-col gap-2.5">
            <h3 class="text-section text-ink">{{ isBench ? t('viral.scope.benchTitle') : t('viral.scope.viralTitle') }}</h3>
            <div class="grid gap-x-3 gap-y-3.5 rounded-inset border border-line bg-surface-2/50 p-3.5 sm:grid-cols-2">
              <template v-if="isBench">
                <label class="block text-aux text-ink-3">
                  {{ t('viral.scope.minFollowers') }}
                  <input v-model.number="form.minFollowers" type="number" min="0" step="1000" class="input mt-1 w-full !px-2.5 !py-1.5 font-metric !text-aux tabular-nums" />
                </label>
                <label class="block text-aux text-ink-3">
                  {{ t('viral.scope.maxInactiveDays') }}
                  <input v-model.number="form.maxInactiveDays" type="number" min="1" class="input mt-1 w-full !px-2.5 !py-1.5 font-metric !text-aux tabular-nums" />
                </label>
                <label class="block text-aux text-ink-3">
                  {{ t('viral.scope.dailyLimit') }}
                  <input v-model.number="form.dailyLimitPerPlatform" type="number" min="1" class="input mt-1 w-full !px-2.5 !py-1.5 font-metric !text-aux tabular-nums" />
                </label>
              </template>
              <template v-else>
                <label class="block text-aux text-ink-3">
                  {{ t('viral.scope.minLikes') }}
                  <input v-model.number="form.minLikes" type="number" min="0" step="1000" class="input mt-1 w-full !px-2.5 !py-1.5 font-metric !text-aux tabular-nums" />
                </label>
                <label class="block text-aux text-ink-3">
                  {{ t('viral.scope.minComments') }}
                  <input v-model.number="form.minComments" type="number" min="0" step="50" class="input mt-1 w-full !px-2.5 !py-1.5 font-metric !text-aux tabular-nums" />
                </label>
                <label class="block text-aux text-ink-3">
                  {{ t('viral.scope.withinDays') }}
                  <input v-model.number="form.withinDays" type="number" min="1" class="input mt-1 w-full !px-2.5 !py-1.5 font-metric !text-aux tabular-nums" />
                </label>
                <label class="block text-aux text-ink-3">
                  {{ t('viral.scope.dailyLimit') }}
                  <input v-model.number="form.dailyLimitPerPlatform" type="number" min="1" class="input mt-1 w-full !px-2.5 !py-1.5 font-metric !text-aux tabular-nums" />
                </label>
              </template>
            </div>
            
            <button
              v-if="!isBench"
              class="seg w-fit"
              :class="form.skipFaces && 'is-selected'"
              :aria-pressed="form.skipFaces"
              @click="form.skipFaces = !form.skipFaces"
            >
              <IconUserRoundX :size="13" />
              {{ t('viral.scope.skipFaces') }}
            </button>
            <p v-if="numBad" class="text-aux font-medium text-red-600">{{ numBad }}</p>
          </section>

          
          <section class="flex flex-col gap-2.5">
            <h3 class="text-section text-ink">{{ runCn }}</h3>
            <div class="flex w-fit items-center gap-1 rounded-inset border border-line bg-surface-2/50 px-1.5 py-1">
              <SyncButton quiet reading :disabled="saving" :task="props.scope ?? 'viral'" :at="runAt" />
            </div>
          </section>
        </template>
      </div>

      <div v-if="!loading" class="flex shrink-0 flex-wrap items-center gap-3 border-t border-line px-5 py-3">
        <span v-if="msg" class="flex min-w-0 items-center gap-1.5 text-aux font-medium" :class="msgOk ? 'text-success' : 'text-red-600'">
          <component :is="msgOk ? IconCircleCheck : IconCircleAlert" :size="13" class="shrink-0" />
          <span class="min-w-0 truncate">{{ msg }}</span>
        </span>
        <button class="btn btn-primary ml-auto shrink-0 !px-3.5 !py-1.5" :disabled="!canSave" @click="save">
          <IconLoaderCircle v-if="saving" :size="13" class="animate-spin" />
          {{ saving ? t('viral.scope.saving') : t('common.save') }}
        </button>
      </div>
    </div>
  </div>
</template>
