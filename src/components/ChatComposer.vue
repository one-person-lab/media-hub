<script setup lang="ts">
/**
 * 对话输入卡（2026-11-06 照美图设计台重排）：说话的地方在上，动作收在卡片底栏，
 * 发送是右下角一颗圆键。底栏几颗都有真东西接——
 * 添加从外面选图（Ctrl/Cmd+V 粘贴走同一条路），素材库认盘上已有的采集卡/灵感卡/稿子，三类各一个页签，
 * 有封面的那条把封面摆在行首；
 * 技能认能力清单里的 skill 条目，模型那颗点开是配置页里配着的模型名，勾中的随这一趟话交出去。
 * 素材库与技能顶上各一行搜索，点开就聚焦；素材那行只在当前页签里找。
 * `/` 与 `@` 直接在输入框里按，就唤出技能与素材两个菜单。
 * 没接上的能力不进这一排（对标 Lovart/美图：获取方式只给真能按的，不给点了没反应的）。
 */
import { computed, nextTick, onMounted, ref } from 'vue'
import type { Component } from 'vue'
import { articles, capItems, PLATFORM_META, readings, settingsPanel, STATUS_TEXT, viral } from '../data/store'
import { chatImageUrl } from '../lib/useChat'
import type { ChatImage, ChatRef } from '../lib/useChat'
import { engineRows, refreshEngine, routeUsable, rowChecked, selectRow } from '../lib/useEngine'
import type { EngineId, EngineRow } from '../lib/useEngine'
import { Bot as IconBot, Check as IconCheck, ChevronDown as IconChevronDown, Eye as IconEye, FileText as IconFileText, Images as IconImages, ImagePlus as IconImagePlus, LoaderCircle as IconLoaderCircle, Plus as IconPlus, Search as IconSearch, Send as IconSend, Sparkles as IconSparkles, WandSparkles as IconWandSparkles, X as IconX } from 'lucide-vue-next'

const props = defineProps<{
  busy: boolean
  /** 按过停止、服务端还在收尾：这一颗键不再响应第二次 */
  stopping?: boolean
  /** 首页大输入框：3 行起、24px 圆角卡；会话页底部用紧凑版 */
  hero?: boolean
}>()
const emit = defineEmits<{ (e: 'submit', payload: { text: string; refs: ChatRef[]; images: ChatImage[] }): void; (e: 'stop'): void }>()

const text = defineModel<string>({ default: '' })
const refs = ref<ChatRef[]>([])
const ta = ref<HTMLTextAreaElement | null>(null)
const menu = ref<'' | 'asset' | 'skill' | 'model'>('')

const canSend = computed(() => !!text.value.trim() && !props.busy && agentOn.value)
const isSkill = (r: ChatRef) => r.file.startsWith('.agents/skills/')

/** 卡名只留一眼能读完的长度，全名和互动数在详情里看 */
const short = (s: string) => (s || '').replace(/\s+/g, ' ').trim().slice(0, 26)

/** 能引用的素材 = 这台机器上真有的三类卡，一类一个页签，各自按最新排 */
const assetGroups = computed(() => [
  {
    label: '爆款采集',
    items: [...viral]
      .sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt)))
      .slice(0, 20)
      .map((v) => ({
        label: short(v.title),
        file: `content/${v.file}`,
        note: `${PLATFORM_META[v.platform]?.label ?? v.platform}${v.likes ? ` · ${v.likes}赞` : ''}`,
        cover: v.coverImage,
      })),
  },
  {
    label: '灵感库',
    items: [...readings]
      .sort((a, b) => String(b.collectedAt || b.postedAt || '').localeCompare(String(a.collectedAt || a.postedAt || '')))
      .slice(0, 20)
      .map((r) => ({ label: short(r.title), file: `content/${r.file}`, note: r.platform || r.source || '', cover: r.coverImage })),
  },
  {
    label: '稿子',
    items: [...articles]
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 20)
      .map((a) => ({
        label: short(a.title),
        file: `content/${a.file}`,
        note: a.account || STATUS_TEXT[a.status] || '',
        cover: a.card?.urls?.[0] ?? '',
      })),
  },
])

/** 技能菜单的唯一来源是能力清单（config/capabilities.json 里 kind=skill 那几条），读响应式账本，添加技能后就地出现 */
const skillRows = computed<ChatRef[]>(() =>
  capItems.value
    .filter((s) => s.kind === 'skill' && s.ref && s.label)
    .map((s) => ({ label: s.label, file: `.agents/skills/${s.ref}/SKILL.md` })),
)

