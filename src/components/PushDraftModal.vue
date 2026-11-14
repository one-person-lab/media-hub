<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import PlatformLogo from './PlatformLogo.vue'
import { Send as IconSend, X as IconX } from 'lucide-vue-next'

/** 批量存草稿的账号选择：状态由创作台算好传进来，弹层只管勾选与读数。
 *  已存草稿 / 推不动 / 还没写稿的号摆出来但不参与勾选，免得勾了个空组还以为推了。 */
export interface PushDraftTarget {
  account: string
  label: string
  platform: string
  state: 'todo' | 'pushed' | 'blocked' | 'unwritten'
  note?: string
}
export interface PushDraftGroup {
  id: string
  name: string
  targets: PushDraftTarget[]
}

const props = defineProps<{
  groups: PushDraftGroup[]
  /** 按当前推送范围预选的分组 id */
  initial: string[]
  /** 定时保存的读数（立即保存不传） */
  dateLabel?: string
}>()
const emit = defineEmits<{ close: []; confirm: [accounts: string[]] }>()

const todoOf = (g: PushDraftGroup) => g.targets.filter((t) => t.state === 'todo')
const picked = ref<string[]>(props.initial.filter((id) => props.groups.some((g) => g.id === id && todoOf(g).length)))

const selectable = computed(() => props.groups.filter((g) => todoOf(g).length))
const allChecked = computed(() => !!selectable.value.length && selectable.value.every((g) => picked.value.includes(g.id)))
const someChecked = computed(() => selectable.value.some((g) => picked.value.includes(g.id)))
const selected = computed(() => props.groups.filter((g) => picked.value.includes(g.id)).flatMap(todoOf))

function toggle(id: string) {
  picked.value = picked.value.includes(id) ? picked.value.filter((x) => x !== id) : [...picked.value, id]
}
function toggleAll() {
  picked.value = allChecked.value ? [] : selectable.value.map((g) => g.id)
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-dialog="'保存到草稿箱'" class="modal modal--center z-[2110]">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-lg">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <span class="text-[15px] font-medium">保存到草稿箱</span>
        <button class="btn shrink-0 !px-2.5 !py-1" title="关闭" aria-label="关闭" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body flex flex-col gap-2.5 p-5">
        <label class="flex cursor-pointer items-center gap-2.5 px-0.5 text-sm text-ink-2">
          <input type="checkbox" class="h-3.5 w-3.5 shrink-0 accent-accent" :checked="allChecked"
            :indeterminate="someChecked && !allChecked" @change="toggleAll" />
          全选
        </label>
        <ul class="flex flex-col divide-y divide-line rounded-inset border border-line">
          <li v-for="g in groups" :key="g.id">
            <label class="flex items-start gap-3 px-3 py-2.5" :class="todoOf(g).length ? 'cursor-pointer' : 'opacity-55'">
              <input type="checkbox" class="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent" :disabled="!todoOf(g).length"
                :checked="picked.includes(g.id)" :aria-label="g.name" @change="toggle(g.id)" />
              <span class="min-w-0 flex-1">
                <span class="flex items-baseline gap-2 text-sm">
                  <span class="font-medium text-ink">{{ g.name }}</span>
                  <span class="ml-auto shrink-0 text-aux tabular-nums text-ink-3">{{ todoOf(g).length }} 个账号</span>
                </span>
                <span class="mt-1.5 flex flex-wrap gap-1.5">
                  <span v-for="t in g.targets" :key="t.account" class="chip !py-0.5"
                    :class="t.state === 'pushed' ? '!bg-tone-published'
                      : t.state === 'blocked' ? '!bg-tone-failed'
                        : t.state === 'unwritten' ? '!bg-tone-idle !text-ink-3' : ''">
                    <PlatformLogo :platform="t.platform" :size="13" />
                    {{ t.label }}
                    <span v-if="t.note" class="font-normal text-ink-2">{{ t.note }}</span>
                  </span>
                </span>
              </span>
            </label>
          </li>
        </ul>
      </div>

      <div class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
        <span class="mr-auto text-sm tabular-nums text-ink-3">
          已选 {{ selected.length }} 个账号<template v-if="dateLabel"> · {{ dateLabel }}</template>
        </span>
        <button class="btn !px-4 !py-1.5" @click="emit('close')">取消</button>
        <button class="btn btn-primary !px-4 !py-1.5" :disabled="!selected.length"
          @click="emit('confirm', selected.map((t) => t.account))">
          <IconSend :size="15" class="shrink-0" /> 开始推送
        </button>
      </div>
    </div>
  </div>
</template>