<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import ChatComposer from '../components/ChatComposer.vue'
import ChatHistoryButton from '../components/ChatHistoryButton.vue'
import { chatImageUrl, useChat } from '../lib/useChat'
import type { ChatImage, ChatRef } from '../lib/useChat'
import { mdLite } from '../lib/mdLite'
import { useToast } from '../lib/useToast'
import { ChartLine as IconChartLine, Copy as IconCopy, Flame as IconFlame, Image as IconImage, Lightbulb as IconLightbulb, LoaderCircle as IconLoaderCircle, Pen as IconPen, Plus as IconPlus, Send as IconSend, TriangleAlert as IconTriangleAlert, Video as IconVideo, WandSparkles as IconWandSparkles } from 'lucide-vue-next'

const { conversation, streaming, running, stopping, error, elapsed, send, requestStop, reset } = useChat()
const { toast } = useToast()

const draft = ref('')
const composer = ref<InstanceType<typeof ChatComposer> | null>(null)

const empty = computed(() => !conversation.value?.messages.length)
const messages = computed(() => conversation.value?.messages || [])
/** 最后一条是用户说的 = Agent 正在答这条，进度挂在这儿 */
const answering = computed(() => running.value && messages.value[messages.value.length - 1]?.role === 'user')

/** 逐字长出来的那段边收边渲染。光标要跟在最后一个字后面：
 *  列表和代码块外面还套着 ul/ol/pre，光标得塞进最里层那一项，不能落在列表下面自成一行。 */
const streamHtml = computed(() => {
  const html = mdLite(streaming.value)
  const caret = '<span class="chat-caret"></span>'
  const tail = /<\/(p|li|h4|code)>(?:<\/(?:ul|ol|pre)>)*$/.exec(html)
  const at = tail ? (tail.index as number) : html.lastIndexOf('</')
  if (at < 0) return html + caret
  return html.slice(0, at) + caret + html.slice(at)
})

/* 新落的话、新长出来的字都把这一列带到底，否则跑长的任务要人手动滚 */
const streamEl = ref<HTMLDivElement | null>(null)
watch(
  () => [conversation.value?.id, messages.value.length, streaming.value.length, answering.value],
  () => void nextTick(() => {
    const el = streamEl.value
    if (el) el.scrollTop = el.scrollHeight
  }),
)

/** 一排快捷获取方式：每张卡对应一条已经跑通的线，点了把这句话填进输入框，改完再发也来得及 */
const quick = [
  { icon: IconFlame, tint: 'bg-neo-pink', title: '爆款拆解', text: '拆解最新那条爆款，结论逐条标出处' },
  { icon: IconLightbulb, tint: 'bg-neo-yellow', title: '今天写什么', text: '从最近 7 天的爆款里挑几个我能接着写的内容，每个都带出处' },
  { icon: IconCopy, tint: 'bg-neo-blue', title: '复刻排版', text: '把爆款采集最新那条小红书按原版排版复刻一篇，先开源笔记看排版再动手' },
  { icon: IconPen, tint: 'bg-neo-purple', title: '爆款改写', text: '把创作台最新那篇稿子按爆款的写法改一版' },
  { icon: IconImage, tint: 'bg-neo-green', title: '生成图片', text: '把创作台最新那篇稿子渲成 1242×1660 图卡' },
  { icon: IconVideo, tint: 'bg-accent-soft', title: '视频创作', text: '把创作台最新那篇稿子写成一条短视频脚本' },
  { icon: IconSend, tint: 'bg-neo-blue', title: '存到草稿箱', text: '把最新那版存到小红书草稿箱' },
  { icon: IconChartLine, tint: 'bg-neo-purple', title: '数据复盘', text: '把最近 7 天的赞藏评和粉丝变化复盘一遍，指出哪条该续做' },
]

async function onSend(payload: { text: string; refs: ChatRef[]; images: ChatImage[] }) {
  const err = await send(payload.text, payload.refs, payload.images)
  if (err) toast(err)
}

async function onStop() {
  const r = await requestStop()
  if (!r.ok) toast(r.error || '停止请求没送到本地服务')
}

function fill(text: string) {
  draft.value = text
  composer.value?.focus()
}
</script>