/* 页签选中的那一类就是弹层现在的标题；搜索只在这一类里找 */
const assetTab = ref(0)
const qAsset = ref('')
const qSkill = ref('')
const assetSearch = ref<HTMLInputElement | null>(null)
const skillSearch = ref<HTMLInputElement | null>(null)
const hit = (r: { label: string; note?: string }, q: string) => `${r.label} ${r.note ?? ''}`.toLowerCase().includes(q)

function toggle(k: typeof menu.value) {
  menu.value = menu.value === k ? '' : k
  if (!menu.value) return
  fitMenu()
  if (k === 'asset') { qAsset.value = ''; void nextTick(() => assetSearch.value?.focus()) }
  if (k === 'skill') { qSkill.value = ''; void nextTick(() => skillSearch.value?.focus()) }
}

/** 菜单开在底栏哪一侧，就只给那一侧剩下的那么多高度，装不下在菜单里滚，不许顶出屏幕 */
const barEl = ref<HTMLDivElement | null>(null)
const menuMax = ref(360)
function fitMenu() {
  const bar = barEl.value?.getBoundingClientRect()
  if (!bar) return
  menuMax.value = Math.max(180, Math.floor(props.hero ? innerHeight - bar.bottom - 16 : bar.top - 16))
}

/** 搜索框里按 Escape：菜单收掉，光标回到说话的地方 */
function closeMenu() {
  menu.value = ''
  void nextTick(() => ta.value?.focus())
}

const assetShown = computed(() => {
  const q = qAsset.value.trim().toLowerCase()
  const items = assetGroups.value[assetTab.value]?.items ?? []
  return q ? items.filter((r) => hit(r, q)) : items
})

const skillShown = computed(() => {
  const q = qSkill.value.trim().toLowerCase()
  return q ? skillRows.value.filter((r) => hit(r, q)) : skillRows.value
})

/** 菜单跟着美图往下开；会话页那张卡贴在屏幕底，下面没有地方，只能朝上 */
const menuDir = computed(() => (props.hero ? 'top-full mt-2' : 'bottom-full mb-2'))

/* 底栏那颗模型菜单 = 配置页 AI 模型里配着的模型名，按能力分行；贴图那颗跟着「图片理解」在不在
 * 读数没拿到时算能用，别因为一次没取到就把按钮藏掉 */
const visionOn = computed(() => routeUsable('vision'))
const agentOn = computed(() => routeUsable('agent'))

const CHANNEL_ICON: Record<EngineId, Component> = { chat: IconSparkles, agent: IconBot, vision: IconEye, image: IconImagePlus }

/** 一份名单，按配置页那几行的顺序分组成「能力 → 模型名」 */
const modelGroups = computed(() => {
  const out: { id: EngineId; label: string; items: EngineRow[] }[] = []
  for (const r of engineRows.value) {
    const g = out.find((x) => x.id === r.id)
    if (g) g.items.push(r)
    else out.push({ id: r.id, label: r.label, items: [r] })
  }
  return out
})

function addRef(r: ChatRef) {
  if (!refs.value.some((x) => x.file === r.file)) refs.value = [...refs.value, r].slice(-6)
  menu.value = ''
  void nextTick(() => ta.value?.focus())
}
const removeRef = (file: string) => (refs.value = refs.value.filter((r) => r.file !== file))

/* ==================== 随话贴上来的图 ====================
 * 粘贴（Ctrl/Cmd+V 一张截图）与选文件走同一条路：先落成 data URL，交给 /__chat-upload 存进
 * public/chat-uploads/，这边只留 {label,file,url}——会话 JSON 里存的是路径，不是那串 base64。
 * 上限 4 张、单张 8MB，与服务端一致（多送也会被服务端丢掉，界面先说清楚比事后少一张图好）。
 * 贴上来的图不预先读：Agent 自己按 /__vision 看，用不上就不花那次调用。 */
type Picked = ChatImage & { url: string }
const images = ref<Picked[]>([])
const fileInput = ref<HTMLInputElement | null>(null)
const attaching = ref(false)
const attachError = ref('')
const MAX_IMAGES = 4
const MAX_BYTES = 8 * 1024 * 1024

const toDataUrl = (f: File) => new Promise<string>((done, fail) => {
  const fr = new FileReader()
  fr.onload = () => done(String(fr.result))
  fr.onerror = () => fail(new Error('这张读不出来'))
  fr.readAsDataURL(f)
})

