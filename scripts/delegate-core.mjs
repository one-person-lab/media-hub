#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { hasHeatData, heatScore, toCount } from './viral-heat-core.mjs'
import { SHORT_COPY_SECTION, publishTextFor, readCardSidecar, listAccounts } from './collect-note-core.mjs'
import { readAccounts as readAccountEntries, DEFAULT_GROUP_ID as ACCOUNT_DEFAULT_GROUP } from './accounts-core.mjs'
import { readGroups } from './account-groups-core.mjs'
import { localDay } from './day-core.mjs'
import { checkCard, summarize } from './card-core.mjs'
import {
  listDelegations as dbListDelegations,
  saveDelegation as dbSaveDelegation,
  setDelegationStatus as dbSetDelegationStatus,
  deleteDelegationById as dbDeleteDelegation,
  computeNextRunAt,
} from './delegation/delegation-db.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
export const DELEGATIONS_REL = 'config/delegations.json'

/** 忙线提示只许一种说法：端点先挡与编排自己挡撞的是同一件事 */
export const busyEpisodeText = (name) => `「${name}」这一集还在进行`

const DEFAULTS = {
  icon: 'clapperboard',
  enabled: true,
  form: 'image',
  brief: '',
  at: ['08:40'],
  days: [1, 2, 3, 4, 5, 6, 7],
  limitMinutes: 40,
  timezone: 'Asia/Shanghai',
  deliveryMode: 'review',
}

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

export function readDelegations(root = ROOT) {
  try {
    return dbListDelegations(root)
  } catch {
    const j = readJson(join(root, DELEGATIONS_REL))
    return Array.isArray(j?.delegations) ? j.delegations : Array.isArray(j) ? j : []
  }
}

const hhmm = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || ''))
const uniq = (list) => [...new Set(list)]
const nowIso = () => new Date().toISOString()

function validTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export function planDelegation(input, { accounts = [], layouts = [], themes = [], products = [], groups = [], cardTemplates = [], videoTemplates = [] } = {}, root = ROOT) {
  const src = input && typeof input === 'object' ? input : {}
  const name = String(src.name ?? '').trim()
  if (!name) throw new Error('名字得填一个：列表上那一行就是它')
  if (name.length > 24) throw new Error('名字别超 24 字：那一行放不下')

  const rawCreation = src.creationConfig && typeof src.creationConfig === 'object' ? src.creationConfig : {}
  const creationMethod = ['original', 'reference', 'adapt'].includes(rawCreation.creationMethod) ? rawCreation.creationMethod : 'original'
  const allowedContentTypes = ['观点共鸣', '知识科普', '实用教程', '清单合集', '场景故事', '产品种草']
  const contentType = allowedContentTypes.includes(rawCreation.contentType) ? rawCreation.contentType : '知识科普'
  const productPlacement = ['none', 'natural', 'focused'].includes(rawCreation.productPlacement) ? rawCreation.productPlacement : 'none'
  const rawRes = rawCreation.resources && typeof rawCreation.resources === 'object' ? rawCreation.resources : {}
  const creationConfig = {
    creationMethod,
    contentType,
    productPlacement,
    productPromoDetails: String(rawCreation.productPromoDetails || '').trim(),
    referenceSource: rawCreation.referenceSource && typeof rawCreation.referenceSource === 'object' ? rawCreation.referenceSource : null,
    adaptSource: rawCreation.adaptSource && typeof rawCreation.adaptSource === 'object' ? rawCreation.adaptSource : null,
    contentTemplateKey: String(rawCreation.contentTemplateKey || contentType).trim() || contentType,
    resources: {
      spec: rawRes.spec !== undefined ? !!rawRes.spec : true,
      tone: rawRes.tone !== undefined ? !!rawRes.tone : true,
      accountPositioning: rawRes.accountPositioning !== undefined ? !!rawRes.accountPositioning : true,
      kb: rawRes.kb !== undefined ? !!rawRes.kb : true,
      assets: rawRes.assets !== undefined ? !!rawRes.assets : true,
    },
    perAccountAdapt: !!rawCreation.perAccountAdapt,
    singleTopic: String(rawCreation.singleTopic || '').trim(),
  }

  const brand = String(src.brand ?? '').trim()
  if (productPlacement !== 'none' && !brand) {
    throw new Error('开启产品植入时请选择关联品牌')
  }
  if (brand && products.length && !products.includes(brand)) throw new Error(`品牌「${brand}」还没登记：先去品牌页建档案`)

  const deliveryMode = src.deliveryMode ?? DEFAULTS.deliveryMode
  if (!['studio', 'platform_draft', 'draft', 'review', 'auto_publish'].includes(deliveryMode)) {
    throw new Error('交付方式仅支持保存到作品管理或推送到平台草稿箱')
  }
  const autoPublishAuthorized = !!src.autoPublishAuthorized
  if (deliveryMode === 'auto_publish' && !autoPublishAuthorized) {
    throw new Error('选择自动发布必须明确确认授权')
  }

  const form = src.form === 'video' ? 'video' : 'image'
  const ids = accounts.map((a) => a.id)
  const list = uniq((Array.isArray(src.accounts) ? src.accounts : []).map((x) => String(x ?? '').trim()).filter(Boolean))

  const groupIds = uniq((Array.isArray(src.accountGroups) ? src.accountGroups : []).map((x) => String(x ?? '').trim()).filter(Boolean))
  if (deliveryMode !== 'studio' && !list.length && !groupIds.length) {
    throw new Error('至少选择一个发布账号或分组')
  }
  if (ids.length) {
    const bad = list.filter((x) => !ids.includes(x))
    if (bad.length) throw new Error(`账号不存在：${bad.join('、')}`)
  }
  const creationGroupId = String(src.creationGroupId || groupIds[0] || (
    list.length && existsSync(join(root, 'config/accounts.json')) ? readAccountEntries(root).find((account) => account.id === list[0])?.group : ''
  ) || ACCOUNT_DEFAULT_GROUP)
  if (src.creationGroupId && !readGroups(root).some((group) => group.id === creationGroupId)) {
    throw new Error('创作分组已移除，请重新选择')
  }
  const groupKeys = groups.map((g) => (typeof g === 'string' ? g : g?.id)).filter(Boolean)
  if (groupKeys.length) {

    const badGroups = groupIds.filter((x) => !groupKeys.includes(x))
    if (badGroups.length) throw new Error(`分组不存在：${badGroups.join('、')}`)
  }

  const rawFreq = src.frequency && typeof src.frequency === 'object' ? src.frequency : {}
  const executionMode = src.executionMode === 'once' || rawFreq.type === 'once' ? 'once' : 'recurring'
  const rawAt = Array.isArray(rawFreq.at) ? rawFreq.at : (Array.isArray(src.at) ? src.at : [src.at])
  const atList = executionMode === 'once'
    ? []
    : uniq(rawAt.map((x) => String(x ?? '').trim()).filter(Boolean)).sort()
  if (executionMode === 'recurring' && !atList.length) throw new Error('至少设置一个运行时间')
  if (atList.length > 4) throw new Error('运行时间最多 4 个')
  if (atList.some((t) => !hhmm(t))) throw new Error('运行时间格式应为 08:40')

  const rawDays = Array.isArray(rawFreq.days) ? rawFreq.days : (Array.isArray(src.days) ? src.days : DEFAULTS.days)
  const days = executionMode === 'once'
    ? []
    : uniq(rawDays.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))
  if (executionMode === 'recurring' && !days.length) throw new Error('至少选择一天')

  const timezone = String(src.timezone || rawFreq.timezone || DEFAULTS.timezone).trim() || DEFAULTS.timezone
  if (!validTimeZone(timezone)) throw new Error(`不支持的时区：${timezone}`)

  const freqType = executionMode === 'once'
    ? 'once'
    : (['daily', 'weekly', 'interval'].includes(rawFreq.type)
        ? rawFreq.type
        : (days.length === 7 ? 'daily' : 'weekly'))
  const intervalDays = Number(rawFreq.intervalDays ?? 1)
  if (executionMode === 'recurring' && (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 30)) {
    throw new Error('间隔天数应为 1–30 天')
  }

  const rawCard = src.card && typeof src.card === 'object' ? src.card : {}
  const rawTpl = src.template && typeof src.template === 'object' ? src.template : {}
  const layout = String(rawTpl.layout ?? rawCard.layout ?? '').trim()
  if (layout && layouts.length && !layouts.includes(layout)) throw new Error(`版式「${layout}」不存在`)
  const theme = String(rawTpl.theme ?? rawCard.theme ?? '').trim()
  if (theme && themes.length && !themes.includes(theme)) throw new Error(`主题「${theme}」不存在`)
  const pages = Number(rawTpl.pages ?? rawCard.pages ?? 5)
  if (!Number.isInteger(pages) || pages < 1 || pages > 12) throw new Error('页数应为 1–12 的整数')

  const tplKey = String(rawTpl.key ?? '').trim()
  if (tplKey && cardTemplates.length && !cardTemplates.includes(tplKey)) {
    throw new Error(`图文模板「${tplKey}」不存在`)
  }
  const videoTemplateKey = String(rawTpl.videoTemplateKey ?? '').trim()
  if (videoTemplateKey && videoTemplates.length && !videoTemplates.includes(videoTemplateKey)) {
    throw new Error(`视频模板「${videoTemplateKey}」不存在`)
  }
  const tplMode = rawTpl.mode === 'manual' || tplKey || rawTpl.packKey || layout || theme || videoTemplateKey ? 'manual' : 'auto'
  const template = {
    mode: tplMode,
    key: tplKey,
    packKey: String(rawTpl.packKey ?? '').trim(),
    layout,
    theme,
    pages,
    includeClosing: rawTpl.includeClosing !== false,
    videoTemplateKey,
  }

  const rawQueue = src.queue && typeof src.queue === 'object' ? src.queue : {}
  const rawTopicPolicy = src.topicPolicy && typeof src.topicPolicy === 'object' ? src.topicPolicy : {}
  const minLeft = Number(rawTopicPolicy.minLeft ?? rawQueue.minLeft ?? 2)
  if (!Number.isInteger(minLeft) || minLeft < 0 || minLeft > 50) throw new Error('保留下限应为 0–50 的整数')
  const fillCount = Number(rawTopicPolicy.fillCount ?? rawQueue.fillCount ?? 3)
  if (!Number.isInteger(fillCount) || fillCount < 1 || fillCount > 10) throw new Error('补充数量应为 1–10 的整数')
  const keywords = uniq((Array.isArray(rawTopicPolicy.keywords) ? rawTopicPolicy.keywords : (Array.isArray(rawQueue.keywords) ? rawQueue.keywords : []))
    .map((k) => String(k ?? '').trim()).filter(Boolean))
  if (keywords.length > 10) throw new Error('关键词最多 10 个')
  const fillEnabled = rawTopicPolicy.fillEnabled !== undefined
    ? !!rawTopicPolicy.fillEnabled
    : !!rawQueue.fillEnabled
  const topicMode = ['single_topic', 'queue', 'auto'].includes(src.topicMode)
    ? src.topicMode
    : (executionMode === 'once' ? 'single_topic' : 'auto')

  const rawAdv = src.advanced && typeof src.advanced === 'object' ? src.advanced : {}
  const limitMinutes = Number(rawAdv.limitMinutes ?? src.limitMinutes ?? DEFAULTS.limitMinutes)
  if (!Number.isInteger(limitMinutes) || limitMinutes < 15 || limitMinutes > 120) throw new Error('单集上限应为 15–120 分钟')
  const maxRetries = Number(rawAdv.maxRetries ?? 2)
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 5) throw new Error('自动重试次数应为 0–5 次')
  const maxConsecutiveFailures = Number(rawAdv.maxConsecutiveFailures ?? 3)
  if (!Number.isInteger(maxConsecutiveFailures) || maxConsecutiveFailures < 1 || maxConsecutiveFailures > 10) {
    throw new Error('连续失败暂停阈值应为 1–10 次')
  }

  const goal = String(src.goal ?? src.brief ?? DEFAULTS.brief).trim()
  const rawExec = src.executor && typeof src.executor === 'object' ? src.executor : {}
  const executor = {
    agent: String(rawExec.agent || 'auto').trim() || 'auto',
    model: String(rawExec.model || '').trim(),
    effort: String(rawExec.effort || '').trim(),
  }

  const ALLOWED_SOURCES = ['user', 'brand_kb', 'high_perf', 'benchmark', 'hot', 'original']
  const sources = uniq((Array.isArray(rawTopicPolicy.sources) ? rawTopicPolicy.sources : ALLOWED_SOURCES)
    .filter((s) => ALLOWED_SOURCES.includes(s)))
  const requireExternal = !!rawTopicPolicy.requireExternal
  const allowOriginal = requireExternal ? false : rawTopicPolicy.allowOriginal !== false

  const prior = readDelegations(root).find((d) => d.id === src.id)
  const enabled = src.enabled === undefined
    ? (src.status ? src.status === 'enabled' : (prior ? prior.enabled : DEFAULTS.enabled))
    : !!src.enabled
  const status = ['enabled', 'paused', 'error'].includes(src.status)
    ? src.status
    : enabled ? 'enabled' : 'paused'

  const frequency = { type: freqType, at: atList, days, intervalDays, timezone }
  const trialPassed = src.trialPassed !== undefined
    ? !!src.trialPassed
    : prior
      ? !!prior.trialPassed
      : false

  return {
    id: String(src.id || `dlg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    name,
    icon: String(src.icon || DEFAULTS.icon),
    status,
    enabled: status === 'enabled',
    executionMode,
    brand,
    form,
    goal,
    brief: goal,
    timezone,
    frequency,
    accounts: list,
    accountGroups: groupIds,
    creationGroupId,
    at: atList,
    days,
    template,
    card: { layout, theme, pages },
    deliveryMode,
    autoPublishAuthorized,
    executor,
    topicMode,
    topicPolicy: {
      sources: sources.length ? sources : ALLOWED_SOURCES,
      allowOriginal,
      requireExternal,
      minLeft,
      keywords,
      fillCount,
      fillEnabled,
    },
    creationConfig,
    queue: { minLeft, keywords, fillCount },
    advanced: {
      limitMinutes,
      maxRetries,
      maxConsecutiveFailures,
      catchupPolicy: rawAdv.catchupPolicy === 'skip' ? 'skip' : 'merge',
    },
    limitMinutes,
    trialPassed,
    consecutiveFailures: prior?.consecutiveFailures || 0,
    lastErrorCode: prior?.lastErrorCode || '',
    lastError: prior?.lastError || '',
    lastSuggestion: prior?.lastSuggestion || '',
    nextRunAt: executionMode === 'recurring' && status === 'enabled' ? computeNextRunAt({ executionMode, status, frequency, timezone }) : null,
    createdAt: (prior && prior.createdAt) || src.createdAt || nowIso(),
    updatedAt: nowIso(),
  }
}

export function upsertDelegation(delegation, root = ROOT) {
  return dbSaveDelegation(delegation, root)
}

export function removeDelegation(id, root = ROOT) {
  return dbDeleteDelegation(id, root)
}

export function setEnabled(id, enabled, root = ROOT) {
  dbSetDelegationStatus(id, enabled ? 'enabled' : 'paused', enabled ? { trialPassed: true, consecutiveFailures: 0, lastErrorCode: '', lastError: '', lastSuggestion: '' } : {}, root)
  return readDelegations(root)
}

const GENERATED_REL = 'src/data/generated.json'


export function readGenerated(root = ROOT) {
  const j = readJson(join(root, GENERATED_REL))
  return {
    topics: Array.isArray(j?.topics) ? j.topics : [],
    viral: Array.isArray(j?.viral) ? j.viral : [],
  }
}

const asRel = (file) => (String(file || '').startsWith('content/') ? String(file) : `content/${file}`)


function mtimeOf(root, rel) {
  try {
    return statSync(join(root, rel)).mtimeMs
  } catch {
    return 0
  }
}


const topicStatus = (t) => String(t.status || '待创作')


export function readTopicQueue(root = ROOT) {
  const minLikes = readJson(join(root, 'config/viral.json'))?.minLikes ?? 10000
  return readGenerated(root).topics
    .filter((t) => t?.title && t?.file && topicStatus(t) === '待创作')
    .map((t) => ({
      title: String(t.title),
      rel: asRel(t.file),
      form: t.form === 'video' ? 'video' : t.form === 'image' ? 'image' : '',
      product: String(t.product || ''),
      judge: String(t.judge || ''),
      script: String(t.script || ''),
      reference: t.sourceFile && mtimeOf(root, asRel(t.sourceFile)) && /^https?:\/\//i.test(t.sourceUrl || '') ? {
        file: asRel(t.sourceFile),
        title: String(t.sourceTitle || t.title),
        url: t.sourceUrl,
        likes: t.likes,
        collects: t.collects,
        comments: t.comments,
        qualified: toCount(t.likes) >= minLikes,
      } : null,
      status: topicStatus(t),
      heat: heatScore(t),
      hasHeat: hasHeatData(t),
      mtime: mtimeOf(root, asRel(t.file)),
    }))
}


export function readViralQueue(root = ROOT, { sinceMs = 14 * 86400_000 } = {}) {
  const cutoff = Date.now() - sinceMs
  const stamp = (v) => {
    const t = Date.parse(String(v || ''))
    return Number.isFinite(t) ? t : 0
  }
  return readGenerated(root).viral
    .filter((v) => v?.title && v?.file && !String(v.converted || '').trim())
    .map((v) => ({
      title: String(v.title),
      rel: asRel(v.file),
      platform: String(v.platform || 'xiaohongshu'),
      heat: Number.isFinite(v.heat) ? v.heat : heatScore(v),
      hasHeat: hasHeatData(v),
      mtime: Math.max(stamp(v.capturedAt), stamp(v.publishedAt)),
      converted: String(v.converted || ''),
    }))
    .filter((v) => !v.mtime || v.mtime >= cutoff)
}


export function readAccounts(root = ROOT) {
  let list
  try {
    list = listAccounts(root)
  } catch {
    return []
  }
  return list.map((a) => ({ id: String(a.id), platform: String(a.platform) }))
}


export function delegationDict(root = ROOT) {
  const keys = (arr, key) => (Array.isArray(arr) ? arr.map((x) => x?.[key]).filter(Boolean) : [])
  const names = (arr) => (Array.isArray(arr) ? arr : []).map((p) => (typeof p === 'string' ? p : p?.name)).filter(Boolean)
  return {
    accounts: readAccounts(root),
    layouts: keys(readJson(join(root, 'config/card-layouts.json'))?.layouts, 'layout'),
    themes: keys(readJson(join(root, 'config/card-themes.json'))?.themes, 'key'),
    cardTemplates: keys(readJson(join(root, 'config/card-templates.json'))?.templates, 'key'),
    videoTemplates: keys(readJson(join(root, 'config/video-templates.json'))?.templates, 'key'),
    products: names(readJson(join(root, 'config/products.json'))?.products),
    groups: readGroups(root).map((g) => g.id),
  }
}


export function delegationTargets(delegation, root = ROOT) {
  const explicit = uniq((delegation?.accounts || []).map((x) => String(x ?? '').trim()).filter(Boolean))
  const gids = uniq((Array.isArray(delegation?.accountGroups) ? delegation.accountGroups : []).map((x) => String(x ?? '').trim()).filter(Boolean))
  if (!gids.length) return explicit
  let entries = []
  try {
    entries = readAccountEntries(root)
  } catch {
    entries = []
  }
  const members = entries.filter((a) => gids.includes(a.group || ACCOUNT_DEFAULT_GROUP)).map((a) => a.id)
  return uniq([...explicit, ...members])
}


export function normTitle(title) {
  return String(title || '')
    .replace(/#[^\s#]+/g, '')
    .replace(/[\s\u3000]/g, '')
    .replace(/[，。、！？；：,.!?;:]/g, '')
    .toLowerCase()
}

const isToCreate = (d) => topicStatus(d) === '待创作'


export function pickTopic({ queue = [], excludeTitles = [], delegation }) {
  const brand = String(delegation?.brand || '')
  const form = delegation?.form === 'video' ? 'video' : 'image'
  const keywords = (delegation?.queue?.keywords || []).map((k) => normTitle(k)).filter(Boolean)
  const skip = new Set(excludeTitles.map(normTitle))

  const byBrand = queue.filter((t) => isToCreate(t) && (!brand || t.product === brand))
  const pool = byBrand
    .filter((t) => !t.form || t.form === form)
    .map((t) => ({ ...t, from: 'pool' }))
  const hit = keywords.length
    ? pool.filter((t) => keywords.some((k) => normTitle(t.title).includes(k)))
    : pool
  const fresh = hit.filter((t) => !skip.has(normTitle(t.title)))

  fresh.sort((a, b) => (b.heat || 0) - (a.heat || 0) || (a.mtime || 0) - (b.mtime || 0))
  const topic = fresh[0] || null
  const left = fresh.length
  const low = left < (delegation?.queue?.minLeft ?? 0)

  const reason = topic
    ? low ? `保留 ${left} 条，低于下限 ${delegation.queue.minLeft}` : ''
    : !queue.some(isToCreate)
      ? '队列里没有「待创作」的选题'
      : !byBrand.length
        ? `品牌「${brand}」下没有待创作的选题`
        : hit.some((t) => skip.has(normTitle(t.title)))
          ? '符合条件的选题本周已运行'
          : keywords.length
            ? `没有命中关键词「${delegation.queue.keywords.join('、')}」的待创作选题`
            : '没有对得上产出形态的选题'
  return { topic, left, reason, list: fresh }
}


export function queuePeek({ queue = [], excludeTitles = [], delegation, perDay = 1, limit = 5 }) {
  const { left, list } = pickTopic({ queue, excludeTitles, delegation })
  const every = Math.max(1, Number(perDay) || 1)
  return { left, days: Math.floor(left / every), top: list.slice(0, limit).map((t) => ({ title: t.title, rel: t.rel })) }
}


export const DELEGATE_TASK_PREFIX = 'delegate:'


export function delegateIdOf(task) {
  const t = String(task || '')
  return t.startsWith(DELEGATE_TASK_PREFIX) ? t.slice(DELEGATE_TASK_PREFIX.length) : null
}


export function delegateJobs(delegations = [], { now = Date.now() } = {}) {
  const dow = new Date(now).getDay() || 7
  return delegations
    .filter((d) => d?.id && d.enabled !== false && (Array.isArray(d.days) ? d.days.includes(dow) : true))
    .flatMap((d) => uniq((Array.isArray(d.at) ? d.at : [d.at]).map((v) => String(v).trim()).filter(Boolean)).sort()
      .map((at) => ({
        name: `${DELEGATE_TASK_PREFIX}${d.id}@${at}`,
        task: `${DELEGATE_TASK_PREFIX}${d.id}`,
        at,
        jitterMin: 10,
        graceMin: 120,
      })))
}


function sections(md) {
  const buckets = {}
  let current = '__head'
  for (const line of String(md || '').split('\n')) {
    const heading = line.match(/^##\s+(.+)$/)
    if (heading) {
      current = heading[1].trim()
      buckets[current] = buckets[current] || []
    } else {
      (buckets[current] = buckets[current] || []).push(line)
    }
  }
  return Object.fromEntries(Object.entries(buckets).map(([name, lines]) => [name, lines.join('\n').trim()]))
}


export function stageCheck({ root = ROOT, drafts = [], form = 'image', expectPages = 0 }) {
  const copyErrors = []
  let pageCount = 0
  let slug = ''
  let mainRel = ''

  for (const d of drafts) {
    const abs = join(root, d.rel)
    if (!existsSync(abs)) {
      copyErrors.push(`${d.platform}：版本文件不存在（${d.rel}）`)
      continue
    }
    const md = readFileSync(abs, 'utf8')
    const h1 = md.match(/^#\s+(.+)$/m)
    if (!h1 || !h1[1].trim()) copyErrors.push(`${d.platform}：版本没有标题（第一行需为 # …）`)
    const sec = sections(md)
    if (d.platform === '小红书') {
      const body = sec['正文'] || sec['备忘录正文'] || ''
      if (!body) copyErrors.push('小红书：版本没有正文')
    } else if (SHORT_COPY_SECTION[d.platform]) {
      const text = publishTextFor(d.platform, sec['正文'] || '', sec[SHORT_COPY_SECTION[d.platform]] || '')
      if (!text) copyErrors.push(`${d.platform}：发布文案为空`)
    }
    if (!mainRel) {
      mainRel = d.rel
      slug = d.slug || slug
    }
  }

  const copy = copyErrors.length ? { ok: false, error: copyErrors.join('；') } : { ok: true }

  let card = { ok: true, detail: { pageCount: 0 } }
  if (form === 'image' && mainRel) {
    const side = readCardSidecar(mainRel, root)
    if (!side || !side.jsonRel || !side.data) {
      card = { ok: false, error: '稿末尾未挂载「配图数据：<slug>.json」声明行，或该 json 无法读取' }
    } else {
      pageCount = Number(side.pageCount || 0)
      slug = side.slug || slug
      const { violations } = checkCard(side.data)
      card = violations?.length
        ? { ok: false, error: summarize(violations) }
        : expectPages && pageCount !== expectPages
          
          ? { ok: false, error: `配图只写了 ${pageCount} 页，设定要 ${expectPages} 页` }
          : { ok: true, detail: { pageCount, jsonRel: side.jsonRel } }
    }
  }

  let render = { ok: true }
  if (form === 'image') {
    const dir = join(root, 'public/cards', slug || '')
    const pngs = slug && existsSync(dir) ? readdirSync(dir).filter((f) => /^\d+\.png$/i.test(f)) : []
    
    const want = Math.max(1, expectPages || pageCount || 1)
    render = pngs.length >= want
      ? { ok: true, detail: { pngCount: pngs.length } }
      : { ok: false, error: `配图只渲出 ${pngs.length} 张，要 ${want} 张` }
  } else {
    const mp4 = join(root, 'public/videos', `${slug || ''}.mp4`)
    render = slug && existsSync(mp4)
      ? { ok: true }
      : { ok: false, error: `成片未生成：public/videos/${slug || '?'}.mp4` }
  }

  return { copy, card, render }
}

