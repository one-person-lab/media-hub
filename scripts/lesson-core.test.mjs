import test from 'node:test'
import assert from 'node:assert/strict'
import {
  reviewDue, reviewQueue, reviewTopics, topicSiblings, topicKeyOf, lessonIndex, renderLedger, ledgerDigest,
  findTopic, reviewEvidence, metricsLine, commentsLine, T_PLUS_DAYS,
  nextActionOf, patternLabelOf, formatInsight, applyLessonSection, recentNextActions,
} from './lesson-core.mjs'

const art = (over = {}) => ({
  file: 'Projects/发布排期/小红书/已排期/2026-10/2026-10-20-测试稿.md',
  title: '测试稿',
  account: '小红书',
  date: '2026-10-20',
  status: 'published',
  lesson: '',
  metrics: { views: 12000, likes: 300, collects: 210, comments: 15, shares: null, follows: 8, completeRate: '' },
  ...over,
})

test('T+3 当天判太早，第四天进待复盘', () => {
  const a = art()
  assert.equal(reviewDue(a, { today: '2026-10-22' }).reason, 'too_soon')
  assert.equal(reviewDue(a, { today: '2026-10-22' }).due, false)
  assert.equal(reviewDue(a, { today: '2026-10-23' }).days, T_PLUS_DAYS)
  assert.equal(reviewDue(a, { today: '2026-10-23' }).due, true)
})

test('已写过结论、未发布、没有排期日都不进待复盘清单', () => {
  assert.equal(reviewDue(art({ lesson: '这篇的结论是标题党会被完读率打回来' }), { today: '2026-10-30' }).reason, 'already')
  assert.equal(reviewDue(art({ status: 'ready' }), { today: '2026-10-30' }).reason, 'not_published')
  assert.equal(reviewDue(art({ date: null }), { today: '2026-10-30' }).reason, 'no_date')
  
  assert.equal(reviewDue(art({ lesson: '待补' }), { today: '2026-10-30' }).reason, 'due')
})

test('T+3 按真实发布日算，不按排期日：排期早于实际发布时不能提前催复盘', () => {
  
  const a = art({ detected: { 小红书: { publishedAt: '2026-10-25 21:40', url: '' } } })
  assert.equal(reviewDue(a, { today: '2026-10-23' }).reason, 'too_soon')
  assert.equal(reviewDue(a, { today: '2026-10-27' }).reason, 'too_soon')
  assert.equal(reviewDue(a, { today: '2026-10-28' }).due, true)
  assert.equal(reviewDue(a, { today: '2026-10-28' }).days, T_PLUS_DAYS)
  
  assert.equal(reviewDue(art(), { today: '2026-10-23' }).due, true)
})

test('待复盘清单按逾期天数倒序：拖得最久的排最先', () => {
  const q = reviewQueue([
    art({ title: '刚过线', date: '2026-10-24' }),
    art({ title: '拖最久', date: '2026-10-10' }),
    art({ title: '中间', date: '2026-10-18' }),
    art({ title: '还没到', date: '2026-10-28' }),
  ], { today: '2026-10-29' })
  assert.deepEqual(q.map((x) => x.article.title), ['拖最久', '中间', '刚过线'])
})

test('结论索引只收已发布且有正文的，缺项读数不拿 0 冒充', () => {
  const list = lessonIndex([
    art({ lesson: '收藏型内容的封面要给出可带走的清单' }),
    art({ title: '没结论', lesson: '' }),
    art({ title: '还没发', status: 'ready', lesson: 'x'.repeat(20) }),
  ])
  assert.equal(list.length, 1)
  assert.match(list[0].rel, /^content\/Projects\/发布排期/)
  assert.equal(metricsLine(list[0].metrics).includes('享'), false)
  assert.match(metricsLine(list[0].metrics), /播放 1\.2万/)
})

