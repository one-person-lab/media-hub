import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  dropVideoTemplate,
  parseBeats,
  platformCn,
  promoteVideoCandidate,
  saveVideoCandidates,
  scriptDurationSec,
  structureFromScript,
  structureRejectReason,
  videoCandidate,
} from './video-harvest-core.mjs'
import { distillStructures, viralTemplates } from './video-distill-core.mjs'
import { VIDEO_GENRES, guessGenre, genreLabel } from './video-genres.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

/** 只拷一份 config 进临时目录：收编会整份重写 video-templates.json，测试不许碰真目录 */
function sandbox() {
  const root = join(tmpdir(), `video-harvest-${Math.random().toString(36).slice(2, 8)}`)
  mkdirSync(join(root, 'config'), { recursive: true })
  copyFileSync(join(ROOT, 'config/video-templates.json'), join(root, 'config/video-templates.json'))
  return { root, read: () => JSON.parse(readFileSync(join(root, 'config/video-templates.json'), 'utf8')) }
}

const SCRIPT = [
  '[0s] 你有没有这样的感觉',
  '[2s] 心里有很大的梦想',
  '[4s] 却没有精力把它们变成现实',
  '[8s] 你想做出一番成绩',
  '[12s] 却觉得连开始都很困难',
  '[20s] 好消息是你可以改变这种情况',
  '[24s] 懒惰不是身份它只是一个习惯',
].join('\n')

test('逐字稿 → 拍：只认 [Ns] 行，按时间排好，空行和散文都不算', () => {
  const beats = parseBeats(`前言不搭后语\n${SCRIPT}\n\n[6s] 补一拍`)
  assert.equal(beats.length, 8)
  assert.deepEqual(beats.map((b) => b.at).slice(0, 4), [0, 2, 4, 6])
  assert.equal(beats[beats.length - 1].text, '懒惰不是身份它只是一个习惯')
  assert.deepEqual(parseBeats('整段没有时间码'), [])
})

/** 抖音那条线转写与画面字幕会撞出同一句两遍，不去重就把字数翻倍、语速算成 6 字/秒的假读数 */
test('同一句写两遍（转写 + 画面字幕）只算一拍', () => {
  const dup = `${SCRIPT}\n[2s] 心里有很大的梦想\n[26s] 你有没有这样的感觉`
  const beats = parseBeats(dup)
  assert.equal(beats.length, 7, beats.map((b) => `${b.at}s ${b.text}`).join(' | '))
  assert.equal(scriptDurationSec(dup), 24)
})

test('量结构：时长、语速、平均拍长、开场钩子都是从时间码上算的', () => {
  const st = structureFromScript(SCRIPT)
  assert.equal(st.durationSec, 24)
  assert.equal(st.beats, 7)
  assert.equal(st.chars, 73)
  assert.equal(st.charsPerSec, 3)
  // 7 拍跨 24 秒：平均一拍 4 秒；最长一次停顿是 12s→20s 那处
  assert.equal(st.beatSec, 4)
  assert.equal(st.maxGap, 8)
  assert.equal(st.hookLines, 4)
  assert.equal(st.hookSec, 8)
  assert.equal(st.hookChars, 37)
  assert.equal(st.hookText, '你有没有这样的感觉 心里有很大的梦想 却没有精力把它们变成现实 你想做出一番成绩')
})

test('量不出来的就不收：不足 3 拍、没有时间码一律给 null', () => {
  assert.equal(structureFromScript(''), null)
  assert.equal(structureFromScript('[0s] 一句'), null)
  assert.equal(structureFromScript('[0s] 一\n[2s] 二'), null)
  assert.equal(videoCandidate({ id: 'x', script: '没有时间码的稿子' }), null)
})

/** 三道闸各挡一种真收进来过的脏数据：太短的切片、太长的直播、混了画面字的稿子。
 *  宁可跳过并说清原因，也不给库里挂一个说不圆的读数。 */
