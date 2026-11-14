import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as core from './work-score-core.mjs'
import {
  fold, median, buildBaseline, scoreData, assertBlind, blindPrompt, parseBlindScore,
  combineScore, readPrediction, calibrationSignal, A_FULL, B_FULL, B_DIMS,
} from './work-score-core.mjs'

const art = (over = {}) => ({
  id: 'a1', title: '一桌人没话说的时候，掏出手机就能玩',
  date: '2026-11-01', account: '小红书', status: 'published',
  body: '六个人围着桌子，谁都没先开口。读一道题，做过的人自己举手。',
  copy: '', tags: ['聚会'], firstComment: '下次吃饭别再各刷各的',
  metrics: { views: 100, likes: 10, collects: 5, comments: 2, shares: 1, follows: 1 },
  card: { pageCount: 3, urls: ['/cards/a1/01.png'], data: [{ zh: '第一页' }, { zh: '第二页' }, { zh: '第三页' }] },
  ...over,
})

test('折算表五档边界：1.5 / 1.2 / 0.8 / 0.5 / 0', () => {
  assert.equal(fold(1.5), 1)
  assert.equal(fold(1.2), 0.85)
  assert.equal(fold(0.8), 0.65)
  assert.equal(fold(0.5), 0.47)
  assert.equal(fold(0.49), 0.3)
  assert.equal(A_FULL, 60)
  assert.equal(B_FULL, 40)
})

test('中位数奇偶与空数组', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 3, 2]), 2.5)
  assert.equal(median([]), null)
})

test('基线不足 5 篇不给分；够了才算中位数', () => {
  const rows = Array.from({ length: 4 }, (_, i) => art({ id: `a${i}`, date: `2026-11-0${i + 1}` }))
  assert.equal(buildBaseline(rows), null)
  const six = Array.from({ length: 6 }, (_, i) => art({ id: `b${i}`, date: `2026-11-0${i + 1}`, metrics: { views: 100 + i * 10, likes: 10, collects: 5, comments: 2, shares: 1, follows: 1 } }))
  const base = buildBaseline(six)
  assert.equal(base.sampleCount, 6)
  assert.equal(base.views, 125)
  assert.ok(base.interact > 0 && base.collect > 0)
})

test('只取近 10 篇；0 是已观测，空值不是', () => {
  const rows = Array.from({ length: 12 }, (_, i) => art({
    id: `c${i}`, date: `2026-10-${String(i + 1).padStart(2, '0')}`,
    metrics: { views: 100 + i, likes: 10, collects: 0, comments: null, shares: undefined, follows: 1 },
  }))
  const base = buildBaseline(rows)
  assert.equal(base.sampleCount, 10)
  assert.equal(base.views, 106.5)
  assert.equal(base.collect, 0)
  assert.equal(base.interact, null)
  assert.equal(base.share, null)
})

test('互动基线按每篇完整互动率取中位数，不混合点赞率和评论率', () => {
  const rows = [
    { views: 100, likes: 10, comments: 0 },
    { views: 200, likes: 0, comments: 20 },
    { views: 100, likes: 20, comments: 20 },
    { views: 100, likes: 90, comments: null },
    { views: 100, likes: null, comments: 90 },
  ].map((metrics) => art({ metrics }))
  assert.equal(buildBaseline(rows).interact, 0.1)
})

test('零曝光计入样本但不能作率分母；缺数和无效数字不计入', () => {
  const rows = [0, 0, 100, 200, 300, null, undefined, -1, NaN, Infinity, '100']
    .map((views) => art({ metrics: { views, likes: 0, comments: 0 } }))
  const base = buildBaseline(rows)
  assert.ok(base, '五篇有效曝光读数必须能建立基线')
  assert.equal(base.sampleCount, 5)
  assert.equal(base.views, 100)
  assert.equal(base.interact, 0)
  const zero = buildBaseline(Array.from({ length: 5 }, () => art({ metrics: { views: 0, likes: 20, comments: 20 } })))
  assert.equal(zero.views, 0)
  assert.equal(zero.interact, null)
  assert.equal(scoreData({ views: 100, likes: 10, comments: 10 }, zero), null)
})

test('目标互动同口径，任一分子缺数就保留不可比较', () => {
  const base = { sampleCount: 5, views: 100, interact: 0.1 }
  const equal = scoreData({ views: 100, likes: 10, comments: 0 }, base)
  assert.equal(equal.weight, 30)
  assert.equal(equal.point, 19.5) // 两维均为基线的 1 倍，各得 65%
  const incomplete = scoreData({ views: 100, likes: 10, comments: null }, base)
  assert.equal(incomplete.weight, 15)
  assert.ok(incomplete.missing.includes('互动表现'))
})

