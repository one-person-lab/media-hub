#!/usr/bin/env node
/**
 * 创作委托统一执行流水线：
 * - 统一调度 7 个阶段：topic → copy → assets → render → quality → save → deliver。
 * - 支持从失败阶段安全恢复，复用已产出的选题、文稿与素材产物，不重复消耗。
 * - 图文复用模板库、render-cards.mjs 与 Pixabay/本地素材；视频复用 film-project.mjs (edge_tts + openfilm)。
 * - 作品严格经由质量门禁与统一评分保存，再按交付策略执行草稿/待审核/授权自动发布。
 */
import { addCreationSnapshot, formatCreationContext, resolveCreationContext } from '../creation/creation-context.mjs'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { checkCard, AI_CLICHES, BANNED_WORDS, PLATFORM_NAMES } from '../card-core.mjs'
import {
  promoteTopic,
  readCardSidecar,
  setTopicForm,
  writeArticleText,
  writeCardJson,
} from '../collect-note-core.mjs'
import { delegationTargets, normTitle, readAccounts } from '../delegate-core.mjs'
import { cardSlug } from '../delegate-prompt.mjs'
import { ensurePotentialScores } from '../score-works.mjs'
import { fetchStockImage, pickStockCandidate, readPixabayKey, searchStock } from '../stock-core.mjs'
import {
  getDelegation,
  getRun,
  getWork,
  recordTopicHistory,
  recordWorkPublishIdempotency,
  updateRun,
  upsertWork,
} from './delegation-db.mjs'
import { classifyDelegationError } from './error-policy.mjs'
import { autoFixImageDeliverable, checkImageDeliverable, checkVideoDeliverable } from './quality-check.mjs'
import { loadBrandContext, loadContentTemplateDoc, resolveTopic } from './topic-engine.mjs'

const execFileAsync = promisify(execFile)

export const STAGES = ['topic', 'copy', 'assets', 'render', 'quality', 'save', 'deliver']
const STAGE_LABELS = {
  topic: '选题分析',
  copy: '创作文案',
  assets: '素材准备',
  render: '渲染合成',
  quality: '质量检查',
  save: '保存作品',
  deliver: '审核交付',
}

function readJsonSafe(path, fallback = null) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

function tryParseJson(candidate) {
  if (!candidate) return null
  try {
    return JSON.parse(candidate)
  } catch {}
  try {
    const cleaned = candidate
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/"(?:[^"\\]|\\.)*"/gs, (m) => m.replace(/\r?\n/g, '\\n'))
    return JSON.parse(cleaned)
  } catch {
    return null
  }
}

function parseJsonObject(text) {
  const src = String(text || '')
  for (const m of src.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)) {
    const hit = tryParseJson(m[1].trim())
    if (hit && typeof hit === 'object') return hit
  }
  const s = src.indexOf('{')
  const e = src.lastIndexOf('}')
  if (s >= 0 && e > s) {
    const direct = tryParseJson(src.slice(s, e + 1))
    if (direct && typeof direct === 'object') return direct
  }
  return null
}

function sanitizeCardCopy(text) {
  let out = String(text || '').trim()
  for (const w of AI_CLICHES) out = out.replaceAll(w, '')
  for (const w of BANNED_WORDS) out = out.replaceAll(w, '')
  for (const w of PLATFORM_NAMES) out = out.replaceAll(w, '内容平台')
  // 若整句被 ** ** 全包，退回纯正文避免违反整行加粗规则
  if (out.startsWith('**') && out.endsWith('**') && out.length > 4 && !out.slice(2, -2).includes('**')) {
    out = out.slice(2, -2)
  }
  return out.replace(/\s{2,}/g, ' ').trim()
}

async function execNodeScript(root, args, { timeoutMs = 240_000, signal = null } = {}) {
  try {
    return await execFileAsync(process.execPath, args, {
      cwd: root,
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      signal: signal || undefined,
      env: { ...process.env, MEDIA_HUB_ROOT: root },
    })
  } catch (e) {
    const out = String(e?.stdout || '').trim()
    const errOut = String(e?.stderr || '').trim()
    const parsed = parseLastJsonLine(out)
    const msg = parsed?.error || errOut || out || String(e?.message || e)
    const wrapped = new Error(msg)
    if (parsed?.phase === 'gate') wrapped.code = 'quality_failed'
    wrapped.stdout = out
    wrapped.stderr = errOut
    throw wrapped
  }
}

function parseLastJsonLine(stdout) {
  const lines = String(stdout || '').trim().split('\n').filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i])
    } catch {}
  }
  return null
}

/** 匹配最合适的原生可渲染图文模板 */
export function selectCardTemplate({ delegation, topic, root }) {
  const doc = readJsonSafe(join(root, 'config/card-templates.json'), { templates: [], default: 'n-knowledge' })
  const all = Array.isArray(doc?.templates) ? doc.templates : []
  const native = all.filter((t) => (!t.status || t.status === 'active') && t.kind !== 'reference')
  const prefKey = String(delegation.template?.key || delegation.card?.template || '').trim()
  const mode = delegation.template?.mode || (prefKey ? 'manual' : 'auto')

  if (mode !== 'auto' && prefKey) {
    const exact = native.find((t) => t.key === prefKey)
    if (exact) return exact
    const anyMatch = all.find((t) => t.key === prefKey)
    if (anyMatch?.contentType) {
      const mapped = native.find((t) => t.contentType === anyMatch.contentType)
      if (mapped) return mapped
    }
  }

  // 自动匹配：按标题/创作要求推断内容型态
  const corpus = `${topic?.title || ''} ${delegation.goal || ''} ${delegation.brief || ''}`
  const rules = [
    ['tutorial', /步骤|教程|指南|实操|怎么|如何|上手/],
    ['listicle', /清单|合集|盘点|工具|推荐|必备|模板/],
    ['review', /对比|测评|选型|踩坑|优缺点|差别/],
    ['data', /数据|复盘|拆解|案例|指标|转化/],
    ['story', /经历|故事|日记|转折|复盘|为什么我/],
    ['view', /观点|思考|判断|误区|真相|本质/],
  ]
  for (const [ct, re] of rules) {
    if (re.test(corpus)) {
      const hit = native.find((t) => t.contentType === ct)
      if (hit) return hit
    }
  }
  return native.find((t) => t.key === doc.default)
    || native.find((t) => t.layouts?.cover && t.layouts.cover !== 'full-bleed-cover')
    || native[0]
    || { key: 'builtin-text', layouts: { cover: 'cover', body: 'items', closing: 'closing' }, pages: 5 }
}

/** 配图 intent 只认 value/mixed/promo：明确植入品牌的稿子用 promo，其余一律 value */
export function resolveCardIntent({ placement = 'none', brandName = '' } = {}) {
  return placement !== 'none' && brandName ? 'promo' : 'value'
}