<template>
  <!-- 整屏高度由外壳的弹性列给（App.vue 在「对话」这一站把内容列撑满），这里只管自己内部的分栏 -->
  <div class="flex flex-col">
    <!-- 空态：打开即落这里，首页就是这张输入框 + 一排获取方式（2026-11-01 照美图设计台重排）。
         标题一行话说清这屏干什么，剩下的交给输入框的占位文案。 -->
    <div v-if="empty" class="flex flex-1 flex-col items-center justify-center py-6">
      <div class="w-full max-w-[900px]">
        <div class="mb-6 flex items-center gap-2">
          <h1 class="text-[30px] leading-[1.25] font-medium tracking-tight text-ink">
            今天想把哪条<span class="rounded-[10px] bg-accent-soft px-2.5 text-ink">发出去</span>？
          </h1>
          <ChatHistoryButton />
        </div>

        <ChatComposer
          ref="composer"
          v-model="draft"
          hero
          :busy="running"
          :stopping="stopping"
          @submit="onSend"
          @stop="onStop"
        />

        <div class="mt-6 grid grid-cols-4 gap-3 xl:grid-cols-8">
          <button
            v-for="q in quick"
            :key="q.title"
            class="group rounded-2xl bg-surface p-3.5 text-left shadow-neo transition-all hover:-translate-y-px hover:shadow-neo-lg"
            @click="fill(q.text)"
          >
            <span class="grid h-[38px] w-[38px] place-items-center rounded-[11px]" :class="q.tint">
              <component :is="q.icon" :size="22" class="text-ink transition-colors group-hover:text-accent" />
            </span>
            <span class="mt-3.5 block text-[13px] font-medium text-ink-2 transition-colors group-hover:text-ink">
              {{ q.title }}
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- 有会话：一列居中读，动作收在标题那一行的左边（顶栏的主题与账号在右上角，不往那边挤） -->
    <template v-else>
      <div class="mx-auto flex w-full max-w-[860px] shrink-0 items-center gap-3 pb-3 pt-4">
        <h1 class="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">{{ conversation?.title || '对话' }}</h1>
        <div class="flex shrink-0 items-center gap-1">
          <ChatHistoryButton align="right" />
          <button
            class="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            title="新对话"
            aria-label="新对话"
            @click="reset"
          >
            <IconPlus :size="15" />
          </button>
        </div>
      </div>

      <div ref="streamEl" class="min-h-0 flex-1 overflow-y-auto">
        <div class="mx-auto flex w-full max-w-[860px] flex-col gap-5 pb-5">
          <template v-for="(m, i) in messages" :key="i">
            <div v-if="m.role === 'user'" class="flex flex-col items-end gap-1.5">
              <div v-if="m.refs?.length" class="flex flex-wrap justify-end gap-1.5">
                <span
                  v-for="r in m.refs"
                  :key="r.file"
                  class="inline-flex max-w-[280px] items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-[13px] text-ink-2"
                >
                  <IconWandSparkles v-if="r.file.startsWith('.agents/skills/')" :size="13" class="shrink-0" />
                  <span class="min-w-0 truncate">{{ r.label }}</span>
                </span>
              </div>
              <div v-if="m.images?.length" class="flex flex-wrap justify-end gap-1.5">
                <img
                  v-for="f in m.images"
                  :key="f"
                  :src="chatImageUrl(f)"
                  class="h-[68px] w-[68px] rounded-lg border border-line object-cover"
                  loading="lazy"
                />
              </div>
              <div class="max-w-[85%] whitespace-pre-wrap rounded-[18px] bg-accent-soft px-4 py-2.5 text-[15px] leading-[1.7] text-ink">{{ m.text }}</div>
            </div>
            <!-- 助手的话不套卡：一列正文直接读，出错才给红 -->
            <div v-else-if="m.ok === false" class="flex items-start gap-2 text-[15px] leading-[1.7] text-red-700">
              <IconTriangleAlert :size="15" class="mt-1 shrink-0" />
              <span class="whitespace-pre-wrap">{{ m.text }}</span>
            </div>
            <div v-else class="chat-md text-[15px] leading-[1.75] text-ink" v-html="mdLite(m.text)" />
          </template>

          <!-- 正在答：话一个字一个字长出来，光标挂在最后一行行尾；第一个字还没落地才给一行「思考中」 -->
          <div v-if="answering" class="flex flex-col gap-1.5">
            <div v-if="streaming" class="chat-md text-[15px] leading-[1.75] text-ink" v-html="streamHtml" />
            <span v-else class="inline-flex items-center gap-1.5 text-[13px] text-ink-3">
              <IconLoaderCircle :size="13" class="animate-spin" />{{ stopping ? '正在收尾' : (elapsed > 0 ? '思考中 · ' + elapsed + ' 秒' : '思考中') }}
            </span>
          </div>

          <div v-if="error" class="flex items-start gap-2 text-[14px] leading-relaxed text-red-700">
            <IconTriangleAlert :size="15" class="mt-0.5 shrink-0" />
            <span>{{ error }}</span>
          </div>
        </div>
      </div>

      <div class="mx-auto w-full max-w-[860px] shrink-0">
        <ChatComposer
          ref="composer"
          v-model="draft"
          :busy="running"
          :stopping="stopping"
          @submit="onSend"
          @stop="onStop"
        />
      </div>
    </template>
  </div>
</template>