test('目标零读数可评分，零基线不可除；非法基线不能制造分数', () => {
  const base = { sampleCount: 5, views: 100, interact: 0.1, collect: 0.1, follow: 0.1, share: 0.1 }
  const zeroRates = scoreData({ views: 100, likes: 0, comments: 0, collects: 0, follows: 0, shares: 0 }, base)
  assert.equal(zeroRates.weight, 60)
  assert.equal(zeroRates.point, 23.3)
  const zeroViews = scoreData({ views: 0, likes: 20, comments: 20, collects: 20 }, base)
  assert.equal(zeroViews.weight, 15)
  assert.equal(zeroViews.point, 4.5)
  for (const bad of [0, null, undefined, -1, NaN, Infinity, '100']) {
    assert.equal(scoreData({ views: 100 }, { sampleCount: 5, views: bad }), null)
  }
})

test('A 段：缺维度不计入，满分随已评权重缩水', () => {
  const base = { sampleCount: 5, views: 100, interact: 0.1, collect: 0.05, follow: 0.01, share: 0.01 }
  const full = scoreData({ views: 200, likes: 40, collects: 20, comments: 4, shares: 4, follows: 4 }, base)
  assert.equal(full.weight, 60)
  assert.equal(full.missing.length, 0)
  assert.ok(full.point > 50)
  const thin = scoreData({ views: 200 }, base)
  assert.equal(thin.weight, 15)
  assert.equal(thin.missing.length, 4)
  assert.ok(thin.point <= 15)
  assert.equal(scoreData({}, base), null)
  assert.equal(scoreData({ views: 200 }, null), null)
})

test('盲评输入只看稿件：真实读数一个都不许带进去', () => {
  const a = art({ metrics: { views: 99999, likes: 8888 }, dataState: 'filled' })
  const { user } = blindPrompt(a)
  assert.equal(user.includes('99999'), false)
  assert.equal(user.includes('8888'), false)
  assert.equal(user.includes('filled'), false)
  assert.equal(user.includes('小红书'), false)
  assert.equal(user.includes('2026-11-01'), false)
  assert.ok(user.includes('一桌人没话说'))
  assert.throws(() => assertBlind('这篇的实际表现是播放量 223'), /盲评输入/)
  assert.equal(assertBlind('只评内容本身，给 0 到满分的整数分'), true)
})

test('自检答案与机械齐备字段不影响实际盲评输入', () => {
  const before = blindPrompt(art())
  const after = blindPrompt(art({
    topicCheck: '自检答案写满四条', tags: ['新增话题'], firstComment: '首评已经填写',
    card: { pageCount: 10, urls: ['/a.png', '/b.png'] },
  }))
  assert.deepEqual(after, before)
  assert.deepEqual(B_DIMS.map((d) => d.key), ['topic', 'hook', 'structure', 'value', 'finish'])
  assert.equal(B_FULL, 40)
  assert.match(before.user, /受众|读者.*问题/)
  assert.match(before.user, /重复/)
  assert.match(before.user, /视觉.*音频.*未评估/)
})

test('解析盲评：越界、缺维、非 JSON 都按没证据处理', () => {
  const ok = parseBlindScore(JSON.stringify({ dims: B_DIMS.map((d, i) => ({ key: d.key, score: Math.min(i + 3, d.weight), evidence: `稿件第 ${i + 1} 页` })) }))
  assert.equal(ok.weight, 40)
  assert.equal(ok.missing.length, 0)
  assert.equal(ok.point, 23)
  assert.equal(parseBlindScore('不是 JSON'), null)
  const wrapped = parseBlindScore('```json\n' + JSON.stringify({ dims: [{ key: 'hook', score: 9, evidence: '标题具体' }] }) + '\n```')
  assert.equal(wrapped.weight, 10)
  assert.equal(wrapped.missing.length, 4)
  const bad = parseBlindScore(JSON.stringify({ dims: [{ key: 'hook', score: 99, evidence: 'x' }] }))
  assert.equal(bad, null) // 唯一一维还越界，等于没分
})

test('总分按已评权重折算，缺 3 维以上不给高置信度', () => {
  const both = combineScore({ data: { point: 48, weight: 60, missing: [], note: '' }, quality: { point: 32, weight: 40, missing: [], dims: [] } })
  assert.equal(both.total, 80)
  assert.equal(both.confidence, '高')
  assert.equal(both.usable, true)
  assert.equal(both.dataPercent, 80)
  assert.equal(both.qualityPercent, 80)
  const onlyB = combineScore({ quality: { point: 28, weight: 40, missing: ['受众与题意'], dims: [] } })
  assert.equal(onlyB.dataPercent, null)
  assert.equal(onlyB.qualityPercent, 70)
  assert.equal(onlyB.total, 70)
  assert.equal(onlyB.confidence, '低') // A 段整段缺，等于缺 5 维
  assert.equal(onlyB.usable, false)
  assert.equal(combineScore().total, null)
})

