#!/usr/bin/env node
/**
 * 创作委托选题引擎：
 * - 统一支持三种选题模式：单篇指定(single_topic) / 选题队列(queue) / 自动选题(auto)。
 * - 多来源支持：用户指定队列 / 品牌知识库 / 历史高表现内容 / 对标账号 / 热门内容 / AI 原创选题。
 * - 队列不再是强制前置依赖，默认关闭自动补充(fillEnabled: false)，只在显式开启或手动点击补充时补题。
 * - 全量历史与 7 天跨委托自动选题去重 + 品牌相关性校验。
 * - 试运行严格隔离：不消耗队列选题，不标记 topic_history 已使用。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readProducts } from '../products-core.mjs'
import { topicTitleName } from '../collect-note-core.mjs'
import { normTitle, readTopicQueue } from '../delegate-core.mjs'
import {
  isTopicBlocked,
  listQueueOverrides,
  listTopicHistory,
  listTopicHistoryRecent,
  listWorks,
  recordTopicHistory,
  upsertQueueItem,
} from './delegation-db.mjs'

function readJsonSafe(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function parseJsonObject(text) {
  const raw = String(text || '').replace(/^```(?:json)?\s*|\s*```$/gm, '').trim()
  const s = raw.indexOf('{')
  const e = raw.lastIndexOf('}')
  if (s < 0 || e < 0) return null
  try {
    return JSON.parse(raw.slice(s, e + 1))
  } catch {
    return null
  }
}

const CONTENT_TEMPLATES = {
  观点共鸣: '从读者认得出的情境切入，给出判断、理由和可验证的例子，收尾提出一个可尝试的动作。',
  知识科普: '先提出具体问题，再解释概念和因果。用可核实的例子帮助理解，标明来源和适用范围。',
  实用教程: '先说明能得到的结果，再按顺序列出前提、操作、检查方法和常见问题。',
  清单合集: '明确筛选标准和适用场景。每一项使用相同结构，给出能区分各项的具体信息。',
  场景故事: '交代真实情境、冲突、尝试和结果。素材不足时用第三人称举例，明确标注假设场景。',
  产品种草: '先交代使用场景，再展示真实功能与适用人群。引用品牌资料中的事实，并说明获取方式。',
}

export function loadContentTemplateDoc(_root, contentType = '知识科普') {
  const type = Object.hasOwn(CONTENT_TEMPLATES, contentType) ? contentType : '知识科普'
  return { contentType: type, templateGuide: CONTENT_TEMPLATES[type] }
}

/** 读取品牌定位、事实、产品截图与创作复盘经验 */
export function loadBrandContext(root, brandName, { productPlacement = 'natural', resources = {} } = {}) {
  const { products } = readProducts(root)
  const allProducts = products.map((p) => p.name).filter(Boolean)
  const wantsBrand = Boolean(brandName) && productPlacement !== 'none'
  const product = wantsBrand ? (products.find((p) => p.name === brandName) || null) : null

  let lessons = ''
  if (resources.kb !== false) {
    const lessonsPath = join(root, 'metrics/lessons.md')
    if (existsSync(lessonsPath)) {
      try { lessons = readFileSync(lessonsPath, 'utf8').slice(-1500) } catch {}
    }
  }

  return {
    product,
    allProducts,
    brandName: wantsBrand ? brandName : '',
    rawBrandName: brandName || '',
    productPlacement,
    oneLiner: product?.oneLiner || '',
    entry: product?.entry || '',
    weapp: product?.weapp || '',
    facts: Array.isArray(product?.facts) ? product.facts : [],
    screens: resources.assets === false ? [] : (Array.isArray(product?.screens) ? product.screens : []),

    lessons,
  }
}

/** 收集历史已使用或 7 天内跨委托使用过的选题标题归一化集合 */
export function collectBlockedTitles(root, delegationId) {
  const set = new Set()
  const gen = readJsonSafe(join(root, 'src/data/generated.json')) || {}
  for (const a of Array.isArray(gen.articles) ? gen.articles : []) {
    if (a?.title) set.add(normTitle(a.title))
  }
  for (const t of Array.isArray(gen.topics) ? gen.topics : []) {
    if (t?.title && t.status && t.status !== '待创作') {
      set.add(normTitle(t.title))
    }
  }
  for (const w of listWorks({ limit: 500 }, root)) {
    if (w.title && !w.isTrial) set.add(normTitle(w.title))
  }
  for (const h of listTopicHistory(delegationId, root, { limit: 300 })) {
    if (h.titleNorm && h.status !== 'trial_preview') set.add(h.titleNorm)
  }
  for (const r of listTopicHistoryRecent({ days: 7, limit: 300 }, root)) {
    if (r.titleNorm) set.add(r.titleNorm)
  }
  return set
}

