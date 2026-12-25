<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-vue-next'
import { agentChoice, agentModel, agentOverride, defaultAgent, defaultAgentModel, localAgents, refreshLocalAgents, setDefaultAgent, effortOptions, selectedEffort, setAgentEffort } from '../lib/agentChoice'

const { t } = useI18n()
const props = defineProps<{ disabled?: boolean; settings?: boolean }>()
const panelId = useId()
const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const open = ref(false)
const group = ref('')
const query = ref('')
const expanded = ref(false)
const position = ref({ left: 0, top: 0, width: 0, maxHeight: 0 })
const logos: Record<string, string> = {
  antigravity: '/agents/antigravity.svg',
  codex: '/agents/chatgpt.svg',
  claude: '/agents/claude.svg',
  codebuddy: '/agents/codebuddy.svg',
}
const currentAgent = computed(() => props.settings ? defaultAgent.value : agentChoice.value)
const currentModel = computed(() => props.settings ? defaultAgentModel.value : agentModel.value)
const selected = computed(() => localAgents.value.find(({ id }) => id === currentAgent.value))
const modelLabel = computed(() => selected.value?.models.find(({ id }) => id === currentModel.value)?.label)
const effortLabels = computed<Record<string, string>>(() => ({ '': t('agentSelect.effortDefault'), minimal: t('agentSelect.effortMinimal'), low: t('agentSelect.effortLow'), medium: t('agentSelect.effortMedium'), high: t('agentSelect.effortHigh'), xhigh: t('agentSelect.effortXHigh'), max: t('agentSelect.effortMax') }))
const efforts = computed(() => effortOptions(currentAgent.value, currentModel.value))
const effort = computed(() => selectedEffort(currentAgent.value, currentModel.value))
const term = computed(() => query.value.trim().toLowerCase())
const groups = computed(() => localAgents.value
  .filter((agent) => term.value || agent.id === group.value)
  .map((agent) => {
    const matchesAgent = agent.label.toLowerCase().includes(term.value)
    const models = agent.models.filter((model) => matchesAgent || model.label.toLowerCase().includes(term.value) || model.id.toLowerCase().includes(term.value))
    return { ...agent, matchesAgent, models, visible: expanded.value || term.value ? models : models.slice(0, 4) }
  }).filter((agent) => agent.matchesAgent || agent.models.length))

function place() {
  const rect = trigger.value?.getBoundingClientRect()
  if (!rect) return
  const width = Math.min(440, window.innerWidth - 24)
  const above = Math.max(0, rect.top - 20)
  const below = Math.max(0, window.innerHeight - rect.bottom - 20)
  const opensAbove = above >= 320 || above > below
  const maxHeight = Math.min(320, opensAbove ? above : below)
  const preferredLeft = props.settings ? rect.right - width : rect.left
  position.value = {
    left: Math.min(Math.max(12, preferredLeft), window.innerWidth - width - 12),
    top: opensAbove ? rect.top - 8 - maxHeight : rect.bottom + 8,
    width,
    maxHeight,
  }
}

function close(restoreFocus = false) {
  open.value = false
  if (restoreFocus) trigger.value?.focus()
}

async function toggle() {
  if (open.value) return close()
  group.value = selected.value?.id || localAgents.value[0]?.id || ''
  expanded.value = (selected.value?.models.findIndex(({ id }) => id === currentModel.value) ?? -1) >= 4
  query.value = ''
  place()
  open.value = true
  await nextTick()
  search.value?.focus()
}

function choose(id: string, model = '') {
  if (props.settings) setDefaultAgent(id, model)
  else {
    agentModel.value = model
    agentOverride.value = id
  }
  if (!effortOptions(id, model).length) close(true)
  else {
    group.value = id
    query.value = ''
    void nextTick(() => panel.value?.querySelector<HTMLButtonElement>('[data-effort][aria-pressed="true"]')?.focus())
  }
}

function outside(event: PointerEvent) {
  const target = event.target as Node
  if (open.value && !panel.value?.contains(target) && !trigger.value?.contains(target)) close()
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    close(true)
  } else if (event.key === 'ArrowDown' && event.target === search.value) {
    event.preventDefault()
    panel.value?.querySelector<HTMLButtonElement>('[data-model]')?.focus()
  }
}

watch(() => props.disabled, (disabled) => { if (disabled) close() })
onMounted(() => {
  void refreshLocalAgents()
  document.addEventListener('pointerdown', outside)
  window.addEventListener('resize', place)
  window.addEventListener('scroll', place, true)
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', outside)
  window.removeEventListener('resize', place)
  window.removeEventListener('scroll', place, true)
})
</script>

