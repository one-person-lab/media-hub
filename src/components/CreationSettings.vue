<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Check, FileText, FileUp, Link, LoaderCircle, Plus, Sparkles, Trash2, X } from 'lucide-vue-next'
import { articles } from '../data/store'
import { errLine } from '../utils/failText'
import { importCreationDocument } from '../lib/importCreationDocument'
import { agentChoice, agentModel, agentEffort } from '../lib/agentChoice'
import { useConfirm } from '../lib/useConfirm'
import SelectMenu from './SelectMenu.vue'

const props = defineProps<{ group?: string; brand?: string; name: string }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const fields = [
  ['positioning', '账号定位', '例如：分享家庭烘焙经验的业余面包师'],
  ['audience', '目标受众', '例如：周末有空，第一次尝试做面包的人'],
  ['direction', '内容方向', '例如：家庭烘焙、失败复盘、工具选购'],
  ['style', '表达风格', '例如：短句，先给结论，用厨房里的例子'],
  ['requirements', '创作要求', '例如：给出克数和时间，不承诺每次都能成功'],
] as const

type Profile = Partial<Record<typeof fields[number][0], string>>
type Reference = { id?: string; source?: string; title: string; text: string; kind: 'work' | 'document'; enabled: boolean }

const tabs = computed(() => (props.group ? ['创作设置', '参考作品', '参考资料'] : ['品牌资料']))
const tab = ref(tabs.value[0])
const profile = ref<Profile>({})
const saved = ref<Profile>({})
const references = ref<Reference[]>([])
const editing = ref<Reference | null>(null)
const suggestions = ref<Profile | null>(null)
const error = ref('')
const loading = ref(false)
const ready = ref(false)
const busy = ref(false)
const analyzing = ref(false)
const savedNotice = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const formRef = ref<HTMLFormElement | null>(null)
const workId = ref('')
const webUrl = ref('')
const showWeb = ref(false)
const { confirm } = useConfirm()

const works = computed(() => articles.filter((item) => item.body || item.copy || item.voiceover))
const workOptions = computed(() => works.value.map((item) => ({ value: item.id, label: item.title })))
const workRefCount = computed(() => references.value.filter((item) => item.kind === 'work').length)
const docRefCount = computed(() => references.value.filter((item) => item.kind === 'document').length)
const currentReferences = computed(() => references.value.filter((item) => item.kind === (tab.value === '参考作品' ? 'work' : 'document')))
const isProfileTab = computed(() => tab.value === t('creationSettings.title'))
const url = computed(() => '/__creation-settings?' + new URLSearchParams(props.group ? { group: props.group } : { brand: props.brand || '' }))

let loadVersion = 0
onBeforeUnmount(() => { loadVersion++ })

function resizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.max(el.scrollHeight + 2, 76)}px`
}

async function syncAllTextareas() {
  await nextTick()
  const root = formRef.value
  if (!root) return
  root.querySelectorAll<HTMLTextAreaElement>('textarea[data-autogrow]').forEach(resizeTextarea)
}

watch([ready, isProfileTab], ([isReady, isProfile]) => {
  if (isReady && isProfile) syncAllTextareas()
})

function tabCount(name: string) {
  if (name === '参考作品') return workRefCount.value
  if (name === '参考资料' || name === '品牌资料') return docRefCount.value
  return 0
}

function previewText(text: string) {
  return String(text || '').replace(/\s+/g, ' ').trim()
}

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' })
  const value = await response.json()
  if (!response.ok || !value.ok) throw new Error(value.error)
  return value
}

async function load() {
  const version = ++loadVersion
  tab.value = tabs.value[0]
  editing.value = null
  suggestions.value = null
  ready.value = false
  loading.value = true
  error.value = ''
  try {
    const value = await request<{ profile: Profile; references: Reference[] }>(url.value)
    if (version !== loadVersion) return
    profile.value = { ...value.profile }
    saved.value = value.profile
    references.value = value.references
    ready.value = true
    syncAllTextareas()
  } catch (cause) {
    if (version === loadVersion) error.value = errLine(cause, '读取失败，请重试')
  } finally {
    if (version === loadVersion) loading.value = false
  }
}
watch(url, load, { immediate: true })

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  savedNotice.value = false
  error.value = ''
  try {
    await action()
  } catch (cause) {
    error.value = errLine(cause, '操作失败，请重试')
  } finally {
    busy.value = false
  }
}

function saveProfile() {
  return run(async () => {
    const value = await request<{ profile: Profile }>(url.value, { action: 'profile', profile: profile.value, previous: saved.value })
    profile.value = { ...value.profile }
    saved.value = value.profile
    savedNotice.value = true
    syncAllTextareas()
  })
}

function newReference() {
  workId.value = ''
  webUrl.value = ''
  showWeb.value = false
  editing.value = { title: '', text: '', enabled: true, kind: tab.value === '参考作品' ? 'work' : 'document' }
}

function pickWork(id: string) {
  const work = works.value.find((item) => item.id === id)
  if (!work || !editing.value) return
  workId.value = id
  editing.value.title = work.title.slice(0, 120)
  editing.value.text = (work.body || work.copy || work.voiceover).slice(0, 60000)
}

async function importText(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const target = editing.value
  if (!file || !target) return
  error.value = ''
  try {
    Object.assign(target, await importCreationDocument(file))
  } catch {
    error.value = '文件读取失败，请选择 Word 文档或 UTF-8 编码的文本文件，正文最多 6 万字'
  }
}

function importWeb() {
  return run(async () => {
    const value = await request<{ reference: Pick<Reference, 'title' | 'text' | 'source'> }>(url.value, { action: 'import-web', url: webUrl.value })
    if (editing.value) editing.value = { ...editing.value, ...value.reference }
    showWeb.value = false
  })
}

function saveReference(reference: Reference) {
  return run(async () => {
    const value = await request<{ references: Reference[] }>(url.value, { action: 'save-reference', reference })
    references.value = value.references
    editing.value = null
  })
}

async function removeReference(item: Reference) {
  if (!await confirm({ title: '删除资料', message: `删除「${item.title}」？` })) return
  await run(async () => {
    const value = await request<{ references: Reference[] }>(url.value, { action: 'remove-reference', id: item.id })
    references.value = value.references
    editing.value = null
  })
}

function analyze() {
  analyzing.value = true
  return run(async () => {
    const value = await request<{ profile: Profile }>('/__analyze-creation-account', {
      groupId: props.group,
      agentChoice: agentChoice.value,
      agentModel: agentModel.value,
      agentEffort: agentEffort.value,
    })
    suggestions.value = value.profile
  }).finally(() => {
    analyzing.value = false
  })
}

function applySuggestions() {
  if (!suggestions.value) return
  for (const key of ['positioning', 'audience', 'direction', 'style'] as const) {
    if (suggestions.value[key]) profile.value[key] = suggestions.value[key]
  }
  suggestions.value = null
  syncAllTextareas()
}
</script>

<template>
  <Teleport to="body">
    <div
      v-dialog="group ? t('creationSettings.title') : t('creationSettings.brandDocs')"
      class="modal"
      @keydown.esc.stop="!busy && emit('close')"
    >
      <div class="absolute inset-0 bg-black/50" @click="!busy && emit('close')" />
      <section class="card modal-card relative z-10 max-w-3xl">
        <!-- 顶部固定栏 -->
        <header class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-7 py-4">
          <h2 class="min-w-0 truncate text-base font-semibold text-ink">{{ name }}</h2>
          <div class="flex shrink-0 items-center gap-1">
            <button
              v-if="tabs.length === 1 && ready && !editing && currentReferences.length"
              type="button"
              class="btn-ghost !p-1.5"
              :title="t('creationSettings.addReference', { label: tab })"
              :aria-label="t('creationSettings.addReference', { label: tab })"
              :disabled="busy"
              @click="newReference"
            >
              <Plus :size="15" />
            </button>
            <button
              type="button"
              class="btn-ghost !p-1.5"
              :aria-label="t('creationSettings.close')"
              :title="t('creationSettings.close')"
              :disabled="busy"
              @click="emit('close')"
            >
              <X :size="18" />
            </button>
          </div>
        </header>

        <!-- 页签栏（带数量，内容区不再重复标题） -->
        <nav v-if="tabs.length > 1" class="flex shrink-0 items-center justify-between gap-2 border-b border-line px-7">
          <div class="flex items-center gap-6">
            <button
              v-for="item in tabs"
              :key="item"
              type="button"
              class="relative flex items-center gap-1.5 py-3 text-sm transition-colors"
              :class="item === tab ? 'font-semibold text-ink' : 'text-ink-2 hover:text-ink'"
              :aria-pressed="item === tab"
              :disabled="busy"
              @click="tab = item; editing = null; error = ''; savedNotice = false"
            >
              <span>{{ item }}</span>
              <span v-if="tabCount(item)" class="text-xs tabular-nums text-ink-3">{{ tabCount(item) }}</span>
              <span
                class="absolute inset-x-0 bottom-0 h-[2px] rounded-full transition-opacity"
                :class="item === tab ? 'bg-accent' : 'opacity-0'"
                aria-hidden="true"
              />
            </button>
          </div>
          <button
            v-if="!isProfileTab && ready && !editing && currentReferences.length"
            type="button"
            class="btn-ghost !px-2 !py-1"
            :title="t('creationSettings.addReference', { label: tab })"
            :aria-label="t('creationSettings.addReference', { label: tab })"
            :disabled="busy"
            @click="newReference"
          >
            <Plus :size="15" />
          </button>
        </nav>

        <!-- 中间唯一滚动主体（文本框自动撑高，无内部嵌套滚动与切字） -->
        <div class="modal-body px-7 py-6">
          <p v-if="error" role="alert" class="mb-5 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400">
            {{ error }}
          </p>

          <div v-if="loading" role="status" class="flex items-center gap-2 py-16 text-sm text-ink-3">
            <LoaderCircle :size="15" class="animate-spin" />
            <span>{{ t('creationSettings.loading') }}</span>
          </div>

          <div v-else-if="!ready" class="py-16 text-center">
            <button type="button" class="btn" @click="load">{{ t('creationSettings.retry') }}</button>
          </div>

          <!-- 页签一：创作设置 -->
          <form v-else-if="isProfileTab" id="creation-profile-form" ref="formRef" class="space-y-6" @submit.prevent="saveProfile">
            <div v-if="suggestions" class="space-y-3 rounded-xl border border-accent/30 bg-accent/5 p-5">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-sm font-semibold text-ink">{{ t('creationSettings.suggestions') }}</h3>
                <div class="flex items-center gap-2">
                  <button type="button" class="btn-ghost !px-2.5 !py-1 text-xs" @click="suggestions = null">
                    {{ t('creationSettings.dismiss') }}
                  </button>
                  <button type="button" class="btn btn-primary !px-3 !py-1 text-xs" @click="applySuggestions">
                    {{ t('creationSettings.applySuggestions') }}
                  </button>
                </div>
              </div>
              <dl class="space-y-3 text-sm">
                <div v-for="[key, label] in fields" v-show="suggestions[key]" :key="key">
                  <dt class="text-xs font-medium text-ink-3">{{ label }}</dt>
                  <dd class="mt-1 whitespace-pre-wrap leading-6 text-ink-2">{{ suggestions[key] }}</dd>
                </div>
              </dl>
            </div>

            <label v-for="[key, label, example] in fields" :key="key" class="block space-y-2">
              <span class="block text-sm font-medium text-ink">{{ label }}</span>
              <textarea
                v-model="profile[key]"
                data-autogrow
                class="input w-full resize-none overflow-hidden bg-surface-2/50 px-4 py-3 font-normal leading-7 focus:bg-surface"
                rows="2"
                maxlength="4000"
                :placeholder="example"
                :disabled="busy"
                @input="resizeTextarea($event.target as HTMLTextAreaElement)"
              />
            </label>
          </form>

          <!-- 页签二/三：参考作品 & 参考资料（编辑态） -->
          <form v-else-if="editing" id="creation-ref-form" class="space-y-5" @submit.prevent="saveReference(editing)">
            <div class="flex flex-wrap items-center gap-2">
              <SelectMenu
                v-if="editing.kind === 'work' && workOptions.length"
                :model-value="workId"
                :options="workOptions"
                :label="t('creationSettings.pickWork')"
                :placeholder="t('creationSettings.pickWork')"
                @update:model-value="pickWork"
              />
              <button
                v-if="editing.kind === 'document'"
                type="button"
                class="btn inline-flex items-center gap-1.5 !px-3 !py-1.5 text-xs"
                @click="showWeb = !showWeb"
              >
                <Link :size="13" />
                <span>{{ t('creationSettings.importWeb') }}</span>
              </button>
              <input ref="fileInput" type="file" class="hidden" accept=".txt,.md,.csv,.docx" @change="importText" />
              <button
                type="button"
                class="btn inline-flex items-center gap-1.5 !px-3 !py-1.5 text-xs"
                @click="fileInput?.click()"
              >
                <FileUp :size="13" />
                <span>{{ t('creationSettings.importFile') }}</span>
              </button>
            </div>

            <div v-if="showWeb" class="flex items-end gap-2">
              <label class="grid min-w-0 flex-1 gap-1.5 text-sm font-medium">
                {{ t('creationSettings.url') }}
                <input v-model.trim="webUrl" type="url" class="input font-normal" placeholder="https://" />
              </label>
              <button type="button" class="btn" :disabled="!webUrl || busy" @click="importWeb">
                {{ busy ? t('creationSettings.parsing') : t('creationSettings.import') }}
              </button>
            </div>

            <label class="block space-y-2">
              <span class="block text-sm font-medium text-ink">{{ t('creationSettings.fieldTitle') }}</span>
              <input v-model="editing.title" class="input w-full px-3.5 py-2.5 font-normal" required maxlength="120" />
            </label>

            <label class="block space-y-2">
              <span class="block text-sm font-medium text-ink">{{ t('creationSettings.body') }}</span>
              <textarea v-model="editing.text" class="input w-full resize-y px-4 py-3 font-normal leading-7" required rows="14" maxlength="60000" />
            </label>
          </form>

          <!-- 页签二/三：空态 -->
          <div v-else-if="!currentReferences.length" class="flex flex-col items-center justify-center gap-3 py-20 text-center">
            <FileText :size="28" class="text-ink-3/60" />
            <p class="text-sm text-ink-3">{{ t('creationSettings.empty', { label: tab }) }}</p>
            <button
              type="button"
              class="btn btn-primary mt-1 inline-flex items-center gap-1.5 !px-4 !py-1.5 text-sm"
              :disabled="busy"
              @click="newReference"
            >
              <Plus :size="15" />
              <span>{{ t('creationSettings.addReference', { label: tab }) }}</span>
            </button>
          </div>

          <!-- 页签二/三：列表 -->
          <ul v-else class="divide-y divide-line">
            <li
              v-for="item in currentReferences"
              :key="item.id"
              class="group flex items-center gap-3 py-3"
            >
              <button
                type="button"
                class="min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-surface-2"
                :disabled="busy"
                @click="editing = { ...item }"
              >
                <div class="truncate text-sm font-medium text-ink">{{ item.title }}</div>
                <p v-if="item.text" class="mt-0.5 truncate text-xs text-ink-3">{{ previewText(item.text) }}</p>
              </button>

              <button
                type="button"
                role="switch"
                :aria-checked="item.enabled"
                :aria-label="item.enabled ? t('creationSettings.enabled') : t('creationSettings.disabled')"
                :title="item.enabled ? t('creationSettings.enabled') : t('creationSettings.disabled')"
                :disabled="busy"
                class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50"
                :class="item.enabled ? 'bg-accent' : 'bg-surface-2 ring-1 ring-line-strong'"
                @click="saveReference({ ...item, enabled: !item.enabled })"
              >
                <span
                  class="inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform"
                  :class="item.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'"
                />
              </button>

              <button
                type="button"
                class="btn-ghost shrink-0 !p-1.5 text-ink-3 hover:!text-red-500 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                :aria-label="t('creationSettings.removeReference')"
                :title="t('creationSettings.removeReference')"
                :disabled="busy"
                @click="removeReference(item)"
              >
                <Trash2 :size="13" />
              </button>
            </li>
          </ul>
        </div>

        <!-- 底部固定操作栏 -->
        <footer
          v-if="ready && (isProfileTab || editing)"
          class="flex shrink-0 items-center justify-between gap-3 border-t border-line bg-surface px-7 py-3.5"
        >
          <template v-if="isProfileTab">
            <button
              type="button"
              class="btn inline-flex items-center gap-1.5 !px-3 !py-1.5 text-sm"
              :disabled="busy"
              @click="analyze"
            >
              <LoaderCircle v-if="analyzing" :size="15" class="animate-spin" />
              <Sparkles v-else :size="15" />
              <span>{{ t('creationSettings.analyze') }}</span>
            </button>
            <div class="flex items-center gap-3">
              <span v-if="savedNotice" role="status" class="inline-flex items-center gap-1 text-xs text-emerald-500">
                <Check :size="13" />
                {{ t('creationSettings.saved') }}
              </span>
              <button
                type="submit"
                form="creation-profile-form"
                class="btn btn-primary !px-4 !py-1.5 text-sm"
                :disabled="busy"
              >
                {{ t('creationSettings.saveSettings') }}
              </button>
            </div>
          </template>

          <template v-else-if="editing">
            <span />
            <div class="flex items-center gap-2">
              <button type="button" class="btn !px-3.5 !py-1.5 text-sm" :disabled="busy" @click="editing = null">
                {{ t('creationSettings.cancel') }}
              </button>
              <button type="submit" form="creation-ref-form" class="btn btn-primary !px-4 !py-1.5 text-sm" :disabled="busy">
                {{ t('creationSettings.save') }}
              </button>
            </div>
          </template>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
