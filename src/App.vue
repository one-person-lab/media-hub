<script setup lang="ts">
import { ref, computed, defineAsyncComponent, provide, watch, type Component } from 'vue'
import { dataError, isGuest, settingsPanel, isDemoSite, studioViewFromHash, downloadOpen } from './data/store'
import SideNav from './components/SideNav.vue'
import AppBackdrop from './components/AppBackdrop.vue'
import ConfirmModal from './components/ConfirmModal.vue'
import Toast from './components/Toast.vue'
import CloneJobTray from './components/CloneJobTray.vue'
import TopBarActions from './components/TopBarActions.vue'
import { syncCloneJob } from './lib/useCloneJob'
import { confirmState, useConfirm } from './lib/useConfirm'
import { useTheme } from './lib/useTheme'
import { authLoaded, authOpen, isDesktopClient, onboardingOpen, useAuth } from './lib/useAuth'
import { scheduleSilentUpdateCheck } from './lib/useUpdate'
import { creditsOpen } from './lib/useCredits'
import { paletteOpen } from './lib/palette'
import { useI18n } from 'vue-i18n'
import { tabsOf } from './lib/nav'
import StationTabs from './components/StationTabs.vue'
import ChatView from './views/ChatView.vue'
import { CircleAlert as IconCircleAlert, Monitor as IconMonitor } from 'lucide-vue-next'
import PageLoadState from './components/PageLoadState.vue'
import { detailFromHash } from './lib/hash'

function loadPage(loader: () => Promise<{ default: Component }>) {
  return defineAsyncComponent({ loader, loadingComponent: PageLoadState, errorComponent: PageLoadState })
}

const SettingsModal = loadPage(() => import('./components/SettingsModal.vue'))
const AuthModal = loadPage(() => import('./components/AuthModal.vue'))
const ClientDownloadModal = loadPage(() => import('./components/ClientDownloadModal.vue'))
const CreditsModal = loadPage(() => import('./components/CreditsModal.vue'))
const CommandPalette = loadPage(() => import('./components/CommandPalette.vue'))
const DesktopOnboarding = loadPage(() => import('./components/DesktopOnboarding.vue'))
const StudioView = loadPage(() => import('./views/StudioView.vue'))

const views: Record<string, Component> = {
  chat: ChatView,
  board: loadPage(() => import('./views/BoardView.vue')),
  products: loadPage(() => import('./views/ProductsView.vue')),
  'material-image': loadPage(() => import('./views/MaterialImagesView.vue')),
  'material-video': loadPage(() => import('./views/MaterialVideoView.vue')),
  'material-cover': loadPage(() => import('./views/MaterialCoverView.vue')),
  
  skills: loadPage(() => import('./views/SkillsView.vue')),
  
  admin: loadPage(() => import('./views/AdminView.vue')),
  inspiration: loadPage(() => import('./views/InspirationView.vue')),
  'collect-guide': loadPage(() => import('./views/CollectGuideView.vue')),
  plugin: loadPage(() => import('./views/PluginView.vue')),
  viral: loadPage(() => import('./views/ViralView.vue')),
  'hot-radar': loadPage(() => import('./views/HotRadarView.vue')),
  history: loadPage(() => import('./views/HistoryView.vue')),
  favorites: loadPage(() => import('./views/FavoritesView.vue')),
  
  'studio-image': StudioView,
  'studio-video': StudioView,
  benchmarks: loadPage(() => import('./views/BenchmarksView.vue')),
  delegation: loadPage(() => import('./views/DelegationView.vue')),
  calendar: loadPage(() => import('./views/CalendarView.vue')),
  accounts: loadPage(() => import('./views/AccountsView.vue')),
  analytics: loadPage(() => import('./views/AnalyticsView.vue')),
}

const landingView = computed(() => (isDemoSite.value && !isGuest.value ? 'board' : 'chat'))

function viewFromHash() {
  const id = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || ''
  if (id === 'publish') return 'calendar'
  if (id === 'topics') return 'favorites'
  if (id === 'start') return 'board'
  if (id === 'identity' || id === 'knowledge') {
    history.replaceState(history.state, '', '#/accounts')
    return 'accounts'
  }

  if (['studio', 'studio-image', 'studio-video', 'motion', 'playbooks'].includes(id)) {
    const at = studioViewFromHash(id === 'studio-video' ? 'studio-video' : 'studio-image')
    if (id !== at) {
      const key = detailFromHash()
      history.replaceState(history.state, '', key ? `#/${at}/${encodeURIComponent(key)}` : `#/${at}`)
    }
    return at
  }
  return Object.hasOwn(views, id) ? id : landingView.value
}

const current = ref(viewFromHash())
const inDetail = ref(!!detailFromHash())

function navigate(id: string) {
  if (!Object.hasOwn(views, id) || id === current.value) return
  location.hash = `/${id}`
  current.value = id
  inDetail.value = false
}

