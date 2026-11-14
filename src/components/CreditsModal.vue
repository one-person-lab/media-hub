<script setup lang="ts">
/**
 * 积分中心：余额、会员、积分包、收支明细、我的订单，一屏读完。
 * 所有账目读数都来自服务端 /__credits，这一页只念不算——到期清零与消耗顺序的规则只有一份。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { X as IconX } from 'lucide-vue-next'
import { vDialog } from '../lib/useDialog'
import { useToast } from '../lib/useToast'
import { authOpen } from '../lib/useAuth'
import { buyCredits, creditsOpen, creditsView, loadCredits } from '../lib/useCredits'

defineEmits<{ close: [] }>()
const { toast } = useToast()

const cycle = ref<'monthly' | 'yearly'>('monthly')
const busy = ref('')

const view = computed(() => creditsView.value)
const plans = computed(() => view.value?.config.plans || [])
const packs = computed(() => view.value?.config.packs || [])
const scenes = computed(() => Object.values(view.value?.config.scenes || {}))
const member = computed(() => view.value?.member || null)
// 认「拿到的是不是登录账」看余额是不是真数字，不看服务端有没有带 account 标记：
// 旧版服务端登录态回的视图没有这个标记，靠标记会把已登录的人误判成游客、再推去登录。
const hasAccount = computed(() => view.value != null && typeof view.value.balance === 'number')

const fmtDate = (s: string) => {
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getMonth() + 1}月${d.getDate()}日`
}
const fmtStamp = (s: string) => {
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const pendingOrders = computed(() => (view.value?.orders || []).filter((o) => o.status === 'pending'))

/** 没账号时买不了：先把人送进登录，登回来这一屏自己会重取 */
function goLogin() {
  creditsOpen.value = false
  authOpen.value = true
}

