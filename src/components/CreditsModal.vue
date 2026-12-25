<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import qrcode from 'qrcode-generator'
import { Check, ChevronDown, CircleCheck, Plus, RefreshCw, X as IconX } from 'lucide-vue-next'
import { vDialog } from '../lib/useDialog'
import { errLine } from '../utils/failText'
import { copyToClipboard } from '../utils/clipboard'
import { useToast } from '../lib/useToast'
import { useI18n } from 'vue-i18n'
import { authOpen, isDesktopClient } from '../lib/useAuth'
import {
  buyCredits, creditsGate, creditsInitialOrders, creditsLoading, creditsOpen, creditsView, lastPaidOrder, loadCredits, membershipFocus, payQr,
} from '../lib/useCredits'
import { refreshCapabilities } from '../data/store'

defineEmits<{ close: [] }>()
const { t } = useI18n()
const { toast } = useToast()

const cycle = ref<'monthly' | 'yearly'>('yearly')
const busy = ref('')
const ordersOpen = ref(creditsInitialOrders.value)
const foundingCard = ref<HTMLElement | null>(null)
const showPayTest = ref(false)
const checkingPay = ref(false)
const memberTaps = { n: 0, at: 0 }
let pollTimer = 0

const view = computed(() => creditsView.value)
const plans = computed(() => view.value?.config.plans || [])
const packs = computed(() => view.value?.config.packs || [])
const showPacks = computed(() => view.value?.config.showPacks === true && packs.value.length > 0)
const member = computed(() => view.value?.member || null)
const pro = computed(() => plans.value.find(plan => plan.id === 'pro') || plans.value[0])
const renewal = computed(() => plans.value.find(plan => plan.id === member.value?.planId) || pro.value)
const renewalCycle = computed(() => member.value?.cycle === 'monthly' ? 'monthly' : 'yearly')
const annualSaving = computed(() => {
  const plan = pro.value
  return plan?.monthlyPrice ? Math.max(0, Math.round((1 - plan.yearlyPrice / (12 * plan.monthlyPrice)) * 100)) : 0
})
const monthlyEquivalent = computed(() => pro.value ? (pro.value.yearlyPrice / 12).toFixed(1) : '')

const GATE_KEYS: Record<string, string> = {
  schedule: 'schedule',
  account_limit: 'accountLimit',
  group_limit: 'groupLimit',
  sync: 'sync',
  auto_collect: 'autoCollect',
  persona: 'persona',
  collect_config: 'collectConfig',
}
const gateTitle = computed(() => creditsGate.value ? t(`credits.gate.${GATE_KEYS[creditsGate.value] || ''}`) : '')

const qrDataUrl = computed(() => {
  const url = payQr.value?.codeUrl
  if (!url) return ''
  try {
    const qr = qrcode(0, 'M')
    qr.addData(url)
    qr.make()
    return qr.createDataURL(7, 2)
  } catch {
    return ''
  }
})

const fmtDate = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN')
}

function buyPro(period: 'monthly' | 'yearly') {
  if (pro.value) void buy('plan', pro.value.id, period)
}
function buyFounding() {
  if (founding.value?.open) void buy('plan', founding.value.planId, 'lifetime')
}
const founding = computed(() => view.value?.config.founding || null)
const payTest = computed(() => view.value?.payTest || null)
const hasAccount = computed(() => view.value != null && typeof view.value.balance === 'number')

const invite = ref<{ code: string; url: string } | null>(null)
async function loadInvite() {
  try {
    const o = await (await fetch('/__auth/me', { cache: 'no-store' })).json()
    invite.value = o?.invite?.code ? o.invite : null
  } catch {  }
}
const inviteCopied = ref(false)
let inviteCopiedTimer: ReturnType<typeof setTimeout> | undefined
async function copyInvite() {
  const text = invite.value?.url || invite.value?.code || ''
  if (!text) return
  try {
    await copyToClipboard(text)
    inviteCopied.value = true
    clearTimeout(inviteCopiedTimer)
    inviteCopiedTimer = setTimeout(() => (inviteCopied.value = false), 1800)
  } catch {
    toast(errLine(undefined, t('credits.invite.copyFail')))
  }
}

function tapMemberLabel() {
  const now = Date.now()
  memberTaps.n = now - memberTaps.at > 2000 ? 1 : memberTaps.n + 1
  memberTaps.at = now
  if (memberTaps.n < 5) return
  memberTaps.n = 0
  memberTaps.at = 0
  if (payTest.value) {
    showPayTest.value = true
    void buyPayTest()
  }
}

async function manualCheckPay() {
  if (checkingPay.value) return
  checkingPay.value = true
  try {
    await loadCredits()
  } finally {
    checkingPay.value = false
  }
}

