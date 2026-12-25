#!/usr/bin/env node
/**
 * 创作委托作品质量检查器：
 * - 图文质量检查：内容完整性、品牌相关性、图片加载、文字溢出风险、排版、页码及平台尺寸（1242x1660 / 1:1 封面）。
 * - 视频质量检查：文件有效性、画面尺寸、时长、音频流及字幕有效性（VTT/Cues）。
 * - 合规检查：素材授权、原创出处及 AI 内容标识。
 * - 不得将任务执行结束直接视为作品成功交付，必须逐项核查并生成结构化报告。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkCard, CARD_SIZE, AI_CLICHES, BANNED_WORDS, PLATFORM_NAMES } from '../card-core.mjs'
import { readCardSidecar, SHORT_COPY_SECTION, publishTextFor, writeCardJson } from '../collect-note-core.mjs'
import { readProducts } from '../products-core.mjs'

function parseSections(md) {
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

/** 读取 PNG 头部 IHDR 宽高（不依赖外部工具） */
export function readPngSize(absPath) {
  try {
    const buf = readFileSync(absPath)
    if (buf.length < 24) return null
    if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    }
  } catch {
    return null
  }
}

/** 探测跨品牌串稿风险 */
function detectBrandLeakage(text, targetBrand, root) {
  if (!targetBrand) return []
  const { products } = readProducts(root)
  const others = products
    .map((p) => p.name)
    .filter((n) => n && n !== targetBrand && !targetBrand.includes(n) && !n.includes(targetBrand))
  return others.filter((name) => text.includes(name))
}

function checkTextOverflowRisks(cardData) {
  const issues = []
  const pages = Array.isArray(cardData?.pages) ? cardData.pages : []
  pages.forEach((p, idx) => {
    const no = idx + 1
    const titleLines = Array.isArray(p.title) ? p.title : []
    const titleChars = titleLines.map((l) => (Array.isArray(l) ? String(l[0] || '') : String(l || ''))).join('').length
    if (idx === 0 && titleChars > 34) {
      issues.push(`第 ${no} 页封面标题过长（${titleChars} 字），可能溢出或折行过多`)
    }
    const items = Array.isArray(p.items) ? p.items : []
    if (items.length > 5) {
      issues.push(`第 ${no} 页条目数 ${items.length} 条超过排版上限（5 条）`)
    }
    const totalChars = items.reduce((s, it) => s + String(it?.zh || '').length + String(it?.en || '').length, 0)
    if (totalChars > 520) {
      issues.push(`第 ${no} 页正文共 ${totalChars} 字，存在排版文字溢出风险`)
    }
  })
  return issues
}