/** 根据目标模板版式生成结构安全、通过 checkCard 校验的页面数据 */
export function assembleCardPages({ plan, tpl, delegation, brandCtx, topic }) {
  const layouts = tpl?.layouts || { cover: 'cover', body: 'items', closing: 'closing' }
  const placement = delegation.creationConfig?.productPlacement || (brandCtx.brandName ? 'natural' : 'none')
  const targetPages = Math.max(1, Math.min(12, Number(delegation.template?.pages || delegation.card?.pages || tpl?.pages || 5)))
  const includeClosing = targetPages >= 3 && (delegation.template?.includeClosing !== false)
  const bodyWanted = targetPages === 1 ? 0 : (includeClosing ? targetPages - 2 : targetPages - 1)

  const themeCoverImg = String(plan?.coverImage || delegation.template?.coverImage || delegation.card?.coverImage || '').trim()
  const requestedCover = layouts.cover || 'cover'
  // full-bleed-cover 整页只铺图、不渲染标题：没有按主题另配的整页封面图时降级为文字封面版式，避免封面丢字
  const coverLayout = requestedCover === 'full-bleed-cover' && !themeCoverImg ? 'cover' : requestedCover
  const bodyLayout = layouts.body || 'items'
  const closingLayout = layouts.closing || 'closing'

  const rawTitle = sanitizeCardCopy(plan?.coverTitle || topic.title || brandCtx.brandName || delegation.name).slice(0, 26)
  const titleParts = rawTitle.length > 10
    ? [rawTitle.slice(0, Math.ceil(rawTitle.length / 2)), [rawTitle.slice(Math.ceil(rawTitle.length / 2)), 'hot']]
    : [[rawTitle, 'hot']]
  const echo = sanitizeCardCopy(plan?.coverEcho || topic.answer || brandCtx.oneLiner || '先看结论再看做法')
  const rawCoverItems = (Array.isArray(plan?.coverHighlights) ? plan.coverHighlights : [])
    .map((x) => sanitizeCardCopy(x))
    .filter(Boolean)
    .slice(0, coverLayout === 'illustrated-cover' ? 2 : 3)
  const coverItems = (rawCoverItems.length ? rawCoverItems : [
    sanitizeCardCopy(topic.answer || `${brandCtx.brandName || delegation.creationConfig?.contentType || '核心'}要点清单`),
    sanitizeCardCopy(brandCtx.facts?.[0] || '减少重复劳动，直接看可复用结果'),
  ].slice(0, coverLayout === 'illustrated-cover' ? 2 : 2)).map((zh) => ({ zh }))

  const coverPage = {
    layout: coverLayout,
    kicker: brandCtx.brandName || delegation.creationConfig?.contentType || '创作专栏',
    title: titleParts,
    titleEn: [String(plan?.coverTitleEn || 'KEY INSIGHTS').slice(0, 32)],
    echo,
    items: coverItems,
    ...(coverLayout === 'illustrated-cover' || coverLayout === 'bilingual-mag-cover' ? { img: plan?.coverImageHint || '' } : {}),
    ...(coverLayout === 'full-bleed-cover' ? { img: themeCoverImg } : {}),
    ...(coverLayout === 'compare-table' ? {
      cells: coverItems.map((it, idx) => ({
        emoji: idx === 0 ? '⚡' : '✓',
        tone: idx === 0 ? 'warm' : 'cool',
        value: idx === 0 ? 85 : 95,
        name: `要点 ${idx + 1}`,
        meta: it.zh,
      })),
      verdict: echo,
    } : {}),
  }

  const rawSections = Array.isArray(plan?.bodyPages) ? plan.bodyPages : []
  const bodyPages = []
  for (let i = 0; i < bodyWanted; i++) {
    const src = rawSections[i] || {}
    const pageTitle = sanitizeCardCopy(src.title || `第 ${i + 1} 步核心做法`).slice(0, 24)
    const cleanItems = (Array.isArray(src.items) && src.items.length
      ? src.items
      : [src.summary || `${pageTitle}：按步骤执行并核对最终效果`, `${brandCtx.facts?.[i % Math.max(1, brandCtx.facts.length)] || '先明确具体场景再动手优化'}`]
    ).slice(0, 4).map((zh) => ({ zh: sanitizeCardCopy(typeof zh === 'string' ? zh : zh?.zh || '') }))
      .filter((it) => it.zh)

    const base = {
      layout: bodyLayout,
      kicker: brandCtx.brandName || delegation.creationConfig?.contentType || '',
      title: [pageTitle],
      echo: sanitizeCardCopy(src.summary || cleanItems[0]?.zh || pageTitle),
      items: cleanItems.length ? cleanItems : [{ zh: pageTitle }],
    }
    if (bodyLayout === 'split') {
      base.left = { title: '常见做法', items: [cleanItems[0] || { zh: '逐个平台手工复制改稿' }] }
      base.right = { title: '改进方案', items: [cleanItems[1] || cleanItems[0] || { zh: '一次整理核心要点按平台适配输出' }] }
      base.verdict = sanitizeCardCopy(src.summary || pageTitle)
    } else if (bodyLayout === 'tile-mosaic') {
      base.cells = base.items.map((it, idx) => ({
        emoji: ['01', '02', '03', '04'][idx] || '•',
        tone: idx % 2 === 0 ? 'cool' : 'warm',
        value: 80 + idx * 5,
        name: pageTitle.slice(0, 12),
        meta: it.zh,
      }))
    } else if (bodyLayout === 'stat-poster') {
      base.quote = cleanItems[0]?.zh || pageTitle
      base.caption = cleanItems[1]?.zh || base.echo
    }
    bodyPages.push(base)
  }

  const pages = [coverPage, ...bodyPages]
  if (includeClosing) {
    const isCommercial = placement !== 'none' && !!brandCtx.brandName
    const closingHead = sanitizeCardCopy(plan?.closingHead || (isCommercial ? `关于 ${brandCtx.brandName} 的下一步` : '写在最后')).slice(0, 22)
    const closingLines = (Array.isArray(plan?.closingLines) && plan.closingLines.length
      ? plan.closingLines
      : [
          isCommercial ? (brandCtx.oneLiner || `${brandCtx.brandName} 聚焦真实可复用的使用体验`) : (topic.answer || '先选最贴合当前场景的做法开始尝试'),
          plan?.closingTakeaway || '把好方法保存下来，下一次直接套用',
        ]
    ).map((l) => sanitizeCardCopy(l)).filter(Boolean).slice(0, 3)

    const cta = sanitizeCardCopy(plan?.closingCta || (isCommercial && brandCtx.entry ? `了解更多：${brandCtx.entry}` : '欢迎收藏这份实用清单'))
    const closingPage = {
      layout: closingLayout,
      commercial: isCommercial,
      kicker: brandCtx.brandName || '总结',
      title: [closingHead],
      head: [closingHead],
      lines: closingLines.map((zh) => ({ zh })),
      cta,
      brand: isCommercial ? brandCtx.brandName : '',
      items: closingLines.map((zh) => ({ zh })),
      ...(closingLayout === 'frame-quote' ? {
        quote: closingLines[0] || closingHead,
        hl: closingHead.slice(0, 10),
        who: brandCtx.brandName || '创作专栏',
        role: cta,
      } : {}),
      ...(closingLayout === 'insight' ? {
        quote: closingLines[0] || closingHead,
        hl: closingHead.slice(0, 10),
      } : {}),
    }
    pages.push(closingPage)
  }

  return pages
}

