<script setup lang="ts">
/** 图文模板选择器：一条模板 = 一层皮 + 三种页面角色各用哪个版式，一次点定。
 *  小样是预渲的（本机一页 10–15 秒，开界面就渲 12 张等于冻住），
 *  所以状态只有三种：ready 直接看图 / stale 改了皮或版式 / missing 没渲过 —— 后两种给「补渲」。
 *  克隆出来的 candidate 单独一栏：能看能套能转正，但不跟在手写模板里冒充在架款。 */
import { errLine } from '../utils/failText'
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { absorbBroadcasts, candidateCardTemplates, cardPacks, cardTemplates, type CardPack, type CardTemplate } from '../data/store'
import { settleCloneVisual } from '../lib/cloneVisual'
import { recommendTemplate, applyTemplate, type CardData } from '../lib/cardDesign'
import { applyPack as applyPackToCard, packMatches, packOutline } from '../lib/cardPacks'
import { renderTemplateThumbs } from '../lib/useTemplateThumbs'
import CloneSkinModal from './CloneSkinModal.vue'
import { ArrowLeftRight as IconArrowLeftRight, ArrowUp as IconArrowUp, Check as IconCheck, Image as IconImage, RotateCw as IconRotateCw, Sparkles as IconSparkles, Trash2 as IconTrash2, X as IconX } from 'lucide-vue-next'

const props = defineProps<{ data: CardData; preset?: string }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'apply', tpl: CardTemplate, changed: number[]): void
  (e: 'apply-pack', pack: CardPack, changed: number[]): void
}>()

/* 内容类型包：按「这篇是什么内容」选，而不是按「这套皮好不好看」选。
   默认停在包上——点「换模板」时脑子里想的多半是「这稿该长成什么样」，
   不是「我要第 37 号皮肤」。视觉模板退到第二个页签，两个都能用。 */
const mode = ref<'pack' | 'template'>('pack')
const packs = computed(() => cardPacks.packs.slice().sort((a, b) => a.order - b.order))
const packPicked = ref(packs.value[0]?.key || '')
const chosenPack = computed(() => packs.value.find((p) => p.key === packPicked.value) || null)
const packPreview = computed(() => (chosenPack.value ? applyPackToCard(props.data, chosenPack.value) : null))
const packCurrent = computed(() => (chosenPack.value ? packMatches(props.data, chosenPack.value) : false))
const outline = computed(() => (chosenPack.value ? packOutline(chosenPack.value) : []))

function applyPackNow() {
  if (!chosenPack.value || !packPreview.value) return
  emit('apply-pack', chosenPack.value, packPreview.value.changed)
}

/** 在架/候选各留一份全量表：筛类型只影响画廊里看得见的卡，不影响预选、补渲和「现在用的是哪条」 */
/** 参考模板（kind=reference）不进这里：它只有一张封面图，没有可套的版式与配色。
 *  这一栏要的是「点了就能换掉整稿」的那种，参考图归素材库那一屏陈列。 */
const active = computed(() =>
  cardTemplates.templates.filter((t) => (!t.status || t.status === 'active') && t.kind !== 'reference'),
)
const cands = computed(() => candidateCardTemplates())
const rec = computed(() => recommendTemplate(props.data))
const pageCount = computed(() => (props.data.pages || []).length)
/** 这一稿当前挂的模板：json 里没写就是老稿子（没选过），界面不许假装它属于某条 */
const current = computed(() => props.data.template || '')

/* 类型由人点选，不由上一稿的判定结果写死：跟素材库同一组词，默认「全部类型」。
   类型只是筛选，不选就不限制；换模板时写回的类型跟着新模板走（见 applyTemplate）。 */
const shape = ref('')
const all = computed(() => [...active.value, ...cands.value])
const shapes = computed(() => {
  const seen: string[] = []
  for (const t of all.value) for (const s of t.shape || []) if (!seen.includes(s)) seen.push(s)
  return seen
})
const byShape = (rows: CardTemplate[]) => (shape.value ? rows.filter((t) => (t.shape || []).includes(shape.value)) : rows)
const list = computed(() => byShape(active.value))
const visibleCands = computed(() => byShape(cands.value))