/** 关键词与品牌语义相关性预检（快筛不调模型） */
function heuristicBrandMatch({ title, script = '', keywords = [], brandCtx }) {
  const text = `${title} ${script.slice(0, 800)}`.toLowerCase()
  if (keywords.length && keywords.some((k) => text.includes(String(k).toLowerCase()))) {
    return { matched: true, reason: '命中委托关键词' }
  }
  const brand = String(brandCtx?.rawBrandName || brandCtx?.brandName || '').toLowerCase()
  if (brand && text.includes(brand)) return { matched: true, reason: '包含品牌名称' }
  if (!brandCtx?.brandName) return { matched: false, reason: '交由创作目标相关性校验' }
  const seedText = `${brandCtx?.oneLiner || ''} ${(brandCtx?.facts || []).join(' ')}`
  const tokens = [...new Set(seedText.match(/[a-z]{3,}|[\u4e00-\u9fff]{2,4}/gi) || [])]
    .filter((w) => !['一个', '可以', '什么', '没有', '不是', '这个', '自己', '已经', '支持', '免费', '提供', '平台', '内容'].includes(w))
    .slice(0, 20)
  const hits = tokens.filter((t) => text.includes(t.toLowerCase()))
  if (hits.length >= 2) return { matched: true, reason: `匹配品牌特征词（${hits.slice(0, 3).join('、')}）` }
  return { matched: false, reason: '与品牌定位及关键词匹配度不足' }
}

/** 写入待创作或试运行作品卡 md，进入统一作品树 */
function persistNewTopicMd(root, { title, sourceLabel, sourceRel = '', brand = '', form, judge, basis, delegationId, statusLabel = '待创作' }) {
  const safeName = topicTitleName(title) || `topic-${Date.now().toString(36)}`
  let fileName = safeName
  let abs = join(root, 'content/Projects/作品', `${fileName}.md`)
  if (existsSync(abs)) {
    fileName = `${safeName}-${Date.now().toString(36).slice(-4)}`
    abs = join(root, 'content/Projects/作品', `${fileName}.md`)
  }
  mkdirSync(join(root, 'content/Projects/作品'), { recursive: true })
  const formCn = form === 'video' ? '视频' : '图文'
  const lines = [
    `# ${safeName}`,
    '',
    `- 状态：${statusLabel}`,
    `- 来源：${sourceLabel}`,
    ...(sourceRel ? [`- 来源文件：${sourceRel}`] : []),
    `- 来源委托：${delegationId}`,
    `- 内容形式：${formCn}`,
    `- 选题自检：${judge || ''}`,
    `- 参考经验：${basis || ''}`,
    `- 品牌：${brand || '独立内容'}`,
    '- 发布账号：',
    '',
  ]
  writeFileSync(abs, lines.join('\n'))
  return {
    title: safeName,
    rel: `content/Projects/作品/${fileName}.md`,
  }
}