test('太短、太长、语速不可信：都拒收，且理由各说各的', () => {
  const tooShort = '[0s] 一二三\n[5s] 四五六\n[10s] 七八九'
  const tooLong = '[0s] 开场\n[200s] 中间\n[400s] 结尾'
  const line = (n) => '字'.repeat(150) + n
  const inflated = `[0s] ${line(1)}\n[20s] ${line(2)}\n[40s] ${line(3)}`
  for (const s of [tooShort, tooLong, inflated]) assert.equal(structureFromScript(s), null)

  assert.equal(structureRejectReason(SCRIPT), '')
  assert.match(structureRejectReason(tooShort), /只有 10 秒，太短/)
  assert.match(structureRejectReason(tooLong), /7 分钟/)
  assert.match(structureRejectReason(inflated), /混了画面字（算出来 11\.3 字\/秒）/)
  assert.match(structureRejectReason('没有时间码'), /时间点/)

  const s = sandbox()
  const r = saveVideoCandidates(
    [
      { id: 'short0001', platform: 'douyin', script: tooShort },
      { id: 'long000001', platform: 'douyin', script: tooLong },
      { id: 'fast000001', platform: 'douyin', script: inflated },
    ],
    { root: s.root },
  )
  assert.deepEqual(r.saved, [])
  assert.equal(r.skipped.map((x) => x.why).join('\n').match(/太短|分钟|画面字/g).length, 3)
})

test('收编：候选带来源读数和结构，没有 composition、没有小样地址', () => {
  const s = sandbox()
  const before = s.read().templates.length
  const r = saveVideoCandidates(
    [{ id: '7658123409198058815', platform: 'douyin', title: '某条口播', url: 'https://www.douyin.com/video/7658123409198058815', likes: '151.1万', heat: 1511000, script: SCRIPT }],
    { root: s.root },
  )
  assert.equal(r.saved.length, 1)
  assert.deepEqual(r.skipped, [])
  assert.equal(r.saved[0].key, 'viral-douyin-76581234')

  const t = s.read().templates.find((x) => x.key === 'viral-douyin-76581234')
  assert.equal(s.read().templates.length, before + 1)
  assert.equal(t.status, 'candidate')
  assert.ok(VIDEO_GENRES.some((g) => g.code === t.genre), '候选必须落在十分类里')
  assert.ok(!t.kind, '分类只走 genre 单轴，不再写 kind')
  assert.equal(t.composition, '')
  assert.ok(!t.poster && !t.preview && !t.render, '收编来的结构模板不该挂着成片地址')
  assert.equal(t.source.likes, '151.1万')
  assert.equal(t.source.heat, 1511000)
  assert.equal(t.structure.maxGap, 8)
  assert.match(t.label, /^24 秒口播 · 3 字\/秒 · 每拍 4 秒$/)
  assert.match(t.pick, /前 8 秒把钩子说完（37 字）/)
})

test('重收同一条笔记不入库；没逐字稿的跳过并说清为什么', () => {
  const s = sandbox()
  const item = { id: 'aaaabbbb1234', platform: 'douyin', script: SCRIPT, likes: '1万', heat: 10000 }
  assert.equal(saveVideoCandidates([item], { root: s.root }).saved.length, 1)
  const afterFirst = s.read().templates.length
  const again = saveVideoCandidates([item, { id: 'ccccdddd', platform: 'douyin', script: '没有时间码' }], { root: s.root })
  assert.deepEqual(again.saved, [])
  assert.equal(again.skipped.length, 2)
  assert.match(again.skipped[0].why, /库里已经收过/)
  assert.match(again.skipped[1].why, /时间点/)
  // 一条没收进来就不该动盘
  assert.equal(s.read().templates.length, afterFirst)
})