test('复盘结论记录带出处与读数，空索引也给出「还没有结论」而不是空文件', () => {
  const md = renderLedger(lessonIndex([art({ lesson: '结论是封面要给可带走的清单' })]), { generatedAt: '2026-10-29' })
  assert.match(md, /^# 复盘结论（机器生成，勿手改）$/m)
  assert.match(md, /共 1 条，截至 2026-10-29/)
  assert.match(md, /出处：content\/Projects/)
  assert.match(md, /当时的读数：播放 1\.2万/)
  assert.match(renderLedger([], { generatedAt: '2026-10-29' }), /还没有结论|自动生成复盘/)
})

test('下次动作与形态可从复盘段解析；写回统一落「## 复盘」', () => {
  const body = formatInsight({ pattern: '收藏型成立', summary: '封面给清单', evidence: '藏 210', next: '封面写出可带走的清单' })
  assert.equal(nextActionOf(body), '封面写出可带走的清单')
  assert.equal(patternLabelOf(body), '收藏型成立')
  const md = applyLessonSection('# 稿\n\n## 正文\nx\n', body)
  assert.match(md, /## 复盘/)
  const legacy = applyLessonSection('# 稿\n\n## 这篇教会了我们什么\n\n旧结论\n', body)
  assert.match(legacy, /## 复盘/)
  assert.doesNotMatch(legacy, /这篇教会了我们什么/)
  const actions = recentNextActions([{ title: 'A', date: '2026-10-01', account: '小红书', lesson: body }])
  assert.equal(actions[0].next, '封面写出可带走的清单')
})

test('注入切片按条数和字数双重封顶，并留全文回链', () => {
  const many = Array.from({ length: 60 }, (_, i) => art({
    title: `第${i}篇`, date: `2026-01-${String(i % 28 + 1).padStart(2, '0')}`,
    lesson: `结论${i}` + '，这一句要足够长才能把预算吃满，否则截断分支测不到。'.repeat(8),
  }))
  const digest = ledgerDigest(lessonIndex(many), { limit: 10, maxChars: 1200 })
  assert.ok(digest.length <= 1400, `切片没压住：${digest.length}`)
  assert.match(digest, /全文见 metrics\/lessons\.md/)
})

test('作品按标题回找容忍话题与裁短，找不到返回 null 不硬攀', () => {
  const topics = [{ title: '把每周的动作固定下来' }, { title: '完全不相干的题' }]
  assert.equal(findTopic(topics, '把每周的动作固定下来 #习惯养成')?.title, '把每周的动作固定下来')
  assert.equal(findTopic(topics, '把每周的动作固定')?.title, '把每周的动作固定下来')
  assert.equal(findTopic(topics, '另一件事'), null)
})

test('作品回找先认文件名聚合键：各版自己起了标题也找得到当初那条', () => {
  const topics = [{ title: '把自己产品化' }]
  const a = art({ title: '不想打工的人，先把自己做成产品', file: 'Projects/发布排期/抖音/已排期/2026-10/2026-10-10-把自己产品化.md' })
  assert.equal(findTopic(topics, a)?.title, '把自己产品化')
})

test('各版的标题可不同，同题账号分别做复盘', () => {
  const five = ['小红书', '抖音', '公众号', '快手', '视频号'].map((p, i) => plateArt(p, { title: `第${i}版各自起的标题` }))
  assert.equal(topicKeyOf(five[0]), '一个题')
  assert.equal(reviewTopics(five, { today: '2026-10-20' }).length, 5)
  assert.equal(reviewTopics(five, { today: '2026-10-20' })[0].files.length, 1)
})

test('预答证据把当初写的选题自检与参考经验、已有结论摆进来，缺项如实说基线未成型', () => {
  const ev = reviewEvidence({
    article: art({ conversion: { 主页访问: '32' } }),
    topic: { judge: '1. 这条是带产品', basis: '2026-10-08-A · 封面给清单收藏更高' },
    lessons: [{ rel: 'content/Projects/x.md', date: '2026-10-08', title: 'A', lesson: '封面给清单收藏更高' }],
  })
  assert.match(ev, /转化数据（手填）：主页访问 32/)
  assert.match(ev, /【当初写的选题自检】/)
  assert.match(ev, /【当初写的参考经验】/)
  assert.equal(ev.includes('判据自评'), false)
  assert.equal(ev.includes('依据经验'), false)
  assert.match(ev, /基线未成型/)
  assert.match(ev, /已有复盘结论/)
  assert.equal(reviewEvidence({}), '')
})

const plateArt = (account, over = {}) => art({
  account,
  title: '一个题',
  date: '2026-10-10',
  file: `Projects/发布排期/${account}/已排期/2026-10/2026-10-10-一个题.md`,
  ...over,
})

test('同题各账号按自身发布时间进入复盘', () => {
  const five = ['小红书', '抖音', '公众号', '快手', '视频号'].map(plateArt)
  const others = art({ title: '另一题', date: '2026-10-09', file: 'Projects/发布排期/小红书/已排期/2026-10/2026-10-09-另一题.md' })
  const q = reviewTopics([...five, others], { today: '2026-10-20' })
  assert.equal(q.length, 6)
  assert.deepEqual(q.find((x) => x.primary === five[0]).files, [five[0].file])
  assert.equal(q.find((x) => x.primary === five[0]).days, 10)
  assert.equal(topicSiblings(five, five[0]).length, 4)
  const newer = { ...five[1], detected: { [five[1].account]: { publishedAt: '2026-10-19' } } }
  assert.equal(reviewTopics([five[0], newer], { today: '2026-10-20' }).length, 1)
})

test('同题各版都没读数时主稿回落第一版，同一条作品的读数一并摆进证据', () => {
  const noData = ['抖音', '快手'].map((p) => plateArt(p, { metrics: {} }))
  const q = reviewTopics(noData, { today: '2026-10-20' })
  assert.equal(q[0].primary.account, '抖音')
  const ev = reviewEvidence({ article: noData[0], siblings: topicSiblings(noData, noData[0]) })
  assert.match(ev, /同一条作品其他平台的稿/)
  assert.match(ev, /快手（2026-10-10）：没数据/)
})

test('评论证据三态分开：有原文 / 确认没人评 / 还没有数据，不拿 0 冒充没人评', () => {
  const ev = (over = {}) => ({ status: 'collected', collectedAt: '2026-11-01T10:00:00Z', total: 7, items: [{ id: 'c1', text: '什么时候更新？' }, { id: 'c2', text: '求链接' }], ...over })
  assert.match(commentsLine({ comments: 7 }, ev()), /评 7/)
  assert.match(commentsLine({ comments: 7 }, ev()), /什么时候更新？/)
  assert.match(commentsLine({ comments: 0 }, ev({ status: 'empty', total: 0, items: [] })), /确实没人评论/)
  assert.match(commentsLine({ comments: 0 }, ev({ status: 'unavailable', items: [], lastAttemptAt: '2026-11-02T10:00:00Z' })), /还没有数据/)
  assert.doesNotMatch(commentsLine({ comments: 0 }, ev({ status: 'unavailable', items: [] })), /评 0/)
  
  assert.equal(commentsLine({ comments: 3 }, null), '评 3')
  assert.equal(commentsLine({}, null), '评论未采')
})

test('复盘预答与结论清单都摆评论证据，下一篇创作看得到读者在问什么', () => {
  const a = art({ lesson: '结论是封面要给可带走的清单', commentEvidence: { status: 'collected', collectedAt: '2026-11-01T10:00:00Z', total: 2, items: [{ id: 'c1', text: '有没有安卓端？' }] } })
  const ev = reviewEvidence({ article: a })
  assert.match(ev, /有没有安卓端？/)
  const md = renderLedger(lessonIndex([a]), { generatedAt: '2026-11-03' })
  assert.match(md, /有没有安卓端？/)
})
