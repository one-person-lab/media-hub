<script setup lang="ts">
import { accountById, groupIdOf } from '../data/store'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import CreationSelectors from '../components/CreationSelectors.vue'
import { useCreationGroup, type CreationSelection } from '../lib/creationSelection'
import ChatComposer from '../components/ChatComposer.vue'
import ChatHistoryButton from '../components/ChatHistoryButton.vue'
import { chatImageUrl, useChat } from '../lib/useChat'
import type { ChatImage, ChatRef } from '../lib/useChat'
import { mdLite } from '../lib/mdLite'
import { useToast } from '../lib/useToast'
import { ChartLine as IconChartLine, Copy as IconCopy, Flame as IconFlame, Image as IconImage, Lightbulb as IconLightbulb, LoaderCircle as IconLoaderCircle, Pen as IconPen, Plus as IconPlus, Send as IconSend, TriangleAlert as IconTriangleAlert, Video as IconVideo, WandSparkles as IconWandSparkles } from 'lucide-vue-next'

const { t } = useI18n()
const { conversation, streaming, running, stopping, error, elapsed, send, requestStop, reset } = useChat()
const { toast } = useToast()

const draft = ref('')
const groupId = useCreationGroup()
const choices = ref({ platform: '', form: 'image', brandName: '' })
const creation = computed<CreationSelection>({
  get: () => ({ ...choices.value, groupId: groupId.value }),
  set: ({ groupId: group, ...rest }) => { groupId.value = group; choices.value = rest },
})
const incomingAccount = new URLSearchParams(location.hash.split('?')[1]).get('account')
if (incomingAccount) {
  const account = accountById(incomingAccount)
  if (account) creation.value = { ...creation.value, groupId: groupIdOf(account), platform: account.platform }
  history.replaceState(history.state, '', '#/chat')
}
const composer = ref<InstanceType<typeof ChatComposer> | null>(null)

const empty = computed(() => !conversation.value?.messages.length)
const messages = computed(() => conversation.value?.messages || [])

const answering = computed(() => running.value && messages.value[messages.value.length - 1]?.role === 'user')


const streamHtml = computed(() => {
  const html = mdLite(streaming.value)
  const caret = '<span class="chat-caret"></span>'
  const tail = /<\/(p|li|h4|code)>(?:<\/(?:ul|ol|pre)>)*$/.exec(html)
  const at = tail ? (tail.index as number) : html.lastIndexOf('</')
  if (at < 0) return html + caret
  return html.slice(0, at) + caret + html.slice(at)
})


const streamEl = ref<HTMLDivElement | null>(null)
watch(
  () => [conversation.value?.id, messages.value.length, streaming.value.length, answering.value],
  () => void nextTick(() => {
    const el = streamEl.value
    if (el) el.scrollTop = el.scrollHeight
  }),
)


const quick = computed(() => [
  { icon: IconFlame, tint: 'bg-neo-pink', title: t('chat.quick.teardownTitle'), text: t('chat.quick.teardownText') },
  { icon: IconLightbulb, tint: 'bg-neo-yellow', title: t('chat.quick.topicsTitle'), text: t('chat.quick.topicsText') },
  { icon: IconCopy, tint: 'bg-neo-blue', title: t('chat.quick.cloneTitle'), text: t('chat.quick.cloneText') },
  { icon: IconPen, tint: 'bg-neo-purple', title: t('chat.quick.rewriteTitle'), text: t('chat.quick.rewriteText') },
  { icon: IconImage, tint: 'bg-neo-green', title: t('chat.quick.imageTitle'), text: t('chat.quick.imageText') },
  { icon: IconVideo, tint: 'bg-accent-soft', title: t('chat.quick.videoTitle'), text: t('chat.quick.videoText') },
  { icon: IconSend, tint: 'bg-neo-blue', title: t('chat.quick.draftTitle'), text: t('chat.quick.draftText') },
  { icon: IconChartLine, tint: 'bg-neo-purple', title: t('chat.quick.reviewTitle'), text: t('chat.quick.reviewText') },
])

async function onSend(payload: { text: string; refs: ChatRef[]; images: ChatImage[] }) {
  const err = await send(payload.text, payload.refs, payload.images, creation.value)
  if (err) toast(err)
}

async function onStop() {
  const r = await requestStop()
  if (!r.ok) toast(r.error || t('chat.stopFail'))
}

function fill(text: string) {
  draft.value = text
  composer.value?.focus()
}
</script>

<template>
  
  <div class="flex flex-col">
    
    <div v-if="empty" class="flex flex-1 flex-col items-center justify-center py-6">
      <div class="w-full max-w-[900px]">
        <div class="mb-6 flex items-center gap-2">
          <h1 class="text-[30px] leading-[1.25] font-medium tracking-tight text-ink">
            {{ t('chat.heroPrefix') }}<span class="rounded-[10px] bg-accent-soft px-2.5 text-ink">{{ t('chat.heroAccent') }}</span>{{ t('chat.heroSuffix') }}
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
        >
          <template #meta>
            <CreationSelectors v-model="creation" compact :disabled="running" />
          </template>
        </ChatComposer>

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

    
    <template v-else>
      <div class="mx-auto flex w-full max-w-[860px] shrink-0 items-center gap-3 pb-3 pt-4">
        <h1 class="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">{{ conversation?.title || t('chat.untitled') }}</h1>
        <div class="flex shrink-0 items-center gap-1">
          <ChatHistoryButton align="right" />
          <button
            class="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            :title="t('chat.newChat')"
            :aria-label="t('chat.newChat')"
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
              <details v-if="m.creation?.references.length" class="max-w-[85%] rounded-lg border border-line px-3 py-2 text-sm">
                <summary>{{ t('creationSettings.used', { count: m.creation.references.length }) }}</summary>
                <details v-for="reference in m.creation.references" :key="reference.id" class="mt-2">
                  <summary>{{ reference.title }}</summary>
                  <p class="whitespace-pre-wrap py-2">{{ reference.excerpt }}</p>
                </details>
              </details>
              <div class="max-w-[85%] whitespace-pre-wrap rounded-[18px] bg-accent-soft px-4 py-2.5 text-[15px] leading-[1.7] text-ink">{{ m.text }}</div>
            </div>
            
            <div v-else-if="m.ok === false" class="flex items-start gap-2 text-[15px] leading-[1.7] text-red-700">
              <IconTriangleAlert :size="15" class="mt-1 shrink-0" />
              <span class="whitespace-pre-wrap">{{ m.text }}</span>
            </div>
            <div v-else class="chat-md text-[15px] leading-[1.75] text-ink" v-html="mdLite(m.text)" />
          </template>

          
          <div v-if="answering" class="flex flex-col gap-1.5">
            <div v-if="streaming" class="chat-md text-[15px] leading-[1.75] text-ink" v-html="streamHtml" />
            <span v-else class="inline-flex items-center gap-1.5 text-[13px] text-ink-3">
              <IconLoaderCircle :size="13" class="animate-spin" />{{ stopping ? t('chat.stopping') : (elapsed > 0 ? t('chat.thinkingElapsed', { n: elapsed }) : t('chat.thinking')) }}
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
        >
          <template #meta>
            <CreationSelectors v-model="creation" compact :disabled="running" />
          </template>
        </ChatComposer>
      </div>
    </template>
  </div>
</template>
