<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ChevronDown, Settings2, SlidersHorizontal } from 'lucide-vue-next'
import { accountGroups, groupById, productProfiles, cardThemes } from '../data/store'
import type { CreationSelection } from '../lib/creationSelection'
import CreationSettings from './CreationSettings.vue'
import SelectMenu from './SelectMenu.vue'

const props = defineProps<{ modelValue: CreationSelection; fixedForm?: boolean; fixedPlatform?: boolean; fixedBrand?: boolean; compact?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: CreationSelection] }>()
const settings = ref(false)
const open = ref(false)
const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const pos = ref({ left: 0, top: 0, width: 300 })

const groupOptions = computed(() => accountGroups.map(({ id, name }) => ({ value: id, label: name })))
const brandOptions = computed(() => [{ value: '', label: '不推广品牌' }, ...productProfiles.map(({ name }) => ({ value: name, label: name }))])
const platformOptions = computed(() => [
  { value: '', label: '不限平台' },
  ...[...new Set(cardThemes.platforms.map(({ label }) => label))].filter(Boolean).map((name) => ({ value: name, label: name })),
])
const defaultGroupId = computed(() => accountGroups[0]?.id || 'default')
const hasCustomContext = computed(() => {
  const g = props.modelValue.groupId && props.modelValue.groupId !== defaultGroupId.value
  const p = !props.fixedPlatform && !!props.modelValue.platform
  const b = !props.fixedBrand && !!props.modelValue.brandName
  return !!(g || p || b)
})
const summaryLabel = computed(() => {
  const parts: string[] = []
  if (!props.fixedForm) parts.push(props.modelValue.form === 'video' ? t('creationSettings.video') : t('creationSettings.image'))
  if (props.modelValue.groupId && props.modelValue.groupId !== defaultGroupId.value) {
    parts.push(groupById(props.modelValue.groupId).name)
  }
  if (!props.fixedPlatform && props.modelValue.platform) parts.push(props.modelValue.platform)
  if (!props.fixedBrand && props.modelValue.brandName) parts.push(props.modelValue.brandName)
  return parts.join(' · ') || t('creationSettings.title')
})

function change(key: keyof CreationSelection, value: string) {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}

function place() {
  const rect = trigger.value?.getBoundingClientRect()
  if (!rect) return
  const width = Math.min(312, window.innerWidth - 24)
  const estHeight = 260
  const above = rect.top - 16
  const below = window.innerHeight - rect.bottom - 16
  const openAbove = below < estHeight && above > below
  pos.value = {
    left: Math.min(Math.max(12, rect.left), window.innerWidth - width - 12),
    top: openAbove ? Math.max(12, rect.top - 8 - estHeight) : rect.bottom + 8,
    width,
  }
}

function toggle() {
  if (props.disabled) return
  if (open.value) { open.value = false; return }
  place()
  open.value = true
}

function onOutside(e: PointerEvent) {
  if (!open.value || settings.value) return
  const target = e.target as HTMLElement | null
  if (!target) return
  if (panel.value?.contains(target) || trigger.value?.contains(target)) return
  // SelectMenu 的下拉选项通过 Teleport 挂在 body 上，点击其菜单项时不关闭当前浮层
  if (target.closest('[role="listbox"]')) return
  open.value = false
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) {
    e.stopPropagation()
    open.value = false
    trigger.value?.focus()
  }
}

watch(() => props.disabled, (d) => { if (d) open.value = false })
onMounted(() => {
  document.addEventListener('pointerdown', onOutside)
  window.addEventListener('resize', place)
  window.addEventListener('scroll', place, true)
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', onOutside)
  window.removeEventListener('resize', place)
  window.removeEventListener('scroll', place, true)
})

const { t } = useI18n()
</script>