test('发前预测只认稿里真写过的段，没有就不补', () => {
  assert.equal(readPrediction('# 稿\n\n## 正文\n没有预测'), null)
  const p = readPrediction('# 稿\n\n## 发前预测\n- 预期总分：72\n- 预期互动动机：收藏型\n- 写下时间：2026-11-01 20:00\n\n## 正文\n后面还有内容')
  assert.deepEqual(p, { score: 72, motive: '收藏型', committedAt: '2026-11-01 20:00', fingerprint: '' })
  assert.equal(readPrediction('## 发前预测\n- 预期总分：\n- 写下时间：2026-11-01').score, null)
})

const sample = (day, actualDataPercent = 75, over = {}) => ({
  date: `2026-11-${String(day).padStart(2, '0')}`, reconstructed: false,
  predictedScore: 60, actualDataPercent, ...over,
})

test('校准只收数据百分比，按日期正序检查最后连续三次至少 25% 同向偏差', () => {
  const samples = [sample(3, 90), sample(2, 80), sample(1)]
  const hit = calibrationSignal(samples)
  assert.equal(hit.pool, 3)
  assert.equal(hit.streak, 3)
  assert.equal(hit.direction, 'high')
  assert.equal(hit.suggestBump, true)
  assert.match(hit.note, /重打分/)
  assert.equal(calibrationSignal([...samples, sample(4, 45)]).streak, 1)
  // 新日期的小偏差必须终止连续；不能按传入的倒序得到三连。
  assert.equal(calibrationSignal([sample(4, 61), ...samples]).streak, 0)
  const reconstructed = calibrationSignal(samples.map((s) => ({ ...s, reconstructed: true })))
  assert.equal(reconstructed.pool, 0)
  assert.equal(reconstructed.suggestBump, false)
  assert.match(reconstructed.note, /不计入校准/)
})

test('旧合分字段不能进入校准，缺实际值及小偏差均打断连续', () => {
  const legacy = [1, 2, 3].map((day) => sample(day, undefined, { actualDataPercent: undefined, actualScore: 90 }))
  assert.equal(calibrationSignal(legacy).pool, 0)
  assert.equal(calibrationSignal(legacy).suggestBump, false)
  for (const actual of [null, undefined, 60, 60.01, 74.99, -1, Infinity, NaN, '90', 101]) {
    const middle = sample(3, actual, { actualDataPercent: actual })
    const result = calibrationSignal([sample(5), sample(4), middle, sample(2), sample(1)])
    assert.equal(result.streak, 2, `中间值 ${actual} 不应被过滤后接成连续`)
    assert.equal(result.suggestBump, false)
  }
  assert.equal(calibrationSignal([1, 2, 3].map((day) => sample(day, 60.001))).streak, 0)
})

test('校准丢弃无效日期和回溯，不把它们计入顺序；分数边界为百分制', () => {
  const rows = [sample(1), sample(2), sample(3), sample(4, 60, { reconstructed: true }), sample(5, 60, { date: '2026-02-30' })]
  assert.equal(calibrationSignal(rows).streak, 3)
  for (const date of ['', undefined, 'garbage', '2026-13-01', '2026-11-01 25:00']) {
    assert.equal(calibrationSignal([sample(1, 90, { date })]).pool, 0)
  }
  const low = calibrationSignal([1, 2, 3].map((day) => sample(day, 45)))
  assert.equal(low.direction, 'low')
  assert.equal(low.suggestBump, true)
  assert.equal(calibrationSignal([sample(1, 0, { predictedScore: 0 })]).streak, 0)
  assert.equal(calibrationSignal([sample(1, 1, { predictedScore: 0 })]).streak, 1)
  for (const predictedScore of [null, -1, 101, NaN, Infinity, '60']) {
    assert.equal(calibrationSignal([sample(1, 90, { predictedScore })]).pool, 0)
  }
})

