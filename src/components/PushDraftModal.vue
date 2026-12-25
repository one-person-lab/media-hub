<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import PlatformLogo from './PlatformLogo.vue'
import { ChevronDown, Grid2X2, Search, Users, X as IconX } from 'lucide-vue-next'


export interface PushDraftTarget {
  account: string
  label: string
  platform: string
  state: 'todo' | 'pushed' | 'blocked' | 'unwritten'
  note?: string
  
  env?: string
}
export interface PushDraftGroup {
  id: string
  name: string
  targets: PushDraftTarget[]
}

const props = defineProps<{
  groups: PushDraftGroup[]
  
  initial: string[]
  initialGroup?: string
  videoTitle?: string
  
  dateLabel?: string
}>()
const { t } = useI18n()
const emit = defineEmits<{ close: []; confirm: [accounts: string[]] }>()

const allTargets = computed(() => props.groups.flatMap((group) => group.targets))
const groupNames = computed(() => new Map(
  props.groups.flatMap((group) => group.targets.map((target) => [target.account, group.name] as const)),
))
const isSelectable = (target: PushDraftTarget) => target.state === 'todo' || target.state === 'pushed'
const selectable = computed(() => allTargets.value.filter(isSelectable))
const picked = ref(props.initial.filter((id) => selectable.value.some((target) => target.account === id)))
const groupId = ref(props.initialGroup ?? '')
const query = ref('')
const showSelected = ref(false)

const activeGroup = computed(() => props.groups.find((group) => group.id === groupId.value))
const showGroupName = computed(() => !activeGroup.value || showSelected.value)
const selected = computed(() => selectable.value.filter((target) => picked.value.includes(target.account)))
const visibleTargets = computed(() => {
  if (showSelected.value) return selected.value
  const targets = activeGroup.value?.targets ?? allTargets.value
  const search = query.value.trim().toLowerCase()
  return targets.filter((target) => target.label.toLowerCase().includes(search))
})
const visibleIds = computed(() => visibleTargets.value
  .filter(isSelectable)
  .map((target) => target.account))
const allChecked = computed(() => !!visibleIds.value.length && visibleIds.value.every((id) => picked.value.includes(id)))
const someChecked = computed(() => visibleIds.value.some((id) => picked.value.includes(id)))

function selectGroup(id: string) {
  groupId.value = id
  showSelected.value = false
}