<template>
  <button v-if="selected" ref="trigger" type="button"
    class="agent-trigger inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-ink hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
    :class="{ 'bg-surface-2': open }" aria-haspopup="dialog" :aria-expanded="open" :aria-controls="open ? panelId : undefined"
    :disabled="disabled" :title="t('agentSelect.chooseModelWith', { name: selected.label })" @click="toggle">
    <img v-if="logos[selected.id]" :src="logos[selected.id]" alt="" class="size-4 shrink-0">
    <span class="truncate">{{ modelLabel || selected.label }}</span>
    <span v-if="effort" class="shrink-0 text-ink-3">{{ effortLabels[effort] }}</span>
    <ChevronDown :size="13" class="shrink-0 text-ink-3" />
  </button>

  <Teleport to="body">
    <section v-if="open" :id="panelId" ref="panel" role="dialog" :aria-label="t('agentSelect.chooseModel')"
      class="agent-panel fixed z-[2200] flex flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-xl"
      :style="{ left: position.left + 'px', top: position.top + 'px', width: position.width + 'px', height: position.maxHeight + 'px' }"
      @keydown="onKey">
      <div class="shrink-0 border-b border-line p-2.5">
        <label class="agent-search flex h-9 items-center gap-2 rounded-lg border border-transparent bg-surface-2 px-2.5 focus-within:border-accent">
          <Search :size="15" class="shrink-0 text-ink-3" />
          <input ref="search" v-model="query" type="search" :aria-label="t('agentSelect.searchLabel')" :placeholder="t('agentSelect.searchLabel')"
            class="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-ink placeholder:text-ink-3">
        </label>
      </div>

      <div class="flex min-h-0 flex-1">
        <nav :aria-label="t('agentSelect.agentsNav')" class="flex w-[82px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-line px-1.5 py-2">
          <button v-for="agent in localAgents" :key="agent.id" type="button"
            class="agent-option grid min-h-9 place-items-center rounded-lg px-1 text-center text-[11px] font-medium leading-tight hover:bg-surface-2"
            :class="{ 'bg-surface-2': !term && group === agent.id }"
            :aria-pressed="!term && group === agent.id" :aria-label="agent.label" :title="agent.label"
            @click="group = agent.id; query = ''; expanded = false">
            <img v-if="logos[agent.id]" :src="logos[agent.id]" alt="" class="size-[19px]">
            <span v-else>{{ agent.label }}</span>
          </button>
        </nav>

        <div class="min-w-0 flex-1 overflow-y-auto p-1.5">
          <div v-for="agent in groups" :key="agent.id">
            <p v-if="term" class="px-2.5 py-1 text-xs text-ink-3">{{ agent.label }}</p>
            <button v-for="model in agent.visible" :key="model.id" type="button" data-model
              class="agent-option flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm hover:bg-surface-2"
              :class="{ 'bg-surface-2': agent.id === currentAgent && model.id === currentModel }"
              :aria-pressed="agent.id === currentAgent && model.id === currentModel" @click="choose(agent.id, model.id)">
              <span class="min-w-0 flex-1 truncate">{{ model.label }}</span>
              <Check v-if="agent.id === currentAgent && model.id === currentModel" :size="15" />
            </button>
            <button v-if="agent.models.length > agent.visible.length" type="button"
              class="agent-option flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm hover:bg-surface-2"
              @click="expanded = true">
              <span class="flex-1">{{ t('agentSelect.moreModels') }}</span>
              <ChevronRight :size="15" class="text-ink-3" />
            </button>
            <button v-if="agent.matchesAgent" type="button" data-model
              class="agent-option flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm hover:bg-surface-2"
              :class="{ 'bg-surface-2': agent.id === currentAgent && !currentModel }"
              :aria-pressed="agent.id === currentAgent && !currentModel" @click="choose(agent.id)">
              <span class="flex-1">{{ t('agentSelect.defaultModel') }}</span>
              <Check v-if="agent.id === currentAgent && !currentModel" :size="15" />
            </button>
          </div>
          <p v-if="!groups.length" class="px-3 py-4 text-sm text-ink-3">{{ t('agentSelect.noMatch') }}</p>
        </div>
      </div>
      <div v-if="efforts.length && group === currentAgent" role="group" :aria-label="t('agentSelect.effortGroup')"
        class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-3 py-2.5">
        <span class="text-xs font-medium text-ink-2">{{ t('agentSelect.effortGroup') }}</span>
        <div class="flex flex-wrap gap-0.5 rounded-lg bg-surface-2 p-0.5">
          <button v-for="level in ['', ...efforts]" :key="level" type="button" data-effort
            class="agent-option rounded-md px-2 py-1 text-xs hover:bg-surface"
            :class="level === effort ? 'bg-surface font-medium text-ink shadow-sm' : 'text-ink-2'"
            :aria-pressed="level === effort"
            @click="setAgentEffort(currentAgent, currentModel, level); close(true)">
            {{ effortLabels[level] }}
          </button>
        </div>
      </div>
    </section>
  </Teleport>
</template>

<style scoped>
.agent-search input:focus {
  outline: none;
  box-shadow: none;
}
.agent-panel button:focus-visible,
.agent-trigger:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -2px;
}
.agent-option:active,
.agent-trigger:active:not(:disabled) {
  transform: translateY(1px);
}
</style>
