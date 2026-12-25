


export const TARGET_TYPES = {
  app: {
    label: '应用',
    slots: [{ key: 'screen', label: '界面截图', ratio: '9/19' }],
    entryLabel: '获取方式',
    entryHint: '微信搜「醒醒老己」',
    statuses: ['已上架', '内测中', '未上架', '自用中'],
    conversionGoal: 'download',
    conversionGoalLabel: '下载 / 激活 / 留存',
    metrics: [
      { key: 'downloads', label: '下载量' },
      { key: 'activation', label: '激活率' },
      { key: 'retention', label: '留存率' },
      { key: 'storeRating', label: '应用商店评分' },
    ],
  },
  website: {
    label: '网站',
    slots: [{ key: 'page', label: '页面截图', ratio: '16/10' }],
    entryLabel: '网址',
    entryHint: 'https://example.com',
    statuses: ['已上线', '内测中', '已下线'],
    conversionGoal: 'visit',
    conversionGoalLabel: '访问 / 停留 / 留资',
    metrics: [
      { key: 'visits', label: '访问量' },
      { key: 'avgDuration', label: '平均停留' },
      { key: 'leads', label: '留资数' },
      { key: 'bounce', label: '跳出率' },
    ],
  },
  shop: {
    label: '店铺',
    slots: [
      { key: 'goods', label: '商品图', ratio: '1/1' },
      { key: 'detail', label: '详情长图', ratio: '3/4' },
    ],
    entryLabel: '下单方式',
    entryHint: '主页店铺 · 搜「老己手作果酱」',
    statuses: ['营业中', '预售中', '已关店'],
    conversionGoal: 'purchase',
    conversionGoalLabel: '下单 / GMV / 复购',
    metrics: [
      { key: 'orders', label: '下单量' },
      { key: 'gmv', label: 'GMV' },
      { key: 'aov', label: '客单价' },
      { key: 'repurchase', label: '复购率' },
    ],
  },
  store: {
    label: '门店',
    slots: [
      { key: 'front', label: '门头照', ratio: '4/3' },
      { key: 'work', label: '作品案例', ratio: '4/3' },
      { key: 'space', label: '店内环境', ratio: '4/3' },
    ],
    entryLabel: '到店方式',
    entryHint: '望京 SOHO T3 · 大众点评搜「甲·工作室」',
    statuses: ['营业中', '试营业', '已歇业'],
    conversionGoal: 'visit_store',
    conversionGoalLabel: '到店 / 核销 / 复购',
    metrics: [
      { key: 'visits', label: '到店数' },
      { key: 'redeem', label: '核销量' },
      { key: 'repurchase', label: '复购率' },
      { key: 'ticket', label: '人均' },
    ],
  },
  service: {
    label: '服务',
    slots: [
      { key: 'case', label: '交付案例', ratio: '4/3' },
      { key: 'process', label: '过程记录', ratio: '4/3' },
    ],
    entryLabel: '咨询方式',
    entryHint: '加微信「laoji-home」发户型图',
    statuses: ['接单中', '排期中', '暂停接单'],
    conversionGoal: 'lead',
    conversionGoalLabel: '咨询 / 线索 / 成交',
    metrics: [
      { key: 'inquiries', label: '咨询数' },
      { key: 'leads', label: '线索量' },
      { key: 'dealRate', label: '成交率' },
      { key: 'aov', label: '客单价' },
    ],
  },
  course: {
    label: '课程',
    slots: [
      { key: 'slide', label: '课件页', ratio: '16/10' },
      { key: 'homework', label: '学员作业', ratio: '16/10' },
    ],
    entryLabel: '报名方式',
    entryHint: '课程页二维码 · 搜「…」',
    statuses: ['招生中', '已开课', '已结课'],
    conversionGoal: 'enroll',
    conversionGoalLabel: '报名 / 完课 / 续费',
    metrics: [
      { key: 'enrolls', label: '报名数' },
      { key: 'completion', label: '完课率' },
      { key: 'renewal', label: '续费率' },
      { key: 'nps', label: 'NPS' },
    ],
  },
  other: {
    label: '其他',
    slots: [{ key: 'shot', label: '图片', ratio: '4/3' }],
    entryLabel: '获取方式',
    entryHint: '应用内设置 → 联系',
    statuses: [],
    conversionGoal: 'none',
    conversionGoalLabel: '还没定这类推什么',
    metrics: [],
  },
}




export function makeTarget(spec) {
  const t = TARGET_TYPES[spec.type]
  if (!t) {
    throw new Error(`未知的推广对象类型：${spec.type}（可选：${Object.keys(TARGET_TYPES).join('/')}）`)
  }
  return {
    type: spec.type,
    brandName: spec.brandName || '',
    productPerspective: spec.productPerspective || [],
    signature: spec.signature || '',
    brandTag: spec.brandTag || '',
    
    accountNames: spec.accountNames || [],
    
    landing: {
      primary: spec.landing?.primary || '',
      byPlatform: spec.landing?.byPlatform || {},
      utm: spec.landing?.utm !== false,
    },
    
    conversionGoal: t.conversionGoal,
    conversionGoalLabel: t.conversionGoalLabel,
    metrics: t.metrics,
  }
}


export function withUtm(baseUrl, platform, campaign, enabled = true) {
  if (!baseUrl || !enabled) return baseUrl || ''
  try {
    const u = new URL(baseUrl)
    u.searchParams.set('utm_source', platform || 'unknown')
    u.searchParams.set('utm_medium', 'social')
    if (campaign) u.searchParams.set('utm_campaign', campaign)
    return u.toString()
  } catch {
    
    return baseUrl
  }
}


export function targetUi() {
  return Object.entries(TARGET_TYPES).map(([key, t]) => ({
    key,
    label: t.label,
    slots: t.slots,
    entryLabel: t.entryLabel,
    entryHint: t.entryHint,
    statuses: t.statuses,
  }))
}