function toggleVisible() {
  picked.value = allChecked.value
    ? picked.value.filter((id) => !visibleIds.value.includes(id))
    : [...new Set([...picked.value, ...visibleIds.value])]
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-dialog="t('pushDraft.dialogLabel')" class="modal modal--center z-[2110]">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-3xl">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div class="min-w-0">
          <h2 class="text-[15px] font-medium">{{ t('pushDraft.title') }}</h2>
          <p v-if="videoTitle" class="mt-0.5 truncate text-sm text-ink-2" :title="videoTitle">{{ videoTitle }}</p>
        </div>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="t('pushDraft.close')" :aria-label="t('pushDraft.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body grid gap-5 p-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <nav :aria-label="t('pushDraft.navLabel')" class="min-w-0">
          <h3 class="mb-2 text-sm font-medium">{{ t('pushDraft.groupsTitle') }}</h3>
          <div class="flex gap-1 overflow-x-auto sm:flex-col">
            <button type="button" class="group-option" :aria-pressed="!showSelected && !activeGroup"
              @click="selectGroup('')">
              <Grid2X2 :size="15" class="shrink-0" />
              <span class="flex-1">{{ t('pushDraft.allAccounts') }}</span>
              <span class="tabular-nums text-ink-3">{{ allTargets.length }}</span>
            </button>
            <button v-for="group in groups" :key="group.id" type="button" class="group-option"
              :aria-pressed="!showSelected && activeGroup?.id === group.id" @click="selectGroup(group.id)">
              <Users :size="15" class="shrink-0" />
              <span class="flex-1">{{ group.name }}</span>
              <span class="tabular-nums text-ink-3">{{ group.targets.length }}</span>
            </button>
          </div>
        </nav>

        <section class="flex min-w-0 flex-col gap-3">
          <label v-if="!showSelected" class="flex items-center gap-2 rounded-inset border border-line px-3 py-2 focus-within:border-accent">
            <Search :size="15" class="shrink-0 text-ink-3" />
            <input v-model="query" type="search" :aria-label="t('pushDraft.searchLabel')" :placeholder="t('pushDraft.searchPlaceholder')"
              class="w-full min-w-0 bg-transparent text-sm outline-none" />
          </label>
          <h3 class="text-sm font-medium">{{ showSelected ? t('pushDraft.selectedTitle') : activeGroup?.name ?? t('pushDraft.allAccounts') }}</h3>
          <label v-if="!showSelected && visibleIds.length" class="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" class="h-3.5 w-3.5 shrink-0 accent-accent" :checked="allChecked"
              :indeterminate="someChecked && !allChecked" @change="toggleVisible" />
            {{ query.trim() ? t('pushDraft.selectAllSearch') : activeGroup ? t('pushDraft.selectAllGroup') : t('pushDraft.selectAll') }}
          </label>
          <p v-if="!visibleTargets.length" class="py-4 text-sm text-ink-3">
            {{ showSelected ? t('pushDraft.emptySelected') : query.trim() ? t('pushDraft.emptySearch') : activeGroup ? t('pushDraft.emptyGroup') : t('pushDraft.emptyNone') }}
          </p>
          <ul v-else class="flex flex-col gap-2">
            <li v-for="target in visibleTargets" :key="target.account">
              <label class="account-option" :class="{ 'account-option--selected': picked.includes(target.account),
                'cursor-pointer': isSelectable(target) }">
                <input v-model="picked" type="checkbox" class="h-3.5 w-3.5 shrink-0 accent-accent"
                  :value="target.account" :disabled="!isSelectable(target)"
                  :aria-label="[target.label, showGroupName ? groupNames.get(target.account) : ''].filter(Boolean).join('，')" />
                <PlatformLogo :platform="target.platform" :size="22" />
                <span class="min-w-0 flex-1 break-words">
                  <span class="block font-medium">{{ target.label }}</span>
                  <span v-if="target.label !== target.platform || showGroupName" class="block text-aux text-ink-2">
                    {{ [target.label !== target.platform ? target.platform : '', showGroupName ? groupNames.get(target.account) : ''].filter(Boolean).join(' · ') }}
                  </span>
                </span>
                <span v-if="target.note || target.env" class="text-right text-aux text-ink-3">
                  {{ target.note || target.env }}
                </span>
              </label>
            </li>
          </ul>
        </section>
      </div>

      <div class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
        <div class="mr-auto flex flex-wrap items-center gap-2 text-sm tabular-nums">
          <span>
            {{ t('pushDraft.pickedCount', { n: selected.length }) }}<template v-if="dateLabel"> · {{ dateLabel }}</template>
          </span>
          <button type="button" class="btn !gap-1 !px-2 !py-1" :aria-pressed="showSelected"
            @click="showSelected = !showSelected">
            {{ showSelected ? t('pushDraft.backToList') : t('pushDraft.viewSelected') }} <ChevronDown :size="13" :class="{ 'rotate-180': showSelected }" />
          </button>
        </div>
        <button class="btn !px-4 !py-1.5" @click="emit('close')">{{ t('pushDraft.cancel') }}</button>
        <button class="btn btn-primary !px-4 !py-1.5" :disabled="!selected.length"
          @click="emit('confirm', selected.map((t) => t.account))">
          {{ selected.length ? t('pushDraft.startSaveN', { n: selected.length }) : t('pushDraft.startSave') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.group-option,
.account-option {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  border-radius: var(--app-radius-md);
  font-size: 0.875rem;
}

.group-option {
  padding: 0.625rem 0.75rem;
  text-align: left;
  white-space: nowrap;
}

.group-option:hover,
.group-option[aria-pressed='true'],
.account-option--selected {
  background: var(--app-accent-soft);
}

.account-option {
  padding: 0.75rem;
  border: 1px solid var(--app-line);
}

.account-option--selected {
  border-color: var(--app-accent);
}
</style>
