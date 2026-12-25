<script setup lang="ts">

import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { cardLayoutByName, products, type CardIntent } from '../data/store'
import { CircleCheck as IconCircleCheck, Tag as IconTag, X as IconX } from 'lucide-vue-next'

const props = defineProps<{
  data: Record<string, any>
  
  derived: CardIntent
}>()
const { t } = useI18n()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'save', data: Record<string, any>): void
}>()

const MODES = computed<{ key: CardIntent; label: string }[]>(() => [
  { key: 'value', label: t('intentModal.intentValue') },
  { key: 'mixed', label: t('intentModal.intentMixed') },
  { key: 'promo', label: t('intentModal.intentPromo') },
])

const intent = ref<CardIntent>((MODES.value.some((m) => m.key === props.data?.intent) ? props.data.intent : props.derived) as CardIntent)
const product = ref<string>(String(props.data?.product || ''))
const commercial = ref<Set<number>>(
  new Set((props.data?.pages || []).map((p: any, i: number) => (p?.commercial === true ? i : -1)).filter((i: number) => i >= 0)),
)

const pages = computed(() =>
  (props.data?.pages || []).map((p: any, i: number) => ({
    no: i,
    layout: String(p?.layout || ''),
    label: cardLayoutByName(String(p?.layout || ''))?.label || p?.layout || t('intentModal.unknownLayout'),
  })),
)


const showProduct = computed(() => intent.value !== 'value')
const selectedPages = computed(() => [...commercial.value].sort((a, b) => a - b).map((i) => i + 1))

function toggleMode(k: CardIntent) {
  intent.value = k
  if (k === 'value') product.value = ''
}
function togglePage(i: number) {
  const next = new Set(commercial.value)
  if (next.has(i)) next.delete(i)
  else next.add(i)
  commercial.value = next
}

const mixedNoPage = computed(() => intent.value === 'mixed' && commercial.value.size === 0)
const changed = computed(() => {
  const d = props.data
  if (intent.value !== (d?.intent || props.derived)) return true
  if (product.value !== String(d?.product || '')) return true
  const old = new Set((d?.pages || []).map((p: any, i: number) => (p?.commercial === true ? i : -1)).filter((i: number) => i >= 0))
  if (old.size !== commercial.value.size) return true
  return [...commercial.value].some((i) => !old.has(i))
})

function save() {
  if (mixedNoPage.value) return
  const next = JSON.parse(JSON.stringify(props.data))
  next.intent = intent.value
  next.product = product.value
  next.pages = (next.pages || []).map((p: any, i: number) => {
    const { commercial: _drop, ...rest } = p || {}
    return commercial.value.has(i) ? { ...rest, commercial: true } : rest
  })
  emit('save', next)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  
  <Teleport to="body">
  <div v-dialog="t('intentModal.dialogLabel')" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-xl">
      <div class="flex shrink-0 items-center justify-between gap-3 px-6 pt-4 pb-2">
        <div class="flex items-center gap-2 text-sm font-medium">
          <IconTag :size="15" />
          {{ t('intentModal.title') }}
        </div>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="t('intentModal.closeEsc')" :aria-label="t('intentModal.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body flex flex-col gap-6 px-6 pb-5">
        <div>
          <div class="mb-2 text-sm text-ink-3">{{ t('intentModal.brandQuestion') }}</div>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="m in MODES"
              :key="m.key"
              class="opt"
              :class="intent === m.key && 'is-selected'"
              :aria-pressed="intent === m.key"
              @click="toggleMode(m.key)"
            >{{ m.label }}</button>
          </div>
        </div>

        <div v-if="showProduct">
          <div class="mb-2 text-sm text-ink-3">{{ t('intentModal.brandLabel') }}</div>
          <div class="flex flex-wrap gap-2">
            <button class="opt" :class="!product && 'is-selected'" :aria-pressed="!product" @click="product = ''">{{ t('intentModal.brandNone') }}</button>
            <button
              v-for="p in products"
              :key="p"
              class="opt"
              :class="product === p && 'is-selected'"
              :aria-pressed="product === p"
              @click="product = p"
            >{{ p }}</button>
            <span v-if="!products.length" class="text-sm text-ink-3">{{ t('intentModal.noProducts') }}</span>
          </div>
        </div>

        <div v-if="intent === 'mixed'">
          <div class="mb-2 flex items-baseline justify-between gap-2">
            <span class="text-sm text-ink-3">{{ t('intentModal.pagesTitle') }}</span>
            <span class="truncate text-sm text-ink-3">
              {{ selectedPages.length ? t('intentModal.pagesSelected', { pages: selectedPages.join('、') }) : t('intentModal.pagesNone') }}
            </span>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="p in pages"
              :key="p.no"
              class="page-opt"
              :class="commercial.has(p.no) && 'is-selected'"
              :title="t('intentModal.pageAria', { n: p.no + 1, layout: p.label })"
              :aria-label="t('intentModal.pageAria', { n: p.no + 1, layout: p.label })"
              :aria-pressed="commercial.has(p.no)"
              @click="togglePage(p.no)"
            >{{ p.no + 1 }}</button>
          </div>
          <p v-if="mixedNoPage" class="mt-2 text-sm font-medium text-red-600">{{ t('intentModal.needOnePage') }}</p>
        </div>
      </div>

      
      <div class="flex shrink-0 items-center gap-2 border-t border-line px-6 py-3">
        <span class="flex-1" />
        <button class="btn btn-primary !px-4 !py-1.5" :disabled="!changed || mixedNoPage" @click="save">
          <IconCircleCheck :size="15" />
          {{ t('intentModal.save') }}
        </button>
      </div>
    </div>
  </div>
  </Teleport>
</template>

<style scoped>
/* 与「一键同款」同一套控件语言：细边圆角 pill，选中交给全站统一的 .is-selected。
   三块大面板、裸 chip 云、条目里塞两句说明都退掉，读数与动作各归其位。 */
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
/* 页码只报数字，版式名退到 tooltip：一屏里十几页也不挤成一团标签云 */
.page-opt {
  display: grid;
  width: 2rem;
  height: 2rem;
  place-items: center;
  border: var(--app-border-w) solid var(--app-line);
  border-radius: var(--app-radius-md);
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--app-ink-2);
  cursor: pointer;
  transition: color 0.12s ease, border-color 0.12s ease;
}
.page-opt:hover {
  color: var(--app-ink);
  border-color: var(--app-line-strong);
}
/* 全局禁用态是「淡紫底 + opacity .45」，主按钮的字会一起被压到看不见。
   这里改成常规灰按钮：没改动就该安静，但字必须还在。 */
.btn-primary:disabled,
.btn-primary:disabled:hover {
  opacity: 1;
  background: var(--app-surface-2) !important;
  border-color: var(--app-line) !important;
  color: var(--app-ink-3) !important;
}
</style>