/** 构造配图所需本地兜底图或拉取 Pixabay 素材 */
export async function ensureAssetsForCard({ cardJsonRel, delegation, topic, brandCtx, root, logger }) {
  const abs = join(root, cardJsonRel)
  const card = readJsonSafe(abs)
  if (!card || !Array.isArray(card.pages)) return { fetched: [] }

  const fetched = []
  let changed = false
  const screens = (Array.isArray(brandCtx.screens) ? brandCtx.screens : [])
    .map((s) => (typeof s === 'string' ? s : (s?.path || s?.file || '')))
    .filter(Boolean)
  const pixabayKey = readPixabayKey()

  for (let i = 0; i < card.pages.length; i++) {
    const p = card.pages[i]
    const imgPath = typeof p.img === 'string' ? p.img : ''
    if (p.layout === 'full-bleed-cover') {
      // 整页封面图必须是按主题另配的成品图（图上字即封面）：缺图或文件不存在时降级为文字封面，不能拿无字素材图顶替
      if (!imgPath || (!imgPath.startsWith('http') && !existsSync(join(root, imgPath)))) {
        p.layout = 'cover'
        delete p.img
        p.echo = p.echo || topic.answer || brandCtx.oneLiner || '要点拆解'
        if (!Array.isArray(p.items) || !p.items.length) p.items = [{ zh: p.echo }]
        changed = true
      }
      continue
    }
    if (p.layout === 'illustrated-cover' || p.layout === 'bilingual-mag-cover' || (imgPath && !existsSync(join(root, imgPath)))) {
      const existingScreen = screens.find((s) => existsSync(join(root, s)))
      if (existingScreen && !imgPath.startsWith('http') && (!imgPath || !existsSync(join(root, imgPath)))) {
        p.img = existingScreen
        changed = true
        fetched.push({ page: i + 1, file: existingScreen, source: 'brand_screen' })
        continue
      }
      if (pixabayKey) {
        const query = (String(p.img || '').trim() && !p.img.includes('/') ? p.img : '') ||
          `${delegation.brand || ''} workflow desk minimal`.trim().slice(0, 60)
        try {
          const candidates = await searchStock(query, { key: pixabayKey, limit: 3, orientation: 'horizontal' })
          const pick = pickStockCandidate(candidates, 1)
          if (pick) {
            const dl = await fetchStockImage(pick, { root, query, name: `dlg-${delegation.id}-p${i + 1}` })
            if (dl.ok) {
              p.img = dl.file
              changed = true
              fetched.push({ page: i + 1, file: dl.file, source: 'pixabay' })
              continue
            }
          }
        } catch (e) {
          logger?.info?.(`[pipeline] 素材检索跳过：${e?.message || e}`)
        }
      }
      // 实在缺少外图且版式强依赖 img 时，降级为纯文字封面 cover，避免渲染门禁直接打回
      const imgReady = p.img && (String(p.img).startsWith('http') || existsSync(join(root, p.img)))
      if ((p.layout === 'illustrated-cover' || p.layout === 'bilingual-mag-cover') && !imgReady) {
        p.layout = 'cover'
        delete p.img
        p.echo = p.echo || topic.answer || brandCtx.oneLiner || '要点拆解'
        if (!Array.isArray(p.items) || !p.items.length) p.items = [{ zh: p.echo }]
        changed = true
      }
    }
  }

  if (changed) {
    writeCardJson(cardJsonRel, card, root)
  }
  return { fetched }
}

