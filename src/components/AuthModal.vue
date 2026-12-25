<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { authFlash, isDesktopClient, useAuth } from '../lib/useAuth'
import { loginViaGithub, loginViaGoogle, loginViaWechat, loginViaMail } from '../data/store'
import { vDialog } from '../lib/useDialog'
import { X as IconX } from 'lucide-vue-next'
import PlatformLogo from './PlatformLogo.vue'


const props = defineProps<{ blocking?: boolean }>()
const { t } = useI18n()
const emit = defineEmits<{ close: [] }>()

const {
  sendCode: localSendCode, verifyCode: localVerifyCode,
  cloudSendCode, cloudVerifyCode, cloudOAuthLogin,
  githubLogin, googleLogin, wechatLogin,
} = useAuth()
const request = (addr: string) => (isDesktopClient.value ? cloudSendCode(addr) : localSendCode(addr))
const verifyCode = (addr: string, c: string, inv = '') =>
  (isDesktopClient.value ? cloudVerifyCode(addr, c, inv) : localVerifyCode(addr, c, inv))

async function onOAuth(provider: 'wechat' | 'github' | 'google') {
  if (!isDesktopClient.value) {
    if (provider === 'wechat') wechatLogin()
    else if (provider === 'github') githubLogin()
    else googleLogin()
    return
  }
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const o = await cloudOAuthLogin(provider)
    if (o.ok) {
      location.reload()
      return
    }
    if (!o.cancelled) error.value = o.error || t('authModal.errLogin')
  } finally {
    busy.value = false
  }
}

const CODE_LEN = 6

const emailRef = ref<HTMLInputElement | null>(null)
const email = ref('')
const step = ref<'email' | 'code'>('email')
const digits = ref<string[]>(Array(CODE_LEN).fill(''))
const busy = ref(false)
const sending = ref(false)
const error = ref('')

const hint = ref('')

const sentTo = ref('')

const inviteOrChannel = ref('')
const secsLeft = ref(0)

const emailOk = computed(() => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim()))
const canSend = computed(() => emailOk.value && !sending.value && secsLeft.value <= 0)
const canVerify = computed(() => code.value.length === CODE_LEN && !busy.value)
const code = computed(() => digits.value.join(''))

const masked = computed(() => {
  const at = sentTo.value.indexOf('@')
  return at < 1 ? sentTo.value : `${sentTo.value.slice(0, Math.min(2, at))}***${sentTo.value.slice(at)}`
})

const sendLabel = computed(() => {
  if (sending.value) return t('authModal.sending')
  if (secsLeft.value > 0) return t('authModal.sendIn', { n: secsLeft.value })
  return t('authModal.sendCode')
})

let timer = 0
function startCountdown(sec: number) {
  secsLeft.value = Math.max(1, Math.floor(sec))
  window.clearInterval(timer)
  timer = window.setInterval(() => {
    secsLeft.value -= 1
    if (secsLeft.value <= 0) window.clearInterval(timer)
  }, 1000)
}



let boxEls: (HTMLInputElement | null)[] = []
function setBox(el: unknown, i: number) {
  boxEls[i] = el as HTMLInputElement | null
}
function focusBox(i: number) {
  boxEls[Math.max(0, Math.min(CODE_LEN - 1, i))]?.focus()
}

function fillFrom(start: number, raw: string) {
  const d = raw.replace(/\D/g, '').slice(0, CODE_LEN - start)
  for (let k = 0; k < d.length; k++) digits.value[start + k] = d[k]
  return d.length
}
function syncBoxes() {
  for (let k = 0; k < CODE_LEN; k++) if (boxEls[k]) boxEls[k]!.value = digits.value[k] ?? ''
}
function clearCode() {
  digits.value = Array(CODE_LEN).fill('')
  nextTick(syncBoxes)
}

function onBoxInput(i: number, e: Event) {
  const el = e.target as HTMLInputElement
  const raw = el.value.replace(/\D/g, '')
  error.value = ''
  
  if (raw.length > 1) {
    const n = fillFrom(i, raw)
    syncBoxes()
    focusBox(i + n)
    return
  }
  digits.value[i] = raw
  el.value = raw
  if (raw && i < CODE_LEN - 1) focusBox(i + 1)
}

