<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { navItems, navOf, type NavItem } from '../lib/nav'
import { loginAlerts, clientDownloadUrl, downloads, gotoStudio, isGuest } from '../data/store'
import { isDesktopClient, useAuth } from '../lib/useAuth'
import { useGenerate } from '../lib/useGenerate'
import { MonitorDown as IconMonitorDown, PanelLeft as IconPanelLeft, Settings as IconSettings } from 'lucide-vue-next'
import SidebarAccount from './SidebarAccount.vue'

const { t } = useI18n()
const { me } = useAuth()
const props = defineProps<{ current: string }>()
const emit = defineEmits<{ (e: 'select', id: string): void; (e: 'open', panel: 'config' | 'download'): void }>()


const activeId = computed(() => navOf(props.current)?.id)


const GEN_STATION: Record<string, string> = { create: 'studio-image', teardown: 'inspiration', gate: 'inspiration' }
const gen = useGenerate()

const genDot = computed(() => {
  if (gen.busy.value) return { id: GEN_STATION[gen.runningKind.value], tone: 'run', text: `${gen.runningText.value}${t('nav.runningSuffix')}`, key: gen.jobKey.value }
  if (gen.genError.value) return { id: GEN_STATION[gen.errorKind.value], tone: 'fail', text: gen.genError.value, key: gen.errorKey.value }
  return null
})
const dotOf = (id: string) => (genDot.value?.id && genDot.value.id === id ? genDot.value : null)
function clickItem(item: NavItem) {
  const d = genDot.value
  if (d && d.id === item.id) {
    
    if (d.key) gotoStudio(d.key)
    else emit('select', item.id)
    if (d.tone === 'fail') gen.dismissError()
    return
  }
  emit('select', item.id)
}


const authPlatforms = computed(() => loginAlerts.value.flatMap((g) => g.items.map((i) => i.label)))
const itemTitle = (item: NavItem) => {
  if (item.id === 'accounts' && authPlatforms.value.length) {
    return t('nav.reauthTip', { platforms: authPlatforms.value.join('、') })
  }
  return dotOf(item.id)?.text || ''
}


const rows = computed(() => {
  const out: ({ kind: 'label'; text: string } | { kind: 'item'; item: NavItem })[] = []
  let last: string | undefined
  for (const item of navItems) {
    if (isGuest.value && item.id === 'products') continue
    if (item.group && item.group !== last) out.push({ kind: 'label', text: item.group })
    last = item.group
    out.push({ kind: 'item', item })
  }
  return out
})


const collapsed = ref(localStorage.getItem('sidenav-collapsed') === '1')
watch(collapsed, (v) => localStorage.setItem('sidenav-collapsed', v ? '1' : '0'))


const tip = ref<{ text: string; x: number; y: number } | null>(null)
const showTip = (e: MouseEvent, text: string) => {
  const b = (e.currentTarget as HTMLElement).getBoundingClientRect()
  tip.value = { text, x: b.right + 8, y: b.top + b.height / 2 }
}
const hideTip = () => (tip.value = null)

window.addEventListener('scroll', hideTip, true)
onBeforeUnmount(() => window.removeEventListener('scroll', hideTip, true))
</script>