<template>
  <template v-if="compact">
    <button
      ref="trigger"
      type="button"
      :disabled="disabled"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :title="t('creationSettings.title')"
      class="inline-flex h-8 max-w-[220px] items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
      :class="open || hasCustomContext ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
      @click="toggle"
    >
      <SlidersHorizontal :size="15" class="shrink-0" />
      <span class="min-w-0 truncate">{{ summaryLabel }}</span>
      <ChevronDown :size="13" class="shrink-0 text-ink-3" />
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        ref="panel"
        role="dialog"
        :aria-label="t('creationSettings.title')"
        class="fixed z-[2100] flex flex-col gap-3 rounded-2xl border border-line bg-surface p-3.5 text-ink shadow-xl"
        :style="{ left: `${pos.left}px`, top: `${pos.top}px`, width: `${pos.width}px` }"
        @keydown="onKey"
      >
        <div v-if="!fixedForm" class="flex items-center justify-between gap-3">
          <span class="shrink-0 text-xs font-medium text-ink-2">{{ t('creationSettings.form') }}</span>
          <div class="inline-flex rounded-lg bg-surface-2 p-0.5">
            <button
              v-for="opt in [{ value: 'image', label: t('creationSettings.image') }, { value: 'video', label: t('creationSettings.video') }]"
              :key="opt.value"
              type="button"
              class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
              :class="modelValue.form === opt.value ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink'"
              @click="change('form', opt.value)"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <div v-if="groupOptions.length > 1" class="flex items-center justify-between gap-2">
          <span class="shrink-0 text-xs font-medium text-ink-2">{{ t('creationSettings.group') }}</span>
          <div class="flex min-w-0 flex-1 items-center justify-end gap-1.5">
            <SelectMenu class="w-40" :disabled="disabled" :options="groupOptions" :label="t('creationSettings.group')" :model-value="modelValue.groupId" @update:model-value="change('groupId', $event)" />
            <button type="button" class="btn-ghost !px-2" :title="t('creationSettings.title')" :aria-label="t('creationSettings.title')" :disabled="disabled" @click="open = false; settings = true">
              <Settings2 :size="15" />
            </button>
          </div>
        </div>

        <div v-if="!fixedPlatform" class="flex items-center justify-between gap-3">
          <span class="shrink-0 text-xs font-medium text-ink-2">{{ t('creationSettings.platform') }}</span>
          <SelectMenu class="w-48" :disabled="disabled" :options="platformOptions" :label="t('creationSettings.platform')" :model-value="modelValue.platform" @update:model-value="change('platform', $event)" />
        </div>

        <div v-if="!fixedBrand && brandOptions.length > 1" class="flex items-center justify-between gap-3">
          <span class="shrink-0 text-xs font-medium text-ink-2">{{ t('creationSettings.brand') }}</span>
          <SelectMenu class="w-48" :disabled="disabled" :options="brandOptions" :label="t('creationSettings.brand')" :model-value="modelValue.brandName" @update:model-value="change('brandName', $event)" />
        </div>
      </div>
    </Teleport>

    <CreationSettings v-if="settings" :group="modelValue.groupId" :name="groupById(modelValue.groupId).name" @close="settings = false" />
  </template>

  <div v-else class="flex flex-wrap items-center gap-2">
    <SelectMenu v-if="groupOptions.length > 1" class="w-36" :disabled="disabled" :options="groupOptions" :label="t('creationSettings.group')" :model-value="modelValue.groupId" @update:model-value="change('groupId', $event)" />
    <button type="button" class="btn-ghost !px-2" :title="t('creationSettings.title')" :aria-label="t('creationSettings.title')" :disabled="disabled" @click="settings = true"><Settings2 :size="15" /></button>
    <SelectMenu v-if="!fixedPlatform" class="w-28" :disabled="disabled" :options="platformOptions" :label="t('creationSettings.platform')" :model-value="modelValue.platform" @update:model-value="change('platform', $event)" />
    <SelectMenu v-if="!fixedForm" class="w-24" :disabled="disabled" :options="[{ value: 'image', label: t('creationSettings.image') }, { value: 'video', label: t('creationSettings.video') }]" :label="t('creationSettings.form')" :model-value="modelValue.form" @update:model-value="change('form', $event)" />
    <SelectMenu v-if="!fixedBrand && brandOptions.length > 1" class="w-36" :disabled="disabled" :options="brandOptions" :label="t('creationSettings.brand')" :model-value="modelValue.brandName" @update:model-value="change('brandName', $event)" />
    <CreationSettings v-if="settings" :group="modelValue.groupId" :name="groupById(modelValue.groupId).name" @close="settings = false" />
  </div>
</template>