test('缓存键是实际盲评输入、rubric 版本和模型的 SHA-256', async () => {
  assert.equal(typeof core.blindCacheKey, 'function')
  const key = await core.blindCacheKey({ user: '正文', system: '规则' }, 'model-a', 'rubric-test')
  const expected = createHash('sha256').update('["rubric-test","model-a","规则","正文"]').digest('hex')
  assert.equal(key, `sha256:${expected}`)
  assert.equal(key, await core.blindCacheKey({ system: '规则', user: '正文' }, 'model-a', 'rubric-test'))
  assert.notEqual(key, await core.blindCacheKey({ system: '规则', user: '修改正文' }, 'model-a', 'rubric-test'))
  assert.notEqual(key, await core.blindCacheKey({ system: '修改规则', user: '正文' }, 'model-a', 'rubric-test'))
  assert.notEqual(key, await core.blindCacheKey({ system: '规则', user: '正文' }, 'model-b', 'rubric-test'))
  assert.notEqual(key, await core.blindCacheKey({ system: '规则', user: '正文' }, 'model-a', 'rubric-next'))
})

test('同 id 跨平台不同正文不能共用缓存，非盲评字段变化无需重评', async () => {
  assert.equal(typeof core.blindCacheKey, 'function')
  const key = await core.blindCacheKey(blindPrompt(art()), 'model-a')
  assert.notEqual(key, await core.blindCacheKey(blindPrompt(art({ account: '公众号', body: '完全不同的平台正文' })), 'model-a'))
  assert.equal(key, await core.blindCacheKey(blindPrompt(art({ id: 'another', account: '公众号', metrics: { views: 10000 } })), 'model-a'))
  assert.notEqual(key, await core.blindCacheKey(blindPrompt(art({ card: { data: { pages: [{ title: '新增图卡文字' }] } } })), 'model-a'))
})

test('百分比独立计算，缺数不当 0，零得分是真实 0%', () => {
  assert.equal(core.scorePercent({ point: 0, weight: 15 }), 0)
  assert.equal(core.scorePercent({ point: 9.75, weight: 15 }), 65)
  for (const segment of [null, {}, { point: null, weight: 10 }, { point: 0, weight: 0 }, { point: 20, weight: 10 }]) {
    assert.equal(core.scorePercent(segment), null)
  }
})

test('预测日期不能缺失、越界或自动滚到下月', () => {
  for (const date of ['', 'yesterday', '2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-11-01 24:00']) {
    assert.equal(readPrediction(`## 发前预测\n- 预期总分：72\n- 写下时间：${date}`), null, date)
  }
  for (const date of ['2024-02-29', '2026-11-01 20:00', '2026-11-01T20:00:00.000Z', '2026-11-01T20:00:00+08:00']) {
    assert.equal(readPrediction(`## 发前预测\n- 预期总分：72\n- 写下时间：${date}`).committedAt, date)
  }
})

test('发前预测追加后不可改：已有该段再提交一律原样返回', () => {
  const md = '# 稿\n\n## 正文\n内容'
  const first = core.commitPrediction(md, { score: 72, motive: '收藏型：给清单', committedAt: '2026-11-01 20:00', contentHash: 'sha256:aa' })
  assert.equal(first.committed, true)
  assert.match(first.md, /## 发前预测/)
  const again = core.commitPrediction(first.md, { score: 99, motive: '转发型', committedAt: '2026-11-02 20:00', contentHash: 'sha256:bb' })
  assert.equal(again.committed, false)
  assert.equal(again.md, first.md)
  // 写坏的段也算「写过」，不许覆盖抹掉历史
  const broken = core.commitPrediction('# 稿\n\n## 发前预测\n- 预期总分：\n', { score: 50, motive: '', committedAt: '2026-11-01 20:00', contentHash: 'sha256:cc' })
  assert.equal(broken.committed, false)
})

test('发前预测读回内容指纹，复盘能核对当初评的是哪一版', () => {
  const md = core.commitPrediction('# 稿', { score: 72, motive: '收藏型', committedAt: '2026-11-01 20:00', contentHash: 'sha256:aa' }).md
  const p = readPrediction(md)
  assert.equal(p.score, 72)
  assert.equal(p.fingerprint, 'sha256:aa')
  // 旧稿没有指纹行：读回空串，不报错
  assert.equal(readPrediction('## 发前预测\n- 预期总分：72\n- 写下时间：2026-11-01 20:00').fingerprint, '')
})

test('内容指纹只随读者可见文本变，不随读数变', async () => {
  const a = art()
  const h1 = await core.contentHashOf(a)
  const h2 = await core.contentHashOf({ ...a, metrics: { views: 999999, likes: 99999 } })
  assert.equal(h1, h2)
  const h3 = await core.contentHashOf({ ...a, body: '换了一句话' })
  assert.notEqual(h1, h3)
  assert.match(h1, /^sha256:[0-9a-f]{64}$/)
})