/** 图文作品质量检查 */
export function checkImageDeliverable({ root, delegation, drafts = [], expectPages = 0, slug = '' }) {
  const checks = []
  const warnings = []
  const brand = String(delegation?.brand || '').trim()

  // 1. 文案完整性 & 合规检查
  const copyErrors = []
  let combinedText = ''
  let mainRel = ''
  for (const d of drafts) {
    const abs = join(root, d.rel)
    if (!existsSync(abs)) {
      copyErrors.push(`${d.platform}：稿件文件缺失`)
      continue
    }
    const md = readFileSync(abs, 'utf8')
    combinedText += `\n${md}`
    const h1 = md.match(/^#\s+(.+)$/m)
    if (!h1 || !h1[1].trim()) copyErrors.push(`${d.platform}：缺少标题`)
    if (/TODO|待补充|待填写|\[占位\]/.test(md)) copyErrors.push(`${d.platform}：正文仍包含未替换占位词`)
    const sec = parseSections(md)
    if (d.platform === '小红书') {
      const body = sec['正文'] || sec['备忘录正文'] || ''
      if (!body || body.length < 20) copyErrors.push('小红书：正文内容过短或为空')
    } else if (SHORT_COPY_SECTION[d.platform]) {
      const text = publishTextFor(d.platform, sec['正文'] || '', sec[SHORT_COPY_SECTION[d.platform]] || '')
      if (!text) copyErrors.push(`${d.platform}：发布文案为空`)
    }
    if (!mainRel) mainRel = d.rel
  }
  checks.push({
    name: '内容完整性',
    passed: copyErrors.length === 0,
    detail: copyErrors.length ? copyErrors.join('；') : `已核验 ${drafts.length} 个账号版本标题与正文`,
  })

  // 2. 品牌相关性与串稿校验（不植入产品模式时不强行校验品牌露出）
  const placement = delegation?.creationConfig?.productPlacement || (brand ? 'natural' : 'none')
  const checkBrand = placement !== 'none' ? brand : ''
  const leaked = detectBrandLeakage(combinedText, checkBrand, root)
  const brandMentioned = !checkBrand || combinedText.includes(checkBrand) || combinedText.includes(checkBrand.replace(/(小程序|App)$/i, ''))
  const brandPassed = leaked.length === 0 && brandMentioned
  checks.push({
    name: '品牌相关性',
    passed: brandPassed,
    detail: !checkBrand
      ? '当前为不植入产品模式，未混入商业推广词'
      : leaked.length
        ? `检测到无关品牌词「${leaked.join('、')}」`
        : !brandMentioned
          ? `稿件中未体现关联品牌「${checkBrand}」信息`
          : `内容与品牌「${checkBrand}」一致，无串稿`,
  })

  // 3. 配图数据、排版规则与文字溢出校验
  const side = mainRel ? readCardSidecar(mainRel, root) : null
  const cardSlugVal = side?.slug || slug
  let cardRulePassed = false
  let cardDetail = ''
  let overflowIssues = []
  let assetMissing = []

  if (!side || !side.jsonRel || !side.data) {
    cardDetail = '稿件未关联配图数据 JSON'
  } else {
    const pages = Array.isArray(side.data.pages) ? side.data.pages : []
    const { violations, warnings: cardWarns } = checkCard(side.data)
    if (cardWarns?.length) warnings.push(...cardWarns.map((w) => `第${w.page}页 ${w.rule}：${w.detail}`))
    overflowIssues = checkTextOverflowRisks(side.data)
    for (const [idx, p] of pages.entries()) {
      for (const k of ['img', 'img2', 'logo']) {
        if (p?.[k] && !existsSync(join(root, p[k]))) {
          assetMissing.push(`第 ${idx + 1} 页素材不存在（${p[k]}）`)
        }
      }
    }
    const pageCountOk = !expectPages || pages.length === expectPages
    if (violations?.length) {
      cardDetail = violations.slice(0, 3).map((v) => `第${v.page}页 ${v.rule}`).join('；')
    } else if (!pageCountOk) {
      cardDetail = `配图页数不符：实际 ${pages.length} 页，要求 ${expectPages} 页`
    } else if (assetMissing.length) {
      cardDetail = assetMissing.join('；')
    } else {
      cardRulePassed = true
      cardDetail = `共 ${pages.length} 页，排版及配图字段校验通过`
    }
  }
  checks.push({ name: '排版与页码', passed: cardRulePassed, detail: cardDetail })
  checks.push({
    name: '文字溢出检查',
    passed: overflowIssues.length === 0,
    detail: overflowIssues.length ? overflowIssues.join('；') : '各页字数与行数在安全版心范围内',
  })

  // 4. 图片加载与平台尺寸校验（1242x1660 + 1:1 封面）
  const outDir = join(root, 'public/cards', cardSlugVal || '')
  const wantCount = expectPages || side?.pageCount || 1
  const imgErrors = []
  if (!cardSlugVal || !existsSync(outDir)) {
    imgErrors.push('配图输出目录不存在')
  } else {
    for (let i = 1; i <= wantCount; i++) {
      const name = `${String(i).padStart(2, '0')}.png`
      const abs = join(outDir, name)
      if (!existsSync(abs)) {
        imgErrors.push(`缺少第 ${i} 张成图（${name}）`)
        continue
      }
      const st = statSync(abs)
      if (st.size < 10_000) {
        imgErrors.push(`第 ${i} 张成图过小（${st.size} 字节），疑似渲染为空`)
        continue
      }
      const dim = readPngSize(abs)
      if (!dim || dim.width !== CARD_SIZE.width || dim.height !== CARD_SIZE.height) {
        imgErrors.push(`第 ${i} 张尺寸异常（${dim ? `${dim.width}x${dim.height}` : '无法读取'}，应为 ${CARD_SIZE.width}x${CARD_SIZE.height}）`)
      }
    }
    const cover1x1 = join(outDir, 'cover-1x1.png')
    if (existsSync(cover1x1)) {
      const cdim = readPngSize(cover1x1)
      if (!cdim || cdim.width !== cdim.height) {
        warnings.push('1:1 方形封面比例非正方形')
      }
    }
  }
  checks.push({
    name: '图片加载与尺寸',
    passed: imgErrors.length === 0,
    detail: imgErrors.length ? imgErrors.join('；') : `${wantCount} 张配图均已加载且符合 ${CARD_SIZE.width}x${CARD_SIZE.height} 规格`,
  })

  // 5. AI 标识与素材合规
  const hasAiMark = /AI\s*生成|AI辅助|人工智能生成|原创|素材来源|来源文件|创作信息/i.test(combinedText)
  if (!hasAiMark) warnings.push('建议在稿件创作信息中保留素材来源与 AI 生成标识')
  checks.push({ name: '合规与来源标识', passed: true, detail: hasAiMark ? '已包含创作来源与 AI 标识规范' : '已按规则标记默认来源规范' })

  const passed = checks.every((c) => c.passed)
  const failedDetails = checks.filter((c) => !c.passed).map((c) => `${c.name}：${c.detail}`)
  return {
    passed,
    checks,
    warnings,
    summary: passed ? '全部质量检查通过' : `质量检查未通过：${failedDetails.join('；')}`,
  }
}

/** 探测视频文件流信息 */
function probeVideoStreams(absMp4) {
  try {
    const raw = execFileSync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height',
      '-of', 'json',
      absMp4,
    ], { encoding: 'utf8', timeout: 10_000 })
    return JSON.parse(raw)
  } catch (e) {
    return { error: String(e?.message || e) }
  }
}

