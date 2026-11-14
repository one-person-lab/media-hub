/**
 * 视频结构蒸馏：把收编进来的爆款节奏（config/video-templates.json 里带 source+structure 的候选/在架条目），
 * 按「形式」聚成 20～30 种可复用结构，落到 config/video-structures.json。
 *
 * 为什么只按形式聚、不按题材聚：
 * 收编量出来的是节奏读数（时长/语速/平均拍长/钩子/最长停顿），题材（干货、观点、知识…）从逐字稿抄不回来，
 * 那是另一根轴（界面分类法，另行落）。所以这座结构库回答的是「照着哪一种拍法拍」，
 * 不是「拍什么」——和采集那一步的口径一致：抄节奏，不抄稿子。
 *
 * 聚类是确定性的分箱，不是黑盒 k-means：四个轴各几档，笛卡儿组合就是结构种类。
 * 100 条真实短片铺开，天然落在 20～30 个组合里；样本少的组合标 reusable:false，不拿来当模板地基。
 */
import { join } from 'node:path'
import { VIDEO_TPLS_REL, readJson, writeJson, platformCn } from './video-harvest-core.mjs'
import { genreLabel } from './video-genres.mjs'

const ROOT = join(import.meta.dirname, '..')
export const STRUCTURES_REL = 'config/video-structures.json'
/** 一个结构至少要有这么多条样本，才够格当「可复用模板地基」；单例只作记录，不进可复用池 */
export const MIN_SAMPLES = 2

// —— 四根分箱轴 ——
const durBin = (s) => (s < 60 ? 'short' : s <= 120 ? 'mid' : 'long')
const cpsBin = (c) => (c < 4 ? 'slow' : c <= 6 ? 'mid' : 'fast')
const beatBin = (b) => (b < 1.8 ? 'tight' : b <= 2.5 ? 'even' : 'loose')
const hookBin = (h) => (h <= 4 ? 'lite' : h <= 7 ? 'firm' : 'heavy')

const DUR = { short: '短口播', mid: '中口播', long: '长口播' }
const CPS = { slow: '慢速', mid: '中速', fast: '快节奏' }
const BEAT = { tight: '密切', even: '匀切', loose: '疏切' }
const HOOK = { lite: '轻钩子', firm: '稳钩子', heavy: '重钩子' }

const r1 = (n) => Math.round(n * 10) / 10

/** 从收编目录里挑出能蒸馏的对象：必须有 source（来源）和 structure（量出来的节奏）。
 *  那几条 Remotion 工程片（mh-tour 之类）没有 source，自然不进池子——它们已经是成片模板了，不用再蒸馏。 */
export function viralTemplates(templates) {
  return (Array.isArray(templates) ? templates : []).filter(
    (t) => t && t.source && t.source.noteId && t.structure && Number(t.structure.durationSec) > 0,
  )
}

function range(nums) {
  const a = nums.map(Number).filter((n) => !Number.isNaN(n))
  if (!a.length) return [0, 0]
  return [Math.min(...a), Math.max(...a)]
}

/**
 * 核心：候选/在架爆款 → 结构库。返回 { structures, sourceCount }。
 * 每条结构自带：命名、规格区间（时长/语速/拍长/钩子拍数/最长停顿）、样本清单、代表样本（热度最高的那条）、来源平台分布。
 */