function onBoxKeydown(i: number, e: KeyboardEvent) {
  if (e.key === 'Backspace') {
    e.preventDefault()
    if (digits.value[i]) digits.value[i] = ''
    else if (i > 0) {
      digits.value[i - 1] = ''
      focusBox(i - 1)
    }
    syncBoxes()
  } else if (e.key === 'ArrowLeft' && i > 0) {
    e.preventDefault()
    focusBox(i - 1)
  } else if (e.key === 'ArrowRight' && i < CODE_LEN - 1) {
    e.preventDefault()
    focusBox(i + 1)
  }
}

function onBoxPaste(i: number, e: ClipboardEvent) {
  e.preventDefault()
  if (fillFrom(i, String(e.clipboardData?.getData('text') || ''))) {
    syncBoxes()
    focusBox(CODE_LEN - 1)
  }
}



async function onSend() {
  if (!canSend.value) return
  sending.value = true
  error.value = ''
  hint.value = ''
  const o = await request(email.value.trim())
  sending.value = false
  if (!o.ok) {
    error.value = o.error || t('authModal.errSend')
    if (o.resendIn) startCountdown(o.resendIn)
    return
  }
  sentTo.value = email.value.trim()
  clearCode()
  step.value = 'code'
  startCountdown(o.resendSec || o.resendIn || 60)
  
  if (o.mailSent === false) hint.value = t('authModal.hintNoMail')
  nextTick(() => focusBox(0))
}

async function onResend() {
  if (sending.value || secsLeft.value > 0) return
  sending.value = true
  error.value = ''
  hint.value = ''
  const o = await request(sentTo.value)
  sending.value = false
  if (!o.ok) {
    error.value = o.error || t('authModal.errSend')
    if (o.resendIn) startCountdown(o.resendIn)
    return
  }
  clearCode()
  startCountdown(o.resendSec || o.resendIn || 60)
  if (o.mailSent === false) hint.value = t('authModal.hintNoMail')
  nextTick(() => focusBox(0))
}

async function onVerify() {
  if (!canVerify.value) return
  busy.value = true
  error.value = ''
  hint.value = ''
  const o = await verifyCode(sentTo.value, code.value, inviteOrChannel.value.trim())
  busy.value = false
  if (o.ok) {
    
    location.reload()
    return
  }
  error.value = o.error || t('authModal.errLogin')
  clearCode()
  nextTick(() => focusBox(0))
  if (o.resendIn) startCountdown(o.resendIn)
  
  if (o.reason === 'expired' || o.reason === 'too_many' || o.reason === 'no_code') backToEmail(o.error)
}


function backToEmail(notice?: string) {
  step.value = 'email'
  sentTo.value = ''
  clearCode()
  error.value = notice || ''
  hint.value = ''
  nextTick(() => emailRef.value?.focus())
}

function onKey(e: KeyboardEvent) {
  
  if (e.key !== 'Escape') return
  if (step.value === 'code') backToEmail()
  else if (!props.blocking) emit('close')
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  
  requestAnimationFrame(() => emailRef.value?.focus())
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.clearInterval(timer)
})
</script>

