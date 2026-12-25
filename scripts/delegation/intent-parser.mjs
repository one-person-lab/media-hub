#!/usr/bin/env node
/**
 * 自然语言创作意图解析器：
 * - 从用户的自然语言创作目标中提取品牌、内容形式、内容类型、产品植入方式、创作频次、发布平台、模板与交付方式。
 * - 先走零延迟确定性规则匹配；在线且允许模型增强时再由本地智能体补充细腻度（绝不覆盖确定性事实，也不编造不存在的品牌或账号）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readProducts } from '../products-core.mjs'
import { readAccounts as readAccountEntries } from '../accounts-core.mjs'
import { readGroups } from '../account-groups-core.mjs'

function readJsonSafe(path, fallback = null) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

function parseTimeFromText(text) {
  const m = text.match(/([01]?\d|2[0-3])\s*[:：点]\s*([0-5]?\d)?/)
  if (!m) return ''
  const hh = String(Number(m[1])).padStart(2, '0')
  const mm = m[2] ? String(Number(m[2])).padStart(2, '0') : '00'
  return `${hh}:${mm}`
}

function matchBrand(text, products = []) {
  const lower = text.toLowerCase()
  for (const p of products) {
    const name = String(p?.name || '').trim()
    if (!name) continue
    const short = name.replace(/(小程序|App|工具)$/i, '').trim()
    if (lower.includes(name.toLowerCase()) || (short.length >= 2 && lower.includes(short.toLowerCase()))) {
      return name
    }
  }
  return ''
}

function matchContentType(text) {
  const rules = [
    ['清单合集', /清单|合集|盘点|汇总|推荐榜|必备|大合集|Top/i],
    ['实用教程', /教程|步骤|手把手|指南|怎么用|如何上手|实操/],
    ['场景故事', /故事|经历|聚会现场|亲历|真实场景|案例|那晚/],
    ['观点共鸣', /观点|思考|为什么|误区|本质|共鸣|避坑|吐槽/],
    ['知识科普', /科普|原理|拆解|解析|入门|一文读懂/],
    ['产品种草', /种草|安利|好物|体验测评|亮点介绍|产品推荐|宣传/],
  ]
  for (const [ct, re] of rules) {
    if (re.test(text)) return ct
  }
  return '知识科普'
}

function matchVisualTemplate(root, form, contentType) {
  if (form === 'video') {
    const doc = readJsonSafe(join(root, 'config/video-templates.json'), { templates: [] })
    const list = Array.isArray(doc?.templates) ? doc.templates : []
    return list[0]?.key || ''
  }
  const doc = readJsonSafe(join(root, 'config/card-templates.json'), { templates: [], default: 'n-knowledge' })
  const list = (Array.isArray(doc?.templates) ? doc.templates : []).filter(
    (t) => (!t.status || t.status === 'active') && t.kind !== 'reference',
  )
  const map = {
    '清单合集': ['listicle', 'tutorial'],
    '实用教程': ['tutorial', 'listicle'],
    '场景故事': ['story', 'view'],
    '观点共鸣': ['view', 'story'],
    '产品种草': ['review', 'listicle'],
    '知识科普': ['knowledge', 'data'],
  }
  const prefs = map[contentType] || ['knowledge']
  for (const ct of prefs) {
    const hit = list.find((t) => t.contentType === ct)
    if (hit) return hit.key
  }
  return doc?.default || list[0]?.key || ''
}

function matchAccounts({ text, brand, root }) {
  const entries = readAccountEntries(root)
  const groups = readGroups(root)
  const platformHints = [
    ['小红书', /小红书|xhs|笔记/i],
    ['抖音', /抖音|douyin/i],
    ['公众号', /公众号|微信文章|公号/i],
    ['快手', /快手/i],
    ['视频号', /视频号/i],
  ]
  const wantedPlatforms = platformHints.filter(([, re]) => re.test(text)).map(([p]) => p)
  const brandGroup = brand
    ? groups.find((g) => g.name && (brand.includes(g.name) || g.name.includes(brand.replace(/(小程序|App)$/i, ''))))
    : null

  const picked = []
  for (const plat of wantedPlatforms) {
    const candidates = entries.filter((a) => a.platform === plat)
    if (!candidates.length) continue
    if (brandGroup) {
      const groupMatch = candidates.find((a) => a.group === brandGroup.id)
      if (groupMatch) {
        picked.push(groupMatch.id)
        continue
      }
    }
    picked.push(candidates[0].id)
  }
  return [...new Set(picked)]
}

/** 根据自然语言输入快速识别创作配置建议 */
export async function parseCreationIntent({ prompt, root, executor = null, useLlm = false } = {}) {
  const text = String(prompt || '').trim()
  if (!text) {
    return { ok: false, error: '请输入想要创作的内容描述' }
  }

  const { products } = readProducts(root)
  const brand = matchBrand(text, products)
  const form = /短视频|视频|口播|vlog|拍一条|拍个视频/i.test(text) ? 'video' : 'image'
  const explicitNone = /不植入|不带货|纯干货|纯分享|无品牌/.test(text)
  const explicitFocused = /重点宣传|主打|卖点|产品种草|推广|宣传/.test(text)
  const productPlacement = explicitNone
    ? 'none'
    : !brand
      ? 'none'
      : /自然植入|顺便|带出|结合/.test(text)
        ? 'natural'
        : explicitFocused
          ? 'focused'
          : 'natural'

  const contentType = matchContentType(text)
  const creationMethod = /仿写|参考|同款|对标/.test(text)
    ? 'reference'
    : /改编|改写|转图文|转视频/.test(text)
      ? 'adapt'
      : 'original'

  const isRecurring = /每天|每日|每周|每\s*\d+\s*天|隔天|定时|长期|日更|周更|定期/.test(text)
  const executionMode = isRecurring ? 'recurring' : 'once'

  let freqType = 'daily'
  let intervalDays = 2
  let days = [1, 2, 3, 4, 5, 6, 7]
  const intervalMatch = text.match(/每\s*(\d+)\s*天/)
  if (intervalMatch) {
    freqType = 'interval'
    intervalDays = Math.max(1, Math.min(30, Number(intervalMatch[1]) || 2))
  } else if (/每周|周[一二三四五六日天]/.test(text)) {
    freqType = 'weekly'
    const mapDow = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 }
    const hits = [...text.matchAll(/周([一二三四五六日天])/g)].map((m) => mapDow[m[1]]).filter(Boolean)
    if (hits.length) days = [...new Set(hits)].sort((a, b) => a - b)
    else days = [1, 3, 5]
  }
  const timeStr = parseTimeFromText(text) || '09:00'

  const accounts = matchAccounts({ text, brand, root })
  const deliveryMode = /草稿箱|推送|同步到|发文/.test(text) && accounts.length
    ? 'platform_draft'
    : accounts.length && /小红书|抖音|公众号|快手|视频号/.test(text)
      ? 'platform_draft'
      : 'studio'

  const templateKey = matchVisualTemplate(root, form, contentType)
  const brandShort = brand ? brand.replace(/(小程序|App)$/i, '') : ''
  const defaultTitle = [
    brandShort || text.replace(/[，。！？、]/g, ' ').trim().slice(0, 10),
    contentType,
    form === 'video' ? '视频' : '图文',
  ].filter(Boolean).join(' · ').slice(0, 22)

  const recommendation = {
    name: defaultTitle || '新创作委托',
    goal: text,
    executionMode,
    brand,
    form,
    frequency: executionMode === 'recurring'
      ? { type: freqType, at: [timeStr], days, intervalDays, timezone: 'Asia/Shanghai' }
      : { type: 'once', at: [], days: [], intervalDays: 1, timezone: 'Asia/Shanghai' },
    creationConfig: {
      creationMethod,
      contentType,
      productPlacement,
      contentTemplateKey: contentType,
      singleTopic: executionMode === 'once' ? text.slice(0, 48) : '',
    },
    template: form === 'video'
      ? { mode: templateKey ? 'manual' : 'auto', videoTemplateKey: templateKey, key: '' }
      : { mode: templateKey ? 'manual' : 'auto', key: templateKey, pages: 5, includeClosing: productPlacement !== 'none' },
    accounts,
    deliveryMode,
    topicMode: executionMode === 'once' ? 'single_topic' : 'auto',
    highlights: [
      executionMode === 'recurring' ? '周期自动创作' : '单次创作（可再转周期）',
      form === 'video' ? '短视频' : '图文卡片',
      contentType,
      productPlacement === 'none' ? '不植入产品' : `${brandShort} · ${productPlacement === 'focused' ? '重点宣传' : '自然植入'}`,
      deliveryMode === 'platform_draft' ? '保存到作品管理并推送草稿箱' : '仅保存到作品管理',
    ],
  }

  // 可选本地 LLM 微调：只微调标题与单篇主题，不违背已命中确定性平台/品牌
  if (useLlm && executor?.generateText) {
    try {
      const online = executor.checkOnline?.('auto')
      if (online?.online) {
        const res = await executor.generateText({
          system: '提取一个 14 字以内的中文任务名称和一句 24 字以内的具体选题角度，只返回 JSON：{"name":"任务名","singleTopic":"具体选题"}',
          user: text,
          timeoutMs: 12_000,
        })
        if (res?.ok && res.text) {
          const m = res.text.match(/\{[\s\S]*\}/)
          if (m) {
            const parsed = JSON.parse(m[0])
            if (parsed?.name) recommendation.name = String(parsed.name).trim().slice(0, 22)
            if (parsed?.singleTopic && executionMode === 'once') {
              recommendation.creationConfig.singleTopic = String(parsed.singleTopic).trim().slice(0, 48)
            }
          }
        }
      }
    } catch {}
  }

  return { ok: true, recommendation }
}