test('转正只收候选；删掉候选/在架/工程片都行，删到 default 会改指', () => {
  const s = sandbox()
  saveVideoCandidates([{ id: 'eeee1111', platform: 'douyin', script: SCRIPT, heat: 1 }], { root: s.root })
  const p = promoteVideoCandidate({ template: 'viral-douyin-eeee1111' }, { root: s.root })
  assert.equal(p.label, '24 秒口播 · 3 字/秒 · 每拍 4 秒')
  assert.equal(s.read().templates.find((t) => t.key === p.templateKey).status, 'active')

  // 转正只认候选：在架工程片不能重复转正
  assert.throws(() => promoteVideoCandidate({ template: 'mh-tour' }, { root: s.root }), /不在候选里/)

  // 已转正的收编条能删
  const d1 = dropVideoTemplate({ template: 'viral-douyin-eeee1111' }, { root: s.root })
  assert.equal(d1.templateKey, 'viral-douyin-eeee1111')
  assert.equal(s.read().templates.some((t) => t.key === 'viral-douyin-eeee1111'), false)

  // 候选也能删
  saveVideoCandidates([{ id: 'ffff2222', platform: 'douyin', script: SCRIPT, heat: 1 }], { root: s.root })
  dropVideoTemplate({ template: 'viral-douyin-ffff2222' }, { root: s.root })
  assert.equal(s.read().templates.some((t) => t.key === 'viral-douyin-ffff2222'), false)

  // 删到 default（mh-tour）：目录里摘掉，default 改指到仍在目录里的一条
  assert.equal(s.read().default, 'mh-tour')
  const d2 = dropVideoTemplate({ template: 'mh-tour' }, { root: s.root })
  assert.equal(d2.templateKey, 'mh-tour')
  const after = s.read()
  assert.equal(after.templates.some((t) => t.key === 'mh-tour'), false)
  assert.ok(after.default && after.templates.some((t) => t.key === after.default), 'default 要改指到仍在目录里的一条')

  assert.throws(() => dropVideoTemplate({ template: 'nope' }, { root: s.root }), /没有/)
})

/** 巨量创意是这次新加的采集源：key 前缀、来源平台中文都要正确，且和抖音走同一套量结构逻辑 */
test('巨量创意源：key 带 juliang 前缀，来源平台中文为「巨量创意」', () => {
  assert.equal(platformCn('juliang'), '巨量创意')
  assert.equal(platformCn('douyin'), '抖音')
  const c = videoCandidate({ id: '7711223344556677', platform: 'juliang', title: '某条巨量创意', url: 'https://cc.oceanengine.com/xxx', heat: 880000, script: SCRIPT })
  assert.equal(c.key, 'viral-juliang-77112233')
  assert.equal(c.source.platform, 'juliang')
  assert.equal(c.source.platformCn, '巨量创意')
  assert.equal(c.status, 'candidate')
})

