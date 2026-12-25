import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})

import { computed, ref } from 'vue'
import {
  INTENT_KEY, parseMembershipSearch, stripMembershipSearch,
} from './membershipIntent'


export interface CreditBucket { remaining: number; source: string; label: string; expiresAt: string }
export interface CreditLedgerRow { at: string; kind: 'in' | 'out' | 'expire'; amount: number; reason: string; balanceAfter: number }
export interface CreditPlan { id: string; name: string; monthlyPrice: number; yearlyPrice: number; monthlyCredits: number; monthlyListPrice?: number }
export interface CreditPack { id: string; credits: number; price: number }
export interface CreditScene { label: string; cost: number }
export interface CreditMember {
  planId: string; planName: string; cycle: string; monthlyCredits: number
  startedAt: string; expiresAt: string; active: boolean; lifetime?: boolean
}
export interface FoundingOffer {
  planId: string; planName: string; lifetimePrice: number
  limit: number; sold: number; remaining: number; open: boolean
  blurb: string; monthlyCredits: number
}
export interface CreditOrder {
  id: string; kind: 'plan' | 'pack'; refId: string; label: string
  price: number; credits: number; cycle?: string; status: 'pending' | 'paid' | 'cancelled'; createdAt: string
}
export interface PayTestOffer {
  id: string
  name: string
  price: number
  days: number
}

export interface CreditView {
  ok: boolean
  account: boolean
  balance: number | null
  expiringSoon: number
  expiringSoonDays: number
  buckets: CreditBucket[]
  member: CreditMember | null
  trial: { active: boolean; endsAt: string | null } | null
  access: { ok: boolean; via: string } | null
  
  payTest: PayTestOffer | null
  ledger: CreditLedgerRow[]
  config: {
    signupGrant: number; dailyGrant: number; trialDays: number; packValidDays: number; showPacks: boolean
    scenes: Record<string, CreditScene>; plans: CreditPlan[]; packs: CreditPack[]
    founding: FoundingOffer | null
  }
  orders: CreditOrder[]
}

export interface PayResult {
  mode: 'wechat_native' | 'manual'
  codeUrl?: string
  error?: string
}


export const creditsOpen = ref(false)
export const creditsInitialOrders = ref(false)


export const creditsGate = ref('')

export function openUpgradeGate(gate = '') {
  creditsInitialOrders.value = false
  creditsGate.value = gate
  creditsOpen.value = true
}

export function openCreditsOrders() {
  creditsGate.value = ''
  creditsInitialOrders.value = true
  creditsOpen.value = true
}


export const membershipFocus = ref<'founding' | null>(null)

export const creditsBalance = ref<number | null>(null)

const MEMBERSHIP_SOURCE_KEY = 'loop:membershipSource'

function membershipSource(): string | undefined {
  try { return sessionStorage.getItem(MEMBERSHIP_SOURCE_KEY) || undefined } catch { return undefined }
}

export function peekMembershipIntent(): 'founding' | 'open' | null {
  try {
    const raw = sessionStorage.getItem(INTENT_KEY)
    if (raw == null) return null
    return raw === 'founding' ? 'founding' : 'open'
  } catch {
    return null
  }
}

export function clearMembershipIntent() {
  try { sessionStorage.removeItem(INTENT_KEY) } catch {  }
}


export function captureMembershipIntent() {
  const parsed = parseMembershipSearch(location.search)
  if (!parsed) return
  const source = new URLSearchParams(location.search).get('utm_campaign')
  try {
    if (source && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(source)) {
      sessionStorage.setItem(MEMBERSHIP_SOURCE_KEY, source)
    } else {
      sessionStorage.removeItem(MEMBERSHIP_SOURCE_KEY)
    }
    sessionStorage.setItem(INTENT_KEY, parsed.plan === 'founding' ? 'founding' : '1')
  } catch {  }
  const qs = stripMembershipSearch(location.search)
  history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
}

export const creditsView = ref<CreditView | null>(null)
export const hasProPlan = computed(() => !!creditsView.value?.member?.active)
export const creditsLoading = ref(false)


export const payQr = ref<{ orderId: string; codeUrl: string; label: string; price: number } | null>(null)
export const lastPaidOrder = ref<CreditOrder | null>(null)

export async function loadCredits() {
  creditsLoading.value = true
  try {
    const o = await (await fetch('/__credits', { cache: 'no-store' })).json()
    if (o?.ok) {
      creditsView.value = o as CreditView
      creditsBalance.value = typeof o.balance === 'number' ? o.balance : null
      
      if (payQr.value && Array.isArray(o.orders)) {
        const hit = o.orders.find((x: CreditOrder) => x.id === payQr.value!.orderId)
        if (hit?.status === 'paid') {
          lastPaidOrder.value = hit
          payQr.value = null
        }
      }
    }
    return o
  } catch {
    return { ok: false, error: tt('err.noResponse') }
  } finally {
    creditsLoading.value = false
  }
}

function applyPayResult(o: { ok?: boolean; order?: CreditOrder; pay?: PayResult }) {
  if (o?.ok && o.pay?.mode === 'wechat_native' && o.pay.codeUrl && o.order) {
    payQr.value = {
      orderId: o.order.id,
      codeUrl: o.pay.codeUrl,
      label: o.order.label,
      price: o.order.price,
    }
  }
}

export async function buyCredits(kind: 'plan' | 'pack' | 'test', refId: string, cycle?: string) {
  try {
    const r = await fetch('/__credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, refId, cycle, source: kind === 'plan' ? membershipSource() : undefined }),
    })
    const o = await r.json()
    if (o?.ok) {
      await loadCredits()
      applyPayResult(o)
    }
    return o as { ok: boolean; error?: string; order?: CreditOrder; pay?: PayResult }
  } catch {
    return { ok: false, error: tt('err.noResponse') }
  }
}


export async function resumePay(orderId: string) {
  try {
    const r = await fetch('/__credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pay', orderId }),
    })
    const o = await r.json()
    if (o?.ok) applyPayResult(o)
    return o as { ok: boolean; error?: string; order?: CreditOrder; pay?: PayResult }
  } catch {
    return { ok: false, error: tt('err.noResponse') }
  }
}

export function noteCredits(o: unknown) {
  const b = (o as { credits?: number } | null)?.credits
  if (typeof b === 'number') creditsBalance.value = b
}

export function installCreditGuard() {
  const native = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const r = await native(input, init)
    const method = String(init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (r.status === 402 && method !== 'GET') {
      try {
        const o = await r.clone().json()
        if (o?.reason === 'insufficient_credits' || o?.reason === 'membership_required') {
          creditsGate.value = typeof o?.gate === 'string' ? o.gate : ''
          creditsOpen.value = true
        }
      } catch {  }
    }
    return r
  }
}