window.addEventListener('hashchange', () => {
  current.value = viewFromHash()
  inDetail.value = !!detailFromHash()
})

function onSlashKey(e: KeyboardEvent) {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
  const t = e.target as HTMLElement | null
  if (t?.closest('input, textarea, select, [contenteditable="true"]')) return
  if (document.querySelector('.modal, .dk-overlay, .member-overlay')) return
  const input = document.querySelector<HTMLInputElement>('.input-search')
  if (!input || input.offsetParent === null) return
  e.preventDefault()
  input.focus()
  input.select()
}
window.addEventListener('keydown', onSlashKey)


function onPaletteKey(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    paletteOpen.value = !paletteOpen.value
  }
}
window.addEventListener('keydown', onPaletteKey)

function onPaletteGo(id: string) {
  navigate(id)
  paletteOpen.value = false
}


useTheme()

const activeView = computed(() => views[current.value])

const activeProps = computed<Record<string, unknown> | null>(() =>
  current.value === 'chat' ? { class: 'min-h-0 flex-1' }
    : current.value === 'studio-video' ? { form: 'video' as const }
      : current.value === 'studio-image' ? { form: 'image' as const }
        : null,
)

const tabs = computed(() => {
  // 进入作品编辑详情态时隐藏一级列表页签，避免顶部叠三层导航
  if (inDetail.value && (current.value === 'studio-image' || current.value === 'studio-video')) return null
  return tabsOf(current.value)
})

provide('headerSticky', computed(() => !tabs.value))

const { t } = useI18n()
const { me } = useAuth()
const { settle: settleConfirm } = useConfirm()
watch(me, (u) => {
  if (u && isDesktopClient.value) scheduleSilentUpdateCheck()
  if (u) void syncCloneJob()
}, { immediate: true })

function onOnboardingDone(target?: string) {
  if (target && target in views) navigate(target)
}


const reload = () => location.reload()


function onSideOpen(panel: 'config' | 'download') {
  if (panel === 'download') downloadOpen.value = true
  else settingsPanel.value = panel
}
</script>

<template>
  
  <div v-if="!authLoaded" class="h-screen w-screen bg-canvas" />
  <AuthModal v-else-if="!me || isGuest" blocking />
  <div v-else class="workbench-shell flex h-screen overflow-hidden">
    <SideNav :current="current" @select="navigate" @open="onSideOpen" />
    <div class="workbench-content relative flex min-w-0 flex-1 overflow-hidden bg-canvas">
      <div class="app-bg pointer-events-none absolute inset-0" aria-hidden="true">
        <AppBackdrop :vivid="current === 'chat'" />
      </div>
      <main class="relative z-10 flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div
          class="mx-auto w-full max-w-[1440px] px-8 pb-6"
          :class="current === 'chat' ? 'flex min-h-full flex-col' : ''"
        >

          <div class="flex shrink-0 flex-col gap-2 empty:hidden has-[>div]:mb-3 has-[>div]:pt-4">

            <div v-if="isDemoSite && !isGuest" class="flex w-full items-center gap-2 text-sm text-ink-2">
              <IconMonitor :size="15" class="shrink-0" />
              <span>{{ t('app.demoNote') }}</span>
            </div>
            <div v-if="dataError"
              class="flex w-full items-center gap-2 rounded-lg border border-line bg-red-50 px-3 py-1.5">
              <IconCircleAlert :size="15" class="shrink-0 text-red-700" />
              <div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span class="text-sm font-medium text-ink">{{ t('app.dataError', { error: dataError.error }) }}</span>
                <span v-if="dataError.action" class="min-w-0 truncate text-sm text-red-800">{{ dataError.action }}</span>
              </div>
              <button class="btn shrink-0 !px-2.5 !py-1 !text-sm" @click="reload">{{ t('app.retry') }}</button>
            </div>
          </div>

          <div class="pointer-events-none sticky top-0 z-50 h-0 shrink-0">
            <div class="app-no-drag pointer-events-auto absolute right-0 top-3.5">
              <TopBarActions />
            </div>
          </div>
          <StationTabs v-if="tabs" :items="tabs" :current="current" @select="navigate" />
          <component
            :is="activeView"
            :key="current"
            v-bind="activeProps"
            @go="navigate"
          />
        </div>
      </main>
    </div>
    <SettingsModal v-if="settingsPanel" :panel="settingsPanel" @close="settingsPanel = null" />
    <AuthModal v-if="authOpen" @close="authOpen = false" />
    <ClientDownloadModal v-if="downloadOpen" @close="downloadOpen = false" />
    <CreditsModal v-if="creditsOpen" @close="creditsOpen = false" />
    <ConfirmModal v-if="confirmState" @settle="settleConfirm" />
    <CommandPalette v-if="paletteOpen" @close="paletteOpen = false" @go="onPaletteGo" />
    <DesktopOnboarding v-if="me && onboardingOpen" @done="onOnboardingDone" />
    <CloneJobTray />
    <Toast />
  </div>
</template>