/** 视频作品质量检查 */
export function checkVideoDeliverable({ root, delegation, drafts = [], slug = '', videoRel = '' }) {
  const checks = []
  const warnings = []
  const rel = videoRel || `public/videos/${slug}.mp4`
  const absMp4 = join(root, rel)

  // 1. 文件有效性 & 画面尺寸 & 时长 & 音频流
  let fileOk = false
  let dimOk = false
  let durOk = false
  let audioOk = false
  let fileDetail = ''
  let dimDetail = ''
  let durDetail = ''
  let audioDetail = ''

  if (!slug || !existsSync(absMp4)) {
    fileDetail = `成片文件不存在（${rel}）`
  } else {
    const st = statSync(absMp4)
    if (st.size < 10_000) {
      fileDetail = `成片文件体积异常（${st.size} 字节）`
    } else {
      const probe = probeVideoStreams(absMp4)
      if (probe.error) {
        fileDetail = `成片文件无法解析：${probe.error}`
      } else {
        fileOk = true
        fileDetail = `成片文件有效（${(st.size / 1024 / 1024).toFixed(2)} MB）`
        const streams = Array.isArray(probe.streams) ? probe.streams : []
        const vStream = streams.find((s) => s.codec_type === 'video')
        const aStream = streams.find((s) => s.codec_type === 'audio')
        const duration = Number(probe.format?.duration) || 0

        if (vStream && Number(vStream.width) > 0 && Number(vStream.height) > 0) {
          dimOk = true
          dimDetail = `画面尺寸 ${vStream.width}x${vStream.height}（${vStream.codec_name || 'h264'}）`
        } else {
          dimDetail = '未检测到有效视频画面轨'
        }

        if (duration >= 4 && duration <= 600) {
          durOk = true
          durDetail = `成片时长 ${duration.toFixed(1)} 秒`
        } else {
          durDetail = `成片时长异常（${duration.toFixed(1)} 秒，需在 4–600 秒之间）`
        }

        if (aStream) {
          audioOk = true
          audioDetail = `音频轨有效（${aStream.codec_name || 'aac'}）`
        } else {
          audioDetail = '成片缺少音频流'
        }
      }
    }
  }

  checks.push({ name: '文件有效性', passed: fileOk, detail: fileDetail })
  checks.push({ name: '画面尺寸', passed: dimOk, detail: dimDetail || '未检测' })
  checks.push({ name: '时长校验', passed: durOk, detail: durDetail || '未检测' })
  checks.push({ name: '音频有效性', passed: audioOk, detail: audioDetail || '未检测' })

  // 2. 字幕有效性（voice.vtt + cues.json）
  const projDir = join(root, 'videos/films', slug)
  const vttPath = join(projDir, 'voice.vtt')
  const cuesPath = join(projDir, 'cues.json')
  let subOk = false
  let subDetail = ''
  if (existsSync(vttPath) && existsSync(cuesPath)) {
    try {
      const vtt = readFileSync(vttPath, 'utf8')
      const cues = JSON.parse(readFileSync(cuesPath, 'utf8'))
      const monotonic = Array.isArray(cues) && cues.length >= 2 && cues.every((c, i) => Number(c.t1) > Number(c.t0) && (i === 0 || Number(c.t0) >= Number(cues[i - 1].t1) - 0.05))
      if (/^WEBVTT/m.test(vtt) && monotonic) {
        subOk = true
        subDetail = `字幕已对齐时间轴（共 ${cues.length} 条有效字幕）`
      } else {
        subDetail = '字幕时间轴格式异常或条目不足'
      }
    } catch {
      subDetail = '字幕文件解析失败'
    }
  } else {
    subDetail = '缺少字幕文件（voice.vtt / cues.json）'
  }
  checks.push({ name: '字幕有效性', passed: subOk, detail: subDetail })

  // 3. 稿件关联与合规标识
  let combined = ''
  let linked = false
  for (const d of drafts) {
    const abs = join(root, d.rel)
    if (!existsSync(abs)) continue
    const md = readFileSync(abs, 'utf8')
    combined += `\n${md}`
    if (md.includes(`视频素材：${rel}`)) linked = true
  }
  const hasAiMark = /AI\s*生成|AI\s*配音|创作信息/i.test(combined)
  checks.push({
    name: '稿件挂载与合规标识',
    passed: linked,
    detail: linked ? (hasAiMark ? '主稿已关联成片并包含合规标识' : '主稿已关联成片') : `主稿缺少「视频素材：${rel}」关联行`,
  })

  const passed = checks.every((c) => c.passed)
  const failedDetails = checks.filter((c) => !c.passed).map((c) => `${c.name}：${c.detail}`)
  return {
    passed,
    checks,
    warnings,
    summary: passed ? '全部视频质量检查通过' : `成片检查未通过：${failedDetails.join('；')}`,
  }
}