function goLogin() {
  creditsOpen.value = false
  authOpen.value = true
}

async function buy(kind: 'plan' | 'pack' | 'test', refId: string, planCycle?: 'monthly' | 'yearly' | 'lifetime') {
  if (busy.value) return
  if (!hasAccount.value) return goLogin()
  lastPaidOrder.value = null
  busy.value = `${kind}:${refId}:${planCycle || ''}`
  const o = await buyCredits(kind, refId, kind === 'plan' ? planCycle : undefined)
  busy.value = ''
  if (!o?.ok) {
    toast(o?.error || errLine(undefined, t('credits.payFail')))
    return
  }
  if (o.pay?.mode === 'wechat_native' && o.pay.codeUrl) {
    startPayPoll()
    return
  }
  toast(o?.error || errLine(undefined, t('credits.payFail')))
}

async function buyPayTest() {
  if (!payTest.value) return
  await buy('test', payTest.value.id)
}

function startPayPoll() {
  window.clearInterval(pollTimer)
  pollTimer = window.setInterval(() => { loadCredits() }, 2500)
}

function stopPayPoll() {
  window.clearInterval(pollTimer)
  pollTimer = 0
}

watch(payQr, (q) => {
  if (q) startPayPoll()
  else stopPayPoll()
})

watch(lastPaidOrder, (paid) => {
  if (paid) void refreshCapabilities()
})

watch([foundingCard, membershipFocus], ([card, focus]) => {
  if (focus === 'founding') card?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (payQr.value) payQr.value = null
    else if (ordersOpen.value) ordersOpen.value = false
    else creditsOpen.value = false
  }
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  if (creditsInitialOrders.value) {
    ordersOpen.value = true
    creditsInitialOrders.value = false
  }
  loadCredits()
  loadInvite()
  if (payQr.value) startPayPoll()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  stopPayPoll()
})
</script>