async function buy(kind: 'plan' | 'pack', refId: string) {
  if (!hasAccount.value) return goLogin()
  busy.value = `${kind}:${refId}`
  const o = await buyCredits(kind, refId, kind === 'plan' ? cycle.value : undefined)
  busy.value = ''
  if (o?.ok) toast('订单已创建，确认收款后积分到账')
  else if (o?.error) toast(o.error)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') creditsOpen.value = false
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  loadCredits()
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-dialog="'积分中心'" class="modal modal--center z-[2110]" @click.self="creditsOpen = false">
    <div class="card modal-card relative z-10 max-w-[920px] !rounded-[20px]">
      <div class="relative flex h-14 shrink-0 items-center justify-center px-5">
        <span class="text-[15px] font-medium text-ink">积分中心</span>
        <button
          class="btn-ghost absolute right-3 !h-9 !w-9 !rounded-[10px] !px-0 !py-0"
          aria-label="关闭" title="关闭" @click="creditsOpen = false"
        >
          <IconX :size="18" />
        </button>
      </div>

      <div class="modal-body bg-surface-2/40 flex flex-col gap-6 p-6">
        <template v-if="view">
          <!-- 读数行：余额、会员、即将过期——这一屏唯一的账目汇总。没账号时这一行换成登录位 -->
          <div v-if="hasAccount" class="flex flex-wrap items-end gap-x-10 gap-y-3">
            <div>
              <p class="text-xs text-ink-3">积分余额</p>
              <p class="mt-1 text-[30px] font-semibold leading-none tabular-nums text-ink">{{ view.balance }}</p>
            </div>
            <div>
              <p class="text-xs text-ink-3">会员</p>
              <p v-if="member?.active" class="mt-1 text-[15px] text-ink">
                {{ member.planName }} · 有效至 {{ fmtDate(member.expiresAt) }}
              </p>
              <p v-else class="mt-1 text-[15px] text-ink-3">未开通</p>
            </div>
            <div v-if="view.expiringSoon > 0">
              <p class="text-xs text-ink-3">{{ view.expiringSoonDays }} 天内到期</p>
              <p class="mt-1 text-[15px] tabular-nums text-ink">{{ view.expiringSoon }} 积分</p>
            </div>
            <div class="ml-auto text-xs text-ink-3">
              注册赠 {{ view.config.signupGrant }} · 每日登录赠 {{ view.config.dailyGrant }} · 赠送部分当月月底清零
            </div>
          </div>
          <div v-else class="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-line bg-surface px-5 py-4">
            <p class="text-xs text-ink-3">
              注册赠 {{ view.config.signupGrant }} · 每日登录赠 {{ view.config.dailyGrant }} · 赠送部分当月月底清零
            </p>
            <button class="btn btn-primary flex h-9 items-center !rounded-full px-5 text-sm" @click="goLogin">登录</button>
          </div>

          <!-- 会员：一张卡一档，周期切换驱动价格读数 -->
          <section>
            <div class="mb-3 flex items-center justify-between">
              <h3 class="text-[15px] font-medium text-ink">会员</h3>
              <div
                role="tablist" aria-label="付费周期"
                class="inline-grid h-[30px] auto-cols-fr grid-flow-col rounded-[10px] border border-line bg-surface p-[2px]"
              >
                <button
                  v-for="c in ([['monthly', '按月'], ['yearly', '按年']] as const)" :key="c[0]"
                  class="cursor-pointer rounded-[8px] px-4 text-[13px] transition-colors"
                  :class="cycle === c[0] ? 'bg-surface-2 font-medium text-ink' : 'text-ink-3 hover:text-ink-2'"
                  @click="cycle = c[0]"
                >{{ c[1] }}</button>
              </div>
            </div>
            <div class="grid gap-4 sm:grid-cols-3">
              <div
                v-for="p in plans" :key="p.id"
                class="flex flex-col rounded-[16px] border bg-surface px-5 py-5"
                :class="member?.planId === p.id && member?.active ? 'border-ink-3' : 'border-line'"
              >
                <div class="text-[15px] font-medium text-ink">{{ p.name }}</div>
                <div class="mt-3 text-[22px] font-semibold tabular-nums text-ink">
                  ¥{{ cycle === 'yearly' ? p.yearlyPrice : p.monthlyPrice }}
                  <span class="text-[13px] font-normal text-ink-3">/ {{ cycle === 'yearly' ? '年' : '月' }}</span>
                </div>
                <div class="mt-1 text-[13px] text-ink-2">每月赠 {{ p.monthlyCredits }} 积分</div>
                <button
                  class="btn mt-4 flex h-10 w-full items-center justify-center !rounded-full"
                  :class="member?.planId === p.id && member?.active ? 'btn-ghost !border-line' : 'btn-primary'"
                  :disabled="busy === `plan:${p.id}`"
                  @click="buy('plan', p.id)"
                >
                  {{ member?.planId === p.id && member?.active ? '续费' : '开通' }}
                </button>
              </div>
            </div>
          </section>

          <!-- 积分包：按天计有效期，不跟自然月清零 -->
          <section>
            <h3 class="mb-3 text-[15px] font-medium text-ink">积分充值</h3>
            <div class="grid gap-4 sm:grid-cols-3">
              <div
                v-for="k in packs" :key="k.id"
                class="flex flex-col rounded-[16px] border border-line bg-surface px-5 py-5"
              >
                <div class="text-[22px] font-semibold tabular-nums text-ink">{{ k.credits }} 积分</div>
                <div class="mt-1 text-[13px] text-ink-3">¥{{ k.price }} · 自购买起 {{ view.config.packValidDays }} 天</div>
                <button
                  class="btn btn-ghost mt-4 flex h-10 w-full items-center justify-center !rounded-full !border-line"
                  :disabled="busy === `pack:${k.id}`"
                  @click="buy('pack', k.id)"
                >
                  购买
                </button>
              </div>
            </div>
          </section>

          <!-- 消耗单价：哪个 AI 动作扣几分，一眼读完 -->
          <section v-if="scenes.length">
            <h3 class="mb-3 text-[15px] font-medium text-ink">消耗单价</h3>
            <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <div
                v-for="s in scenes" :key="s.label"
                class="flex items-center justify-between rounded-[12px] border border-line bg-surface px-4 py-2.5 text-sm"
              >
                <span class="text-ink">{{ s.label }}</span>
                <span class="tabular-nums text-ink-3">{{ s.cost }} 积分</span>
              </div>
            </div>
          </section>

          <!-- 待支付订单：钱没确认之前，这排就是唯一的凭证 -->
          <section v-if="hasAccount && pendingOrders.length">
            <h3 class="mb-3 text-[15px] font-medium text-ink">待支付订单</h3>
            <div class="flex flex-col gap-2">
              <div
                v-for="o in pendingOrders" :key="o.id"
                class="flex items-center justify-between rounded-[12px] border border-line bg-surface px-4 py-3 text-sm"
              >
                <span class="text-ink">{{ o.label }}</span>
                <span class="text-ink-3 tabular-nums">¥{{ o.price }} · {{ fmtStamp(o.createdAt) }}</span>
                <span class="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs text-ink-2">待支付</span>
              </div>
            </div>
          </section>

          <section v-if="hasAccount">
            <h3 class="mb-3 text-[15px] font-medium text-ink">收支明细</h3>
            <div class="overflow-hidden rounded-[12px] border border-line bg-surface">
              <div
                v-for="(l, i) in view.ledger" :key="i"
                class="flex items-center gap-4 px-4 py-2.5 text-sm"
                :class="i !== view.ledger.length - 1 ? 'border-b border-line' : ''"
              >
                <span class="w-[92px] shrink-0 tabular-nums text-ink-3">{{ fmtStamp(l.at) }}</span>
                <span class="min-w-0 flex-1 truncate text-ink" :title="l.reason">{{ l.reason }}</span>
                <span
                  class="w-[64px] shrink-0 text-right tabular-nums"
                  :class="l.amount >= 0 ? 'text-ink' : 'text-ink-2'"
                >{{ l.amount >= 0 ? '+' : '' }}{{ l.amount }}</span>
                <span class="w-[72px] shrink-0 text-right tabular-nums text-ink-3">{{ l.balanceAfter }}</span>
              </div>
              <div v-if="!view.ledger.length" class="px-4 py-8 text-center text-sm text-ink-3">还没有账</div>
            </div>
          </section>
        </template>

        <div v-else class="px-4 py-12 text-center text-sm text-ink-3">
          {{ '积分账本还没拿到，关掉重开试一次' }}
        </div>
      </div>
    </div>
  </div>
</template>