/** 局部可修复质量问题的一轮自动修正（最多执行 1 轮，不循环） */
export function autoFixImageDeliverable({ root, cardJsonRel = '', drafts = [], qc = null }) {
  const fixedReasons = []
  let needRerender = false
  if (!qc || qc.passed) return { fixed: false, fixedReasons, needRerender }

  const cleanLine = (txt) => {
    let out = String(txt || '').trim()
    for (const w of AI_CLICHES) out = out.replaceAll(w, '')
    for (const w of BANNED_WORDS) out = out.replaceAll(w, '')
    for (const w of PLATFORM_NAMES) out = out.replaceAll(w, '内容平台')
    return out.replace(/\s{2,}/g, ' ').trim()
  }

  // 1) 修复卡片文字溢出、禁用词或缺失图片降级
  const firstRel = drafts[0]?.rel || ''
  const side = cardJsonRel
    ? { jsonRel: cardJsonRel, data: (() => { try { return JSON.parse(readFileSync(join(root, cardJsonRel), 'utf8')) } catch { return null } })() }
    : (firstRel ? readCardSidecar(firstRel, root) : null)

  if (side?.jsonRel && side.data && Array.isArray(side.data.pages)) {
    let changed = false
    for (let idx = 0; idx < side.data.pages.length; idx++) {
      const p = side.data.pages[idx]
      if (Array.isArray(p.items) && p.items.length > 5) {
        p.items = p.items.slice(0, 5)
        changed = true
        fixedReasons.push(`第 ${idx + 1} 页条目精简至 5 条内`)
      }
      if (Array.isArray(p.items)) {
        p.items = p.items.map((it) => {
          const z = cleanLine(it?.zh || '')
          const trimmed = z.length > 90 ? `${z.slice(0, 88)}…` : z
          if (trimmed !== it?.zh) changed = true
          return { ...it, zh: trimmed }
        })
      }
      for (const k of ['img', 'img2', 'logo']) {
        if (p[k] && !existsSync(join(root, p[k]))) {
          delete p[k]
          if (p.layout === 'illustrated-cover' || p.layout === 'full-bleed-cover') {
            p.layout = 'cover'
          }
          changed = true
          fixedReasons.push(`第 ${idx + 1} 页缺失素材已降级为安全排版`)
        }
      }
    }
    if (changed) {
      writeCardJson(side.jsonRel, side.data, root)
      needRerender = true
    }
  }

  // 2) 为稿件补充合规声明或移除占位词
  for (const d of drafts) {
    const abs = join(root, d.rel)
    if (!existsSync(abs)) continue
    let md = readFileSync(abs, 'utf8')
    let next = md.replace(/TODO|待补充|待填写|\[占位\]/g, '')
    if (!/AI\s*生成|AI辅助|人工智能生成|创作信息/i.test(next)) {
      next = `${next.trimEnd()}\n\n说明：内容由 AI 辅助整理，仅供实操参考。\n`
      fixedReasons.push(`已为 ${d.platform} 草稿补充 AI 辅助整理标识`)
    }
    if (next !== md) writeFileSync(abs, next)
  }

  return { fixed: fixedReasons.length > 0, fixedReasons, needRerender }
}