export function executeDelegationPipeline({
  root,
  base = '',
  fetchImpl = globalThis.fetch,
  token = '',
  executor,
  logger = console,
  refreshFn = null,
} = {}) {
  function appendStageLog(runId, line) {
    const cur = getRun(runId, root)
    if (!cur) return
    const next = `${cur.logsText ? `${cur.logsText}\n` : ''}[${new Date().toISOString()}] ${line}`.slice(-16000)
    updateRun(runId, { logsText: next }, root)
  }

  function markStageState(runId, stage, status, extra = {}) {
    const cur = getRun(runId, root)
    if (!cur) return
    const stages = { ...(cur.stages || {}) }
    const prev = { ...(stages[stage] || {}) }
    if (status !== 'failed') delete prev.error
    stages[stage] = {
      ...prev,
      status,
      ...(status === 'running' ? { startedAt: prev.startedAt || Date.now() } : {}),
      ...(status === 'done' || status === 'failed' || status === 'skipped' ? { finishedAt: Date.now() } : {}),
      ...extra,
    }
    return updateRun(runId, { currentStage: stage, stages }, root)
  }

  function resolveEffectiveDraftTargets(delegation, topic) {
    const targets = delegationTargets(delegation, root)
    const allAccts = readAccounts(root)
    const needsPlatform = ['platform_draft', 'auto_publish'].includes(delegation.deliveryMode)
    if (!targets.length && needsPlatform) {
      const err = new Error('推送到平台草稿箱前请先选择至少一个目标账号或分组')
      err.code = 'missing_config'
      throw err
    }
    const effective = targets.length ? targets : (allAccts[0]?.id ? [allAccts[0].id] : [])
    if (!effective.length) {
      return {
        targets: [],
        drafts: [{ platform: '作品管理', account: '作品管理', rel: topic.rel }],
        allAccts,
      }
    }
    const promo = promoteTopic(topic.rel, effective, root)
    const drafts = promo.drafts.map((d) => ({
      platform: d.platform,
      account: allAccts.find((a) => a.id === d.platform)?.platform || d.platform,
      rel: d.rel,
    }))
    return { targets: effective, drafts, allAccts }
  }

  async function runImageCreation({ delegation, run, artifacts, brandCtx, signal }) {
    const topic = artifacts.topic
    if (artifacts.copyReady && artifacts.cardJsonRel && existsSync(join(root, artifacts.cardJsonRel)) && artifacts.drafts?.length) {
      return artifacts
    }

    const { targets, drafts } = resolveEffectiveDraftTargets(delegation, topic)
    setTopicForm(topic.rel, 'image', root)

    const slug = cardSlug(basename(topic.rel, '.md'), topic.title)
    const tpl = selectCardTemplate({ delegation, topic, root })
    const targetPages = Math.max(1, Math.min(12, Number(delegation.template?.pages || delegation.card?.pages || tpl?.pages || 5)))
    const includeClosing = targetPages >= 3 && (delegation.template?.includeClosing !== false)
    const bodyWanted = targetPages === 1 ? 0 : (includeClosing ? targetPages - 2 : targetPages - 1)

    const creationCfg = delegation.creationConfig || {}
    const placement = creationCfg.productPlacement || (brandCtx.brandName ? 'natural' : 'none')
    const contentTplDoc = loadContentTemplateDoc(root, creationCfg.contentType, { resources: creationCfg.resources })
    const adaptKeys = [...new Set(drafts.map((d) => (creationCfg.perAccountAdapt ? d.platform : d.account)))]

    const placementGuide = placement === 'none'
      ? '不植入任何产品或品牌推广，保持纯粹内容价值。'
      : placement === 'focused'
        ? `重点围绕「${brandCtx.brandName}」核心功能、体验亮点与使用方式展开。${creationCfg.productPromoDetails ? `补充推广重点：${creationCfg.productPromoDetails}` : ''}`
        : `先讲真实场景与实用价值，再自然结合「${brandCtx.brandName}」给出具体用法体验（不生硬推销）。${creationCfg.productPromoDetails ? `补充参考点：${creationCfg.productPromoDetails}` : ''}`

    const genRes = await executor.generateText({
      system: [
        '你是专业的内容创作总监。请根据选题、内容模板和植入要求，输出一份可直接用于多平台配图与正文交付的完整创作方案。',
        contentTplDoc.templateGuide ? `【内容模板指引（${contentTplDoc.contentType}）】\n${contentTplDoc.templateGuide}` : '',
        formatCreationContext(artifacts.creation),
        '严格要求：',
        `1. 产品植入原则：${placementGuide}`,
        '2. 所有品牌事实、数字、功能只能来自提供的 brandCtx 与参考素材，禁止编造不存在的功能或战绩。',
        '3. 正文与卡片里禁止出现「点赞、求关注、转发、小红书、抖音、B站、综上所述、总而言之、值得注意」等套话与平台词。',
        '4. 只输出单个严格合法 JSON（字符串内强调请使用中文书名号或「」，勿混用未转义英文双引号），格式如下：',
        `{"postTitle":"22字内吸引人的成品标题","postCopy":"220-450字口语化干货正文，分短段落","coverTitle":"14字内封面主标题","coverEcho":"18字内封面副句","coverHighlights":["要点1（22字内）","要点2（22字内）"],"bodyPages":[{"title":"分页小标题（16字内）","summary":"一句话结论（25字内）","items":["核心步骤或论据1（45字内）","核心步骤或论据2（45字内）","核心步骤或论据3（45字内）"]}],"closingHead":"收尾标题","closingLines":["一句价值收束","一句收尾提示"],"closingCta":"一句轻量行动引导","platformVariants":{}}`,
        bodyWanted > 0
          ? `注意 bodyPages 数组长度必须正好是 ${bodyWanted} 项，每项都要言之有物、不跨页复读。`
          : '注意本次仅渲染 1 页封面（bodyPages 可为空数组）。',
        adaptKeys.length > 1
          ? `若需面向多个平台版本（${adaptKeys.join('、')}），请在 platformVariants 中为各平台提供微调版本：{"平台名":{"title":"标题","copy":"正文"}}。`
          : '',
      ].filter(Boolean).join('\n'),
      user: JSON.stringify({
        brand: brandCtx.brandName || '不植入品牌',
        brandOneLiner: brandCtx.oneLiner,
        brandFacts: brandCtx.facts,
        brandEntry: brandCtx.entry,
        productPlacement: placement,
        creationMethod: creationCfg.creationMethod || 'original',
        contentType: contentTplDoc.contentType,
        goal: delegation.goal || delegation.brief,
        topicTitle: topic.title,
        topicAngle: topic.answer,
        referenceScript: String(topic.script || topic.evidence || '').slice(0, 1800),
        templateLabel: tpl.label || tpl.key,
        bodyPageCount: bodyWanted,
        adaptPlatforms: adaptKeys,
      }),
      executor: delegation.executor,
      timeoutMs: 120_000,
      signal,
    })

    if (!genRes.ok) {
      const err = new Error(genRes.error || '创作文案生成失败')
      if (genRes.code) err.code = genRes.code
      throw err
    }

    let plan = parseJsonObject(genRes.text)
    if (!plan) {
      const repairRes = await executor.generateText({
        system: '将下面这段文本整理为严格合法、无代码块标记的单个 JSON 对象，保留原有创作内容字段（postTitle、postCopy、coverTitle、coverEcho、coverHighlights、bodyPages、closingHead、closingLines、closingCta、platformVariants）。只输出纯 JSON。',
        user: String(genRes.text || '').slice(0, 6000),
        executor: delegation.executor,
        timeoutMs: 60_000,
        signal,
      })
      if (repairRes.ok) plan = parseJsonObject(repairRes.text)
    }
    if (!plan) {
      const err = new Error('生成的创作内容无法解析为结构化文案，请重试')
      err.code = 'execution_error'
      throw err
    }

    const finalTitle = sanitizeCardCopy(plan.postTitle || topic.title).slice(0, 32) || topic.title
    const disclosure = brandCtx.brandName
      ? `内容围绕「${brandCtx.brandName}」实践整理，供实操参考（AI 辅助整理）。`
      : '内容由 AI 辅助整理，仅供实用参考。'
    const finalCopy = [
      sanitizeCardCopy(plan.postCopy || ''),
      '',
      disclosure,
    ].join('\n').trim()

    const platformVariants = plan.platformVariants && typeof plan.platformVariants === 'object' ? plan.platformVariants : {}
    const platformVersions = []
    for (const d of drafts) {
      const key = creationCfg.perAccountAdapt ? d.platform : d.account
      const variant = platformVariants[key] || platformVariants[d.account] || platformVariants[d.platform]
      const vTitle = sanitizeCardCopy(variant?.title || finalTitle).slice(0, 32) || finalTitle
      const vCopy = variant?.copy
        ? `${sanitizeCardCopy(variant.copy)}\n\n${disclosure}`.trim()
        : finalCopy
      if (d.rel === topic.rel) {
        writeFileSync(join(root, d.rel), `# ${vTitle}\n\n- 状态：创作中\n- 品牌：${brandCtx.brandName || '独立内容'}\n\n## 正文\n\n${vCopy}\n\n## 创作信息\n\n配图数据：${slug}.json\n`)
      } else {
        writeArticleText(d.rel, { title: vTitle, copy: vCopy }, root)
      }
      platformVersions.push({
        accountId: d.platform,
        platform: d.account,
        rel: d.rel,
        title: vTitle,
        draftStatus: 'ready',
      })
    }

    const pages = assembleCardPages({ plan, tpl, delegation, brandCtx, topic })
    const themeId = delegation.template?.theme || tpl.theme || 'mist-line'
    const cardData = {
      slug,
      template: tpl.key,
      theme: { id: themeId },
      product: placement !== 'none' ? brandCtx.brandName : '',
      intent: resolveCardIntent({ placement, brandName: brandCtx.brandName }),
      pages,
    }

    const gate = checkCard(cardData)
    if (gate.violations?.length) {
      appendStageLog(run.id, `[copy] 排版预检提醒：${gate.violations.map((v) => `${v.rule}(${v.detail})`).join('；')}`)
    }

    const cardJsonRel = `content/Projects/配图/${slug}.json`
    const cardJsonAbs = join(root, cardJsonRel)
    mkdirSync(join(root, 'content/Projects/配图'), { recursive: true })
    writeFileSync(`${cardJsonAbs}.tmp`, `${JSON.stringify(cardData, null, 2)}\n`)
    renameSync(`${cardJsonAbs}.tmp`, cardJsonAbs)

    for (const d of drafts) {
      const abs = join(root, d.rel)
      if (!existsSync(abs)) continue
      const md = readFileSync(abs, 'utf8')
      if (!/配图数据：/.test(md)) {
        const nextMd = /^## 创作信息/m.test(md)
          ? md.replace(/^(## 创作信息\s*\n)/m, `$1\n配图数据：${slug}.json\n`)
          : `${md.trimEnd()}\n\n配图数据：${slug}.json\n`
        writeFileSync(abs, nextMd)
      }
    }

    return {
      ...artifacts,
      copyReady: true,
      title: finalTitle,
      drafts,
      platformVersions,
      targets,
      slug,
      templateKey: tpl.key,
      cardJsonRel,
      expectPages: pages.length,
    }
  }

  async function runVideoCreation({ delegation, run, artifacts, brandCtx, signal }) {
    const topic = artifacts.topic
    if (artifacts.copyReady && artifacts.scriptRows?.length && artifacts.drafts?.length) {
      return artifacts
    }

    const { targets, drafts } = resolveEffectiveDraftTargets(delegation, topic)
    setTopicForm(topic.rel, 'video', root)
    const slug = cardSlug(basename(topic.rel, '.md'), topic.title)

    const creationCfg = delegation.creationConfig || {}
    const placement = creationCfg.productPlacement || (brandCtx.brandName ? 'natural' : 'none')
    const contentTplDoc = loadContentTemplateDoc(root, creationCfg.contentType, { resources: creationCfg.resources })
    const adaptKeys = [...new Set(drafts.map((d) => (creationCfg.perAccountAdapt ? d.platform : d.account)))]

    const genRes = await executor.generateText({
      system: [
        '你是短视频口播与分镜编导。请围绕选题与创作定位，写一份可直接用于语音合成与画面合成的口播脚本及发布文案。',
        formatCreationContext(artifacts.creation),
        contentTplDoc.templateGuide ? `【内容模板指引（${contentTplDoc.contentType}）】\n${contentTplDoc.templateGuide.slice(0, 1200)}` : '',
        '要求：',
        placement === 'none'
          ? '1. 当前为不植入产品模式，脚本全程聚焦主题观点与实用信息，不要硬广。'
          : `1. 产品植入方式（${placement}）：${creationCfg.productPromoDetails || '事实与产品能力只从提供的资料获取，不编造功能。'}`,
        '2. 输出 5~7 句口播分镜，总口播时长控制在 25~60 秒（每句 12~36 字，口语自然有力）。',
        '3. 只返回严格 JSON：',
        '{"postTitle":"20字内视频标题","postCopy":"150-300字视频简介文案","brandKicker":"主题短标语(12字内)","script":[{"text":"第一句开场白(brand或card镜头)","kind":"brand","note":"镜头提示"},{"text":"第二句核心观点","kind":"card","note":"大字卡"},{"text":"第三句实操做法1","kind":"card","note":"要点展开"},{"text":"第四句实操做法2","kind":"card","note":"示例说明"},{"text":"第五句价值总结与引导","kind":"cta","note":"收尾行动"}],"platformVariants":{}}',
      ].filter(Boolean).join('\n'),
      user: JSON.stringify({
        brand: brandCtx.brandName || '不植入品牌',
        brandOneLiner: brandCtx.oneLiner,
        brandFacts: brandCtx.facts,
        productPlacement: placement,
        contentType: contentTplDoc.contentType,
        goal: delegation.goal || delegation.brief,
        topicTitle: topic.title,
        topicAngle: topic.answer,
        referenceScript: String(topic.script || topic.evidence || '').slice(0, 1500),
        adaptPlatforms: adaptKeys,
      }),
      executor: delegation.executor,
      timeoutMs: 120_000,
      signal,
    })

    if (!genRes.ok) {
      const err = new Error(genRes.error || '视频脚本生成失败')
      if (genRes.code) err.code = genRes.code
      throw err
    }
    const plan = parseJsonObject(genRes.text)
    if (!plan || !Array.isArray(plan.script) || plan.script.length < 3) {
      const err = new Error('生成的视频口播脚本不完整，请重试')
      err.code = 'execution_error'
      throw err
    }

    const finalTitle = sanitizeCardCopy(plan.postTitle || topic.title).slice(0, 32) || topic.title
    const disclosure = brandCtx.brandName
      ? `围绕「${brandCtx.brandName}」实践整理（AI 辅助成片）。`
      : '内容由 AI 辅助成片整理。'
    const finalCopy = [
      sanitizeCardCopy(plan.postCopy || ''),
      '',
      disclosure,
    ].join('\n').trim()

    const platformVariants = plan.platformVariants && typeof plan.platformVariants === 'object' ? plan.platformVariants : {}
    const platformVersions = []
    for (const d of drafts) {
      const key = creationCfg.perAccountAdapt ? d.platform : d.account
      const variant = platformVariants[key] || platformVariants[d.account] || platformVariants[d.platform]
      const vTitle = sanitizeCardCopy(variant?.title || finalTitle).slice(0, 32) || finalTitle
      const vCopy = variant?.copy ? `${sanitizeCardCopy(variant.copy)}\n\n${disclosure}`.trim() : finalCopy
      if (d.rel === topic.rel) {
        writeFileSync(join(root, d.rel), `# ${vTitle}\n\n- 状态：创作中\n- 品牌：${brandCtx.brandName || '独立内容'}\n\n## 正文\n\n${vCopy}\n\n## 创作信息\n`)
      } else {
        writeArticleText(d.rel, { title: vTitle, copy: vCopy }, root)
      }
      platformVersions.push({
        accountId: d.platform,
        platform: d.account,
        rel: d.rel,
        title: vTitle,
        draftStatus: 'ready',
      })
    }

    const validKinds = new Set(['brand', 'card', 'pip', 'cta', 'sign'])
    const scriptRows = plan.script
      .map((r, i) => ({
        text: sanitizeCardCopy(r?.text || '').slice(0, 48),
        kind: validKinds.has(r?.kind) ? r.kind : (i === 0 ? 'brand' : i === plan.script.length - 1 ? 'cta' : 'card'),
        note: String(r?.note || '').slice(0, 20),
        clip: '',
      }))
      .filter((r) => r.text)

    const brandMeta = {
      word: brandCtx.brandName || delegation.name || 'LOOP',
      kicker: sanitizeCardCopy(plan.brandKicker || brandCtx.oneLiner || contentTplDoc.contentType).slice(0, 24),
      say: sanitizeCardCopy(brandCtx.oneLiner || finalTitle).slice(0, 36),
      sig: String(brandCtx.brandName || 'LOOP').toUpperCase().slice(0, 20),
      tag: brandCtx.facts?.[0] ? String(brandCtx.facts[0]).slice(0, 26) : `${contentTplDoc.contentType}专栏`,
      cta: brandCtx.entry ? `访问 ${brandCtx.entry}` : '欢迎收藏复用',
      ctaSub: brandCtx.facts?.[1] ? String(brandCtx.facts[1]).slice(0, 32) : '聚焦高效清晰的实战交付',
      logo: brandCtx.logo || '',
    }

    return {
      ...artifacts,
      copyReady: true,
      title: finalTitle,
      drafts,
      platformVersions,
      targets,
      slug,
      templateKey: delegation.template?.videoTemplateKey || 'mh-promo',
      scriptRows,
      brandMeta,
    }
  }

  async function renderImageCards({ run, cardJsonRel, limitMinutes, signal }) {
    let parsed = null
    let egoMsg = ''
    try {
      const { stdout } = await execNodeScript(
        root,
        ['scripts/run-ego.mjs', 'scripts/render-cards.mjs', '--args', '--card', cardJsonRel],
        { timeoutMs: Math.max(90_000, (limitMinutes || 10) * 60_000), signal },
      )
      parsed = parseLastJsonLine(stdout)
    } catch (egoErr) {
      if (egoErr?.code === 'quality_failed') throw egoErr
      egoMsg = egoErr?.message || 'IPC 未连接'
    }
    if (parsed?.phase === 'gate' && !parsed?.ok) {
      const err = new Error(parsed?.error || '排版预检未通过')
      err.code = 'quality_failed'
      throw err
    }
    if (!parsed?.ok) {
      appendStageLog(run.id, `[render] Ego Lite 通道未返回有效成图（${egoMsg || parsed?.error || '未返回 JSON 结果'}），切换本地无头渲染继续生成配图`)
      const { stdout } = await execNodeScript(
        root,
        ['scripts/delegation/render-cards-headless.mjs', '--card', cardJsonRel],
        { timeoutMs: Math.max(90_000, (limitMinutes || 10) * 60_000), signal },
      )
      parsed = parseLastJsonLine(stdout)
    }
    if (!parsed?.ok) {
      const err = new Error(parsed?.error || '配图渲染未返回成功结果')
      err.code = parsed?.phase === 'gate' ? 'quality_failed' : 'execution_error'
      throw err
    }
    return {
      slug: parsed.slug,
      pages: parsed.pages,
      images: parsed.images || [],
      cover1x1: parsed.cover1x1 || '',
    }
  }

  /** 执行单次创作流水线（供 agent-runtime 调用） */
  async function executeRun({ delegation, run, task, resumeStage = '', signal = null, onStage = () => {} }) {
    const startIdx = resumeStage && STAGES.includes(resumeStage) ? STAGES.indexOf(resumeStage) : 0
    let artifacts = { ...(run.artifacts || {}) }
    const placement = delegation.creationConfig?.productPlacement || (delegation.brand ? 'natural' : 'none')
    const brandCtx = artifacts.brandCtx || loadBrandContext(root, delegation.brand, {
      productPlacement: placement,
      resources: delegation.creationConfig?.resources,
    })
    artifacts.brandCtx = {
      brandName: brandCtx.brandName,
      oneLiner: brandCtx.oneLiner,
      entry: brandCtx.entry,
      facts: brandCtx.facts,
      screens: brandCtx.screens,
      logo: brandCtx.product?.logo || '',
    }

    // 每次执行开始前校验能力支持（针对渲染/视频工具）
    const caps = executor.detectCapabilities()
    if (delegation.form === 'image' && !caps.cardRender) {
      return {
        ok: false,
        failedStage: 'render',
        errorCode: 'capability_unsupported',
        errorMessage: '本机缺少图文渲染依赖（ego-browser 或 Python PIL）',
        errorSuggestion: '请检查 ego-browser 与 python3 Pillow 环境是否安装完整',
        recoverable: false,
      }
    }
    if (delegation.form === 'video' && (!caps.ffmpeg || !caps.openfilm || !caps.tts)) {
      return {
        ok: false,
        failedStage: 'render',
        errorCode: 'capability_unsupported',
        errorMessage: '本机缺少视频合成依赖（ffmpeg / openfilm / edge_tts）',
        errorSuggestion: '请确认 ffmpeg、python3 -m edge_tts 与 openfilm 已就绪',
        recoverable: false,
      }
    }

    if (delegation.deliveryMode === 'auto_publish' && !delegation.autoPublishAuthorized) {
      return {
        ok: false,
        failedStage: 'deliver',
        errorCode: 'auto_publish_unauthorized',
        errorMessage: '委托设为自动发布，但尚未完成明确的发布授权确认',
        errorSuggestion: '在委托设置中勾选明确发布授权，或改为「审核后发布」',
        recoverable: false,
      }
    }

    let currentStage = STAGES[startIdx] || 'topic'
    let partialOutcome = null
    try {
      for (let i = startIdx; i < STAGES.length; i++) {
        if (signal?.aborted) return { ok: false, aborted: true, failedStage: currentStage }
        currentStage = STAGES[i]
        onStage(currentStage, { topicTitle: artifacts.topic?.title })
        markStageState(run.id, currentStage, 'running')
        appendStageLog(run.id, `开始阶段：${STAGE_LABELS[currentStage] || currentStage}`)

        if (currentStage === 'topic') {
          if (artifacts.topic?.rel && existsSync(join(root, artifacts.topic.rel))) {
            appendStageLog(run.id, `[topic] 复用断点已有选题：${artifacts.topic.title}`)
          } else {
            const res = await resolveTopic({
              delegation,
              root,
              executor,
              dryRun: !!run.dryRun,
              signal,
              logger,
            })
            if (!res.ok) {
              const err = new Error(res.error || '选题获取失败')
              if (res.errorCode) err.code = res.errorCode
              throw err
            }
            artifacts.topic = res.topic
            updateRun(run.id, {
              topicTitle: res.topic.title,
              topicRel: res.topic.rel,
              topicSource: res.topic.source,
              artifacts,
            }, root)
            onStage('topic', { topicTitle: res.topic.title })
            appendStageLog(run.id, `[topic] 锁定选题「${res.topic.title}」（来源：${res.topic.source}）`)
          }
          markStageState(run.id, 'topic', 'done', { summary: `已选题：${artifacts.topic.title}` })
        }

        if (currentStage === 'copy') {
          artifacts.creation ||= resolveCreationContext(root, {
            groupId: delegation.creationGroupId || delegation.accountGroups?.[0] || 'default',
            form: delegation.form,
            platform: readAccounts(root).find((account) => account.id === delegationTargets(delegation, root)[0])?.platform,
            brandName: placement === 'none' ? '' : delegation.brand,
            topic: artifacts.topic?.title || delegation.goal,
          })
          updateRun(run.id, { artifacts }, root)
          artifacts = delegation.form === 'video'
            ? await runVideoCreation({ delegation, run, artifacts, brandCtx, signal })
            : await runImageCreation({ delegation, run, artifacts, brandCtx, signal })
          for (const draft of artifacts.drafts || []) {
            if (!draft.rel) continue
            const abs = join(root, draft.rel)
            if (existsSync(abs)) writeFileSync(abs, addCreationSnapshot(readFileSync(abs, 'utf8'), artifacts.creation))
          }
          updateRun(run.id, { artifacts }, root)
          appendStageLog(run.id, `[copy] 文案与结构完成：${artifacts.title}（${artifacts.drafts?.length || 0} 份草稿）`)
          markStageState(run.id, 'copy', 'done', { summary: `完成文案与 ${artifacts.drafts?.length || 0} 份平台稿` })
        }

        if (currentStage === 'assets') {
          if (delegation.form === 'image') {
            const res = await ensureAssetsForCard({
              cardJsonRel: artifacts.cardJsonRel,
              delegation,
              topic: artifacts.topic,
              brandCtx,
              root,
              logger,
            })
            artifacts.assets = res.fetched
            updateRun(run.id, { artifacts }, root)
            appendStageLog(run.id, `[assets] 配图素材就绪（补充 ${res.fetched.length} 项）`)
            markStageState(run.id, 'assets', 'done', { summary: `配图素材已就绪` })
          } else {
            appendStageLog(run.id, `[assets] 视频口播段落与品牌样式参数就绪`)
            markStageState(run.id, 'assets', 'done', { summary: `视频脚本 ${artifacts.scriptRows?.length || 0} 句就绪` })
          }
        }

        if (currentStage === 'render') {
          if (delegation.form === 'image') {
            artifacts.render = await renderImageCards({
              run,
              cardJsonRel: artifacts.cardJsonRel,
              limitMinutes: delegation.advanced?.limitMinutes || 10,
              signal,
            })
            onStage('render', { pngCount: artifacts.render.pages })
            updateRun(run.id, { artifacts }, root)
            appendStageLog(run.id, `[render] 已渲染 ${artifacts.render.pages} 张配图：public/cards/${artifacts.render.slug}/`)
            markStageState(run.id, 'render', 'done', { summary: `生成 ${artifacts.render.pages} 张配图` })
          } else {
            const slug = artifacts.slug
            const topicRel = artifacts.topic.rel
            await execNodeScript(root, [
              'scripts/film-project.mjs', 'init',
              '--slug', slug,
              '--topic', topicRel,
              '--brand', JSON.stringify(artifacts.brandMeta || {}),
            ], { timeoutMs: 30_000, signal })

            await execNodeScript(root, [
              'scripts/film-project.mjs', 'script',
              '--slug', slug,
              '--data', JSON.stringify({ script: artifacts.scriptRows, brand: artifacts.brandMeta }),
            ], { timeoutMs: 30_000, signal })

            await execNodeScript(root, [
              'scripts/film-project.mjs', 'voice',
              '--slug', slug,
            ], { timeoutMs: 90_000, signal })

            const { stdout, stderr } = await execNodeScript(root, [
              'scripts/film-project.mjs', 'render',
              '--slug', slug,
            ], { timeoutMs: Math.max(120_000, (delegation.advanced?.limitMinutes || 15) * 60_000), signal })
            const parsed = parseLastJsonLine(stdout)
            if (!parsed?.ok || !parsed?.file) {
              throw new Error(parsed?.error || stderr || '视频合成未产出成片文件')
            }
            const videoRel = parsed.file
            const coverRel = `public/videos/${slug}-cover.jpg`
            try {
              execFileSync('ffmpeg', [
                '-y', '-ss', '1', '-i', join(root, videoRel),
                '-frames:v', '1', '-q:v', '2', join(root, coverRel),
              ], { stdio: 'ignore', timeout: 15_000 })
            } catch {}

            // 同步每份草稿中的视频素材关联与封面声明
            for (const d of artifacts.drafts || []) {
              const abs = join(root, d.rel)
              if (!existsSync(abs)) continue
              let md = readFileSync(abs, 'utf8')
              if (!/^-\s*视频素材：/m.test(md)) {
                md = md.replace(/^(## 创作信息\s*\n)/m, `$1\n- 视频素材：${videoRel}\n`)
              } else {
                md = md.replace(/^-\s*视频素材：.*$/m, `- 视频素材：${videoRel}`)
              }
              if (existsSync(join(root, coverRel))) {
                if (!/^-\s*视频封面：/m.test(md)) {
                  md = md.replace(/^(-\s*视频素材：.*$)/m, `$1\n- 视频封面：/${coverRel.replace(/^public\//, '')}`)
                }
              }
              writeFileSync(abs, md)
            }

            artifacts.videoRel = videoRel
            artifacts.videoCoverUrl = existsSync(join(root, coverRel)) ? `/${coverRel.replace(/^public\//, '')}` : ''
            artifacts.render = { slug, file: videoRel, seconds: parsed.seconds || 0 }
            updateRun(run.id, { artifacts }, root)
            appendStageLog(run.id, `[render] 已合成视频：${videoRel}（${parsed.seconds || '?'}s）`)
            markStageState(run.id, 'render', 'done', { summary: `合成成片 ${parsed.seconds || ''}s` })
          }
        }

        if (currentStage === 'quality') {
          const runQc = () => (delegation.form === 'video'
            ? checkVideoDeliverable({
                root,
                delegation,
                drafts: artifacts.drafts || [],
                slug: artifacts.slug,
                videoRel: artifacts.videoRel,
              })
            : checkImageDeliverable({
                root,
                delegation,
                drafts: artifacts.drafts || [],
                expectPages: artifacts.expectPages || 0,
                slug: artifacts.slug,
              }))
          let qc = runQc()

          // 质检未通过且存在可局部修复项时：最多执行 1 轮自动修正并重查，不循环重试
          if (!qc.passed && delegation.form === 'image') {
            const fixRes = autoFixImageDeliverable({
              root,
              cardJsonRel: artifacts.cardJsonRel,
              drafts: artifacts.drafts || [],
              qc,
            })
            if (fixRes.fixed) {
              appendStageLog(run.id, `[quality] 自动局部修正（1 轮上限）：${fixRes.fixedReasons.join('；')}`)
              if (fixRes.needRerender && artifacts.cardJsonRel) {
                artifacts.render = await renderImageCards({
                  run,
                  cardJsonRel: artifacts.cardJsonRel,
                  limitMinutes: delegation.advanced?.limitMinutes || 10,
                  signal,
                })
              }
              qc = runQc()
            }
          }

          artifacts.quality = qc
          updateRun(run.id, { artifacts }, root)
          appendStageLog(run.id, `[quality] ${qc.summary}`)
          if (!qc.passed) {
            markStageState(run.id, 'quality', 'failed', { summary: qc.summary })
            const err = new Error(qc.summary)
            err.code = 'quality_failed'
            throw err
          }
          markStageState(run.id, 'quality', 'done', { summary: qc.summary })
        }

        if (currentStage === 'save') {
          try {
            await ensurePotentialScores([artifacts.topic.rel], { root, logger })
          } catch (e) {
            logger?.info?.(`[save] 潜质评分跳过：${e?.message || e}`)
          }

          // 试运行不修改原始正式队列状态，也不记为已用选题；正式执行才推进状态并写去重历史
          if (!run.dryRun) {
            for (const relPath of [...new Set([artifacts.topic.rel, artifacts.topic.originRel].filter(Boolean))]) {
              const topicAbs = join(root, relPath)
              if (existsSync(topicAbs)) {
                const md = readFileSync(topicAbs, 'utf8')
                writeFileSync(topicAbs, md.replace(/^- 状态：.*$/m, '- 状态：待发布'))
              }
            }
            const titleNorm = normTitle(artifacts.topic.title)
            recordTopicHistory({
              delegationId: delegation.id,
              titleNorm,
              topicRel: artifacts.topic.originRel || artifacts.topic.rel,
              sourceUrl: artifacts.topic?.reference?.url || '',
              status: 'used',
              reason: '作品交付入库',
            }, root)
          }

          const firstDraftRel = artifacts.drafts?.[0]?.rel || ''
          const side = firstDraftRel ? readCardSidecar(firstDraftRel, root) : null
          const coverUrl = delegation.form === 'video'
            ? (artifacts.videoCoverUrl || (side?.videoCover || ''))
            : (side?.slug ? `/cards/${side.slug}/01.png` : (artifacts.slug ? `/cards/${artifacts.slug}/01.png` : ''))
          const videoUrl = delegation.form === 'video'
            ? `/${String(artifacts.videoRel || '').replace(/^public\//, '')}`
            : ''

          const deliveryMode = delegation.deliveryMode || 'studio'
          const reviewStatus = run.dryRun || deliveryMode === 'review'
            ? 'pending_review'
            : 'approved'

          const work = upsertWork({
            id: artifacts.workId || undefined,
            delegationId: delegation.id,
            runId: run.id,
            workKey: basename(artifacts.topic.rel, '.md'),
            topicRel: artifacts.topic.originRel || artifacts.topic.rel,
            title: artifacts.title || artifacts.topic.title,
            brand: placement !== 'none' ? delegation.brand : '',
            form: delegation.form,
            coverUrl,
            videoUrl,
            platforms: (artifacts.drafts || []).map((d) => d.account || d.platform),
            draftRels: (artifacts.drafts || []).map((d) => d.rel),
            platformVersions: artifacts.platformVersions || [],
            quality: artifacts.quality || {},
            reviewStatus,
            publishStatus: 'unpublished',
            isTrial: !!run.dryRun,
          }, root)

          artifacts.workId = work.id
          updateRun(run.id, { artifacts }, root)
          if (typeof refreshFn === 'function') {
            try { refreshFn() } catch {}
          }
          appendStageLog(run.id, `[save] 作品已入库：${work.id}（${work.title}${run.dryRun ? ' · 试运行' : ''}）`)
          markStageState(run.id, 'save', 'done', { summary: run.dryRun ? `试运行作品已保存（${work.title}）` : `作品已保存（${work.title}）` })
        }

        if (currentStage === 'deliver') {
          const work = artifacts.workId ? getWork(artifacts.workId, root) : null
          const mode = delegation.deliveryMode || 'studio'
          if (run.dryRun) {
            appendStageLog(run.id, '[deliver] 首次试运行默认不推送到平台草稿箱，作品可在详情中预览或转为正式作品')
            markStageState(run.id, 'deliver', 'done', { summary: '试运行完成，待确认交付' })
          } else if (['studio', 'draft', 'review'].includes(mode)) {
            appendStageLog(run.id, '[deliver] 已交付至作品管理，可在编辑器微调或推进发布')
            markStageState(run.id, 'deliver', 'done', { summary: '已保存到作品管理' })
          } else if (['platform_draft', 'auto_publish'].includes(mode)) {
            if (!work) throw new Error('作品记录缺失，无法推送到平台草稿箱')
            if (!base) {
              appendStageLog(run.id, '[deliver] 当前未挂载本地推送通道，已保存到作品管理，可手动完成草稿同步')
              partialOutcome = {
                runStatus: 'pending_action',
                errorCode: 'push_channel_unavailable',
                errorMessage: '当前未连接到本机浏览器推送通道，请到本地端将作品同步到账号草稿箱',
                errorSuggestion: '在作品详情点击「存草稿箱」完成平台草稿同步',
              }
              markStageState(run.id, 'deliver', 'done', { summary: '已保存作品，待本地同步草稿箱' })
            } else {
              const headers = { 'Content-Type': 'application/json', ...(token ? { 'X-MH-Token': token } : {}) }
              let pushedCount = 0
              const failedAccounts = []
              const nextVersions = Array.isArray(work.platformVersions) ? [...work.platformVersions] : []

              for (const d of artifacts.drafts || []) {
                const accountId = d.platform
                const existingIdem = work.publishIdempotency?.[accountId]
                if (existingIdem && ['draft_saved', 'published'].includes(existingIdem.status)) {
                  appendStageLog(run.id, `[deliver] ${accountId} 已有幂等推送记录，跳过重复发送`)
                  pushedCount++
                  continue
                }
                let ok = false
                let errMsg = ''
                try {
                  const resp = await fetchImpl(`${base}/__push`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ rel: d.rel, account: accountId }),
                    signal: signal || AbortSignal.timeout(180_000),
                  })
                  const out = await resp.json().catch(() => ({}))
                  if (resp.ok && out?.ok) {
                    ok = true
                  } else {
                    errMsg = out?.error || `HTTP ${resp.status}`
                  }
                } catch (pushErr) {
                  errMsg = String(pushErr?.message || pushErr)
                }

                const vIdx = nextVersions.findIndex((v) => v.accountId === accountId || v.rel === d.rel)
                if (ok) {
                  recordWorkPublishIdempotency(work.id, accountId, { status: 'draft_saved', rel: d.rel }, root)
                  pushedCount++
                  if (vIdx >= 0) nextVersions[vIdx] = { ...nextVersions[vIdx], draftStatus: 'draft_saved', error: '' }
                } else {
                  recordWorkPublishIdempotency(work.id, accountId, { status: 'failed', error: errMsg }, root)
                  failedAccounts.push({ accountId, error: errMsg })
                  if (vIdx >= 0) nextVersions[vIdx] = { ...nextVersions[vIdx], draftStatus: 'failed', error: errMsg }
                  appendStageLog(run.id, `[deliver] ${accountId} 推送草稿失败（已保留其余版本）：${errMsg}`)
                }
              }

              upsertWork({ ...work, platformVersions: nextVersions }, root)

              if (failedAccounts.length) {
                const failNames = failedAccounts.map((f) => `${f.accountId}(${f.error})`).join('；')
                partialOutcome = {
                  runStatus: pushedCount > 0 ? 'partial' : 'pending_action',
                  errorCode: 'partial_delivery',
                  errorMessage: pushedCount > 0
                    ? `已保存 ${pushedCount} 个账号草稿箱，另有 ${failedAccounts.length} 个未成功：${failNames}`
                    : `作品已保存至作品管理，但推送平台草稿箱未完成：${failNames}`,
                  errorSuggestion: '可在作品卡片或执行记录中仅对失败账号重新保存草稿',
                }
                markStageState(run.id, 'deliver', 'done', {
                  summary: pushedCount > 0 ? `部分成功（已推 ${pushedCount} 个，${failedAccounts.length} 个待重试）` : '作品已保存，草稿同步待处理',
                })
              } else {
                appendStageLog(run.id, `[deliver] 已幂等推送 ${pushedCount} 个平台草稿箱`)
                markStageState(run.id, 'deliver', 'done', { summary: `已推入 ${pushedCount} 个账号草稿箱` })
              }
            }
          }
        }
      }

      return { ok: true, ...(partialOutcome || {}), artifacts }
    } catch (e) {
      if (signal?.aborted) {
        return { ok: false, aborted: true, failedStage: currentStage }
      }
      const cls = classifyDelegationError(e?.message || e, e?.code || '')
      markStageState(run.id, currentStage, 'failed', { error: cls.message })
      appendStageLog(run.id, `[${currentStage}] 失败(${cls.code})：${cls.message}`)
      updateRun(run.id, { artifacts }, root)
      return {
        ok: false,
        failedStage: currentStage,
        errorCode: cls.code,
        errorMessage: cls.message,
        errorSuggestion: cls.suggestion,
        recoverable: cls.recoverable,
      }
    }
  }

  return { executeRun }
}
