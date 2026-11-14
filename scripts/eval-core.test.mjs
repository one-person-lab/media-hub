import test from 'node:test'
import assert from 'node:assert/strict'
import { holdoutSplit, summarizeRun, compareConfigs, articleFromVersions, qualityRow, formsOf, evalConfigs } from './eval-core.mjs'

const cases = Array.from({ length: 10 }, (_, i) => ({ id: `case-${i}`, file: `content/Inbox/x/${i}.md`, form: i % 2 ? 'video' : 'image' }))

test('留出集按 id 稳定散列切分：同一批案子每次切法一样，与传入顺序无关', () => {
  const a = holdoutSplit(cases, { ratio: 0.3 })
  const b = holdoutSplit([...cases].reverse(), { ratio: 0.3 })
  assert.deepEqual(a.holdout.map((c) => c.id).sort(), b.holdout.map((c) => c.id).sort())
  assert.deepEqual(a.dev.map((c) => c.id).sort(), b.dev.map((c) => c.id).sort())
  // 不重不漏
  assert.equal(a.dev.length + a.holdout.length, cases.length)
  const ids = new Set([...a.dev, ...a.holdout].map((c) => c.id))
  assert.equal(ids.size, cases.length)
  // 比例大致对（散列均匀，10 条 30% 应落在 2~4 条）
  assert.ok(a.holdout.length >= 1 && a.holdout.length <= 5, `留出 ${a.holdout.length} 条不像 30%`)
})

test('ratio=0 全进开发集，ratio=1 全进留出集', () => {
  assert.equal(holdoutSplit(cases, { ratio: 0 }).holdout.length, 0)
  assert.equal(holdoutSplit(cases, { ratio: 1 }).dev.length, 0)
})

test('留出集按内容形式分层：图文和视频各留得出，小集子也不偏科', () => {
  const mixed = [
    { id: 'xhs-life-organize', form: 'image' }, { id: 'xhs-money-skill', form: 'image' },
    { id: 'xhs-bored-life', form: 'image' }, { id: 'xhs-life-value', form: 'image' },
    { id: 'dy-economics', form: 'video' }, { id: 'dy-brain-rot', form: 'video' },
    { id: 'dy-idle-life', form: 'video' }, { id: 'dy-body-entry', form: 'video' },
  ]
  const { dev, holdout } = holdoutSplit(mixed, { ratio: 0.3 })
  assert.ok(holdout.some((c) => c.form === 'image'), '留出集没有图文，图文调优没法_out-of-sample_验')
  assert.ok(holdout.some((c) => c.form === 'video'), '留出集没有视频')
  assert.equal(dev.length + holdout.length, mixed.length)
  // 分层也要可重复、与顺序无关
  const b = holdoutSplit([...mixed].reverse(), { ratio: 0.3 })
  assert.deepEqual(holdout.map((c) => c.id).sort(), b.holdout.map((c) => c.id).sort())
})

test('按配置汇总：均分只算有分的，缺分不拉低也不冒充 0', () => {
  const results = [
    { caseId: 'c1', config: 'base', score: 80, dims: { hook: 8, finish: 4 } },
    { caseId: 'c2', config: 'base', score: 60, dims: { hook: 6, finish: 3 } },
    { caseId: 'c3', config: 'base', score: null, dims: {} },
    { caseId: 'c1', config: 'alt', score: 90, dims: { hook: 9, finish: 5 } },
  ]
  const s = summarizeRun(results)
  const base = s.find((x) => x.config === 'base')
  assert.equal(base.n, 3)
  assert.equal(base.scored, 2)
  assert.equal(base.mean, 70)
  assert.equal(base.dims.hook, 7)
  const alt = s.find((x) => x.config === 'alt')
  assert.equal(alt.mean, 90)
})

test('配置对比以基线为准报差值：基线自己差 0，没分的配置不报假差值', () => {
  const s = summarizeRun([
    { caseId: 'c1', config: 'base', score: 70, dims: {} },
    { caseId: 'c1', config: 'alt', score: 85, dims: {} },
    { caseId: 'c2', config: 'empty', score: null, dims: {} },
  ])
  const cmp = compareConfigs(s, 'base')
  assert.equal(cmp.find((x) => x.config === 'base').delta, 0)
  assert.equal(cmp.find((x) => x.config === 'alt').delta, 15)
  assert.equal(cmp.find((x) => x.config === 'empty').delta, null)
})

