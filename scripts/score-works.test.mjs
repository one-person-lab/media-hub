import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { RUBRIC_VERSION } from './work-score-core.mjs'

let cli
// 旧入口导入即运行。只拦文件存在性检查，保证 RED 阶段也不读取稿件、密钥或写报告。
test('导入 CLI 的可测函数不能运行入口或读写工作区', async (t) => {
  const previousExitCode = process.exitCode
  const files = t.mock.method(fs, 'existsSync', () => false)
  const errors = t.mock.method(console, 'error', () => {})
  syncBuiltinESMExports()
  try {
    cli = await import('./score-works.mjs')
    assert.equal(files.mock.callCount(), 0)
    assert.equal(errors.mock.callCount(), 0)
  } finally {
    process.exitCode = previousExitCode
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

const article = (over = {}) => ({
  id: 'same-id', title: '同一个选题', account: '小红书', date: '2026-11-01',
  status: 'published', body: '平台甲的正文', metrics: {}, ...over,
})
const quality = (point = 40) => ({ point, weight: 40, missing: [], dims: [] })
const scoreWorks = (...args) => {
  assert.equal(typeof cli.scoreWorks, 'function')
  return cli.scoreWorks(...args)
}

test('旧 id 缓存只保留不认；新 entries 按输入去重且跨平台不同正文分别评', async () => {
  const legacy = { 'same-id': quality(40) }
  const articles = [article(), article({ account: '公众号', body: '平台乙的正文' }), article({ id: 'another-id', account: '视频号' })]
  const cold = await scoreWorks(articles, { model: 'model-a', cache: legacy })
  assert.deepEqual(cold.rows.map((r) => r.qualityPercent), [null, null, null])
  const calls = []
  const result = await scoreWorks(articles, {
    model: 'model-a', cache: legacy,
    evaluate: async (prompt) => {
      calls.push(prompt)
      return quality(prompt.user.includes('平台乙') ? 40 : 20)
    },
  })
  assert.equal(calls.length, 2)
  assert.deepEqual(result.rows.map((r) => r.qualityPercent), [50, 100, 50])
  assert.equal(result.cache.version, 2)
  assert.deepEqual(result.cache['same-id'], quality(40))
  assert.deepEqual(legacy, { 'same-id': quality(40) })
  assert.equal(Object.keys(result.cache.entries).length, 2)
  for (const [key, entry] of Object.entries(result.cache.entries)) {
    assert.match(key, /^sha256:[a-f0-9]{64}$/)
    assert.equal(entry.rubricVersion, RUBRIC_VERSION)
    assert.equal(entry.model, 'model-a')
    assert.ok(entry.quality)
  }
})

test('正文与模型变化失效，刷新和数量限制作用于内容键而非 id', async () => {
  const first = await scoreWorks([article()], { model: 'model-a', evaluate: async () => quality(20) })
  const hit = await scoreWorks([article()], { model: 'model-a', cache: first.cache })
  assert.equal(hit.rows[0].qualityPercent, 50)
  const changed = await scoreWorks([article({ body: '修改后的正文' })], { model: 'model-a', cache: first.cache })
  assert.equal(changed.rows[0].qualityPercent, null)
  const model = await scoreWorks([article()], { model: 'model-b', cache: first.cache })
  assert.equal(model.rows[0].qualityPercent, null)
  const refreshed = await scoreWorks([article()], { model: 'model-a', cache: first.cache, refresh: true, evaluate: async () => quality(32) })
  assert.equal(refreshed.rows[0].qualityPercent, 80)
  const limited = await scoreWorks([article(), article({ body: '另一个平台' })], { model: 'model-a', limit: 1, evaluate: async () => quality() })
  assert.deepEqual(limited.rows.map((r) => r.qualityPercent), [100, null])
  assert.equal(Object.keys(limited.cache.entries).length, 1)
})

test('不认可旧版本 entries 或模型不匹配的缓存', async () => {
  const first = await scoreWorks([article()], { model: 'model-a', evaluate: async () => quality() })
  const wrongVersion = await scoreWorks([article()], { model: 'model-a', cache: { ...first.cache, version: 1 } })
  assert.equal(wrongVersion.rows[0].qualityPercent, null)
  const [key, entry] = Object.entries(first.cache.entries)[0]
  for (const wrong of [{ ...entry, model: 'other' }, { ...entry, rubricVersion: 'old' }]) {
    const result = await scoreWorks([article()], { model: 'model-a', cache: { version: 2, entries: { [key]: wrong } } })
    assert.equal(result.rows[0].qualityPercent, null)
  }
})

test('CLI 校准只使用数据百分比，质量再高也不能变成实际表现', async () => {
  const articles = Array.from({ length: 5 }, (_, i) => article({
    id: `a${i}`, date: `2026-11-0${i + 1}`, metrics: { views: 100, likes: 10, comments: 0 },
  })).reverse()
  const result = await scoreWorks(articles, {
    model: 'model-a', evaluate: async () => quality(),
    predictionTextOf: () => '## 发前预测\n- 预期总分：60\n- 写下时间：2026-10-30 20:00',
  })
  assert.equal(result.withPrediction, 5)
  assert.deepEqual(result.rows.map((r) => r.dataPercent), [65, 65, 65, 65, 65])
  assert.deepEqual(result.rows.map((r) => r.qualityPercent), [100, 100, 100, 100, 100])
  assert.equal(result.calibration.pool, 5)
  assert.equal(result.calibration.streak, 0)
  assert.equal(result.calibration.suggestBump, false)
  const noData = await scoreWorks([article()], {
    model: 'model-a', evaluate: async () => quality(),
    predictionTextOf: () => '## 发前预测\n- 预期总分：60\n- 写下时间：2026-10-30',
  })
  assert.equal(noData.rows[0].dataPercent, null)
  assert.equal(noData.calibration.pool, 0)
})

test('报告明确分列百分比，只有质量分的作品不挤到数据排序前面', async () => {
  assert.equal(typeof cli.renderReport, 'function')
  const rows = [
    { title: '只有质量', account: '甲', date: '2026-11-02', dataPercent: null, qualityPercent: 100, total: 100, b: quality(), confidence: '低' },
    { title: '有数据表现', account: '甲', date: '2026-11-01', dataPercent: 65, qualityPercent: 50, total: 59, a: { point: 19.5, weight: 30, missing: [] }, b: quality(20), confidence: '低' },
  ]
  const report = cli.renderReport(rows, { at: '2026-11-03', withPrediction: 0, calibration: { note: '暂无' } })
  assert.match(report, /数据表现 %.*内容质量 %/)
  assert.doesNotMatch(report, /\| 总分 \||平均 79\.5|选题自检|四条答案/)
  assert.ok(report.indexOf('| 有数据表现 |') < report.indexOf('| 只有质量 |'))
  assert.match(report, /数据表现平均 65%/)
  assert.match(report, /内容质量平均 75%/)
  assert.match(report, /视觉.*音频.*未评估/)
})

test('创作完成写发前预测：不可改、没分不写、已发布不写', async () => {
  assert.equal(typeof cli.commitPredictions, 'function')
  const writes = []
  const mdStore = new Map([['r.md', '# 稿\n\n## 正文\n正文']])
  const draft = article({ status: 'ready', file: 'r.md', body: '正文' })
  const run = (arts, evaluate, now) => cli.commitPredictions(arts, {
    mdOf: (a) => mdStore.get(a.file) || '',
    writeMd: (a, md) => { mdStore.set(a.file, md); writes.push(a.file) },
    evaluate, now,
  })
  const res = await run([draft, article({ status: 'published', file: 'p.md' })], async () => quality(30), '2026-11-01 20:00')
  assert.equal(writes.length, 1)
  assert.equal(res.find((r) => r.file === 'r.md').score, 75)
  assert.match(mdStore.get('r.md'), /## 发前预测/)
  assert.match(mdStore.get('r.md'), /- 预期总分：75/)
  assert.match(mdStore.get('r.md'), /- 内容指纹：sha256:[0-9a-f]{64}/)
  const again = await run([draft], async () => quality(40), '2026-11-02 20:00')
  assert.equal(again[0].committed, false)
  assert.equal(writes.length, 1)
  const nos = await run([article({ status: 'ready', file: 'n.md', body: 'x' })], async () => null, '2026-11-01 20:00')
  assert.equal(nos[0].committed, false)
  assert.equal(writes.length, 1)
})