export const RUNS_REL = 'metrics/delegate-runs.json'
const RUNS_KEEP = 200
const RUNS_DAYS = 90

export const RUNS_STALE_MIN = 420


export const PRESS_PLATFORMS = ['小红书']


export function episodeOutcome({ aborted = false, dryRun = false, error = '', pushSteps = [], press = [] } = {}) {
  if (aborted) return { outcome: 'stopped', error: error || '人按了停止', waiting: [] }
  if (error) return { outcome: 'failed', error, waiting: [] }
  if (dryRun || !pushSteps.length) return { outcome: 'drafted', error: '', waiting: [] }
  const failed = pushSteps.filter((s) => !s.ok)
  const note = failed.map((s) => `${s.platform}：${s.error || '失败'}`).join(' / ')
  const waiting = pushSteps.filter((s) => s.ok && press.includes(s.platform)).map((s) => s.platform)
  if (failed.length === pushSteps.length) return { outcome: 'failed', error: note, waiting: [] }
  if (waiting.length) return { outcome: 'waiting-publish', error: note, waiting }
  return { outcome: 'pushed', error: note, waiting: [] }
}


export function readRuns(root = ROOT) {
  const j = readJson(join(root, RUNS_REL))
  return Array.isArray(j?.runs) ? j.runs : Array.isArray(j) ? j : []
}