<template>
  <div
    v-dialog="step === 'code' ? t('authModal.dialogCode') : t('authModal.dialogLogin')"
    class="modal modal--center z-[2110]"
    @click.self="!blocking && emit('close')"
  >
    <div class="a2-panel">
      <button v-if="!blocking" class="a2-close" :aria-label="t('authModal.close')" :title="t('authModal.close')" @click="emit('close')">
        <IconX :size="15" />
      </button>

      <aside class="a2-visual" aria-hidden="true">
        <span class="a2-photo"></span>
        <div class="a2-brand">
          <img class="a2-mark" :src="'/favicon.svg'" alt="" width="44" height="44" />
          <span class="a2-brand-name">{{ t('authModal.brandName') }}</span>
        </div>
        <div class="a2-copy">
          <p class="a2-pipeline">{{ t('authModal.pipeline') }}</p>
          <h2 class="a2-headline">{{ t('authModal.headline1') }}<br />{{ t('authModal.headline2') }}</h2>
        </div>
      </aside>

      <div class="a2-form">
        <template v-if="step === 'email'">
          <h1 class="a2-title">{{ t('authModal.titleLogin') }}</h1>

          <div v-if="loginViaGithub || loginViaGoogle || loginViaWechat" class="a2-oauths">
            <button v-if="loginViaGithub" class="a2-oauth" type="button" @click="onOAuth('github')">
              <svg viewBox="0 0 98 96" width="18" height="18" aria-hidden>
                <path
                  fill="currentColor"
                  fill-rule="evenodd"
                  clip-rule="evenodd"
                  d="M48.854 0C21.839 0 0 22 0 49.13c0 21.65 13.988 39.936 33.416 46.385 2.443.468 3.34-1.06 3.34-2.36 0-1.17-.042-4.32-.064-8.47C23.772 87.4 20.796 79.26 20.796 79.26c-2.225-5.64-5.43-7.14-5.43-7.14-4.447-3.04.354-3.06.354-3.06 4.914.346 7.5 5.05 7.5 5.05 4.37 7.5 11.46 5.33 14.26 4.08.437-3.17 1.715-5.33 3.12-6.55-10.866-1.24-22.27-5.44-22.27-24.24 0-5.35 1.914-9.72 5.054-13.14-.506-1.24-2.186-6.22.477-12.96 0 0 4.124-1.32 13.5 5.05a46 46 0 0 1 12.31-1.66c4.18.02 8.39.57 12.31 1.66 9.37-6.37 13.49-5.05 13.49-5.05 2.67 6.74 1 11.72.49 12.96 3.15 3.42 5.05 7.79 5.05 13.14 0 18.85-11.43 22.99-22.33 24.21 1.76 1.52 3.33 4.5 3.33 9.06 0 6.55-.06 11.82-.06 13.44 0 1.31.87 2.85 3.34 2.36C77.03 89.06 91 70.78 91 49.13 91 22 69.16 0 42.15 0z"
                  transform="translate(3.5 0)"
                />
              </svg>
              {{ t('authModal.github') }}
            </button>

            <button v-if="loginViaGoogle" class="a2-oauth" type="button" @click="onOAuth('google')">
              <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden>
                <path
                  fill="#4285F4"
                  d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.08 5.08-4.4 6.64v5.52h7.12c4.16-3.83 6.56-9.47 6.56-16.17z"
                />
                <path
                  fill="#34A853"
                  d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.12-5.52c-1.97 1.32-4.5 2.09-7.44 2.09-5.73 0-10.58-3.87-12.31-9.07H4.48v5.71C8.12 41.96 15.47 46 24 46z"
                />
                <path
                  fill="#FBBC05"
                  d="M11.69 28.18c-.44-1.32-.69-2.73-.69-4.18s.25-2.86.69-4.18v-5.71H4.48C2.91 17.03 2 20.41 2 24s.91 6.97 2.48 9.89l7.21-5.71z"
                />
                <path
                  fill="#EA4335"
                  d="M24 10.18c3.23 0 6.13 1.11 8.41 3.29l6.3-6.3C34.91 4.18 29.93 2 24 2 15.47 2 8.12 6.04 4.48 14.11l7.21 5.71c1.73-5.2 6.58-9.64 12.31-9.64z"
                />
              </svg>
              {{ t('authModal.google') }}
            </button>

            <button v-if="loginViaWechat" class="a2-oauth" type="button" @click="onOAuth('wechat')">
              <PlatformLogo platform="微信" :size="18" />
              {{ t('authModal.wechat') }}
            </button>
          </div>

          <p v-else-if="!loginViaMail" class="a2-note">{{ t('authModal.noCredentials') }}</p>

          <template v-if="loginViaMail">
            <p class="a2-or"><span>{{ t('authModal.or') }}</span></p>

            <form class="a2-fields" @submit.prevent="onSend">
              <input
                ref="emailRef"
                v-model="email"
                class="a2-input"
                type="email"
                name="email"
                autocomplete="username"
                :aria-label="t('authModal.emailLabel')"
                :placeholder="t('authModal.emailPlaceholder')"
                :disabled="sending"
              />

              <button class="a2-go" type="submit" :disabled="!canSend">{{ sendLabel }}</button>
            </form>

            <input
              v-model="inviteOrChannel"
              class="a2-input mt-3"
              type="text"
              autocomplete="off"
              :aria-label="t('authModal.inviteLabel')"
              :placeholder="t('authModal.invitePlaceholder')"
              :disabled="sending"
            />

            <p v-if="error" class="a2-err">{{ error }}</p>
            <p v-else-if="authFlash" class="a2-err">{{ authFlash }}</p>
          </template>
        </template>

        <template v-else>
          <h1 class="a2-title">{{ t('authModal.titleCode') }}</h1>

          <p class="a2-meta">
            <span>{{ t('authModal.sentTo', { email: masked }) }}</span>
            <button class="a2-link" type="button" @click="backToEmail()">{{ t('authModal.change') }}</button>
          </p>

          <form class="a2-fields" @submit.prevent="onVerify">
            <div class="a2-boxes">
              <input
                v-for="n in CODE_LEN"
                :key="n"
                :ref="(el) => setBox(el, n - 1)"
                class="a2-box"
                type="text"
                inputmode="numeric"
                autocomplete="one-time-code"
                :value="digits[n - 1]"
                :aria-label="t('authModal.codeDigitLabel', { n })"
                :disabled="busy"
                @input="onBoxInput(n - 1, $event)"
                @keydown="onBoxKeydown(n - 1, $event)"
                @paste="onBoxPaste(n - 1, $event)"
              />
            </div>

            <button class="a2-go" type="submit" :disabled="!canVerify">{{ busy ? t('authModal.sending') : t('authModal.login') }}</button>
          </form>

          <p v-if="error" class="a2-err">{{ error }}</p>
          <p v-else-if="hint" class="a2-foot">{{ hint }}</p>

          <p class="a2-foot">
            <span v-if="secsLeft > 0">{{ t('authModal.resendIn', { n: secsLeft }) }}</span>
            <button v-else class="a2-link" type="button" @click="onResend">{{ t('authModal.resend') }}</button>
          </p>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 双栏等宽（照 auth-2 的 md:grid-cols-2）。右栏跟着三套主题走，左栏那张照片永远压深色字：
   照片本身是亮青色，深色主题下把标题翻成白字会直接糊在图上。 */