/** 统一视图：返回某委托当前的待创作选题队列（融合排序、屏蔽规则、自定义条目） */
export function getDelegationTopicQueueView(delegation, root) {
  if (!delegation) return []
  const blocked = collectBlockedTitles(root, delegation.id)
  const overrides = listQueueOverrides(delegation.id, root)
  const excludedSet = new Set(overrides.filter((o) => o.excluded).map((o) => normTitle(o.title)))
  const excludedRelSet = new Set(overrides.filter((o) => o.excluded && o.topicRel).map((o) => o.topicRel))
  const orderMap = new Map()
  overrides.filter((o) => !o.excluded).forEach((o, idx) => {
    orderMap.set(normTitle(o.title), { id: o.id, sortOrder: Number(o.sortOrder ?? idx), title: o.title, topicRel: o.topicRel, source: o.source, notes: o.notes })
  })

  const kwList = (delegation.topicPolicy?.keywords || delegation.queue?.keywords || []).map((k) => k.trim()).filter(Boolean)
  const placement = delegation.creationConfig?.productPlacement || (delegation.brand ? 'natural' : 'none')
  const matchBrandName = placement !== 'none' ? delegation.brand : ''

  const fileItems = readTopicQueue(root)
    .filter((t) => (!matchBrandName || !t.product || t.product === matchBrandName) && (!t.form || t.form === delegation.form))
    .filter((t) => !kwList.length || kwList.some((k) => normTitle(t.title).includes(normTitle(k))))
    .filter((t) => {
      const tn = normTitle(t.title)
      return tn && !blocked.has(tn) && !excludedSet.has(tn) && !excludedRelSet.has(t.rel) && !isTopicBlocked(delegation.id, tn, root)
    })
    .map((t) => {
      const ov = orderMap.get(normTitle(t.title))
      return {
        ...t,
        queueId: ov?.id || '',
        sortOrder: ov ? ov.sortOrder : 10000,
        source: 'user',
      }
    })

  const seenTitles = new Set(fileItems.map((i) => normTitle(i.title)))
  const customItems = overrides
    .filter((o) => !o.excluded && !seenTitles.has(normTitle(o.title)) && !blocked.has(normTitle(o.title)) && !isTopicBlocked(delegation.id, normTitle(o.title), root))
    .map((o) => ({
      queueId: o.id,
      title: o.title,
      rel: o.topicRel || '',
      form: delegation.form,
      product: matchBrandName,
      judge: o.notes || '',
      script: '',
      reference: null,
      status: '待创作',
      heat: 0,
      hasHeat: false,
      mtime: o.createdAt,
      sortOrder: o.sortOrder,
      source: o.source || 'user',
    }))

  return [...fileItems, ...customItems].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
    return (b.heat || 0) - (a.heat || 0) || (a.mtime || 0) - (b.mtime || 0)
  })
}

/** 为指定委托手动生成或补充排队选题 */
export async function manualFillQueue({ delegation, count = 3, root, executor }) {
  const brandCtx = loadBrandContext(root, delegation.brand, {
    productPlacement: delegation.creationConfig?.productPlacement || (delegation.brand ? 'natural' : 'none'),
    resources: delegation.creationConfig?.resources,
  })
  const blocked = collectBlockedTitles(root, delegation.id)
  const existing = getDelegationTopicQueueView(delegation, root)
  for (const it of existing) blocked.add(normTitle(it.title))

  const wantCount = Math.max(1, Math.min(8, Number(count) || 3))
  const titles = []

  if (executor?.generateText) {
    const gen = await executor.generateText({
      system: `你是选题策划编辑。请生成 ${wantCount} 个具体、不重复、可直接开写的社交媒体选题，只返回 JSON 数组：[{"title":"20字内标题","judge":"一句话说明价值点"}]`,
      user: JSON.stringify({
        brand: brandCtx.brandName || '无品牌约束',
        oneLiner: brandCtx.oneLiner,
        facts: brandCtx.facts,
        form: delegation.form === 'video' ? '短视频' : '图文',
        contentType: delegation.creationConfig?.contentType || '知识科普',
        goal: delegation.goal || delegation.brief,
        avoidTitles: [...blocked].slice(0, 25),
      }),
      executor: delegation.executor,
      timeoutMs: 60_000,
    })
    if (gen?.ok && gen.text) {
      try {
        const m = gen.text.match(/\[[\s\S]*\]/)
        const arr = m ? JSON.parse(m[0]) : []
        for (const item of arr) {
          const title = String(item?.title || '').trim().slice(0, 32)
          if (title && !blocked.has(normTitle(title))) {
            titles.push({ title, judge: String(item?.judge || '').trim() })
            blocked.add(normTitle(title))
          }
        }
      } catch {}
    }
  }

  if (!titles.length) {
    const seed = delegation.goal || brandCtx.brandName || delegation.name
    for (let i = 1; i <= wantCount; i++) {
      const candidate = `${seed.slice(0, 14)} · 实用思路 #${i}`
      if (!blocked.has(normTitle(candidate))) {
        titles.push({ title: candidate, judge: '基于当前创作目标补充的待写选题' })
        blocked.add(normTitle(candidate))
      }
    }
  }

  const baseOrder = existing.length
  const added = []
  for (let i = 0; i < titles.length; i++) {
    const { title, judge } = titles[i]
    const persisted = persistNewTopicMd(root, {
      title,
      sourceLabel: '选题队列补充',
      brand: brandCtx.brandName,
      form: delegation.form,
      judge,
      basis: brandCtx.oneLiner || delegation.goal || '',
      delegationId: delegation.id,
      statusLabel: '待创作',
    })
    const qid = upsertQueueItem({
      delegationId: delegation.id,
      title: persisted.title,
      topicRel: persisted.rel,
      sortOrder: baseOrder + i,
      source: 'user',
      notes: judge,
    }, root)
    added.push({ id: qid, title: persisted.title, rel: persisted.rel, judge })
  }
  return { ok: true, added }
}

