<script setup lang="ts">
/**
 * 技能：本机装着的那批技能文件（底账是 config/capabilities.json 里 kind=skill 的那些）。
 * 版式照美图设计室与 Lovart 的技能页：封面 + 名字 + 一句话 + 一行读数，hover 出主 CTA，
 * 点卡片进详情，工具条上一颗「添加技能」。机器自己跑的活在地址栏 #/admin 的后台，
 * 界面功能和模型设置各有自己的入口，都不是技能，不进这一屏。
 * 封面是每条技能专属的插画海报：按环节配色、按技能画它做的事（2026-11-07 改）。
 * 不再摆采集来的原文封面和草稿文字稿——那是内容，不是这条技能的样子；
 * 本机真跑了多少仍留在卡片底下那行读数里。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  absorbBroadcasts, capStages, holdSelfWrite, readings, resync, type CapItem,
} from '../data/store'
import SkillCover from '../components/SkillCover.vue'
import SkillDetailModal from '../components/SkillDetailModal.vue'
import PageHeader from '../components/PageHeader.vue'
import SearchField from '../components/SearchField.vue'
import AddSkillModal from '../components/AddSkillModal.vue'
import { useToast } from '../lib/useToast'
import { CircleAlert as IconWarn, Plus as IconPlus } from 'lucide-vue-next'

const emit = defineEmits<{ go: [id: string] }>()
const { toast } = useToast()

/** 摊平一层，把所属环节挂到条目上：分组和筛选都按表里的环节顺序走。
 * 这一屏只摆有技能文件的条目；能力表里 ui / engine / script 那些是功能与配置，不是技能。 */
interface Row extends CapItem {
  stage: string
}
const rows = computed<Row[]>(() =>
  capStages.flatMap((s) => s.items.filter((i) => i.kind === 'skill').map((i) => ({ ...i, stage: s.stage }))),
)

const q = ref('')
const stage = ref('')
const addOpen = ref(false)

/** 环节 chips 只列这张表里真有的那几档，且不受当前筛选影响——筛完只剩一格，chip 行不该跟着塌 */
const stages = computed(() => capStages.map((s) => s.stage).filter((st) => rows.value.some((i) => i.stage === st)))
/** 添加技能时能选的环节仍是全量表：某个环节眼下没有技能，也该能把新技能放进去 */
const allStages = computed(() => capStages.map((s) => s.stage))

const matches = (it: Row, kw: string) =>
  `${it.label} ${it.desc} ${it.ref || ''} ${it.model || ''}`.toLowerCase().includes(kw)

/** 一张平铺的格子，顺序跟着表里的环节走；环节是筛选条件，不在格子上再切一次分组标题 */
const flat = computed(() => {
  const kw = q.value.trim().toLowerCase()
  return rows.value.filter((it) => (!stage.value || it.stage === stage.value) && (!kw || matches(it, kw)))
})
const filtered = computed(() => !!(stage.value || q.value.trim()))

/* ==================== 卡底读数：只数这条技能真跑出来的东西 ==================== */
const torn = computed(() => readings.filter((r) => r.analysis))

/** 读数只给这条技能自己产出的东西；创作那几条的产出在作品那一屏数着 */
const madeOf = (it: Row) => (it.ref === 'viral-teardown' ? `本机已拆解 ${torn.value.length} 篇` : '')

/* ==================== 卡上那颗主 CTA ====================
 * 复制一段提示词，把这份技能文件点名给 AI 助手，然后去对话那一屏。 */
async function useSkill(it: Row) {
  const cmd = `用「${it.label}」这份技能：${it.desc}\n先把 .agents/skills/${it.ref}/SKILL.md 读一遍再动手，结果写进原来的文件。`
  try {
    await navigator.clipboard.writeText(cmd)
    toast('提示词已复制')
    emit('go', 'chat')
  } catch {
    toast('浏览器拦了剪贴板，手动选中复制一下', 'fail')
  }
}

/* ==================== 详情 ==================== */
const openKey = ref('')
const open = computed(() => flat.value.find((i) => i.label === openKey.value) || null)
/** 地址栏带第二段就能直接打开某条技能的详情（与品牌详情同一套深链） */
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
/** 弹层挂着时把重建广播吸掉，否则跑完一趟的存盘会把详情顶掉（同素材库） */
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

/** 加完一条就地换新表：新卡片直接出现在格子里，不刷整页 */
async function added() {
  holdSelfWrite()
  await resync()
}
</script>

<template>
  <div class="flex flex-col gap-4 pb-10">
    <PageHeader title="技能" />

    <div class="station-toolbar top-[var(--page-header-h,0px)]">
      <div class="flex flex-wrap items-center gap-2.5">
        <SearchField v-model="q" placeholder="搜索技能" label="搜索技能" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <button class="btn btn-primary !px-3 !py-1.5 flex items-center gap-1.5" @click="addOpen = true">
            <IconPlus :size="15" />添加技能
          </button>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <button class="seg" :class="!stage && 'is-selected'" @click="stage = ''">全部</button>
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
      <p class="mt-3 text-sm text-ink-2">技能清单没读到</p>
    </div>

    <div v-else-if="!flat.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
      <p class="text-sm text-ink-2">{{ filtered ? '没有匹配的技能' : '还没有技能' }}</p>
      <button v-if="!filtered" class="btn btn-primary mt-4 !px-3 !py-1.5" @click="addOpen = true">添加技能</button>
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

          <!-- 悬浮层自己不吃指针，只有那颗按钮吃：否则整块预览点不下去，
               而且按钮正压在预览中央，点卡片等于点了它——详情弹层永远出不来 -->
          <div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-200 group-hover:bg-black/25 group-hover:opacity-100">
            <button
              class="btn pointer-events-none !rounded-full !bg-white/95 !px-3.5 !py-1.5 text-xs !text-ink hover:!bg-white group-hover:pointer-events-auto"
              @click.stop="useSkill(it)"
            >
              使用技能
            </button>
          </div>
        </div>

        <div class="flex min-w-0 flex-col gap-1 px-4 py-3.5">
          <p class="truncate text-[15px] font-medium text-ink">{{ it.label }}</p>
          <p class="line-clamp-2 text-aux leading-5 text-ink-2">{{ it.desc }}</p>
          <p v-if="it.status !== 'ok'" class="flex items-center gap-1 text-aux text-red-600">
            <IconWarn :size="13" />技能文件缺失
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
