<script setup lang="ts">
/** 历史对话那一颗：图标键 + 往下开的名单，首页与会话页共用这一个获取方式。
 *  名单就是 GET /__chat 顺手交出来的那份，不另开端点；每次打开重拉一遍，刚说过话不会还是旧名单。 */
import { computed, ref } from 'vue'
import { History as IconHistory } from 'lucide-vue-next'
import { useChat } from '../lib/useChat'

const props = withDefaults(defineProps<{ align?: 'left' | 'right' }>(), { align: 'left' })

const { briefs, conversation, running, open, sync } = useChat()
const pop = ref(false)

/** 盘上存的是「2026-11-06 10:38」这种本地串，超过一周直接给月-日 */
function ago(at: string) {
  const t = new Date(at.replace(' ', 'T')).getTime()
  if (!Number.isFinite(t)) return ''
  const min = Math.max(0, Math.floor((Date.now() - t) / 60_000))
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.floor(h / 24)
  return d < 7 ? `${d} 天前` : at.slice(5, 10)
}

function toggle() {
  pop.value = !pop.value
  if (pop.value && !running.value) void sync()
}

const pick = (id: string) => {
  pop.value = false
  open(id)
}

const current = computed(() => conversation.value?.id || '')
</script>

<template>
  <div class="relative shrink-0">
    <button
      class="grid h-8 w-8 place-items-center rounded-lg transition-colors"
      :class="pop ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
      title="历史对话"
      aria-label="历史对话"
      @click="toggle"
    >
      <IconHistory :size="15" />
    </button>
    <div v-if="pop" class="fixed inset-0 z-20" @click="pop = false" />
    <div
      v-if="pop"
      class="absolute top-full z-30 mt-2 max-h-[360px] w-[340px] overflow-y-auto rounded-2xl border border-line bg-surface p-1.5 shadow-neo"
      :class="props.align === 'right' ? 'right-0' : 'left-0'"
    >
      <button
        v-for="b in briefs"
        :key="b.id"
        class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[14px] text-ink transition-colors hover:bg-surface-2"
        :class="b.id === current && 'bg-surface-2'"
        @click="pick(b.id)"
      >
        <span class="min-w-0 flex-1 truncate">{{ b.title }}</span>
        <span class="shrink-0 text-[13px] text-ink-3">{{ ago(b.at) }}</span>
      </button>
      <div v-if="!briefs.length" class="px-2.5 py-2 text-[13px] text-ink-3">还没有历史对话</div>
    </div>
  </div>
</template>