/* 打开时直接停在当前那条上：不预选的话，用户看不出「现在用的是哪条」，
   换模板变成靠回忆自己当初点了什么。从素材库「用到创作台」过来的带 preset，
   那条优先——人是奔着它来的，停在旧模板上等于没接住这个意图。 */
const presetKey = computed(() =>
  props.preset && all.value.some((t) => t.key === props.preset) ? props.preset : '',
)
const picked = ref(
  presetKey.value || (active.value.some((t) => t.key === current.value) ? current.value : ''),
)
const chosen = computed(() => all.value.find((t) => t.key === picked.value) || null)
/** 套用前先把「会动哪几页、哪几页不动」算给人看——换版式是有破坏性的动作，不能按了才知道 */
const preview = computed(() => (chosen.value ? applyTemplate(props.data, chosen.value) : null))

const status = ref('')
/* 补渲：一次点一批，服务端串行（渲染共用一把闩）。成功后本地改状态 + 破图缓存，不整页刷。
   选择器开着的时候广播由 absorbBroadcasts 就地接走（见下面的挂载钩子），这里只再开一次窗兜尾巴。 */
const busy = ref('')
const bust = ref<Record<string, number>>({})
const localStatus = ref<Record<string, string>>({})
const statusOf = (t: CardTemplate) => localStatus.value[t.key] || t.thumb?.status || 'missing'
const thumbSrc = (t: CardTemplate) => t.thumb?.url + (bust.value[t.key] ? `?v=${bust.value[t.key]}` : '')
const staleKeys = computed(() => all.value.filter((t) => statusOf(t) !== 'ready').map((t) => t.key))

async function renderStale(keys: string[]) {
  if (!keys.length || busy.value) return
  busy.value = keys.join(',')
  status.value = ''
  try {
    const { rendered, failed } = await renderTemplateThumbs(keys)
    const ts = Date.now()
    for (const k of rendered) {
      localStatus.value = { ...localStatus.value, [k]: 'ready' }
      bust.value = { ...bust.value, [k]: ts }
    }
    const bad = failed.map((f) => `${f.key}：${f.error}`)
    busy.value = ''
    if (bad.length) throw new Error(bad.join('；'))
  } catch (e) {
    busy.value = ''
    status.value = errLine(e, '模板状态没读到')
  }
}

function pick(t: CardTemplate) {
  picked.value = t.key
  status.value = ''
  if (statusOf(t) !== 'ready' && !busy.value) renderStale([t.key])
}

/** 推荐那条可能不属于当前筛的类型：先回到「全部类型」再选中，别让人点了却看不到选中了哪张 */
function useRec(t: CardTemplate) {
  shape.value = ''
  pick(t)
}

function apply() {
  if (!chosen.value || !preview.value) return
  emit('apply', chosen.value, preview.value.changed)
}

/* 候选模板的去处只有两个：转正进在架，或连它独占的那层皮一起删掉。
   小样是克隆时渲的，转正不用重渲；转正后这条就在架列表里了，选中状态跟着走。 */
const cloneOpen = ref(false)
async function settleClone(t: CardTemplate, mode: 'promote' | 'drop') {
  if (busy.value) return
  busy.value = `${mode}:${t.key}`
  status.value = ''
  try {
    await settleCloneVisual(mode, t.key)
    status.value = mode === 'promote' ? `「${t.label}」已加进模板库` : `已删掉「${t.label}」`
    if (mode === 'drop' && picked.value === t.key) picked.value = ''
  } catch (e) {
    status.value = errLine(e, '没改动成')
  } finally {
    busy.value = ''
  }
}

function onCloned(key: string) {
  cloneOpen.value = false
  status.value = ''
  picked.value = key
}

/** 克隆来的模板（有 source 就是它）不管在架还是候选，都得能就地删掉：
   否则转正之后想要反悔只能改配置文件，界面等于把人往死路里逼。 */
const isClone = (t: CardTemplate | null) => !!t && (!!t.source || t.status === 'candidate')

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
/* 选择器开着的整段时间，重建广播一律就地换表：存候选、渲小样、转正各引出一次重建，
   队列排到几十秒后是常事，那一下整页刷会把人正对着的小样连同整个选择器刷没。 */
