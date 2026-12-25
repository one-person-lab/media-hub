

export const TIERS = { FREE: 'free', PRO: 'pro', UNLIMITED: 'unlimited' }


export const FREE_LIMITS = { groups: 1, accounts: 2, products: 1 }


export const GATES = {
  ACCOUNT: 'account_limit',
  GROUP: 'group_limit',
  SCHEDULE: 'schedule',
  SYNC: 'sync',
  AUTO_COLLECT: 'auto_collect',
  PERSONA: 'persona',
  CLOUD_SYNC: 'cloud_sync',
  WATERMARK: 'watermark',
  COLLECT: 'collect_config',
  PLATFORM_AI: 'platform_ai',
}

export const GATE_LABEL = {
  [GATES.ACCOUNT]: '发布账号',
  [GATES.GROUP]: '账号分组',
  [GATES.SCHEDULE]: '定时发布',
  [GATES.SYNC]: '多平台一键同步',
  [GATES.AUTO_COLLECT]: '自动化增长引擎',
  [GATES.PERSONA]: '品牌管理',
  [GATES.CLOUD_SYNC]: '云端同步',
  [GATES.WATERMARK]: '去除尾标',
  [GATES.COLLECT]: '采集配置',
  [GATES.PLATFORM_AI]: '平台 AI',
}


export function capabilitiesOf(tier) {
  const pro = tier === TIERS.PRO || tier === TIERS.UNLIMITED
  return {
    tier,
    unlimited: tier === TIERS.UNLIMITED,
    watermark: false,
    limits: pro ? null : { ...FREE_LIMITS },
  }
}

const ok = { ok: true }
const deny = (gate, message) => ({ ok: false, gate, message })


export function gateVerdict(tier, gate, ctx = {}) {
  if (tier === TIERS.UNLIMITED || tier === TIERS.PRO) return ok
  switch (gate) {
    case GATES.ACCOUNT:
      return (ctx.accounts ?? 0) + 1 > FREE_LIMITS.accounts
        ? deny(gate, `免费版最多 ${FREE_LIMITS.accounts} 个发布账号，开通 Pro 不限账号数`)
        : ok
    case GATES.GROUP:
      return (ctx.groups ?? 0) + 1 > FREE_LIMITS.groups
        ? deny(gate, `免费版最多 ${FREE_LIMITS.groups} 个账号分组，开通 Pro 不限分组数`)
        : ok
    case GATES.PERSONA:
      return (ctx.products ?? 0) + 1 > FREE_LIMITS.products
        ? deny(gate, `免费版可添加 ${FREE_LIMITS.products} 个品牌，开通 Pro 可添加更多品牌`)
        : ok
    case GATES.SCHEDULE:
      return deny(gate, '定时发布与自动发布是 Pro 能力，免费版支持存草稿与单账号直接发布')
    case GATES.SYNC:
      return deny(gate, '多平台一键同步是 Pro 能力')
    case GATES.AUTO_COLLECT:
      return deny(gate, '自动化增长引擎（定时采集、对标追踪、数据复盘、创作委托）是 Pro 能力')
    case GATES.CLOUD_SYNC:
      return deny(gate, '云端同步备份是 Pro 能力')
    case GATES.WATERMARK:
      return ok
    case GATES.COLLECT:
      return deny(gate, '采集、对标与收藏的规则配置是 Pro 能力')
    case GATES.PLATFORM_AI:
      return deny(gate, '平台 AI 不随套餐提供；请在客户端配置自己的 Agent 或模型 Key')
    default:
      return ok
  }
}


export function gatePayload(verdict) {
  return {
    ok: false,
    reason: 'membership_required',
    gate: verdict.gate,
    error: `${verdict.message}。`,
  }
}