test('图文成品转成可盲评的稿：标题/配文/正文拼好，图卡置空', () => {
  const versions = {
    image: { title: '一晚上整理人生', shortCopy: '一句话摘要', body: ['第一段', '第二段'], tags: ['#目标'] },
    video: null,
  }
  const a = articleFromVersions(versions, 'image')
  assert.equal(a.title, '一晚上整理人生')
  assert.equal(a.copy, '一句话摘要')
  assert.equal(a.body, '第一段\n第二段')
  assert.equal(a.card, null)
})

test('视频成品转成可盲评的稿：正文取整段口播，没有口播才退到分镜台词', () => {
  const withVoiceover = articleFromVersions({
    image: null,
    video: { title: '硬核拆解', voiceover: '完整口播连读稿', shots: [{ voice: '分镜一' }, { voice: '分镜二' }] },
  }, 'video')
  assert.equal(withVoiceover.title, '硬核拆解')
  assert.equal(withVoiceover.body, '完整口播连读稿')

  const noVoiceover = articleFromVersions({
    image: null,
    video: { title: '硬核拆解', voiceover: '', shots: [{ voice: '分镜一' }, { voice: '分镜二' }] },
  }, 'video')
  assert.equal(noVoiceover.body, '分镜一\n分镜二')
})

test('没有成品就不造空稿：返回 null，评分那边按缺分处理', () => {
  assert.equal(articleFromVersions({ image: null, video: null }, 'image'), null)
  assert.equal(articleFromVersions(null, 'video'), null)
  assert.equal(articleFromVersions({ image: { title: '', body: [] }, video: null }, 'image'), null)
})
test('盲评结果转成汇总行：百分比按已评权重折算，缺分维度不进 dims', () => {
  const parsed = { point: 25, weight: 32, missing: ['内容结构'], dims: [
    { key: 'topic', score: 8 }, { key: 'hook', score: 7 }, { key: 'structure', score: null },
    { key: 'value', score: 6 }, { key: 'finish', score: 4 },
  ] }
  const row = qualityRow(parsed)
  assert.equal(row.score, 78.1)
  assert.deepEqual(row.dims, { topic: 8, hook: 7, value: 6, finish: 4 })
})

test('没有盲评结果就是缺分行：score null、dims 空，不冒充 0', () => {
  assert.deepEqual(qualityRow(null), { score: null, dims: {} })
})

test('一条案子要评哪几种成品：both 拆成图文和视频，单形式只评自己', () => {
  assert.deepEqual(formsOf('both'), ['image', 'video'])
  assert.deepEqual(formsOf('image'), ['image'])
  assert.deepEqual(formsOf('video'), ['video'])
})

test('评测配置：lessons 预设对照带/不带复盘结论，fidelity 预设对照贴原稿/重做', () => {
  const lessons = evalConfigs({ preset: 'lessons' })
  assert.deepEqual(lessons.map((c) => c.id), ['no-lessons', 'with-lessons'])
  assert.equal(lessons[0].skipLessons, true)
  assert.equal(lessons[1].skipLessons, false)
  const fid = evalConfigs({ preset: 'fidelity' })
  assert.deepEqual(fid.map((c) => c.fidelity), ['align', 'rework'])
})

test('评测配置：没预设就是单条基线，旗标原样落进配置，缺省贴原稿带结论', () => {
  const [c] = evalConfigs({ label: '换模型', model: 'm-x', baseUrl: 'https://x/v1', noBrand: true })
  assert.equal(c.id, '换模型')
  assert.equal(c.model, 'm-x')
  assert.equal(c.baseUrl, 'https://x/v1')
  assert.equal(c.noBrand, true)
  assert.equal(c.fidelity, 'align')
  assert.equal(c.skipLessons, false)
  const [base] = evalConfigs({})
  assert.equal(base.id, 'baseline')
})

test('评测配置：不认识的预设直接报错，不静默落到基线', () => {
  assert.throws(() => evalConfigs({ preset: 'nope' }), /预设/)
})

test('评测配置：预设对照也吃运行级模型覆盖，换模型对照才跑得起', () => {
  const cs = evalConfigs({ preset: 'lessons', model: 'm-x', baseUrl: 'https://x/v1' })
  assert.equal(cs.length, 2)
  for (const c of cs) { assert.equal(c.model, 'm-x'); assert.equal(c.baseUrl, 'https://x/v1') }
  // 对照轴本身不受影响
  assert.deepEqual(cs.map((c) => c.skipLessons), [true, false])
})