export const RECENT_RUNS_LIMIT = 40
export const recentRuns = (root = ROOT) => readRuns(root).slice(-RECENT_RUNS_LIMIT)


export function trimRuns(list, { now = Date.now(), keep = RUNS_KEEP, days = RUNS_DAYS } = {}) {
  return list.filter((r) => Number(r?.startedAt) >= now - days * 86400_000).slice(-keep)
}

export function writeRuns(list, root = ROOT, { now = Date.now() } = {}) {
  const abs = join(root, RUNS_REL)
  
  mkdirSync(dirname(abs), { recursive: true })
  const keep = trimRuns(list, { now })
  writeFileSync(`${abs}.${process.pid}.tmp`, `${JSON.stringify({ runs: keep }, null, 2)}\n`)
  renameSync(`${abs}.${process.pid}.tmp`, abs)
  return keep
}

export function nextEpisodeNo(runs, id) {
  return runs.filter((r) => r.id === id).reduce((m, r) => Math.max(m, Number(r.no) || 0), 0) + 1
}


export function openEpisode({ id, name, episodeNo, topicRel, startedAt }) {
  return { id, name, no: episodeNo, startedAt, topicRel, outcome: 'running', error: '', stages: {}, stageSec: {}, minutes: 0, drafts: [], cardRel: '', pngCount: 0, pushSteps: [], waiting: [], dryRun: false }
}