const MB = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`

async function attach(files: File[]) {
  const pics = files.filter((f) => f.type.startsWith('image/'))
  if (!pics.length) return
  attachError.value = ''
  attaching.value = true
  for (const f of pics) {
    if (images.value.length >= MAX_IMAGES) { attachError.value = `一次最多 ${MAX_IMAGES} 张`; break }
    if (f.size > MAX_BYTES) { attachError.value = `这张 ${MB(f.size)}，上限 8MB`; continue }
    try {
      const o = await (await fetch('/__chat-upload', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: await toDataUrl(f) }),
      })).json()
      if (!o?.ok) { attachError.value = o?.error || '这张没存下来'; continue }
      images.value = [...images.value, { label: f.name || '截图', file: String(o.file), url: chatImageUrl(String(o.file)) }]
    } catch {
      attachError.value = '服务没起来，这张存不了'
    }
  }
  attaching.value = false
  void nextTick(() => ta.value?.focus())
}

/** 粘贴：只有 clipboard 里真带图才拦下这一手，粘文字照常进输入框 */
function onPaste(e: ClipboardEvent) {
  if (!visionOn.value) return
  const items = Array.from(e.clipboardData?.items || []).filter((i) => i.type.startsWith('image/'))
  if (!items.length) return
  e.preventDefault()
  void attach(items.map((i) => i.getAsFile()).filter((f): f is File => !!f))
}

function onPick(e: Event) {
  const el = e.target as HTMLInputElement
  void attach(Array.from(el.files || []))
  el.value = ''
}

const removeImage = (file: string) => {
  images.value = images.value.filter((i) => i.file !== file)
  attachError.value = ''
}

/** 模型那颗一跳直达配置那一屏，不再中途开一个只有「改配置」的菜单 */
const openEngine = () => {
  menu.value = ''
  settingsPanel.value = 'engine'
}

/** 行数自己长，首页版最少 3 行，最高 12 行后内部滚 */
function grow() {
  const el = ta.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(Math.max(el.scrollHeight, props.hero ? 84 : 0), 300)}px`
}

async function submit() {
  const v = text.value.trim()
  if (!v || props.busy || !agentOn.value) return
  const sent = refs.value
  const sentImages = images.value.map(({ label, file }) => ({ label, file }))
  text.value = ''
  refs.value = []
  images.value = []
  attachError.value = ''
  await nextTick()
  grow()
  emit('submit', { text: v, refs: sent, images: sentImages })
}

function onKey(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === '/') return void (e.preventDefault(), toggle('skill'))
  if (e.key === '@') return void (e.preventDefault(), toggle('asset'))
  if (e.key === 'Escape') return void (menu.value = '')
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    void submit()
  }
}

defineExpose({ focus: () => nextTick(() => ta.value?.focus()) })
onMounted(() => { void refreshEngine(); ta.value?.focus() })
</script>

