<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronsUpDown, Gem, LogOut, Settings, UserRound } from 'lucide-vue-next'
import { authOpen, useAuth } from '../lib/useAuth'
import { creditsGate, creditsOpen, creditsView, loadCredits } from '../lib/useCredits'
import { loginViaGithub, loginViaGoogle, loginViaMail, loginViaWechat, settingsPanel } from '../data/store'

defineProps<{ collapsed: boolean }>()

const { t } = useI18n()
const { me, logout } = useAuth()
const menuId = useId()
const menu = ref<HTMLElement | null>(null)
const accountOpen = ref(false)
const avatarBroken = ref(false)
const who = computed(() => me.value?.name || me.value?.email || '')
const email = computed(() => me.value?.name ? me.value.email : '')
const avatarChar = computed(() => who.value.trim().slice(0, 1).toUpperCase() || 'L')
const avatarUrl = computed(() => (avatarBroken.value ? '' : me.value?.avatar?.trim() || ''))
const canSignIn = computed(() => loginViaGithub.value || loginViaGoogle.value || loginViaWechat.value || loginViaMail.value)
const memberLabel = computed(() => {
  const member = creditsView.value?.member
  if (!member?.active) return t('topBar.upgradePro')
  if (member.lifetime && !member.planName?.includes('永久')) return t('topBar.memberLifetime', { plan: member.planName })
  return member.planName || t('topBar.memberCenter')
})
const planSub = computed(() => {
  const member = creditsView.value?.member
  if (member?.active) return memberLabel.value
  return t('topBar.freePlan')
})
watch(() => me.value?.avatar, () => { avatarBroken.value = false })
watch(me, (user) => {
  if (user) void loadCredits()
}, { immediate: true })

function onToggle(event: ToggleEvent) {
  accountOpen.value = event.newState === 'open'
  if (accountOpen.value) void loadCredits()
}

function openSettings() {
  menu.value?.hidePopover()
  settingsPanel.value = 'config'
}

function openCredits() {
  menu.value?.hidePopover()
  creditsGate.value = ''
  creditsOpen.value = true
}

async function signOut() {
  menu.value?.hidePopover()
  await logout()
  location.reload()
}
</script>

<template>
  <div v-if="me || canSignIn" class="min-w-0">
    <button
      v-if="me"
      type="button"
      class="flex items-center gap-2.5 rounded-xl text-left text-ink transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 aria-expanded:bg-surface-2"
      :class="collapsed ? 'h-9 w-9 justify-center rounded-lg' : 'h-12 w-full px-2'"
      :aria-label="who"
      :title="who"
      :aria-expanded="accountOpen"
      :popovertarget="menuId"
    >
      <span
        class="grid shrink-0 place-items-center overflow-hidden rounded-full text-xs font-semibold"
        :class="[
          collapsed ? 'size-6' : 'size-7',
          avatarUrl ? 'bg-surface-2 ring-1 ring-line/60' : 'bg-accent-soft text-accent ring-1 ring-accent/25',
        ]"
      >
        <img v-if="avatarUrl" :src="avatarUrl" alt="" referrerpolicy="no-referrer" class="size-full object-cover" @error="avatarBroken = true" />
        <template v-else>{{ avatarChar }}</template>
      </span>
      <span v-if="!collapsed" class="min-w-0 flex-1">
        <span class="block truncate text-[13px] font-medium leading-tight text-ink">{{ who }}</span>
        <span class="mt-0.5 block truncate text-[11px] leading-tight text-ink-3">{{ planSub }}</span>
      </span>
      <ChevronsUpDown v-if="!collapsed" :size="13" class="shrink-0 text-ink-3" />
    </button>
    <button
      v-else
      type="button"
      class="flex h-9 items-center gap-2 rounded-lg text-left text-sm text-ink-2 hover:bg-surface-2"
      :class="collapsed ? 'w-9 justify-center' : 'w-full px-2'"
      :aria-label="t('topBar.login')"
      :title="t('topBar.login')"
      @click="authOpen = true"
    >
      <UserRound :size="18" class="shrink-0" />
      <span v-if="!collapsed">{{ t('topBar.login') }}</span>
    </button>

    <div
      v-if="me"
      :id="menuId"
      ref="menu"
      popover="auto"
      role="group"
      :aria-label="who"
      class="fixed bottom-16 left-3 right-auto top-auto m-0 max-h-[calc(100dvh-4.5rem)] w-60 max-w-[calc(100vw-1.5rem)] overflow-auto rounded-2xl border border-line bg-surface p-1.5 text-ink shadow-neo-lg"
      @toggle="onToggle"
    >
      <div class="flex items-center gap-2.5 px-2.5 py-2">
        <span
          class="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full text-xs font-semibold"
          :class="avatarUrl ? 'bg-surface-2 ring-1 ring-line/60' : 'bg-accent-soft text-accent ring-1 ring-accent/25'"
        >
          <img v-if="avatarUrl" :src="avatarUrl" alt="" referrerpolicy="no-referrer" class="size-full object-cover" @error="avatarBroken = true" />
          <template v-else>{{ avatarChar }}</template>
        </span>
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-medium leading-tight text-ink" :title="who">{{ who }}</p>
          <p v-if="email" class="mt-0.5 truncate text-xs leading-tight text-ink-3" :title="email">{{ email }}</p>
        </div>
      </div>
      <div class="my-1 border-t border-line/80"></div>
      <button type="button" class="account-action" :title="t('topBar.memberCenter')" @click="openCredits">
        <Gem :size="15" />
        <span class="truncate">{{ memberLabel }}</span>
      </button>
      <button type="button" class="account-action" @click="openSettings">
        <Settings :size="15" />
        {{ t('topBar.settings') }}
      </button>
      <div class="my-1 border-t border-line/80"></div>
      <button type="button" class="account-action" @click="signOut">
        <LogOut :size="15" />
        {{ t('topBar.signOut') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.account-action {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 10px;
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 13px;
  text-align: left;
  transition: background-color 150ms ease;
}

.account-action:hover,
.account-action:focus-visible {
  background: var(--app-surface-2);
}

.account-action :deep(svg) {
  flex-shrink: 0;
  color: var(--app-ink-2);
}
</style>