export function saveEpisode(episode, root = ROOT) {
  const list = readRuns(root)
  const i = list.findIndex((r) => r.id === episode.id && r.no === episode.no)
  if (i >= 0) list[i] = episode
  else list.push(episode)
  return writeRuns(list, root)
}


export function reconcileRuns({ root = ROOT, live = [], now = Date.now(), staleMin = RUNS_STALE_MIN } = {}) {
  const isLive = (r) => live.some((c) => c.id === r.id && c.episodeNo === r.no)
  const taken = []
  const next = readRuns(root).map((r) => {
    if (r.outcome !== 'running' || isLive(r) || now - Number(r.startedAt) < staleMin * 60_000) return r
    const fixed = {
      ...r,
      outcome: 'failed',
      finishedAt: now,
      minutes: Math.max(1, Math.round((now - Number(r.startedAt)) / 60_000)),
      error: '进程中断：本集未完成（服务重启时回收）',
    }
    taken.push(fixed)
    return fixed
  })
  if (taken.length) writeRuns(next, root, { now })
  return taken
}

export function closeEpisode(episode, { finishedAt, outcome, error, stages, stageSec, minutes, drafts, cardRel, pngCount, pushSteps, waiting, dryRun }) {
  return {
    ...episode,
    finishedAt,
    outcome,
    error: error || '',
    stages: stages || episode.stages,
    stageSec: stageSec || episode.stageSec,
    
    minutes: Math.max(1, Math.round(minutes)),
    drafts: drafts || [],
    cardRel: cardRel || '',
    pngCount: pngCount || 0,
    pushSteps: pushSteps || [],
    waiting: waiting || [],
    dryRun: !!dryRun,
  }
}