/** 为委托寻找高表现历史参考（若有） */
function pickHighPerfReference(root, brand) {
  const gen = readJsonSafe(join(root, 'src/data/generated.json')) || {}
  const articles = Array.isArray(gen.articles) ? gen.articles : []
  const candidates = articles
    .filter((a) => a?.status === 'published' && (!brand || a.product === brand))
    .map((a) => ({
      title: a.title,
      potentialScore: Number(a.potentialScore) || 0,
      likes: Number(a.metrics?.likes) || 0,
      views: Number(a.metrics?.views) || 0,
      copy: String(a.copy || '').slice(0, 300),
    }))
    .sort((a, b) => (b.likes + b.potentialScore * 10) - (a.likes + a.potentialScore * 10))
  return candidates.slice(0, 3)
}

/** 读取已采集对标账号或近期热门笔记中未立项的相关素材 */
function pickExternalViralCandidate(root, delegation, brandCtx, blockedSet) {
  const kwList = (delegation.topicPolicy?.keywords || delegation.queue?.keywords || []).map((k) => k.trim()).filter(Boolean)
  const rawGen = readJsonSafe(join(root, 'src/data/generated.json')) || {}
  const viralItems = Array.isArray(rawGen.viral) ? rawGen.viral : []
  const readings = Array.isArray(rawGen.readings) ? rawGen.readings : []
  const combined = [
    ...viralItems.map((v) => ({ ...v, sourceKind: 'hot' })),
    ...readings.map((r) => ({ ...r, sourceKind: 'benchmark' })),
  ]

  const form = delegation.form === 'video' ? 'video' : 'image'
  for (const item of combined) {
    if (!item?.title || !item?.file) continue
    if (String(item.converted || item.convertedTopic || '').trim()) continue
    if (item.format && item.format !== form) continue
    const tn = normTitle(item.title)
    if (!tn || blockedSet.has(tn) || isTopicBlocked(delegation.id, tn, root)) continue
    const script = String(item.script || '').trim()
    if (!script) continue
    const relCheck = heuristicBrandMatch({ title: item.title, script, keywords: kwList, brandCtx })
    if (!relCheck.matched) continue
    return {
      title: String(item.title),
      sourceRel: item.file.startsWith('content/') ? item.file : `content/${item.file}`,
      sourceUrl: item.url || '',
      script,
      sourceKind: item.sourceKind,
      reason: relCheck.reason,
    }
  }
  return null
}

/** 评估队列现有选题或外部选题是否与品牌及创作要求匹配 */
async function verifyExternalRelevance({ title, script, delegation, brandCtx, executor, signal }) {
  const kwList = delegation.topicPolicy?.keywords || delegation.queue?.keywords || []
  const fast = heuristicBrandMatch({ title, script, keywords: kwList, brandCtx })
  if (fast.matched) return { ok: true, answer: `${title}：${fast.reason}` }

  const res = await executor.generateText({
    system: [
      '你是内容选题审核编辑。判断给定的外部素材能否在不编造事实的前提下，自然结合指定品牌和创作要求写出干货内容。',
      '若完全无关或缺少核心事实，返回 {"ok":false,"reason":"说明为什么不匹配"}。',
      '若能自然衔接，返回 {"ok":true,"answer":"一句话说明这篇给读者交付什么具体判断或做法"}。',
      '只输出 JSON。',
    ].join('\n'),
    user: JSON.stringify({
      brand: brandCtx.brandName,
      brandOneLiner: brandCtx.oneLiner,
      brandFacts: brandCtx.facts,
      goal: delegation.goal || delegation.brief,
      candidateTitle: title,
      candidateScript: String(script || '').slice(0, 1500),
    }),
    executor: delegation.executor,
    timeoutMs: 45_000,
    signal,
  })
  if (!res.ok) return { ok: false, error: res.error, executorFailure: true }
  const parsed = parseJsonObject(res.text)
  if (!parsed) return { ok: false, error: '相关性评估返回格式异常' }
  if (!parsed.ok) return { ok: false, error: parsed.reason || '与品牌及创作要求不匹配' }
  return { ok: true, answer: String(parsed.answer || '').trim() }
}