<template>
  
  <aside
    class="relative flex h-full shrink-0 flex-col overflow-hidden bg-surface transition-[width] duration-200 ease-out"
    :class="collapsed ? 'side-nav-collapsed w-14' : 'w-[216px]'"
  >
    <div class="mac-traffic-bar app-drag h-11 shrink-0 items-center pl-[88px]">
      <button
        v-if="!collapsed"
        type="button"
        class="app-no-drag btn-ghost !h-8 !w-8 !rounded-[9px] !px-0 !py-0"
        :aria-label="t('nav.collapse')"
        :title="t('nav.collapse')"
        @mouseenter="showTip($event, t('nav.collapse'))"
        @mouseleave="hideTip"
        @click="collapsed = true"
      >
        <IconPanelLeft :size="18" />
      </button>
    </div>

    <button
      type="button"
      class="flex h-12 shrink-0 items-center gap-2.5 transition-colors hover:bg-surface-2/70"
      :class="collapsed ? 'w-full justify-center' : 'w-full px-4'"
      :aria-label="t('nav.board')"
      @mouseenter="collapsed && showTip($event, t('nav.board'))"
      @mouseleave="hideTip"
      @click="emit('select', 'board')"
    >
      
      <img :src="'/favicon.svg'" alt="" class="h-6 w-6 shrink-0" />
      <span v-if="!collapsed" class="min-w-0 flex-1 truncate text-left text-sm font-medium tracking-wide text-ink">{{ t('nav.brand') }}</span>
    </button>

    
    <nav class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-4" :class="collapsed && 'items-center px-0'">
      <template v-for="(row, i) in rows" :key="row.kind === 'item' ? row.item.id : `label-${i}`">
        <div v-if="row.kind === 'label'" :class="collapsed ? 'h-3 shrink-0' : 'px-3 pb-1.5 pt-5 text-xs font-normal tracking-[0.12em] text-ink-3/80'">
          <template v-if="!collapsed">{{ t(row.text) }}</template>
        </div>
        <button
          v-else
          class="relative flex h-10 w-full items-center gap-2.5 rounded-[10px] border border-transparent text-left text-sm transition-colors duration-150"
          :class="[
            collapsed ? 'w-10 justify-center' : 'px-3',
            activeId === row.item.id
              ? 'is-selected'
              : 'font-normal text-ink-2 hover:bg-surface-2/70 hover:text-ink',
          ]"
          :aria-label="t(row.item.label)"
          :title="itemTitle(row.item) || undefined"
          @mouseenter="collapsed && showTip($event, itemTitle(row.item) || t(row.item.label))"
          @mouseleave="hideTip"
          @click="clickItem(row.item)"
        >
          <span class="relative shrink-0">
            <component
              :is="row.item.icon"
              :size="18"
              :class="activeId === row.item.id ? '' : 'opacity-75'"
            />
            
            <span
              v-if="dotOf(row.item.id)"
              class="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full ring-2 ring-surface"
              :class="dotOf(row.item.id)!.tone === 'fail' ? 'bg-red-600' : 'animate-pulse bg-accent'"
            />
            <span
              v-else-if="collapsed && row.item.id === 'accounts' && authPlatforms.length"
              class="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-red-500 ring-2 ring-surface"
            />
          </span>
          <span v-if="!collapsed" class="min-w-0 flex-1 truncate">{{ t(row.item.label) }}</span>
          <span
            v-if="!collapsed && row.item.id === 'accounts' && authPlatforms.length"
            class="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500"
          />
        </button>
      </template>
    </nav>

    
    <div class="flex shrink-0 gap-1 border-t border-line/60 px-2 pb-2.5 pt-2" :class="collapsed ? 'flex-col items-center' : 'items-center'">
      <SidebarAccount :collapsed="collapsed" :class="collapsed ? 'order-last' : 'flex-1'" />
      <button
        class="btn-ghost !h-9 !w-9 !rounded-[10px] !px-0 !py-0"
        :class="!collapsed && 'mac-bottom-collapse'"
        :aria-label="collapsed ? t('nav.expand') : t('nav.collapse')"
        @mouseenter="showTip($event, collapsed ? t('nav.expand') : t('nav.collapse'))"
        @mouseleave="hideTip"
        @click="collapsed = !collapsed"
      >
        <IconPanelLeft :size="18" :class="collapsed && '-scale-x-100'" />
      </button>
      <div
        v-if="!me || (!isDesktopClient && (downloads.length || clientDownloadUrl))"
        class="ml-auto flex shrink-0 items-center gap-1"
        :class="collapsed && '!ml-0 flex-col'"
      >
        <button
          v-if="!me"
          class="btn-ghost !h-9 !w-9 !rounded-[10px] !px-0 !py-0"
          :aria-label="t('nav.config')"
          @mouseenter="showTip($event, t('nav.config'))"
          @mouseleave="hideTip"
          @click="$emit('open', 'config')"
        >
          <IconSettings :size="18" />
        </button>
        <button
          v-if="!isDesktopClient && (downloads.length || clientDownloadUrl)"
          class="btn-ghost !h-9 !w-9 !rounded-[10px] !px-0 !py-0"
          :aria-label="t('nav.downloadClient')"
          @mouseenter="showTip($event, t('nav.downloadClient'))"
          @mouseleave="hideTip"
          @click="emit('open', 'download')"
        >
          <IconMonitorDown :size="18" />
        </button>
      </div>
    </div>
  </aside>

  <Teleport to="body">
    <div v-if="tip" class="nav-tip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }">{{ tip.text }}</div>
  </Teleport>
</template>
