import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as core from './work-score-core.mjs'
import {
  fold, median, buildBaseline, scoreData, assertBlind, blindPrompt, parseBlindScore,
  combineScore, readPotential, upsertPotential, patternOf, A_FULL, B_FULL, B_DIMS,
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
  assert.equal(equal.point, 19.5)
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

test('潜力评输入只看稿件：真实读数一个都不许带进去', () => {
  const a = art({ metrics: { views: 99999, likes: 8888 }, dataState: 'filled' })
  const { user } = blindPrompt(a)
  assert.equal(user.includes('99999'), false)
  assert.equal(user.includes('8888'), false)
  assert.equal(user.includes('filled'), false)
  assert.equal(user.includes('小红书'), false)
  assert.equal(user.includes('2026-11-01'), false)
  assert.ok(user.includes('一桌人没话说'))
  assert.throws(() => assertBlind('这篇的实际表现是播放量 223'), /潜力评输入/)
  assert.equal(assertBlind('只评内容本身，给 0 到满分的整数分'), true)
})

test('自检答案与机械齐备字段不影响潜力评输入', () => {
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

test('解析潜力评：越界、缺维、非 JSON 都按没证据处理', () => {
  const ok = parseBlindScore(JSON.stringify({ dims: B_DIMS.map((d, i) => ({ key: d.key, score: Math.min(i + 3, d.weight), evidence: `稿件第 ${i + 1} 页` })) }))
  assert.equal(ok.weight, 40)
  assert.equal(ok.missing.length, 0)
  assert.equal(ok.point, 23)
  assert.equal(parseBlindScore('不是 JSON'), null)
  const wrapped = parseBlindScore('```json\n' + JSON.stringify({ dims: [{ key: 'hook', score: 9, evidence: '标题具体' }] }) + '\n```')
  assert.equal(wrapped.weight, 10)
  assert.equal(wrapped.missing.length, 4)
  const bad = parseBlindScore(JSON.stringify({ dims: [{ key: 'hook', score: 99, evidence: 'x' }] }))
  assert.equal(bad, null)
})

test('总分按已评权重折算，缺 3 维以上不给高置信度；暴露表现分与预测分', () => {
  const both = combineScore({ data: { point: 48, weight: 60, missing: [], note: '' }, quality: { point: 32, weight: 40, missing: [], dims: [] } })
  assert.equal(both.total, 80)
  assert.equal(both.confidence, '高')
  assert.equal(both.usable, true)
  assert.equal(both.performanceScore, 80)
  assert.equal(both.potentialScore, 80)
  assert.equal(both.dataPercent, 80)
  assert.equal(both.qualityPercent, 80)
  const onlyB = combineScore({ quality: { point: 28, weight: 40, missing: ['受众与题意'], dims: [] } })
  assert.equal(onlyB.performanceScore, null)
  assert.equal(onlyB.potentialScore, 70)
  assert.equal(onlyB.total, 70)
  assert.equal(onlyB.confidence, '低')
  assert.equal(onlyB.usable, false)
  assert.equal(combineScore().total, null)
})

test('形态：相对基线认常见标签，缺数不硬套', () => {
  const base = { sampleCount: 5, views: 100, interact: 0.1, collect: 0.05, follow: 0.02, share: 0.02, comment: 0.02 }
  assert.deepEqual(patternOf({}, base), [])
  assert.deepEqual(patternOf({ views: 200 }, null), [])
  const labels = (m) => patternOf(m, base).map((p) => p.label)
  assert.ok(labels({ views: 200, likes: 5, comments: 1, collects: 2, follows: 1, shares: 1 }).includes('曝光高互动低'))
  assert.ok(labels({ views: 100, likes: 10, comments: 2, collects: 20, follows: 1, shares: 0 }).includes('收藏高分享低'))
  assert.ok(labels({ views: 100, likes: 10, comments: 8, collects: 1, follows: 1, shares: 1 }).includes('评论高收藏低'))
  assert.ok(labels({ views: 200, likes: 20, comments: 4, collects: 10, follows: 0, shares: 2 }).includes('观看高涨粉低'))
  assert.ok(labels({ views: 100, likes: 5, comments: 1, collects: 20, follows: 1, shares: 1 }).includes('藏大于赞'))
  assert.ok(labels({ views: 100, likes: 10, comments: 2, collects: 5, follows: 1, shares: 1, completeRate: '12%' }).includes('完播低'))
})

test('预测分段可读可写，改稿可更新，兼容旧发前预测', () => {
  assert.equal(readPotential('# 稿\n\n## 正文\n没有'), null)
  const legacy = readPotential('# 稿\n\n## 发前预测\n- 预期总分：72\n- 预期互动动机：收藏型\n- 写下时间：2026-11-01 20:00\n\n## 正文\n后面')
  assert.equal(legacy.score, 72)
  assert.equal(legacy.scoredAt, '2026-11-01 20:00')
  const first = upsertPotential('# 稿\n\n## 正文\n内容', { score: 72, scoredAt: '2026-11-01 20:00', contentHash: 'sha256:aa' })
  assert.equal(first.written, true)
  assert.match(first.md, /## 预测分/)
  assert.match(first.md, /- 预测分：72/)
  const same = upsertPotential(first.md, { score: 72, scoredAt: '2026-11-02 20:00', contentHash: 'sha256:aa' })
  assert.equal(same.written, false)
  const next = upsertPotential(first.md, { score: 88, scoredAt: '2026-11-02 20:00', contentHash: 'sha256:bb' })
  assert.equal(next.written, true)
  assert.equal(readPotential(next.md).score, 88)
  assert.equal(readPotential(next.md).fingerprint, 'sha256:bb')
  assert.doesNotMatch(next.md, /## 发前预测/)
})

test('预测日期不能缺失、越界或自动滚到下月', () => {
  for (const date of ['', 'yesterday', '2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-11-01 24:00']) {
    assert.equal(readPotential(`## 预测分\n- 预测分：72\n- 评于：${date}`), null, date)
  }
  for (const date of ['2024-02-29', '2026-11-01 20:00', '2026-11-01T20:00:00.000Z', '2026-11-01T20:00:00+08:00']) {
    assert.equal(readPotential(`## 预测分\n- 预测分：72\n- 评于：${date}`).scoredAt, date)
  }
})

test('缓存键是实际潜力评输入、rubric 版本和模型的 SHA-256', async () => {
  assert.equal(typeof core.blindCacheKey, 'function')
  const key = await core.blindCacheKey({ user: '正文', system: '规则' }, 'model-a', 'rubric-test')
  const expected = createHash('sha256').update('["rubric-test","model-a","规则","正文"]').digest('hex')
  assert.equal(key, `sha256:${expected}`)
  assert.equal(key, await core.blindCacheKey({ system: '规则', user: '正文' }, 'model-a', 'rubric-test'))
  assert.notEqual(key, await core.blindCacheKey({ system: '规则', user: '修改正文' }, 'model-a', 'rubric-test'))
})

test('同 id 跨平台不同正文不能共用缓存，非潜力字段变化无需重评', async () => {
  const key = await core.blindCacheKey(blindPrompt(art()), 'model-a')
  assert.notEqual(key, await core.blindCacheKey(blindPrompt(art({ account: '公众号', body: '完全不同的平台正文' })), 'model-a'))
  assert.equal(key, await core.blindCacheKey(blindPrompt(art({ id: 'another', account: '公众号', metrics: { views: 10000 } })), 'model-a'))
  assert.notEqual(key, await core.blindCacheKey(blindPrompt(art({ card: { data: { pages: [{ title: '新增配图文字' }] } } })), 'model-a'))
})

test('百分比独立计算，缺数不当 0，零得分是真实 0%', () => {
  assert.equal(core.scorePercent({ point: 0, weight: 15 }), 0)
  assert.equal(core.scorePercent({ point: 9.75, weight: 15 }), 65)
  for (const segment of [null, {}, { point: null, weight: 10 }, { point: 0, weight: 0 }, { point: 20, weight: 10 }]) {
    assert.equal(core.scorePercent(segment), null)
  }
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

test('逐项引用能在稿件中找到才计分，发布前预测随稿件保存', async () => {
  const { readPotential, upsertPotential, compareForecast } = await import('./work-score-core.mjs')
  const manuscript = '把手机放到看不见的地方'
  const result = parseBlindScore(JSON.stringify({
    dims: [
      { key: 'hook', score: 5, evidence: manuscript, revision: '先写容易拿起手机的场景' },
      { key: 'topic', score: 10, evidence: '虚构的引文' },
      { key: 'value', score: 1.5, evidence: manuscript },
    ],
    forecast: { metric: 'collect', direction: 'above', evidence: manuscript },
  }), manuscript)
  assert.equal(result.weight, 10)
  assert.equal(result.point, 5)
  assert.equal(result.missing.length, 4)
  const { md } = upsertPotential('# 测试', {
    score: 50, scoredAt: '2026-11-01T02:00:00.000Z', contentHash: 'abc', quality: result,
  })
  assert.match(md, /建议：先写容易拿起手机的场景/)
  assert.match(md, /置信度：低/)
  const prediction = readPotential(md)
  assert.equal(prediction.forecast.evidence, manuscript)
  const history = Array.from({ length: 5 }, () => ({ metrics: { views: 100, collects: 2 } }))
  const sample = { metrics: { views: 100, collects: 5 } }
  assert.match(compareForecast(prediction, sample, history, '2026-11-02T01:00:00Z'), /本篇5\.000%.*2\.000%.*方向一致/)
  assert.match(compareForecast(prediction, sample, history.slice(1), '2026-11-02T01:00:00Z'), /暂无法验证/)
  assert.equal(compareForecast(prediction, sample, history, '2026-11-01T01:00:00Z'), '')
})