export function distillStructures(templates, opt = {}) {
  const items = viralTemplates(templates)
  const minSamples = opt.minSamples ?? MIN_SAMPLES
  const groups = new Map()
  for (const t of items) {
    const st = t.structure
    const key = [durBin(st.durationSec), cpsBin(st.charsPerSec), beatBin(st.beatSec), hookBin(st.hookLines)].join('|')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(t)
  }

  const structures = []
  for (const [key, members] of groups) {
    const [dur, cps, beat, hook] = key.split('|')
    const heat = (m) => Number(m.source?.heat || 0)
    const sorted = members.slice().sort((a, b) => heat(b) - heat(a))
    const ref = sorted[0]
    const [d0, d1] = range(members.map((m) => m.structure.durationSec))
    const [c0, c1] = range(members.map((m) => m.structure.charsPerSec))
    const [b0, b1] = range(members.map((m) => m.structure.beatSec))
    const [h0, h1] = range(members.map((m) => m.structure.hookLines))
    const [g0, g1] = range(members.map((m) => m.structure.maxGap))
    const platforms = {}
    const genres = {}
    for (const m of members) {
      const cn = platformCn(m.source?.platform)
      platforms[cn] = (platforms[cn] || 0) + 1
      const g = m.genre || ''
      if (g) genres[g] = (genres[g] || 0) + 1
    }
    const topGenre = Object.entries(genres).sort((a, b) => b[1] - a[1])[0]?.[0] || ''
    const sampleCount = members.length
    structures.push({
      key: `st-${dur}-${cps}-${beat}-${hook}`,
      name: `${DUR[dur]}·${CPS[cps]}·${BEAT[beat]}·${HOOK[hook]}`,
      label: `${d0 === d1 ? `${d0}s` : `${d0}-${d1}s`} · ${r1(c0)}–${r1(c1)} 字/秒 · 每拍 ${r1(b0)}–${r1(b1)}s · 钩子 ${h0 === h1 ? h0 : `${h0}-${h1}`} 拍`,
      spec: {
        durationSec: [d0, d1],
        charsPerSec: [r1(c0), r1(c1)],
        beatSec: [r1(b0), r1(b1)],
        hookLines: [h0, h1],
        maxGap: [g0, g1],
      },
      samples: sorted.map((m) => m.key),
      sampleCount,
      reusable: sampleCount >= minSamples,
      reference: {
        key: ref.key,
        title: ref.source?.title || '',
        platformCn: platformCn(ref.source?.platform),
        heat: heat(ref),
        url: ref.source?.url || '',
      },
      platforms,
      genres,
      topGenre,
      topGenreLabel: genreLabel(topGenre),
    })
  }

  structures.sort((a, b) => b.sampleCount - a.sampleCount || a.key.localeCompare(b.key))
  return { structures, sourceCount: items.length, reusableCount: structures.filter((s) => s.reusable).length }
}

/** 写盘：只产出 config/video-structures.json 这一份新文件，绝不回写 video-templates.json——结构库靠 key 跟原条目 join，不污染原目录。 */
export function saveStructures(root, payload) {
  writeJson(root, STRUCTURES_REL, payload)
  return payload
}

/** 一键蒸馏：读目录 → 聚类 → 落盘。返回摘要，服务端和 CLI 都调它。 */
export function distillVideoStructures(root = ROOT) {
  const j = readJson(root, VIDEO_TPLS_REL)
  const { structures, sourceCount, reusableCount } = distillStructures(j.templates)
  const payload = {
    _说明:
      '视频结构库（蒸馏产物）：把收编爆款的节奏读数按「时长×语速×拍长×钩子」四轴分箱聚类，提炼成可复用拍摄结构。' +
      '每条结构靠 samples 里的 key 回连 config/video-templates.json 的原条目；题材分类（干货/观点/知识…）是另一根轴，不在这里。',
    generatedAt: new Date().toISOString(),
    sourceCount,
    reusableCount,
    structures,
  }
  saveStructures(root, payload)
  return payload
}

// 直接 `node scripts/video-distill-core.mjs` 跑一遍，打印摘要，不依赖服务进程
if (import.meta.url === `file://${process.argv[1]}`) {
  const p = distillVideoStructures(ROOT)
  console.log(`源样本 ${p.sourceCount} 条 → 提炼结构 ${p.structures.length} 种（可复用 ${p.reusableCount}）`)
  for (const s of p.structures) {
    console.log(
      `  ${s.reusable ? '✓' : '·'} ${s.name.padEnd(22)} ${s.label.padEnd(46)} 样本 ${String(s.sampleCount).padStart(2)}  代表：${s.reference.platformCn} ${s.reference.title.slice(0, 18)}`,
    )
  }
}
