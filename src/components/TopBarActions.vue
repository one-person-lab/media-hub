<script setup lang="ts">
import { computed, ref } from 'vue'
import { useTheme } from '../lib/useTheme'
import { authOpen, useAuth } from '../lib/useAuth'
import { loginViaGithub, loginViaGoogle, loginViaWechat, loginViaMail, settingsPanel } from '../data/store'
import { LogOut as IconLogOut, Moon as IconMoon, SlidersHorizontal as IconSlidersHorizontal, Sun as IconSun, User as IconUser, Gem as IconGem } from 'lucide-vue-next'
import { creditsBalance, creditsOpen } from '../lib/useCredits'

/**
 * 顶栏右侧那一格：深浅两档 + 账号位。
 * 两件事都是从设置面板/侧栏里提上来的，提上来就在同一处删掉，不留第二个获取方式。
 * 三套配色的选择在设置里，这里只分深浅。
 */
const { isDark, toggleMode } = useTheme()
const { me, logout } = useAuth()

const accountOpen = ref(false)

/** 有名字的号（GitHub/Google/微信带回来的）名字摆第一行、邮箱退第二行；只有邮箱的就一行 */
const who = computed(() => me.value?.name || me.value?.email || '')
const sub = computed(() => (me.value?.name ? me.value.email : ''))

/** 登出后整页重取：门后那份数据这时候已经取不到了，留着旧屏等于让人以为还在自己账号里 */
async function signOut() {
  accountOpen.value = false
  await logout()
  location.reload()
}

function openSettings() {
  accountOpen.value = false
  settingsPanel.value = 'config'
}

function openCredits() {
  accountOpen.value = false
  creditsOpen.value = true
}
</script>

<template>
  <div class="flex shrink-0 items-center gap-3">
    <!-- 积分入口常驻，不挂在账号下拉里：本机模式没有登录态，挂在下拉里就等于本机永远看不到它。
         形态跟旁边的深浅/账号完全一致：裸图标、同尺寸、同间距；余额只进 title，不占视觉。 -->
    <button
      class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
      aria-label="积分" :title="creditsBalance !== null ? `积分 · ${creditsBalance}` : '积分'" @click="openCredits"
    >
      <IconGem :size="18" />
    </button>

    <button
      class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
      :aria-label="isDark ? '切到浅色' : '切到深色'"
      :title="isDark ? '切到浅色' : '切到深色'"
      @click="toggleMode"
    >
      <component :is="isDark ? IconMoon : IconSun" :size="18" />
    </button>

    <div class="relative">
      <!-- 已登录用品牌方块当默认头像：本机没存 OAuth 头像，拿通用小人顶着等于没识别（头像位只认官方图形）；
           未登录照原样占一个灰底圆 + 人形轮廓，只有这一格说「点这里登录」 -->
      <button
        v-if="me"
        class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[8px] shadow-[0_0_0_1px_var(--app-line-strong)] transition-shadow hover:shadow-[0_0_0_1px_var(--app-ink-3)]"
        :aria-expanded="accountOpen"
        aria-haspopup="menu"
        :aria-label="who"
        :title="who"
        @click="accountOpen = !accountOpen"
      >
        <img :src="'/favicon.svg'" alt="" class="h-full w-full" />
      </button>
      <!-- 这颗钮按「这台机器有没有登录法」决定摆不摆，不按演示数据摆：
           纯静态托管那份多半压根没有后台（点了只会报错），服务器上的游客却是要在这登进来的 -->
      <button
        v-else-if="loginViaGithub || loginViaGoogle || loginViaWechat || loginViaMail"
        class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-surface-2 text-ink-3 transition-colors hover:bg-surface hover:text-ink-2"
        aria-label="登录"
        title="登录"
        @click="authOpen = true"
      >
        <IconUser :size="18" />
      </button>
      <template v-if="accountOpen && me">
        <div class="fixed inset-0 z-20" @click="accountOpen = false" />
        <div class="absolute right-0 top-full z-30 mt-1.5 flex w-[16.5rem] flex-col gap-1 rounded-lg border border-line bg-surface p-1.5 shadow-neo">
          <div class="flex min-w-0 items-center gap-2.5 px-1.5 pb-2.5 pt-1">
            <img :src="'/favicon.svg'" alt="" class="h-[30px] w-[30px] shrink-0 rounded-[7px]" />
            <div class="min-w-0">
              <p class="truncate text-sm font-semibold text-ink" :title="who">{{ who }}</p>
              <p v-if="sub" class="truncate text-xs text-ink-3" :title="sub">{{ sub }}</p>
            </div>
          </div>
          <span class="-mx-1.5 mb-1 block h-px bg-line" aria-hidden="true" />
          <button class="btn-ghost !justify-start" @click="openSettings">
            <IconSlidersHorizontal :size="13" class="shrink-0" /> 设置
          </button>
          <button class="btn-ghost !justify-start" @click="signOut">
            <IconLogOut :size="13" class="shrink-0" /> 退出登录
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