<template>
  <div v-dialog="t('credits.title')" class="modal modal--center z-[2110]" @click.self="creditsOpen = false">
    <div class="card modal-card member-shell w-full max-w-[960px] overflow-hidden !rounded-[20px] !p-0">
      <header class="flex shrink-0 items-center justify-between border-b border-line px-7 py-4">
        <div class="flex select-none items-center gap-2.5" @click="tapMemberLabel">
          <img :src="'/favicon.svg'" alt="" class="h-6 w-6 shrink-0 rounded-md" />
          <span class="text-[14px] font-semibold tracking-tight text-ink">{{ t('credits.memberCenter') }}</span>
        </div>
        <div class="flex items-center gap-2.5">
          <span
            class="rounded-full border px-2.5 py-0.5 text-xs font-medium"
            :class="
              member?.active
                ? 'border-[var(--app-accent)]/35 bg-[var(--app-accent-soft)] text-[var(--app-accent)]'
                : 'border-line bg-surface-2/70 text-ink-2'
            "
          >
            {{ t('credits.tier.current') }}{{ member?.active ? (member.lifetime ? t('credits.tier.founding') : t('credits.tier.pro')) : t('credits.tier.free') }}
          </span>
          <button
            type="button"
            class="btn-ghost !h-8 !w-8 !p-0"
            :title="t('credits.close')"
            :aria-label="t('credits.close')"
            @click="creditsOpen = false"
          >
            <IconX :size="18" />
          </button>
        </div>
      </header>

      <div class="modal-body space-y-6 px-7 py-6">
        <section v-if="lastPaidOrder" class="flex flex-col items-center gap-4 py-10 text-center">
          <div class="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--app-success-soft)] text-[var(--app-success-text)]">
            <CircleCheck :size="28" />
          </div>
          <div class="space-y-1">
            <h2 class="text-lg font-semibold tracking-tight text-ink">{{ t('credits.pay.paidTitle') }}</h2>
            <p class="text-sm text-ink-2">{{ t('credits.pay.paidDesc', { label: lastPaidOrder.label }) }}</p>
          </div>
          <button type="button" class="btn btn-primary mt-2 !px-6" @click="lastPaidOrder = null; creditsOpen = false">
            {{ t('credits.pay.paidDone') }}
          </button>
        </section>

        <section v-else-if="payQr" class="flex flex-col items-center gap-4 py-8 text-center">
          <div class="space-y-1">
            <h2 class="text-lg font-semibold tracking-tight text-ink">{{ t('credits.pay.title') }}</h2>
            <p class="text-sm text-ink-2">{{ payQr.label }} · <span class="tabular-nums font-semibold text-ink">¥{{ payQr.price }}</span></p>
          </div>
          <div v-if="qrDataUrl" class="rounded-2xl border border-line bg-white p-4 shadow-[var(--app-shadow)]">
            <img class="h-52 w-52" :src="qrDataUrl" :alt="t('credits.pay.qrAlt')" />
          </div>
          <div class="space-y-1">
            <p class="flex items-center justify-center gap-1.5 text-xs text-ink-2">
              <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
              {{ t('credits.pay.waiting') }}
            </p>
            <p class="text-xs text-ink-3">{{ t('credits.pay.scanHint') }}</p>
            <p class="font-metric text-[11px] tabular-nums text-ink-3">{{ t('credits.pay.orderNo', { id: payQr.orderId }) }}</p>
          </div>
          <div class="mt-1 flex items-center gap-2">
            <button type="button" class="btn btn-primary text-xs" :disabled="checkingPay" @click="manualCheckPay">
              <RefreshCw :size="13" :class="checkingPay && 'animate-spin'" />
              {{ checkingPay ? t('credits.pay.checking') : t('credits.pay.checkStatus') }}
            </button>
            <button type="button" class="btn text-xs" @click="payQr = null">{{ t('credits.pay.back') }}</button>
          </div>
        </section>

        <section v-else-if="ordersOpen" class="space-y-4 py-2">
          <div class="flex items-center justify-between">
            <h2 class="text-base font-semibold text-ink">{{ t('credits.pay.ordersTitle') }}</h2>
            <button type="button" class="btn" @click="ordersOpen = false">{{ t('credits.pay.back') }}</button>
          </div>
          <p v-if="!view?.orders.length" class="py-12 text-center text-sm text-ink-3">{{ t('credits.pay.noOrders') }}</p>
          <ul v-else class="divide-y divide-line rounded-[14px] border border-line bg-surface">
            <li
              v-for="order in view.orders"
              :key="order.id"
              class="flex items-center justify-between gap-4 px-5 py-3.5 text-sm"
            >
              <div class="min-w-0 flex-1">
                <div class="truncate font-medium text-ink">{{ order.label }}</div>
                <div class="mt-0.5 font-metric text-xs tabular-nums text-ink-3">{{ fmtDate(order.createdAt) }} · {{ order.id }}</div>
              </div>
              <span class="tabular-nums font-medium text-ink">¥{{ order.price }}</span>
              <span
                class="rounded-full px-2.5 py-0.5 text-xs font-medium"
                :class="order.status === 'paid' ? 'bg-[var(--app-success-soft)] text-[var(--app-success-text)]' : 'bg-surface-2 text-ink-2'"
              >
                {{ t(`credits.pay.orderStatus.${order.status}`) }}
              </span>
            </li>
          </ul>
        </section>

        <template v-else-if="view">
          <div
            v-if="creditsGate === 'platform_ai' && !isDesktopClient"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--app-accent)]/30 bg-[var(--app-accent-soft)] px-4 py-3"
          >
            <strong class="text-sm font-medium text-ink">{{ t('credits.gate.platformAi') }}</strong>
            <a class="btn !py-1.5 text-xs" href="https://loop.buildhub.cn/download" target="_blank" rel="noreferrer">{{ t('credits.gate.download') }}</a>
          </div>
          <div
            v-else-if="gateTitle"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--app-accent)]/30 bg-[var(--app-accent-soft)] px-4 py-3"
          >
            <strong class="text-sm font-medium text-ink">{{ t('credits.gate.platformAiSub', { feature: gateTitle }) }}</strong>
            <button v-if="pro" type="button" class="btn btn-primary !py-1.5 text-xs" :disabled="!!busy" @click="buyPro('yearly')">
              {{ t('credits.gate.upgrade') }}
            </button>
          </div>

          <section v-if="member?.active" class="space-y-5 rounded-2xl border border-line bg-surface-2/40 p-6">
            <div class="flex flex-wrap items-start justify-between gap-4">
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-2.5">
                  <h1 class="text-xl font-semibold tracking-tight text-ink">
                    {{ member.lifetime ? t('credits.tier.foundingLifetime') : member.planId === 'pro' ? (member.cycle === 'yearly' ? t('credits.tier.planYearly') : t('credits.tier.planMonthly')) : member.planName }}
                  </h1>
                  <span id="paidStatusBadge" class="rounded-full bg-[var(--app-success-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--app-success-text)]">
                    {{ t('credits.tier.active') }}
                  </span>
                </div>
                <div class="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                  <span v-if="member.lifetime">{{ t('credits.tier.lifetime') }}</span>
                  <span v-else-if="fmtDate(member.expiresAt)">{{ t('credits.tier.expiresAt', { date: fmtDate(member.expiresAt) }) }}</span>
                  <span>·</span>
                  <span>{{ t('credits.member.noModelFee') }}</span>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button v-if="!member.lifetime && renewal" type="button" class="btn btn-primary text-xs" :disabled="!!busy" @click="buy('plan', renewal.id, renewalCycle)">
                  {{ renewalCycle === 'yearly' ? t('credits.member.renewYearly', { price: renewal.yearlyPrice }) : t('credits.member.renewMonthly', { price: renewal.monthlyPrice }) }}
                </button>
                <button v-if="!member.lifetime && founding?.open" type="button" class="btn text-xs" :disabled="!!busy" @click="buyFounding">
                  {{ t('credits.member.upgradeFounding', { price: founding.lifetimePrice }) }}
                </button>
                <button type="button" class="btn-ghost text-xs" @click="ordersOpen = true">{{ t('credits.member.orders') }}</button>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div class="rounded-xl border border-line bg-surface px-4 py-3">
                <div class="text-[11px] text-ink-3">{{ t('credits.member.statAccounts') }}</div>
                <div class="mt-1 text-xs font-medium text-ink">{{ t('credits.member.statAccountsVal') }}</div>
              </div>
              <div class="rounded-xl border border-line bg-surface px-4 py-3">
                <div class="text-[11px] text-ink-3">{{ t('credits.member.statPublish') }}</div>
                <div class="mt-1 text-xs font-medium text-ink">{{ t('credits.member.statPublishVal') }}</div>
              </div>
              <div class="rounded-xl border border-line bg-surface px-4 py-3">
                <div class="text-[11px] text-ink-3">{{ t('credits.member.statCollect') }}</div>
                <div class="mt-1 text-xs font-medium text-ink">{{ t('credits.member.statCollectVal') }}</div>
              </div>
              <div class="rounded-xl border border-line bg-surface px-4 py-3">
                <div class="text-[11px] text-ink-3">{{ t('credits.member.statBrand') }}</div>
                <div class="mt-1 text-xs font-medium text-ink">{{ t('credits.member.statBrandVal') }}</div>
              </div>
            </div>
          </section>

          <section v-else class="space-y-5">
            <div class="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 class="text-xl font-semibold tracking-tight text-ink">{{ t('credits.plans.chooseTitle') }}</h2>
                <p class="mt-1 text-[13px] text-ink-3">{{ t('credits.plans.subTitle') }}</p>
              </div>
              <div class="flex flex-wrap items-center gap-2.5">
                <button v-if="hasAccount && view.orders.length" type="button" class="btn-ghost !py-1.5 text-xs" @click="ordersOpen = true">
                  {{ t('credits.member.orders') }}
                </button>
                <span
                  v-if="pro && annualSaving"
                  class="rounded-full bg-[var(--app-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--app-accent)]"
                >
                  {{ t('credits.plans.yearlySaveBadge', { n: annualSaving }) }}
                </span>
                <div
                  v-if="pro"
                  class="inline-flex items-center gap-0.5 rounded-[10px] border border-line bg-surface-2 p-0.5"
                  role="group"
                  :aria-label="t('credits.plans.billingLabel')"
                >
                  <button
                    type="button"
                    class="seg !rounded-[8px] !px-3.5 !py-1.5 !text-xs"
                    :class="cycle === 'yearly' && 'is-selected'"
                    :aria-pressed="cycle === 'yearly'"
                    @click="cycle = 'yearly'"
                  >
                    {{ t('credits.plans.yearly') }}
                  </button>
                  <button
                    type="button"
                    class="seg !rounded-[8px] !px-3.5 !py-1.5 !text-xs"
                    :class="cycle === 'monthly' && 'is-selected'"
                    :aria-pressed="cycle === 'monthly'"
                    @click="cycle = 'monthly'"
                  >
                    {{ t('credits.plans.monthly') }}
                  </button>
                </div>
              </div>
            </div>

            <div class="plans-grid grid gap-4 md:grid-cols-3">
              <!-- Free -->
              <div class="plan-tier plan-tier--quiet flex flex-col justify-between rounded-2xl border border-line p-6">
                <div>
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[15px] font-semibold text-ink">{{ t('credits.plans.freeName') }}</span>
                  </div>
                  <p class="mt-1 text-xs text-ink-3">{{ t('credits.plans.freeDesc') }}</p>
                  <div class="mt-5 flex items-baseline gap-1.5">
                    <span class="text-[2.125rem] font-semibold leading-none tracking-tight tabular-nums text-ink">¥0</span>
                    <span class="text-xs text-ink-3">{{ t('credits.plans.freeUnit') }}</span>
                  </div>
                  <div class="mt-2 text-xs text-ink-3">{{ t('credits.plans.freeSub') }}</div>
                  <div class="my-5 border-t border-line" />
                  <ul class="space-y-2.5 text-[13px] text-ink-2">
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-success-text)]" /><span class="font-medium text-ink">{{ t('credits.plans.freeF1') }}</span></li>
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-success-text)]" /><span>{{ t('credits.plans.freeF3') }}</span></li>
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-success-text)]" /><span>{{ t('credits.plans.freeF4') }}</span></li>
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-success-text)]" /><span>{{ t('credits.plans.freeF5') }}</span></li>
                  </ul>
                </div>
                <span
                  v-if="!member?.active"
                  class="mt-6 inline-flex h-10 w-full items-center justify-center rounded-[10px] border border-line bg-surface-2/80 text-xs font-medium text-ink-3"
                >
                  {{ t('credits.plans.currentPlan') }}
                </span>
              </div>

              <!-- Pro (Featured) -->
              <div v-if="pro" class="plan-tier plan-tier--pro relative flex flex-col justify-between overflow-hidden rounded-2xl border p-6">
                <div class="plan-pro-glow pointer-events-none" aria-hidden="true" />
                <div class="relative">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[15px] font-semibold text-ink">Loop Pro</span>
                    <span
                      v-if="cycle === 'yearly' && annualSaving"
                      class="rounded-full bg-[var(--app-accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--app-accent)]"
                    >
                      {{ t('credits.plans.proBadge', { n: annualSaving }) }}
                    </span>
                  </div>
                  <p class="mt-1 text-xs text-ink-3">{{ t('credits.plans.proDesc') }}</p>
                  <div class="mt-5 flex items-baseline gap-1.5">
                    <span class="text-[2.125rem] font-semibold leading-none tracking-tight tabular-nums text-ink">
                      ¥{{ cycle === 'yearly' ? pro.yearlyPrice : pro.monthlyPrice }}
                    </span>
                    <span class="text-xs text-ink-3">{{ cycle === 'yearly' ? t('credits.plans.perYear') : t('credits.plans.perMonth') }}</span>
                  </div>
                  <div class="mt-2 text-xs tabular-nums text-ink-3">
                    <template v-if="cycle === 'yearly'">{{ t('credits.plans.yearlySub', { monthly: monthlyEquivalent, saving: annualSaving }) }}</template>
                    <template v-else>{{ t('credits.plans.monthlySub', { yearly: pro.yearlyPrice, monthly: monthlyEquivalent }) }}</template>
                  </div>
                  <div class="my-5 border-t border-line" />
                  <div class="mb-2.5 text-[11px] font-medium text-ink-3">{{ t('credits.plans.inheritAll') }}</div>
                  <ul class="space-y-2.5 text-[13px] text-ink">
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-accent)]" /><span class="font-medium">{{ t('credits.plans.proF1') }}</span></li>
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-accent)]" /><span class="font-medium">{{ t('credits.plans.proF2') }}</span></li>
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-accent)]" /><span class="font-medium">{{ t('credits.plans.proF3') }}</span></li>
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-accent)]" /><span class="font-medium">{{ t('credits.plans.proF4') }}</span></li>
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-accent)]" /><span class="font-medium">{{ t('credits.plans.proF5') }}</span></li>
                  </ul>
                </div>
                <button
                  v-if="!member?.active || !member.lifetime"
                  type="button"
                  class="btn btn-primary relative mt-6 !h-10 w-full justify-center !rounded-[10px] text-[13px] font-medium"
                  :disabled="!!busy"
                  @click="buyPro(cycle)"
                >
                  {{ member?.active && member.planId === pro.id ? t('credits.plans.renew') : t('credits.plans.subscribe') }} · ¥{{ cycle === 'yearly' ? pro.yearlyPrice + t('credits.plans.perYearShort') : pro.monthlyPrice + t('credits.plans.perMonthShort') }}
                </button>
              </div>

              <!-- Lifetime -->
              <div
                v-if="founding"
                ref="foundingCard"
                class="plan-tier flex flex-col justify-between rounded-2xl border bg-surface p-6"
                :class="membershipFocus === 'founding' ? 'border-[var(--app-accent)] ring-1 ring-[var(--app-accent)]' : 'border-line'"
              >
                <div>
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[15px] font-semibold text-ink">{{ t('credits.plans.foundingName') }}</span>
                    <span class="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-[11px] font-medium text-ink-2">
                      {{ t('credits.plans.foundingPill', { n: founding.limit }) }}
                    </span>
                  </div>
                  <p class="mt-1 text-xs text-ink-3">{{ t('credits.plans.foundingDesc') }}</p>
                  <div class="mt-5 flex items-baseline gap-1.5">
                    <span class="text-[2.125rem] font-semibold leading-none tracking-tight tabular-nums text-ink">¥{{ founding.lifetimePrice }}</span>
                    <span class="text-xs text-ink-3">{{ t('credits.plans.lifetimeUnit') }}</span>
                  </div>
                  <div class="mt-2 text-xs tabular-nums text-ink-3">
                    {{ founding.open ? t('credits.plans.foundingLeft', { n: founding.remaining }) : t('credits.plans.foundingFull') }}
                  </div>
                  <div class="my-5 border-t border-line" />
                  <div class="mb-2.5 text-[11px] font-medium text-ink-3">{{ t('credits.plans.foundingInherit') }}</div>
                  <ul class="space-y-2.5 text-[13px] text-ink-2">
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-success-text)]" /><span class="font-medium text-ink">{{ t('credits.plans.foundingF1') }}</span></li>
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-success-text)]" /><span>{{ t('credits.plans.foundingF2') }}</span></li>
                    <li class="flex items-center gap-2"><Check :size="13" class="shrink-0 text-[var(--app-success-text)]" /><span>{{ t('credits.plans.foundingF3') }}</span></li>
                  </ul>
                </div>
                <span
                  v-if="member?.active && member.lifetime"
                  class="mt-6 inline-flex h-10 w-full items-center justify-center rounded-[10px] border border-line bg-surface-2/80 text-xs font-medium text-ink-3"
                >
                  {{ t('credits.plans.currentPlan') }}
                </span>
                <button
                  v-else-if="founding.open"
                  type="button"
                  class="btn mt-6 !h-10 w-full justify-center !rounded-[10px] text-[13px] font-medium"
                  :disabled="!!busy"
                  @click="buyFounding"
                >
                  {{ t('credits.plans.subscribeFounding', { price: founding.lifetimePrice }) }}
                </button>
              </div>
            </div>
          </section>

          <details class="details-panel">
            <summary class="flex cursor-pointer items-center justify-center gap-1.5 py-1 text-xs font-medium text-ink-3 transition-colors hover:text-ink">
              <span>{{ t('credits.compare.toggleMore') }}</span>
              <ChevronDown :size="15" class="details-chevron transition-transform" />
            </summary>

            <div class="mt-4 space-y-5">
              <div class="compare-wrap overflow-x-auto rounded-2xl border border-line bg-surface">
                <table class="w-full min-w-[600px] border-collapse text-left text-xs">
                  <thead>
                    <tr class="border-b border-line bg-surface-2/50 text-ink">
                      <th class="w-[42%] px-4 py-3 font-semibold">{{ t('credits.compare.colFeature') }}</th>
                      <th class="w-[19%] px-4 py-3 font-semibold">{{ t('credits.plans.freeName') }}</th>
                      <th class="w-[19%] px-4 py-3 font-semibold">Loop Pro</th>
                      <th class="w-[20%] px-4 py-3 font-semibold">{{ t('credits.plans.foundingName') }}</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-line">
                    <tr class="bg-surface-2/30 text-[11px] font-semibold text-ink-3"><td colspan="4" class="px-4 py-2">{{ t('credits.compare.catAccount') }}</td></tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink"><span class="border-b border-dashed border-ink-3 cursor-help" :title="t('credits.compare.groupLimitTip')">{{ t('credits.compare.groupLimit') }}</span></td>
                      <td class="px-4 py-2.5 text-ink-2">{{ t('credits.compare.groupOne') }}</td>
                      <td class="px-4 py-2.5 font-medium text-[var(--app-success-text)]">{{ t('credits.compare.unlimitedGroups') }}</td>
                      <td class="px-4 py-2.5 font-medium text-[var(--app-success-text)]">{{ t('credits.compare.unlimitedGroups') }}</td>
                    </tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.accountLimit') }}</td>
                      <td class="px-4 py-2.5 text-ink-2">{{ t('credits.compare.accountTwo') }}</td>
                      <td class="px-4 py-2.5 font-medium text-[var(--app-success-text)]">{{ t('credits.compare.unlimitedAccounts') }}</td>
                      <td class="px-4 py-2.5 font-medium text-[var(--app-success-text)]">{{ t('credits.compare.unlimitedAccounts') }}</td>
                    </tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.draftPublish') }}</td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                    </tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.batchPublish') }}</td>
                      <td class="px-4 py-2.5 text-ink-3">—</td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                    </tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.schedulePublish') }}</td>
                      <td class="px-4 py-2.5 text-ink-3">—</td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                    </tr>

                    <tr class="bg-surface-2/30 text-[11px] font-semibold text-ink-3"><td colspan="4" class="px-4 py-2">{{ t('credits.compare.catCreate') }}</td></tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink"><span class="border-b border-dashed border-ink-3 cursor-help" :title="t('credits.compare.agentWriteTip')">{{ t('credits.compare.agentWrite') }}</span></td>
                      <td class="px-4 py-2.5 text-ink-2">{{ t('credits.compare.agentDesktop') }}</td>
                      <td class="px-4 py-2.5 font-medium text-[var(--app-success-text)]">{{ t('credits.compare.agentDesktop') }}</td>
                      <td class="px-4 py-2.5 font-medium text-[var(--app-success-text)]">{{ t('credits.compare.agentDesktop') }}</td>
                    </tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.aiQuota') }}</td>
                      <td class="px-4 py-2.5 text-ink-3">{{ t('credits.compare.aiQuotaNo') }}</td>
                      <td class="px-4 py-2.5 text-ink-3">{{ t('credits.compare.aiQuotaNo') }}</td>
                      <td class="px-4 py-2.5 text-ink-3">{{ t('credits.compare.aiQuotaNo') }}</td>
                    </tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.persona') }}</td>
                      <td class="px-4 py-2.5 text-ink-2">{{ t('credits.compare.personaOne') }}</td>
                      <td class="px-4 py-2.5 font-medium text-[var(--app-success-text)]">{{ t('credits.compare.personaMulti') }}</td>
                      <td class="px-4 py-2.5 font-medium text-[var(--app-success-text)]">{{ t('credits.compare.personaMulti') }}</td>
                    </tr>

                    <tr class="bg-surface-2/30 text-[11px] font-semibold text-ink-3"><td colspan="4" class="px-4 py-2">{{ t('credits.compare.catCollect') }}</td></tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.collectRules') }}</td>
                      <td class="px-4 py-2.5 text-ink-3">—</td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                    </tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.collectAuto') }}</td>
                      <td class="px-4 py-2.5 text-ink-3">—</td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                    </tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.delegationAuto') }}</td>
                      <td class="px-4 py-2.5 text-ink-3">—</td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                    </tr>

                    <tr class="bg-surface-2/30 text-[11px] font-semibold text-ink-3"><td colspan="4" class="px-4 py-2">{{ t('credits.compare.catBrand') }}</td></tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.cleanExport') }}</td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                      <td class="px-4 py-2.5 text-[var(--app-success-text)]"><Check :size="13" :aria-label="t('credits.compare.supported')" /></td>
                    </tr>
                    <tr>
                      <td class="px-4 py-2.5 text-ink">{{ t('credits.compare.billingTerm') }}</td>
                      <td class="px-4 py-2.5 text-ink-2">{{ t('credits.compare.termFree') }}</td>
                      <td class="px-4 py-2.5 text-ink-2">{{ t('credits.compare.termSub') }}</td>
                      <td class="px-4 py-2.5 font-medium text-[var(--app-success-text)]">{{ t('credits.compare.termLifetime', { n: founding?.limit ?? 30 }) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div class="space-y-2">
                <h3 class="text-xs font-semibold text-ink-2">{{ t('credits.faq.title') }}</h3>
                <div class="divide-y divide-line rounded-2xl border border-line bg-surface">
                  <details class="faq-item" open>
                    <summary class="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-xs font-medium text-ink">
                      <span>{{ t('credits.faq.q1') }}</span>
                      <Plus class="faq-plus shrink-0 text-ink-3 transition-transform" :size="15" />
                    </summary>
                    <div class="px-4 pb-3.5 text-xs leading-relaxed text-ink-2">{{ t('credits.faq.a1') }}</div>
                  </details>
                  <details class="faq-item">
                    <summary class="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-xs font-medium text-ink">
                      <span>{{ t('credits.faq.q2') }}</span>
                      <Plus class="faq-plus shrink-0 text-ink-3 transition-transform" :size="15" />
                    </summary>
                    <div class="px-4 pb-3.5 text-xs leading-relaxed text-ink-2">{{ t('credits.faq.a2') }}</div>
                  </details>
                  <details class="faq-item">
                    <summary class="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-xs font-medium text-ink">
                      <span>{{ t('credits.faq.q3') }}</span>
                      <Plus class="faq-plus shrink-0 text-ink-3 transition-transform" :size="15" />
                    </summary>
                    <div class="px-4 pb-3.5 text-xs leading-relaxed text-ink-2">{{ t('credits.faq.a3') }}</div>
                  </details>
                  <details class="faq-item">
                    <summary class="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-xs font-medium text-ink">
                      <span>{{ t('credits.faq.q4') }}</span>
                      <Plus class="faq-plus shrink-0 text-ink-3 transition-transform" :size="15" />
                    </summary>
                    <div class="px-4 pb-3.5 text-xs leading-relaxed text-ink-2">{{ t('credits.faq.a4') }}</div>
                  </details>
                </div>
              </div>
            </div>
          </details>

          <section v-if="plans.some(plan => plan.id !== pro?.id)" class="grid gap-3 md:grid-cols-3" :aria-label="t('credits.payTest.label')">
            <template v-for="plan in plans" :key="plan.id">
              <article v-if="plan.id !== pro?.id" class="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3.5">
                <div>
                  <h3 class="text-sm font-semibold text-ink">{{ plan.name }}</h3>
                  <p class="text-xs text-ink-3">¥{{ cycle === 'yearly' ? plan.yearlyPrice + t('credits.plans.perYearShort') : plan.monthlyPrice + t('credits.plans.perMonthShort') }}</p>
                </div>
                <button type="button" class="btn text-xs" :disabled="!!busy" @click="buy('plan', plan.id, cycle)">
                  {{ member?.active && member.planId === plan.id ? t('credits.plans.renew') : t('credits.plans.openPlan') }}
                </button>
              </article>
            </template>
          </section>

          <section v-if="showPayTest && payTest" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/35 bg-accent-soft/50 px-4 py-3">
            <div>
              <h2 class="text-xs font-semibold text-ink">{{ t('credits.payTest.title') }}</h2>
              <p class="text-xs text-ink-3">{{ t('credits.payTest.days', { n: payTest.days }) }}</p>
            </div>
            <button type="button" class="btn btn-primary !py-1.5 text-xs" :disabled="!!busy" @click="buyPayTest">{{ t('credits.payTest.pay', { price: payTest.price }) }}</button>
          </section>

          <section v-if="showPacks" class="grid gap-3 md:grid-cols-3" :aria-label="t('credits.packs.label')">
            <article v-for="pack in packs" :key="pack.id" class="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3.5">
              <div>
                <h3 class="text-sm font-semibold text-ink">{{ t('credits.packs.credits', { n: pack.credits }) }}</h3>
                <p class="text-xs text-ink-3">{{ t('credits.packs.valid', { price: pack.price, days: view.config.packValidDays }) }}</p>
              </div>
              <button type="button" class="btn text-xs" :disabled="!!busy" @click="buy('pack', pack.id)">{{ t('credits.packs.buy') }}</button>
            </article>
          </section>

          <section class="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <div>
              <h2 class="text-xs font-medium text-ink">{{ t('credits.invite.title') }}</h2>
              <p class="mt-0.5 text-xs text-ink-3">{{ t('credits.invite.sub') }}</p>
            </div>
            <button v-if="invite" type="button" class="btn !py-1.5 text-xs" @click="copyInvite">{{ inviteCopied ? t('credits.invite.copied') : t('credits.invite.copy') }}</button>
            <button v-else-if="!hasAccount" type="button" class="btn !py-1.5 text-xs" @click="goLogin">{{ t('credits.invite.loginToInvite') }}</button>
            <span v-else class="text-xs text-ink-3">{{ t('credits.invite.unavailable') }}</span>
          </section>
        </template>

        <section v-else class="flex flex-col items-center gap-3 py-12 text-center">
          <p v-if="creditsLoading" role="status" class="text-sm text-ink-3">{{ t('credits.pay.loading') }}</p>
          <template v-else>
            <p class="text-sm text-ink-2">{{ t('credits.pay.loadFail') }}</p>
            <button type="button" class="btn" @click="loadCredits">{{ t('credits.pay.retry') }}</button>
          </template>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.plan-tier--quiet {
  background: color-mix(in srgb, var(--app-surface-2) 55%, var(--app-surface));
}
.plan-tier--pro {
  border-color: color-mix(in srgb, var(--app-accent) 45%, var(--app-line));
  box-shadow: 0 18px 40px -24px color-mix(in srgb, var(--app-accent) 45%, transparent), var(--app-shadow);
}
.plan-pro-glow {
  position: absolute;
  inset: 0 0 auto 0;
  height: 120px;
  background: radial-gradient(260px 100px at 85% -10%, color-mix(in srgb, var(--app-accent) 16%, transparent), transparent 72%);
}
.details-panel > summary,
.faq-item > summary {
  list-style: none;
}
.details-panel > summary::-webkit-details-marker,
.faq-item > summary::-webkit-details-marker {
  display: none;
}
.details-panel[open] .details-chevron {
  transform: rotate(180deg);
}
.faq-item[open] .faq-plus {
  transform: rotate(45deg);
}
</style>
