<script setup lang="ts">
/**
 * 技能屏「添加技能」的弹层，两条路都落到同一处：config/capabilities.json 加一行。
 * 新建那份连技能文件一起写，导入那条只把盘上已有的目录添加进账。
 * 界面不碰路径也不碰 JSON：字段填完交给 /__skills，写进文件与校验都在服务端。
 */
import { errLine } from '../utils/failText'
import { computed, onMounted, ref } from 'vue'
import DetailModal from './DetailModal.vue'
import { useToast } from '../lib/useToast'
import { CircleAlert as IconWarn, LoaderCircle as IconSpin } from 'lucide-vue-next'

defineProps<{ stages: string[] }>()
const emit = defineEmits<{ close: []; added: [] }>()
const { toast } = useToast()

type Candidate = { ref: string; label: string; desc: string }
const mode = ref<'create' | 'import'>('create')
const loading = ref(true)
const busy = ref('')
const msg = ref('')
const candidates = ref<Candidate[]>([])
const stage = ref('创作')
const form = ref({ label: '', desc: '', prompt: '' })

const canCreate = computed(
  () => !busy.value && !!form.value.label.trim() && !!form.value.desc.trim() && !!form.value.prompt.trim(),
)

onMounted(async () => {
  try {
    const o = await (await fetch('/__skills')).json()
    if (!o.ok) throw new Error(o.error || '读取失败')
    candidates.value = o.candidates || []
    if (!o.stages?.includes(stage.value)) stage.value = o.stages?.[0] || stage.value
  } catch (e) {
    msg.value = errLine(e, '本机技能读取失败')
  } finally {
    loading.value = false
  }
})

async function submit(body: Record<string, unknown>, who: string) {
  busy.value = who
  msg.value = ''
  try {
    const o = await (await fetch('/__skills', { method: 'POST', body: JSON.stringify(body) })).json()
    if (!o.ok) throw new Error(o.error || '保存失败')
    toast(`「${o.added.label}」已添加到技能`)
    emit('added')
    emit('close')
  } catch (e) {
    msg.value = errLine(e, '这条技能没添加成功')
    busy.value = ''
  }
}

/** 导入一次只收一份：名字与一句话现读自盘上那份文件，收进来前先看一眼 */
function importOne(c: Candidate) {
  submit({ mode: 'import', ref: c.ref, stage: stage.value, label: c.label, desc: c.desc || c.label }, c.ref)
}
</script>

<template>
  <DetailModal @close="emit('close')">
    <template #title>添加技能</template>
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center gap-1.5">
        <button class="seg" :class="mode === 'create' && 'is-selected'" @click="mode = 'create'">新建技能</button>
        <button class="seg" :class="mode === 'import' && 'is-selected'" @click="mode = 'import'">导入本机技能</button>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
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

      <p v-if="msg" class="flex items-center gap-1.5 text-sm text-red-600">
        <IconWarn :size="15" />{{ msg }}
      </p>

      <form
        v-if="mode === 'create'"
        class="flex flex-col gap-3"
        @submit.prevent="canCreate && submit({ mode: 'create', ...form, stage }, form.label.trim())"
      >
        <label class="flex flex-col gap-1.5">
          <span class="text-aux text-ink-3">名称</span>
          <input v-model="form.label" class="input" placeholder="评论区选题" maxlength="24" />
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-aux text-ink-3">简介</span>
          <input v-model="form.desc" class="input" maxlength="60" />
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-aux text-ink-3">技能说明</span>
          <textarea
            v-model="form.prompt"
            class="input min-h-[9rem] resize-y leading-6"
          />
        </label>
        <button type="submit" class="btn btn-primary self-start !px-3.5 !py-1.5 flex items-center gap-1.5" :disabled="!canCreate">
          <IconSpin v-if="busy" :size="15" class="animate-spin" />创建技能
        </button>
      </form>

      <div v-else class="flex flex-col gap-2">
        <div v-if="loading" class="flex items-center gap-2 py-6 text-sm text-ink-3">
          <IconSpin :size="15" class="animate-spin" />正在读取本机技能
        </div>
        <template v-else-if="candidates.length">
          <div
            v-for="c in candidates"
            :key="c.ref"
            class="flex items-center gap-3 rounded-bento border border-line bg-surface px-3.5 py-3"
          >
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium text-ink">{{ c.label }}</p>
              <p v-if="c.desc" class="line-clamp-1 text-aux text-ink-3">{{ c.desc }}</p>
            </div>
            <button class="btn shrink-0 !px-3 !py-1.5 text-xs" :disabled="!!busy" @click="importOne(c)">
              {{ busy === c.ref ? '正在添加' : '添加' }}
            </button>
          </div>
        </template>
        <p v-else class="py-6 text-center text-sm text-ink-3">本机已有的技能都添加过了</p>
      </div>
    </div>
  </DetailModal>
</template>
