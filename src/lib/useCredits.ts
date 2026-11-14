import { ref } from 'vue'

/**
 * 积分中心的前端壳：余额、流水、档位、积分包、订单都从服务端 /__credits 现取，
 * 界面不自己算账——消耗顺序、到期清零这些规则只有一份，在服务端。
 *
 * installCreditGuard 与登录那道同一思路：要扣积分的调用点太多，逐处加「够不够」判据
 * 等于把同一条规则抄十几遍；服务端回 402 + reason，这里统一接成「把积分中心弹出来」。
 */
export interface CreditBucket { remaining: number; source: string; label: string; expiresAt: string }
export interface CreditLedgerRow { at: string; kind: 'in' | 'out' | 'expire'; amount: number; reason: string; balanceAfter: number }
export interface CreditPlan { id: string; name: string; monthlyPrice: number; yearlyPrice: number; monthlyCredits: number }
export interface CreditPack { id: string; credits: number; price: number }
export interface CreditScene { label: string; cost: number }
export interface CreditMember {
  planId: string; planName: string; cycle: string; monthlyCredits: number
  startedAt: string; expiresAt: string; active: boolean
}
export interface CreditOrder {
  id: string; kind: 'plan' | 'pack'; refId: string; label: string
  price: number; credits: number; cycle?: string; status: 'pending' | 'paid' | 'cancelled'; createdAt: string
}
export interface CreditView {
  ok: boolean
  /** 有没有账号在背后：本机模式与游客只拿到价目，账目那几块不摆 */
  account: boolean
  balance: number | null
  expiringSoon: number
  expiringSoonDays: number
  buckets: CreditBucket[]
  member: CreditMember | null
  ledger: CreditLedgerRow[]
  config: {
    signupGrant: number; dailyGrant: number; packValidDays: number
    scenes: Record<string, CreditScene>; plans: CreditPlan[]; packs: CreditPack[]
  }
  orders: CreditOrder[]
}

/** 积分中心弹层开在哪：顶栏入口和「积分不足」那道拦截用的是同一个，别各开各的 */
export const creditsOpen = ref(false)

/** 顶栏余额读数：跟着 /__auth/me 与每次任务回执走，不够一处专门去问 */
export const creditsBalance = ref<number | null>(null)

export const creditsView = ref<CreditView | null>(null)
export const creditsLoading = ref(false)

/** 这一屏的读数一律以服务端为准：打开弹层与买完单都重取一遍 */
export async function loadCredits() {
  creditsLoading.value = true
  try {
    const o = await (await fetch('/__credits', { cache: 'no-store' })).json()
    if (o?.ok) {
      creditsView.value = o as CreditView
      creditsBalance.value = typeof o.balance === 'number' ? o.balance : null
    }
    return o
  } catch {
    return { ok: false, error: '服务无响应，请重试' }
  } finally {
    creditsLoading.value = false
  }
}

export async function buyCredits(kind: 'plan' | 'pack', refId: string, cycle?: string) {
  try {
    const r = await fetch('/__credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, refId, cycle }),
    })
    const o = await r.json()
    if (o?.ok) await loadCredits()
    return o
  } catch {
    return { ok: false, error: '服务无响应，请重试' }
  }
}

/** 任务回执里顺带的余额更新：AI 跑完一次，顶栏那个读数就该跟着变 */
export function noteCredits(o: unknown) {
  const b = (o as { credits?: number } | null)?.credits
  if (typeof b === 'number') creditsBalance.value = b
}

/**
 * 未登录点要登录的动作 → 401 → 弹登录；积分不够点要扣分的动作 → 402 insufficient_credits → 弹积分中心。
 * 装在同一层 fetch 上：调用点太多，逐处判规则同款。
 */
export function installCreditGuard() {
  const native = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const r = await native(input, init)
    const method = String(init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (r.status === 402 && method !== 'GET') {
      try {
        const o = await r.clone().json()
        if (o?.reason === 'insufficient_credits') creditsOpen.value = true
      } catch { /* 不是积分那刀，别多手 */ }
    }
    return r
  }
}
