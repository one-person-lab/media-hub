<script setup lang="ts">
/** 内容目标弹窗：这一稿提不提品牌、在哪些页提，在这定。
 *  三档不是装饰——渲染前的品牌名检查按它决定拦不拦（见 render-cards.mjs checkCard）：
 *  不提品牌 = 品牌名一个都不许出现；部分页面提品牌 = 只有勾选的那几页放行；
 *  整篇讲品牌 = 内容围绕品牌写，不拦。所以改完必须重渲一次，检查才会重新跑一遍现有文字。 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { cardLayoutByName, INTENT_LABELS, products, type CardIntent } from '../data/store'
import { CircleCheck as IconCircleCheck, Tag as IconTag, X as IconX } from 'lucide-vue-next'

const props = defineProps<{
  data: Record<string, any>
  /** 渲染器按 product 有无推导的缺省档，界面上要如实显示「这是推出来的」而不是假装用户选的 */
  derived: CardIntent
}>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'save', data: Record<string, any>): void
}>()

const MODES: { key: CardIntent; label: string; note: string }[] = [
  { key: 'value', label: INTENT_LABELS.value, note: '整篇不出现品牌名' },
  { key: 'mixed', label: INTENT_LABELS.mixed, note: '只在你选中的页面出现品牌名' },
  { key: 'promo', label: INTENT_LABELS.promo, note: '内容围绕品牌展开' },
]

const intent = ref<CardIntent>((MODES.some((m) => m.key === props.data?.intent) ? props.data.intent : props.derived) as CardIntent)
const product = ref<string>(String(props.data?.product || ''))
const commercial = ref<Set<number>>(
  new Set((props.data?.pages || []).map((p: any, i: number) => (p?.commercial === true ? i : -1)).filter((i: number) => i >= 0)),
)

const pages = computed(() =>
  (props.data?.pages || []).map((p: any, i: number) => ({
    no: i,
    layout: String(p?.layout || ''),
    label: cardLayoutByName(String(p?.layout || ''))?.label || p?.layout || '版式没认出来',
  })),
)

/** 不提品牌时挂品牌是自相矛盾：品牌只是给检查看的标签，这一档它不参与判定，清空免得下轮又被推成整篇讲品牌 */
const showProduct = computed(() => intent.value !== 'value')
/** 说明只留一行、跟着选中档走：三张卡各塞两句是问卷观感，不是设置面板 */
const currentNote = computed(() => MODES.find((m) => m.key === intent.value)?.note || '')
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
  <!-- 这一列是 xl:sticky，自带 stacking context：弹窗留在原地会被页面底部推送条压住，遮罩也盖不住它 -->
  <Teleport to="body">
  <div v-dialog="'内容目标'" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-xl">
      <div class="flex shrink-0 items-center justify-between gap-3 px-6 pt-4 pb-2">
        <div class="flex items-center gap-2 text-sm font-medium">
          <IconTag :size="15" />
          内容目标
        </div>
        <button class="btn shrink-0 !px-2.5 !py-1" title="关闭（Esc）" aria-label="关闭" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body flex flex-col gap-6 px-6 pb-5">
        <div>
          <div class="mb-2 text-sm text-ink-3">提不提品牌</div>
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
          <p class="mt-2 text-sm text-ink-3">{{ currentNote }}</p>
        </div>

        <div v-if="showProduct">
          <div class="mb-2 text-sm text-ink-3">品牌</div>
          <div class="flex flex-wrap gap-2">
            <button class="opt" :class="!product && 'is-selected'" :aria-pressed="!product" @click="product = ''">不指定</button>
            <button
              v-for="p in products"
              :key="p"
              class="opt"
              :class="product === p && 'is-selected'"
              :aria-pressed="product === p"
              @click="product = p"
            >{{ p }}</button>
            <span v-if="!products.length" class="text-sm text-ink-3">还没有品牌</span>
          </div>
        </div>

        <div v-if="intent === 'mixed'">
          <div class="mb-2 flex items-baseline justify-between gap-2">
            <span class="text-sm text-ink-3">在哪些页面提到品牌</span>
            <span class="truncate text-sm text-ink-3">
              {{ selectedPages.length ? `已选第 ${selectedPages.join('、')} 页` : '还没选' }}
            </span>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="p in pages"
              :key="p.no"
              class="page-opt"
              :class="commercial.has(p.no) && 'is-selected'"
              :title="`第 ${p.no + 1} 页 · ${p.label}`"
              :aria-label="`第 ${p.no + 1} 页 · ${p.label}`"
              :aria-pressed="commercial.has(p.no)"
              @click="togglePage(p.no)"
            >{{ p.no + 1 }}</button>
          </div>
          <p v-if="mixedNoPage" class="mt-2 text-sm font-medium text-red-600">至少选一页</p>
          <p v-else class="mt-2 text-sm text-ink-3">没选的页不许出现品牌名。</p>
        </div>
      </div>

      <!-- 动作条属于整个弹层，不属于最后一组设置：头 / 身 / 底，底部只留一个主 CTA -->
      <div class="flex shrink-0 items-center gap-2 border-t border-line px-6 py-3">
        <span class="text-sm text-ink-3">改完会重新生成全部页</span>
        <span class="flex-1" />
        <button class="btn btn-primary !px-4 !py-1.5" :disabled="!changed || mixedNoPage" @click="save">
          <IconCircleCheck :size="15" />
          保存并重新生成
        </button>
      </div>
    </div>
  </div>
  </Teleport>
</template>

<style scoped>
/* 与「一键同款」同一套控件语言：细边圆角 pill，选中交给全站统一的 .is-selected。
   三张大卡、裸 chip 云、卡片里塞两句说明都退掉，读数与动作各归其位。 */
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