.a2-panel {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 940px;
  max-width: 100%;
  min-height: 520px;
  max-height: 100%;
  overflow: hidden;
  border: var(--app-border-w) solid var(--app-line-strong);
  border-radius: var(--app-radius-lg);
  background: var(--app-surface);
  box-shadow: var(--app-shadow-lg);
  animation: a2-in 0.2s cubic-bezier(0.23, 1, 0.32, 1);
}

@keyframes a2-in {
  from {
    opacity: 0;
    transform: scale(0.96);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.a2-close {
  position: absolute;
  right: 14px;
  top: 14px;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 9999px;
  background: transparent;
  color: #1a1a1a;
  cursor: pointer;
  transition: background 0.15s ease;
}

.a2-close:hover {
  background: rgba(255, 255, 255, 0.6);
}

/* ---------- 左：品牌照片 ---------- */

.a2-visual {
  position: relative;
  display: none;
  overflow: hidden;
  border-right: var(--app-border-w) solid var(--app-line);
  background: var(--app-surface-2);
}

/* 底图就是 auth-2 预览里那张：照片在顶层，青色渐变垫在下面——
   离线或桌面壳里取不到图时，左栏还是一块青色，不会塌成灰坑。 */
.a2-photo {
  position: absolute;
  inset: 0;
  background-image:
    url("https://images.unsplash.com/photo-1623410439361-22ac19216577?q=80&w=774&auto=format&fit=crop"),
    linear-gradient(165deg, #9fe6f2 0%, #35b8dc 52%, #d8eef1 100%);
  background-size: cover;
  background-position: 50% 100%;
  transform: scale(1.12);
  animation: a2-drift 34s ease-in-out infinite alternate;
}

@keyframes a2-drift {
  from {
    transform: scale(1.12) translate3d(-1%, -1%, 0);
  }
  to {
    transform: scale(1.2) translate3d(1.5%, 1%, 0);
  }
}

.a2-brand {
  position: absolute;
  left: 26px;
  top: 24px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.a2-mark {
  width: 44px;
  height: 44px;
  display: block;
  border-radius: 14px;
}

.a2-brand-name {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.4px;
  color: #1a1a1a;
}

.a2-copy {
  position: absolute;
  left: 26px;
  right: 20px;
  bottom: 26px;
}

.a2-pipeline {
  margin: 0 0 10px;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.2px;
  color: rgba(26, 26, 26, 0.72);
}

.a2-headline {
  margin: 0;
  font-size: 30px;
  font-weight: 700;
  line-height: 1.28;
  letter-spacing: -0.8px;
  color: #1a1a1a;
}

/* ---------- 右：表单 ---------- */

.a2-form {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 40px 40px;
}

.a2-title {
  margin: 0 0 22px;
  font-size: 32px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.8px;
  color: var(--app-ink);
}

/* OAuth 按钮叠着排：配了几家就几颗，两颗以上才需要这道间距 */
.a2-oauths {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}

.a2-oauth {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  height: 48px;
  padding: 0 24px;
  border: var(--app-border-w) solid var(--app-line-strong);
  border-radius: 16px;
  background: var(--app-surface-2);
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  color: var(--app-ink);
  cursor: pointer;
  transition:
    background 0.15s ease,
    transform 0.15s ease;
}

.a2-oauth:hover {
  background: color-mix(in oklab, var(--app-surface-2) 70%, var(--app-ink) 6%);
}

.a2-oauth:active {
  transform: scale(0.99);
}

.a2-or {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 20px 0;
  font-size: 13px;
  color: var(--app-ink-3);
}

.a2-or::before,
.a2-or::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--app-line);
}

.a2-fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}

.a2-input {
  width: 100%;
  height: 48px;
  padding: 0 16px;
  border: var(--app-border-w) solid var(--app-line-strong);
  border-radius: 16px;
  background: var(--app-canvas);
  font-family: inherit;
  font-size: 15px;
  color: var(--app-ink);
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.a2-input::placeholder {
  color: var(--app-ink-3);
}

.a2-input:focus {
  outline: none;
  border-color: var(--app-accent);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--app-accent) 26%, transparent);
}