export function episodesToday(runs, id, { now = Date.now() } = {}) {
  const day = localDay(now)
  return runs.filter((r) => r.id === id && !r.dryRun && localDay(Number(r.startedAt) || 0) === day).length
}


export function weekTopicTitles(runs, { id = '', now = Date.now() } = {}) {
  return runs
    .filter((r) => (!id || r.id === id) && now - Number(r.startedAt) < 7 * 86400_000 && r.topicRel)
    .map((r) => String(r.topicRel).split('/').pop().replace(/\.md$/, ''))
    .filter(Boolean)
}


export function delegateQueues(root = ROOT, { now = Date.now() } = {}) {
  const runs = readRuns(root)
  const queue = readTopicQueue(root)
  const out = {}
  for (const d of readDelegations(root)) {
    out[d.id] = queuePeek({
      queue,
      excludeTitles: weekTopicTitles(runs, { now }),
      delegation: d,
      perDay: (d.at || []).length,
    })
  }
  return out
}


export function newFillItems({ before = [], after = [], count = 3 } = {}) {
  const seen = new Set(before.map((v) => String(v?.rel || '')))
  return after
    .filter((v) => v?.rel && !seen.has(String(v.rel)))
    .filter((v) => v.hasHeat && !String(v.converted || '').trim())
    .sort((a, b) => (b.heat || 0) - (a.heat || 0) || (b.mtime || 0) - (a.mtime || 0))
    .slice(0, Math.max(1, Number(count) || 1))
}