test('蒸馏：收编条目按四轴分箱聚成结构，样本少的不算可复用，结果确定', () => {
  // 造一批跨分箱的收编条目：时长/语速/拍长/钩子各档都铺一点
  const mk = (k, dur, cps, beat, hookLines, heat, platform) => ({
    key: k,
    source: { platform, noteId: k, title: `t-${k}`, url: '', heat },
    structure: { durationSec: dur, beats: 10, chars: 100, charsPerSec: cps, beatSec: beat, maxGap: 4, hookSec: 8, hookChars: 30, hookLines },
  })
  const templates = [
    mk('a', 50, 5, 2, 6, 900, 'douyin'),
    mk('b', 55, 5.1, 2.1, 6, 800, 'juliang'),
    mk('c', 58, 4.9, 1.9, 5, 700, 'xiaohongshu'),
    mk('d', 90, 3, 2.2, 3, 600, 'douyin'),
    mk('e', 95, 3.1, 2.3, 3, 500, 'juliang'),
    mk('f', 200, 7, 1.5, 8, 400, 'douyin'), // 这一档只 1 条
  ]
  const { structures, sourceCount, reusableCount } = distillStructures(templates)
  assert.equal(sourceCount, 6)
  // 6 条铺出 3 个分箱组合（前两条 + 第三凑成一档三例、d/e 一档、f 单例）
  assert.ok(structures.length >= 3 && structures.length <= 6, `结构数应在 3-6 之间，实际 ${structures.length}`)
  // 单例那条（f，长·快·密切·重钩）不足 2 条样本，不可复用
  const lone = structures.find((s) => s.key === 'st-long-fast-tight-heavy')
  assert.ok(lone, 'f 那档应独立成结构')
  assert.equal(lone.sampleCount, 1)
  assert.equal(lone.reusable, false)
  // 可复用结构数 = 总数 - 单例
  assert.equal(reusableCount, structures.length - 1)
  // 每条结构都带样本、规格区间、代表样本、平台分布
  for (const s of structures) {
    assert.ok(s.samples.length >= 1)
    assert.ok(s.spec.durationSec[0] <= s.spec.durationSec[1])
    assert.ok(s.reference.key && s.reference.platformCn)
    assert.ok(Object.keys(s.platforms).length >= 1)
    assert.match(s.name, /(短|中|长)口播·(慢速|中速|快节奏)·(密切|匀切|疏切)·(轻|稳|重)钩子/)
  }
  // 确定性：跑两遍结果一致
  const again = distillStructures(templates)
  assert.deepEqual(again.structures, structures)
  // 默认按样本数降序排，样本最多的结构排最前
  assert.ok(structures[0].sampleCount >= structures[structures.length - 1].sampleCount)
})

test('蒸馏只认带 source+structure 的收编条目，工程片不进池', () => {
  const templates = [
    { key: 'mh-tour', composition: 'X', status: 'ready' }, // 工程片，无 source
    { key: 'v1', source: { platform: 'douyin', noteId: 'v1' }, structure: { durationSec: 60, charsPerSec: 5, beatSec: 2, hookLines: 6 } },
  ]
  assert.equal(viralTemplates(templates).length, 1)
  const { structures } = distillStructures(templates)
  assert.equal(structures.length, 1)
  assert.deepEqual(structures[0].samples, ['v1'])
})

/** 10 类题材是视频模板的主分类轴，定死在这；判类器按关键词落，兜底到最泛的干货分享 */
test('题材轴：10 类齐全，guessGenre 按关键词判、兜底 01', () => {
  assert.equal(VIDEO_GENRES.length, 10)
  assert.deepEqual(VIDEO_GENRES.map((g) => g.code), ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'])
  assert.equal(guessGenre('三款耳机横评实测对比', '今天做个开箱测评'), '06')
  assert.equal(guessGenre('零基础怎么用剪映做片头', '手把手教你操作'), '04')
  assert.equal(guessGenre('我创业踩过的五个坑', '过来人复盘'), '07')
  assert.equal(guessGenre('一段没有题材信号的标题', ''), '01', '无信号兜底到最泛的干货分享')
  assert.equal(genreLabel('02'), '观点输出')
})

test('蒸馏结构带题材分布：同组样本的题材计数合并，topGenre 取最多', () => {
  const templates = [
    { key: 'a', source: { platform: 'douyin', noteId: 'a' }, structure: { durationSec: 60, charsPerSec: 5, beatSec: 2, hookLines: 6 }, genre: '01' },
    { key: 'b', source: { platform: 'juliang', noteId: 'b' }, structure: { durationSec: 62, charsPerSec: 5.1, beatSec: 2.1, hookLines: 6 }, genre: '01' },
    { key: 'c', source: { platform: 'douyin', noteId: 'c' }, structure: { durationSec: 64, charsPerSec: 4.9, beatSec: 1.9, hookLines: 5 }, genre: '02' },
  ]
  const { structures } = distillStructures(templates)
  assert.equal(structures.length, 1)
  const s = structures[0]
  assert.deepEqual(s.genres, { '01': 2, '02': 1 })
  assert.equal(s.topGenre, '01')
  assert.equal(s.topGenreLabel, '干货分享')
  assert.equal(s.platforms['巨量创意'], 1)
})