.a2-input:disabled {
  opacity: 0.6;
}

/* 第二屏那行状态读数：发到哪儿 + 换邮箱。邮箱打码，跟服务端日志一个写法 */
.a2-meta {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin: 0 0 18px;
  font-size: 14px;
  color: var(--app-ink-2);
}

.a2-boxes {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 8px;
}

.a2-box {
  width: 100%;
  min-width: 0;
  height: 48px;
  padding: 0;
  border: var(--app-border-w) solid var(--app-line-strong);
  border-radius: 12px;
  background: var(--app-canvas);
  font-family: inherit;
  font-size: 19px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--app-ink);
  caret-color: var(--app-accent);
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.a2-box:focus {
  outline: none;
  border-color: var(--app-accent);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--app-accent) 26%, transparent);
}

.a2-box:disabled {
  opacity: 0.6;
}

.a2-go {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 48px;
  padding: 0 16px;
  margin-top: 4px;
  border: 0;
  border-radius: 16px;
  /* 主按钮用墨色实底：浅色主题黑底白字、深色主题白底黑字，和参考里那颗反色按钮一个做法 */
  background: var(--app-ink);
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  color: var(--app-canvas);
  cursor: pointer;
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}

.a2-go:hover:not(:disabled) {
  opacity: 0.88;
}

.a2-go:active:not(:disabled) {
  transform: scale(0.99);
}

.a2-go:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.a2-err {
  margin: 14px 0 0;
  font-size: 13px;
  line-height: 18px;
  color: var(--app-danger-text);
}

.a2-note,
.a2-foot {
  margin: 14px 0 0;
  font-size: 13px;
  line-height: 18px;
  color: var(--app-ink-3);
}

.a2-link {
  padding: 0;
  border: 0;
  background: transparent;
  font-family: inherit;
  font-size: inherit;
  font-weight: 600;
  color: var(--app-accent);
  cursor: pointer;
}

.a2-link:hover {
  color: var(--app-accent-hover);
}

@media (min-width: 860px) {
  .a2-visual {
    display: block;
  }
}

@media (max-width: 859px) {
  .a2-panel {
    grid-template-columns: minmax(0, 1fr);
    min-height: 0;
    overflow-y: auto;
  }

  .a2-form {
    padding: 44px 22px 30px;
  }

  .a2-title {
    font-size: 26px;
  }

  .a2-close {
    color: var(--app-ink-3);
  }
}

@media (prefers-reduced-motion: reduce) {
  .a2-panel,
  .a2-photo {
    animation: none;
  }
}
</style>