let releaseAbsorb = () => {}
onMounted(() => {
  releaseAbsorb = absorbBroadcasts()
  window.addEventListener('keydown', onKey)
  // 预选那条要是没小样，开界面就顺手补渲它：停在一张裂图上不叫「选好了」
  const t = all.value.find((x) => x.key === picked.value)
  if (t && statusOf(t) !== 'ready') renderStale([t.key])
})
onBeforeUnmount(() => {
  releaseAbsorb()
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <!-- 预览栏是 xl:sticky，自带一层 stacking context：弹窗留在原地就会被页面底部的推送条压住，
       「套用」点不到。挂到 body 上才真正盖住整页。 -->
  <Teleport to="body">
    <div v-dialog="'图文模板'" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-3xl">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div class="flex items-center gap-2 text-sm font-medium">
          <IconImage :size="15" />
          图文模板
        </div>
        <span class="flex items-center gap-2">
          <button
            class="btn-ghost shrink-0 !px-2"
            aria-label="从参考图生成模板"
            title="按参考图生成一条新模板"
            @click="cloneOpen = true"
          >
            <IconArrowLeftRight :size="15" />
          </button>
          <button
            v-if="staleKeys.length"
            class="btn-ghost shrink-0 !px-2"
            :class="busy ? 'opacity-60' : ''"
            :disabled="!!busy"
            aria-label="刷新预览图"
            :title="`刷新 ${staleKeys.length} 张预览图`"
            @click="renderStale(staleKeys)"
          >
            <IconRotateCw :size="15" :class="busy ? 'animate-spin' : ''" />
          </button>
          <button class="btn-ghost shrink-0 !px-2" title="关闭（Esc）" aria-label="关闭" @click="emit('close')">
            <IconX :size="15" />
          </button>
        </span>
      </div>

      <div class="modal-body space-y-4 p-5">
        <div class="flex flex-wrap items-center gap-1.5">
          <button class="seg" :class="mode === 'pack' && 'is-selected'" @click="mode = 'pack'">按内容类型</button>
          <button class="seg" :class="mode === 'template' && 'is-selected'" @click="mode = 'template'">按视觉模板</button>
        </div>

        <template v-if="mode === 'pack'">
          <p v-if="!packs.length" class="text-sm leading-5 text-ink-2">还没有内容类型包。</p>
          <template v-else>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="p in packs"
                :key="p.key"
                class="packcard overflow-hidden rounded-lg"
                :class="p.key === packPicked ? 'is-selected' : ''"
                @click="packPicked = p.key"
              >
                <span class="packstrip">
                  <img
                    v-for="s in p.preview"
                    :key="s.url"
                    :src="s.url"
                    :alt="`${p.label} 第 ${s.page} 页`"
                    loading="lazy"
                  />
                  <span v-if="!p.preview.length" class="packempty">这套包还没渲过小样</span>
                </span>
                <span class="block px-2.5 py-2">
                  <span class="block text-sm font-medium">{{ p.label }}</span>
                  <span class="block text-sm text-ink-3">{{ p.sequence.length }} 页 · {{ p.audience.slice(0, 2).join(' / ') }}</span>
                </span>
              </button>
            </div>

            <div v-if="chosenPack" class="rounded-lg bg-surface-2 px-3 py-2.5">
              <p class="text-sm leading-5">{{ chosenPack.summary }}</p>
              <p class="mt-1 text-sm leading-5 text-ink-3">{{ chosenPack.rule }}</p>
            </div>

            <div v-if="outline.length" class="space-y-1">
              <p class="text-sm text-ink-3">标准页序</p>
              <ol class="space-y-1">
                <li v-for="x in outline" :key="x.page" class="flex items-baseline gap-2 text-sm">
                  <span class="w-6 shrink-0 tabular-nums text-ink-3">{{ x.page }}</span>
                  <span class="font-medium">{{ x.role.label }}</span>
                  <span class="text-ink-3">{{ x.role.layout }}</span>
                  <span v-if="x.role.asset === 'img'" class="chip !h-auto !px-1.5 !py-0.5">待填图</span>
                </li>
              </ol>
            </div>

            <div v-if="packPreview" class="rounded-lg bg-surface-2 px-3 py-2.5">
              <p class="text-sm leading-5 text-ink-2">
                会重新排版：{{ packPreview.changed.length ? `第 ${packPreview.changed.join('、')} 页` : '没有页需要改版式' }}
                <template v-if="packPreview.skipped.length">
                  · 不动：{{ packPreview.skipped.map((s) => `第 ${s.page} 页（${s.why}）`).join('；') }}
                </template>
              </p>
            </div>
          </template>
        </template>

        <p v-if="mode === 'template' && !all.length" class="text-sm leading-5 text-ink-2">
          还没有可用模板。
        </p>

        <template v-if="mode === 'template' && all.length">
          <div v-if="rec.template" class="rec">
            <IconSparkles :size="15" class="shrink-0" />
            <span class="min-w-0 flex-1">
              <template v-if="rec.template.key === current">在用「<b>{{ rec.template.label }}</b>」</template>
              <template v-else>推荐「<b>{{ rec.template.label }}</b>」</template>
            </span>
            <button
              v-if="rec.template.key !== current"
              class="btn btn-primary shrink-0 !px-3 !py-1"
              @click="useRec(rec.template)"
            >
              用这条
            </button>
          </div>

          <div v-if="shapes.length" class="flex flex-wrap items-center gap-1.5">
            <button class="seg" :class="!shape && 'is-selected'" @click="shape = ''">全部类型</button>
            <button v-for="s in shapes" :key="s" class="seg" :class="shape === s && 'is-selected'" @click="shape = s">
              {{ s }}
            </button>
          </div>

          <p v-if="status" class="chip !h-auto !whitespace-normal !px-3 !py-2 text-sm leading-5">{{ status }}</p>

          <p v-if="!list.length && !visibleCands.length" class="text-sm leading-5 text-ink-2">这个类型下还没有模板。</p>

          <div v-if="list.length" class="grid grid-cols-4 gap-3">
            <button
              v-for="t in list"
              :key="t.key"
              class="tcard overflow-hidden rounded-lg border text-left"
              :class="t.key === picked ? 'is-selected' : ''"
              @click="pick(t)"
            >
              <span class="thumb block">
                <img v-if="statusOf(t) === 'ready'" :src="thumbSrc(t)" :alt="t.label" loading="lazy" />
                <span v-else class="placeholder">
                  <IconImage :size="18" />
                  {{ statusOf(t) === 'stale' ? '预览图待更新' : '暂无预览图' }}
                </span>
                <span v-if="t.key === current" class="now">在用</span>
              </span>
              <span class="block px-2 py-1.5">
                <span class="block truncate text-sm font-medium">{{ t.label }}</span>
                <span class="block truncate text-sm text-ink-3">{{ t.shape.join(' · ') }}</span>
              </span>
            </button>
          </div>

          <div v-if="visibleCands.length" class="border-t border-line pt-3">
            <p class="mb-2 text-sm leading-5 text-ink-3">待确认 {{ visibleCands.length }} 条</p>
            <div class="grid grid-cols-4 gap-3">
              <div
                v-for="t in visibleCands"
                :key="t.key"
                class="tcard overflow-hidden rounded-lg border text-left"
                :class="t.key === picked ? 'is-selected' : ''"
              >
                <button class="block w-full text-left" @click="pick(t)">
                  <span class="thumb block">
                    <img v-if="statusOf(t) === 'ready'" :src="thumbSrc(t)" :alt="t.label" loading="lazy" />
                    <span v-else class="placeholder">
                      <IconImage :size="18" />
                      {{ statusOf(t) === 'stale' ? '预览图待更新' : '暂无预览图' }}
                    </span>
                    <span v-if="t.key === current" class="now">在用</span>
                  </span>
                  <span class="block px-2 py-1.5">
                    <span class="block truncate text-sm font-medium">{{ t.label }}</span>
                    <span class="block truncate text-sm text-ink-3">{{ t.shape.join(' · ') }}</span>
                  </span>
                </button>
                <span class="flex items-center gap-1 border-t border-line px-2 py-1">
                  <button
                    class="btn-ghost !px-2 !py-0.5"
                    :disabled="!!busy"
                    title="加进模板库"
                    @click="settleClone(t, 'promote')"
                  >
                    <IconArrowUp :size="13" class="shrink-0" />加进模板库
                  </button>
                  <button
                    class="btn-ghost !px-2 !py-0.5"
                    :disabled="!!busy"
                    title="删掉这条候选"
                    @click="settleClone(t, 'drop')"
                  >
                    <IconTrash2 :size="13" class="shrink-0" />删掉
                  </button>
                </span>
              </div>
            </div>
          </div>

          <div v-if="chosen && preview" class="rounded-lg bg-surface-2 px-3 py-2.5">
            <p class="text-sm leading-5 text-ink-2">
              会重新排版：{{ preview.changed.length ? `第 ${preview.changed.join('、')} 页` : '没有页需要改版式' }}
              <template v-if="preview.skipped.length">
                · 不动：{{ preview.skipped.map((s) => `第 ${s.page} 页（${s.why}）`).join('；') }}
              </template>
            </p>
          </div>
        </template>
      </div>

      <div v-if="mode === 'pack' && chosenPack" class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        <button class="btn btn-primary !px-3 !py-1.5" :disabled="!!busy" @click="applyPackNow">
          <IconCheck :size="13" />
          <template v-if="packCurrent">按「{{ chosenPack.label }}」重新生成 {{ pageCount }} 页</template>
          <template v-else>按「{{ chosenPack.label }}」重排 {{ pageCount }} 页</template>
        </button>
        <span class="text-sm text-ink-3">{{ chosenPack.sequence.length }} 页角色 · {{ chosenPack.theme }}</span>
      </div>
      <div v-else-if="chosen" class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        <button class="btn btn-primary !px-3 !py-1.5" :disabled="!!busy" @click="apply">
          <IconCheck :size="13" />
          <template v-if="chosen.key === current">按「{{ chosen.label }}」重新生成 {{ pageCount }} 页</template>
          <template v-else>套用「{{ chosen.label }}」· 重新生成 {{ pageCount }} 页</template>
        </button>
        <span class="text-sm text-ink-3">约 {{ Math.max(1, Math.round(pageCount * 0.25)) }} 分钟</span>
        <button
          v-if="isClone(chosen)"
          class="btn-ghost ml-auto !px-2.5 !py-1 !text-red-600"
          :disabled="!!busy"
          title="删掉这条模板，以及只有它在用的配色"
          @click="settleClone(chosen, 'drop')"
        >
          <IconTrash2 :size="13" class="shrink-0" />
          删掉这条模板
        </button>
      </div>
      </div>
    </div>

    <CloneSkinModal v-if="cloneOpen" :data="props.data" @close="cloneOpen = false" @saved="onCloned" />
  </Teleport>
</template>

<style scoped>
.rec {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--app-accent, #111) 8%, transparent);
  font-size: 13px;
  line-height: 20px;
}
/* 内容类型包是一套页面角色，不是一张图，所以小样给三条：封面、中间页、收尾页。
   三条并排就能看出这套包的脾气（黑白重排版 / 米黄货架感 / 深色数据页……），
   比「7 页 · 知识博主」这行字有用得多。 */
.packcard {
  display: block;
  text-align: left;
  border: 1px solid var(--app-line, #e5e5e5);
  background: transparent;
}
.packcard:hover { border-color: var(--app-ink, #111); }
.packcard.is-selected { outline: 2px solid var(--app-ink, #111); outline-offset: 1px; }
.packstrip {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1px;
  background: var(--app-line, #e5e5e5);
}
.packstrip img {
  display: block;
  width: 100%;
  aspect-ratio: 1242 / 1660;
  object-fit: cover;
  object-position: top;
  background: var(--app-surface-2, #f2f2f2);
}
.packempty {
  grid-column: 1 / -1;
  display: flex;
  min-height: 92px;
  align-items: center;
  justify-content: center;
  background: var(--app-surface-2, #f2f2f2);
  font-size: 12px;
  color: var(--app-ink-3, #999);
}
.tcard:hover {
  transform: translateY(-2px);
  transition: transform 0.14s ease;
}
.tcard.is-selected {
  outline: 2px solid var(--app-ink);
  outline-offset: 1px;
}
.thumb {
  position: relative;
  aspect-ratio: 1242 / 1660;
  background: var(--app-surface-2, #f2f2f2);
}
/* 「在用」压在缩略图左上角：一屏 12 张，不看名字也得知道哪张是现在这张稿子的皮 */
.now {
  position: absolute;
  left: 6px;
  top: 6px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--app-ink, #111);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
}
.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
  display: block;
}
.placeholder {
  display: flex;
  width: 100%;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12px;
  color: var(--app-ink-3, #999);
}
</style>