<template>
  <div class="w-full min-w-0">
    <div
      class="composer relative w-full rounded-[24px] border bg-surface transition-colors"
      :class="[hero ? 'p-5' : 'p-4', menu ? 'border-accent' : 'border-line focus-within:border-accent']"
    >
      <div v-if="menu" class="fixed inset-0 z-20" @click="menu = ''" />

      <!-- 说话的地方。/ 与 @ 是真按键（见 onKey），获取方式另有底栏那几颗，占位文案不再重复教。
           占位词走原生 placeholder：拼音还没上屏时浏览器就知道框里有字，自己会把它隐掉。 -->
      <textarea
        ref="ta"
        v-model="text"
        :rows="hero ? 3 : 1"
        placeholder="描述要做的事"
        class="w-full resize-none bg-transparent text-[15px] leading-[1.65] text-ink outline-none placeholder:text-ink-3"
        @input="grow"
        @keydown="onKey"
        @paste="onPaste"
      />

      <!-- 贴上来的图：缩略图就是它自己，底下那行小字只在存不下时出现 -->
      <div v-if="images.length || attachError" class="mt-2.5 flex flex-wrap items-center gap-2">
        <span
          v-for="im in images"
          :key="im.file"
          class="relative inline-grid h-[52px] w-[52px] shrink-0 place-items-center overflow-hidden rounded-inset border border-line"
        >
          <img :src="im.url" :alt="im.label" class="h-full w-full object-cover">
          <button
            class="absolute right-0.5 top-0.5 grid h-4 w-4 place-items-center rounded-full bg-ink/70 text-surface transition-colors hover:bg-ink"
            :aria-label="`去掉 ${im.label}`"
            @click="removeImage(im.file)"
          >
            <IconX :size="13" />
          </button>
        </span>
        <span v-if="attaching" class="inline-flex items-center gap-1.5 text-[13px] text-ink-3">
          <IconLoaderCircle :size="13" class="animate-spin" />存图中
        </span>
        <span v-if="attachError" class="text-[13px] text-red-600">{{ attachError }}</span>
      </div>

      <!-- 带上的东西：只露名字，路径给 Agent 读 -->
      <div v-if="refs.length" class="mt-2.5 flex flex-wrap gap-1.5">
        <span
          v-for="r in refs"
          :key="r.file"
          class="inline-flex max-w-[280px] items-center gap-1.5 rounded-full bg-surface-2 py-1 pl-2.5 pr-1.5 text-[13px] text-ink"
        >
          <component :is="isSkill(r) ? IconWandSparkles : IconFileText" :size="13" class="shrink-0 text-ink-3" />
          <span class="min-w-0 truncate">{{ r.label }}</span>
          <button
            class="grid h-4 w-4 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-line hover:text-ink"
            :aria-label="`去掉 ${r.label}`"
            @click="removeRef(r.file)"
          >
            <IconX :size="13" />
          </button>
        </span>
      </div>

      <div ref="barEl" class="mt-3 flex items-center justify-between gap-3">
        <div class="flex min-w-0 flex-wrap items-center gap-1">
          <!-- 底栏这一排是手边的动作（照美图）：添加收外部的图，素材库是盘上已有的卡，技能和模型各管各的；菜单往下开 -->
          <button
            v-if="visionOn"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            :title="images.length ? `已加 ${images.length}/4 张` : '从外面选图'"
            @click="fileInput?.click()"
          >
            <IconPlus :size="15" />
            添加
          </button>
          <input v-if="visionOn" ref="fileInput" type="file" accept="image/*" multiple class="hidden" @change="onPick">

          <div class="relative">
            <button
              class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors"
              :class="menu === 'asset' ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
              @click="toggle('asset')"
            >
              <IconImages :size="15" />
              素材库
            </button>
            <div
              v-if="menu === 'asset'"
              class="absolute left-0 z-30 flex w-[400px] flex-col rounded-2xl border border-line bg-surface p-1.5 shadow-neo"
              :class="menuDir"
              :style="{ maxHeight: `${menuMax}px` }"
            >
              <div class="flex shrink-0 items-center gap-4 px-2.5 pb-2 pt-1">
                <button
                  v-for="(g, i) in assetGroups"
                  :key="g.label"
                  class="text-[14px] font-medium transition-colors"
                  :class="assetTab === i ? 'text-ink' : 'text-ink-3 hover:text-ink'"
                  @click="assetTab = i; qAsset = ''"
                >
                  {{ g.label }}
                </button>
              </div>
              <div class="mx-2.5 mb-1 h-px shrink-0 bg-line" />
              <div class="mb-1 flex shrink-0 items-center gap-2 px-2.5 py-1.5 text-ink-3">
                <IconSearch :size="15" class="shrink-0" />
                <input
                  ref="assetSearch"
                  v-model="qAsset"
                  class="w-full min-w-0 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
                  placeholder="搜索"
                  :aria-label="`搜索${assetGroups[assetTab]?.label ?? '素材'}`"
                  @keydown.esc="closeMenu()"
                >
              </div>
              <div class="min-h-0 flex-1 overflow-y-auto">
                <button
                  v-for="r in assetShown"
                  :key="r.file"
                  class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[14px] text-ink transition-colors hover:bg-surface-2"
                  @click="addRef(r)"
                >
                  <img
                    v-if="r.cover"
                    :src="r.cover"
                    :alt="r.label"
                    loading="lazy"
                    class="h-11 w-11 shrink-0 rounded-lg border border-line object-cover"
                  >
                  <!-- 没渲出图的稿子留一块同样的空位，标题不许比邻居矮半格、往左窜 -->
                  <span v-else class="h-11 w-11 shrink-0" aria-hidden="true" />
                  <span class="min-w-0 flex-1 truncate">{{ r.label }}</span>
                  <span class="shrink-0 text-[13px] text-ink-3">{{ r.note }}</span>
                </button>
                <div v-if="!assetShown.length" class="px-2.5 py-2 text-[13px] text-ink-3">
                  {{ qAsset ? '这一类里没有匹配的' : '这台机器上还没有' }}
                </div>
              </div>
            </div>
          </div>

          <div class="relative">
            <button
              class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors"
              :class="menu === 'skill' ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
              @click="toggle('skill')"
            >
              <IconWandSparkles :size="15" />
              技能
            </button>
            <div
              v-if="menu === 'skill'"
              class="absolute left-0 z-30 flex max-h-[360px] w-[320px] flex-col rounded-2xl border border-line bg-surface p-1.5 shadow-neo"
              :class="menuDir"
              :style="{ maxHeight: `${menuMax}px` }"
            >
              <div class="mb-1 flex shrink-0 items-center gap-2 px-2.5 py-1.5 text-ink-3">
                <IconSearch :size="15" class="shrink-0" />
                <input
                  ref="skillSearch"
                  v-model="qSkill"
                  class="w-full min-w-0 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
                  placeholder="搜索"
                  aria-label="搜索技能"
                  @keydown.esc="closeMenu()"
                >
              </div>
              <div class="min-h-0 flex-1 overflow-y-auto">
                <button
                  v-for="r in skillShown"
                  :key="r.file"
                  class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[14px] text-ink transition-colors hover:bg-surface-2"
                  @click="addRef(r)"
                >
                  <IconWandSparkles :size="15" class="shrink-0 text-ink-3" />
                  {{ r.label }}
                </button>
                <div v-if="!skillShown.length" class="px-2.5 py-2 text-[13px] text-ink-3">{{ qSkill ? '没有匹配的' : '这台机器上还没装技能' }}</div>
              </div>
            </div>
          </div>

          <!-- 模型：点开是配置页 AI 模型里那几行配着的名字，勾中的随这一趟话交出去，不改配置 -->
          <button
            v-if="!engineRows.length"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-red-600 transition-colors hover:bg-surface-2"
            @click="openEngine"
          >
            <IconSparkles :size="15" />
            还没配模型
          </button>
          <div v-else class="relative">
            <button
              class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors"
              :class="menu === 'model' ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
              @click="toggle('model')"
            >
              <IconSparkles :size="15" />
              模型
              <IconChevronDown :size="13" class="text-ink-3" />
            </button>
            <div
              v-if="menu === 'model'"
              class="absolute left-0 z-30 flex w-[280px] flex-col rounded-2xl border border-line bg-surface p-1.5 shadow-neo"
              :class="menuDir"
              :style="{ maxHeight: `${menuMax}px` }"
            >
              <div class="min-h-0 flex-1 overflow-y-auto">
                <template v-for="g in modelGroups" :key="g.id">
                  <div class="px-2.5 pb-1 pt-2 text-[13px] font-semibold text-ink-3">{{ g.label }}</div>
                  <button
                    v-for="r in g.items"
                    :key="r.key"
                    class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[14px] text-ink transition-colors hover:bg-surface-2"
                    @click="selectRow(r.key)"
                  >
                    <component :is="CHANNEL_ICON[r.id]" :size="15" class="shrink-0 text-ink-3" />
                    <span class="min-w-0 flex-1 truncate font-metric">{{ r.model }}</span>
                    <IconCheck v-if="rowChecked(r.key)" :size="15" class="shrink-0 text-accent" />
                  </button>
                </template>
              </div>
            </div>
          </div>

          <slot name="meta" />
        </div>

        <div class="flex shrink-0 items-center gap-3">
          <!-- 跑着的时候这一颗换成停止（跟主流对话获取方式同一位置、同一底色）；按下去停的是本机那条 Agent -->
          <button
            v-if="busy"
            class="grid h-[42px] w-[42px] place-items-center rounded-full bg-accent text-accent-ink transition-opacity hover:bg-accent-hover"
            :class="stopping && 'cursor-not-allowed opacity-50'"
            :disabled="stopping"
            :title="stopping ? '已经在收了' : '停止这一条'"
            aria-label="停止"
            @click="emit('stop')"
          >
            <span class="block h-3 w-3 rounded-[2px] bg-current" />
          </button>
          <button
            v-else
            class="grid h-[42px] w-[42px] place-items-center rounded-full transition-colors"
            :class="canSend ? 'bg-accent text-accent-ink hover:bg-accent-hover' : 'cursor-not-allowed bg-surface-2 text-ink-3'"
            :disabled="!canSend"
            :title="agentOn ? '发送' : '模型未连接'"
            aria-label="发送"
            @click="submit"
          >
            <IconSend :size="22" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