/** 主选题入口：按 topicMode 与多来源优先级解析一个经过去重与品牌校验的可创作选题 */
export async function resolveTopic({ delegation, root, executor, dryRun = false, signal = null, logger = console }) {
  const placement = delegation.creationConfig?.productPlacement || (delegation.brand ? 'natural' : 'none')
  const brandCtx = loadBrandContext(root, delegation.brand, {
    productPlacement: placement,
    resources: delegation.creationConfig?.resources,
  })
  const blockedSet = collectBlockedTitles(root, delegation.id)
  const policy = delegation.topicPolicy || {}
  const topicMode = delegation.topicMode || (delegation.executionMode === 'once' ? 'single_topic' : 'auto')
  const sources = Array.isArray(policy.sources) && policy.sources.length
    ? policy.sources
    : ['user', 'brand_kb', 'high_perf', 'benchmark', 'hot', 'original']
  const allowOriginal = policy.requireExternal ? false : policy.allowOriginal !== false
  const kwList = policy.keywords || delegation.queue?.keywords || []

  // 模式 A：单篇直接创作（single_topic）或参考/改编单篇指定，不依赖队列
  if (topicMode === 'single_topic') {
    const rawTarget = String(delegation.creationConfig?.singleTopic || delegation.goal || delegation.brief || delegation.name || '').trim()
    let candidateTitle = rawTarget.replace(/[，。！？、\n]+/g, ' ').trim().slice(0, 22)
    let angle = rawTarget
    let keyFacts = brandCtx.facts.slice(0, 3)

    if (rawTarget.length > 20 || delegation.creationConfig?.creationMethod === 'original') {
      const genRes = await executor.generateText({
        system: '你是内容主编。请把用户的单篇创作需求提炼成一个清晰有力的社交媒体标题（20字以内）与一句话选题视角。只返回 JSON：{"title":"20字内标题","angle":"一句话核心看点","keyFacts":["可用事实要点"]}',
        user: JSON.stringify({
          prompt: rawTarget,
          contentType: delegation.creationConfig?.contentType || '知识科普',
          productPlacement: placement,
          brand: brandCtx.brandName || '不植入品牌',
          brandOneLiner: brandCtx.oneLiner,
          brandFacts: brandCtx.facts,
        }),
        executor: delegation.executor,
        timeoutMs: 60_000,
        signal,
      })
      if (!genRes.ok) return { ok: false, error: genRes.error || '单篇选题提炼失败' }
      const parsed = parseJsonObject(genRes.text)
      if (parsed?.title) {
        candidateTitle = String(parsed.title).trim().slice(0, 26)
        angle = String(parsed.angle || rawTarget).trim()
        if (Array.isArray(parsed.keyFacts) && parsed.keyFacts.length) {
          keyFacts = parsed.keyFacts.map((x) => String(x).trim()).filter(Boolean)
        }
      }
    }

    const persisted = persistNewTopicMd(root, {
      title: candidateTitle || delegation.name,
      sourceLabel: dryRun ? '首次试运行' : '单次创作',
      brand: brandCtx.brandName,
      form: delegation.form,
      judge: angle,
      basis: keyFacts.join('；') || brandCtx.oneLiner || rawTarget.slice(0, 80),
      delegationId: delegation.id,
      statusLabel: dryRun ? '试运行' : '待创作',
    })

    return {
      ok: true,
      topic: {
        title: persisted.title,
        rel: persisted.rel,
        source: 'user',
        form: delegation.form,
        answer: angle,
        evidence: keyFacts.join('；') || brandCtx.oneLiner || '',
        script: delegation.creationConfig?.referenceSource?.script || delegation.creationConfig?.adaptSource?.text || '',
        reference: delegation.creationConfig?.referenceSource || null,
      },
      brandCtx,
    }
  }

  // 1) 优先消费用户排队选题（queue 模式直接依赖排队项；auto 模式先看 queue 再回退其他来源）
  if (topicMode === 'queue' || sources.includes('user')) {
    const queue = getDelegationTopicQueueView(delegation, root)
    for (const item of queue) {
      const tn = normTitle(item.title)
      if (!tn || blockedSet.has(tn)) continue

      if (item.reference) {
        if (!String(item.script || '').trim()) {
          if (!dryRun) {
            recordTopicHistory({
              delegationId: delegation.id,
              titleNorm: tn,
              topicRel: item.rel,
              sourceUrl: item.reference.url || '',
              status: 'rejected_missing_source',
              reason: '关联外部笔记缺少原文脚本',
            }, root)
          }
          blockedSet.add(tn)
          continue
        }
        const relVerdict = await verifyExternalRelevance({
          title: item.title,
          script: item.script,
          delegation,
          brandCtx,
          executor,
          signal,
        })
        if (relVerdict.executorFailure) return { ok: false, error: relVerdict.error }
        if (!relVerdict.ok) {
          logger?.info?.(`[topic-engine] 跳过不匹配队列选题「${item.title}」：${relVerdict.error}`)
          if (!dryRun) {
            recordTopicHistory({
              delegationId: delegation.id,
              titleNorm: tn,
              topicRel: item.rel,
              sourceUrl: item.reference.url || '',
              status: 'rejected_irrelevant',
              reason: relVerdict.error,
            }, root)
          }
          blockedSet.add(tn)
          continue
        }
      }

      // 试运行不消耗原始排队文件：写入独立的试运行作品卡副本，保留 originRel 供转正时核销
      if (dryRun || !item.rel || !existsSync(join(root, item.rel))) {
        const persisted = persistNewTopicMd(root, {
          title: dryRun ? `${item.title}-试运行` : item.title,
          sourceLabel: dryRun ? '首次试运行' : '用户指定选题',
          sourceRel: item.rel || '',
          brand: brandCtx.brandName,
          form: delegation.form,
          judge: item.judge || '',
          basis: item.script ? item.script.slice(0, 200) : (brandCtx.facts[0] || brandCtx.oneLiner || ''),
          delegationId: delegation.id,
          statusLabel: dryRun ? '试运行' : '待创作',
        })
        return {
          ok: true,
          topic: {
            title: item.title,
            rel: persisted.rel,
            originRel: item.rel || '',
            source: 'user',
            form: delegation.form,
            answer: item.judge || '',
            evidence: item.script ? item.script.slice(0, 320) : (brandCtx.facts[0] || brandCtx.oneLiner || ''),
            script: item.script || '',
            reference: item.reference || null,
          },
          brandCtx,
        }
      }

      return {
        ok: true,
        topic: {
          title: item.title,
          rel: item.rel,
          originRel: item.rel,
          source: 'user',
          form: delegation.form,
          answer: item.judge || '',
          evidence: item.script ? item.script.slice(0, 320) : (brandCtx.facts[0] || brandCtx.oneLiner || ''),
          script: item.script || '',
          reference: item.reference || null,
        },
        brandCtx,
      }
    }
  }

  // 2) 检查外部热门/对标素材库中未立项且与品牌相关的内容
  if (topicMode !== 'queue' && (sources.includes('hot') || sources.includes('benchmark'))) {
    const ext = pickExternalViralCandidate(root, delegation, brandCtx, blockedSet)
    if (ext) {
      const persisted = persistNewTopicMd(root, {
        title: dryRun ? `${ext.title}-试运行` : ext.title,
        sourceLabel: ext.sourceKind === 'benchmark' ? '对标账号参考' : '热门爆款参考',
        sourceRel: ext.sourceRel,
        brand: brandCtx.brandName,
        form: delegation.form,
        judge: ext.reason,
        basis: `来自外部素材：${ext.sourceUrl || ext.sourceRel}`,
        delegationId: delegation.id,
        statusLabel: dryRun ? '试运行' : '待创作',
      })
      return {
        ok: true,
        topic: {
          title: ext.title,
          rel: persisted.rel,
          source: ext.sourceKind,
          form: delegation.form,
          answer: ext.reason,
          evidence: ext.script.slice(0, 320),
          script: ext.script,
          reference: { file: ext.sourceRel, title: ext.title, url: ext.sourceUrl, qualified: true },
        },
        brandCtx,
      }
    }
  }

  // 3) 若委托明确要求基于外部素材或禁止原创兜底 → 不得伪造，直接返回阻塞提示
  if (!allowOriginal || (topicMode === 'queue' && !allowOriginal)) {
    return {
      ok: false,
      errorCode: 'external_source_empty',
      error: topicMode === 'queue'
        ? '当前选题队列为空，请先在「选题队列」中手动添加或补充选题'
        : '外部选题来源暂无符合要求的可用内容（已禁止原创选题兜底）',
    }
  }

  // 4) 品牌知识库 / 历史高表现内容 / Agent 原创选题兜底（含 7 天跨委托去重）
  const highPerf = brandCtx.brandName && sources.includes('high_perf') ? pickHighPerfReference(root, brandCtx.brandName) : []
  const recentTitles = listWorks({ delegationId: delegation.id, limit: 20 }, root)
    .filter((w) => !w.isTrial)
    .map((w) => w.title)
    .concat([...blockedSet].slice(0, 25))
    .filter(Boolean)

  const contentTpl = loadContentTemplateDoc(root, delegation.creationConfig?.contentType, {
    resources: delegation.creationConfig?.resources,
  })

  const genRes = await executor.generateText({
    system: [
      '你是品牌内容主编，负责为一个创作委托拟定具体可写的新选题。',
      '要求：',
      '1. 严格围绕给定创作要求与内容定位；若未开启产品植入，切勿硬加产品广告。',
      '2. 若已指定品牌与真实资料，不得编造未提供的功能、数字或用户案例。',
      '3. 选题必须是一个具体可落地的痛点、判断、对比或操作方法，不能是泛泛而谈的空话。',
      '4. 绝不与【近期已用选题】重复或高度雷同。',
      '5. 标题简洁有力，不超过 20 个字，适合直接作为社交媒体标题。',
      '只返回 JSON：{"title":"20字内标题","angle":"一句话说清这篇要帮读者解决什么具体问题","keyFacts":["引用的真实事实或知识要点"],"source":"brand_kb 或 high_perf 或 original"}',
    ].join('\n'),
    user: JSON.stringify({
      brand: brandCtx.brandName || '纯干货无品牌植入',
      productPlacement: placement,
      contentType: contentTpl.contentType,
      form: delegation.form === 'video' ? '短视频' : '图文',
      goal: delegation.goal || delegation.brief || '产出有实际价值的内容',
      brandOneLiner: brandCtx.oneLiner,
      brandEntry: brandCtx.entry,
      brandFacts: brandCtx.facts,
      highPerformingWorks: highPerf,
      lessonsHint: brandCtx.lessons.slice(0, 600),
      avoidDuplicateTitles: recentTitles.slice(0, 25),
      keywords: kwList,
    }),
    executor: delegation.executor,
    timeoutMs: 90_000,
    signal,
  })

  if (!genRes.ok) {
    return { ok: false, error: genRes.error || '生成原创选题失败' }
  }

  const parsed = parseJsonObject(genRes.text)
  if (!parsed?.title) {
    return { ok: false, error: '生成的原创选题格式无法解析，请重试' }
  }

  let candidateTitle = String(parsed.title).trim().slice(0, 32)
  if (blockedSet.has(normTitle(candidateTitle))) {
    candidateTitle = `${candidateTitle.slice(0, 18)}·新视角`
  }

  const angle = String(parsed.angle || '').trim()
  const keyFacts = Array.isArray(parsed.keyFacts) ? parsed.keyFacts.map((x) => String(x).trim()).filter(Boolean) : []
  const topicSource = ['brand_kb', 'high_perf', 'original'].includes(parsed.source)
    ? parsed.source
    : (highPerf.length ? 'high_perf' : brandCtx.facts.length ? 'brand_kb' : 'original')

  const persisted = persistNewTopicMd(root, {
    title: dryRun ? `${candidateTitle}-试运行` : candidateTitle,
    sourceLabel: dryRun
      ? '首次试运行'
      : topicSource === 'high_perf'
        ? '历史高表现延展'
        : topicSource === 'brand_kb'
          ? '品牌知识库'
          : 'AI 原创选题',
    brand: brandCtx.brandName,
    form: delegation.form,
    judge: angle,
    basis: keyFacts.join('；') || brandCtx.oneLiner,
    delegationId: delegation.id,
    statusLabel: dryRun ? '试运行' : '待创作',
  })

  return {
    ok: true,
    topic: {
      title: candidateTitle,
      rel: persisted.rel,
      source: topicSource,
      form: delegation.form,
      answer: angle,
      evidence: keyFacts.join('；') || brandCtx.facts[0] || brandCtx.oneLiner,
      script: '',
      reference: null,
    },
    brandCtx,
  }
}
