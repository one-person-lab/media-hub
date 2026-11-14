import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { DELEGATIONS_REL, RUNS_REL, RUNS_STALE_MIN, PRESS_PLATFORMS, delegateIdOf, readDelegations, planDelegation, upsertDelegation, removeDelegation, setEnabled, readGenerated, readTopicQueue, readViralQueue, readAccounts, normTitle, pickTopic, queuePeek, delegateJobs, stageCheck, episodeOutcome, readRuns, writeRuns, trimRuns, nextEpisodeNo, openEpisode, saveEpisode, closeEpisode, reconcileRuns, episodesToday, weekTopicTitles, delegateQueues, newFillItems } from './delegate-core.mjs'

const opts = {
  accounts: [{ id: 'xhs-main', platform: '小红书' }, { id: 'dy-main', platform: '抖音' }],
  layouts: ['cover', 'list'],
  themes: ['cream-journal', 'poster-mono'],
  products: ['甲产品', '乙门店'],
}

test('合法配置：缺的字段补默认，id 与时间戳由这里生成', () => {
  const d = planDelegation({ name: '每天一集甲', brand: '甲产品', accounts: ['xhs-main', 'dy-main'], at: ['08:40'], days: [1, 2, 3, 4, 5] }, opts)
  assert.equal(d.name, '每天一集甲')
  assert.equal(d.form, 'image')
  assert.equal(d.enabled, true)
  assert.deepEqual(d.at, ['08:40'])
  assert.deepEqual(d.card, { layout: '', theme: '', pages: 5 })
  assert.deepEqual(d.queue, { minLeft: 2, keywords: [], fillCount: 3 })
  assert.equal(d.limitMinutes, 40)
  assert.match(d.id, /^dlg-/)
  assert.ok(d.createdAt && d.updatedAt)
})

test('多个时刻 = 一天几集：去重、按早到晚排，只收 HH:MM', () => {
  const base = { name: '甲', brand: '甲产品', accounts: ['xhs-main'] }
  assert.deepEqual(planDelegation({ ...base, at: ['14:20', '08:40', '08:40'] }, opts).at, ['08:40', '14:20'])
  assert.throws(() => planDelegation({ ...base, at: [] }, opts), /时间/)
  assert.throws(() => planDelegation({ ...base, at: ['08:40', '8:40'] }, opts), /时间/)
  assert.throws(() => planDelegation({ ...base, at: ['08:40', '12:65'] }, opts), /时间/)
  assert.throws(() => planDelegation({ ...base, at: ['06:00', '09:00', '12:00', '15:00', '18:00'] }, opts), /时间/)
})

test('名字/时刻/账号/星期/品牌任一项不对就拒', () => {
  assert.throws(() => planDelegation({ name: '', brand: '甲产品', accounts: ['xhs-main'], at: ['08:40'] }, opts), /名字/)
  assert.throws(() => planDelegation({ name: '甲', brand: '甲产品', accounts: ['xhs-main'], at: ['8:40'] }, opts), /时间/)
  assert.throws(() => planDelegation({ name: '甲', brand: '甲产品', accounts: [], at: ['08:40'] }, opts), /账号/)
  assert.throws(() => planDelegation({ name: '甲', brand: '甲产品', accounts: ['nope'], at: ['08:40'] }, opts), /账号/)
  assert.throws(() => planDelegation({ name: '甲', brand: '甲产品', accounts: ['xhs-main'], at: ['08:40'], days: [8] }, opts), /一天/)
  assert.throws(() => planDelegation({ name: '甲', brand: '不存在的品牌', accounts: ['xhs-main'], at: ['08:40'] }, opts), /品牌/)
})

test('版式与主题只认登记表里的；页数限 1–12', () => {
  const base = { name: '甲', brand: '甲产品', accounts: ['xhs-main'], at: ['08:40'] }
  assert.throws(() => planDelegation({ ...base, card: { layout: 'nope' } }, opts), /版式/)
  assert.throws(() => planDelegation({ ...base, card: { theme: 'nope' } }, opts), /主题/)
  assert.throws(() => planDelegation({ ...base, card: { pages: 99 } }, opts), /页数/)
  assert.equal(planDelegation({ ...base, card: { layout: 'list', theme: 'poster-mono', pages: 7 } }, opts).card.pages, 7)
})

test('队列口径：留底数、补题数、关键词各有上下限', () => {
  const base = { name: '甲', brand: '甲产品', accounts: ['xhs-main'], at: ['08:40'] }
  assert.throws(() => planDelegation({ ...base, queue: { minLeft: -1 } }, opts), /保留下限/)
  assert.throws(() => planDelegation({ ...base, queue: { fillCount: 0 } }, opts), /补充数量/)
  assert.throws(() => planDelegation({ ...base, queue: { keywords: Array.from({ length: 11 }, (_, i) => `词${i}`) } }, opts), /关键词/)
  assert.throws(() => planDelegation({ ...base, limitMinutes: 5 }, opts), /单集上限/)
  assert.throws(() => planDelegation({ ...base, limitMinutes: 999 }, opts), /单集上限/)
})

test('落盘：写进 tmp 再 rename，读回来和写进去一致', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  assert.deepEqual(readDelegations(root), [])
  const d = planDelegation({ name: '每天一集甲', brand: '甲产品', accounts: ['xhs-main'], at: ['08:40'] }, opts)
  const all = upsertDelegation(d, root)
  assert.equal(all.length, 1)
  assert.deepEqual(readDelegations(root), all)
  assert.match(readFileSync(join(root, DELEGATIONS_REL), 'utf8'), /"name": "每天一集甲"/)
  assert.ok(!existsSync(join(root, `${DELEGATIONS_REL}.tmp`)), '不许留半截 tmp')
})

test('改名 = 同 id 覆盖；停用/删除按 id', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const d = planDelegation({ name: '甲', brand: '甲产品', accounts: ['xhs-main'], at: ['08:40'] }, opts)
  upsertDelegation(d, root)
  const after = upsertDelegation({ ...d, name: '甲改名', at: ['09:10', '13:00'] }, root)
  assert.equal(after.length, 1)
  assert.equal(after[0].name, '甲改名')
  assert.deepEqual(after[0].at, ['09:10', '13:00'])
  assert.equal(setEnabled(after[0].id, false, root)[0].enabled, false)
  assert.deepEqual(removeDelegation(after[0].id, root), [])
})

test('选题队列：只从 generated.json 的 topics 取，字段够用就行', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  mkdirSync(join(root, 'src/data'), { recursive: true })
  mkdirSync(join(root, 'content/Projects/选题池'), { recursive: true })
  writeFileSync(join(root, 'content/Projects/选题池/甲.md'), '# 甲\n')
  // 采集卡上的 capturedAt 就是一个日期（localDay）；这条推到默认 14 天窗的三倍开外，不卡边
  const outOfWindow = new Date(Date.now() - 3 * 14 * 86400_000).toISOString().slice(0, 10)
  writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({
    topics: [
      { title: '甲', file: 'Projects/选题池/甲.md', status: '待创作', form: 'image', product: '甲产品', likes: '1千', collects: '2百', comments: '10' },
      { title: '已排期', file: 'Projects/选题池/乙.md', status: '已排期', form: 'image', product: '甲产品' },
    ],
    viral: [
      { id: 'v1', title: '丙', file: 'Inbox/采集笔记/丙.md', platform: '小红书', heat: 800, likes: '600', collects: '100', comments: '', converted: '', capturedAt: new Date().toISOString() },
      { id: 'v2', title: '丁已立项', file: 'Inbox/采集笔记/丁.md', platform: '小红书', heat: 900, converted: 'Projects/选题池/丁.md', capturedAt: new Date().toISOString() },
      { id: 'v3', title: '戊太旧', file: 'Inbox/采集笔记/戊.md', platform: '小红书', heat: 700, converted: '', capturedAt: outOfWindow },
    ],
  }))
  // 号主表按真形状写 config/accounts.json：同平台第二个号的 id 带昵称，key 各写各的（listAccounts 认这两样）
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
    { platform: '小红书', id: '小红书', key: 'xiaohongshu' },
    { platform: '小红书', id: '小红书-老己', key: 'xiaohongshu-laoji' },
  ]))
  const q = readTopicQueue(root)
  assert.equal(q.length, 1)
  assert.equal(q[0].title, '甲')
  assert.equal(q[0].rel, 'content/Projects/选题池/甲.md')
  // 赞1千=1000 + 藏「2百」按 2 计（toCount 只认 千/万，「百」不是它认识的单位）+ 评10×3
  assert.equal(q[0].heat, 1034)
  const v = readViralQueue(root, { sinceMs: 86400_000 })
  assert.deepEqual(v.map((x) => x.title), ['丙'])
  assert.equal(v[0].rel, 'content/Inbox/采集笔记/丙.md')
  // 两道闸：夹具三条采集卡，立过项的和出时间窗的都不许进队列
  assert.equal(readGenerated(root).viral.length, 3)
  assert.ok(!v.some((x) => x.title === '丁已立项'), '立过项的不在队列里')
  assert.ok(!v.some((x) => x.title === '戊太旧'), '出窗的不在队列里')
  assert.deepEqual(readViralQueue(root).map((x) => x.title), ['丙'])
  // 表上的 heat 就是 heatScore 那个数（赞600 + 藏100×2 + 评0×3）；有读数才认它有热度
  assert.equal(v[0].heat, 800)
  assert.equal(v[0].hasHeat, true)
  // 同平台第二个号的 id 带昵称：推草稿与台账用 id，判稿的段与就地发布用 platform
  assert.deepEqual(readAccounts(root), [{ id: '小红书', platform: '小红书' }, { id: '小红书-老己', platform: '小红书' }])
})

test('generated.json 不在/读崩：队列是空的，不炸调用方', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  assert.deepEqual(readTopicQueue(root), [])
  assert.deepEqual(readViralQueue(root, { sinceMs: 1 }), [])
  assert.deepEqual(readAccounts(root), [])
  mkdirSync(join(root, 'src/data'), { recursive: true })
  writeFileSync(join(root, 'src/data/generated.json'), '{半截')
  assert.deepEqual(readTopicQueue(root), [])
})

test('normTitle：话题、空白与全半角标点都不算差别', () => {
  assert.equal(normTitle('做自媒体, 一定知道#创业真相'), normTitle('做自媒体，一定知道 #创业真相'))
  assert.equal(normTitle('甲#话题A'), normTitle('甲#话题B'))
})

const dlg = { brand: '甲产品', form: 'image', queue: { minLeft: 2, keywords: [], fillCount: 3 } }

test('挑题按热度倒序、同分先立先写；品牌与形态对不上的不进池', () => {
  const queue = [
    { title: '甲低热', rel: 'content/a.md', form: 'image', product: '甲产品', status: '待创作', heat: 100, mtime: 1 },
    { title: '甲高热', rel: 'content/b.md', form: 'image', product: '甲产品', status: '待创作', heat: 900, mtime: 2 },
    { title: '别的品牌', rel: 'content/c.md', form: 'image', product: '乙产品', status: '待创作', heat: 9999, mtime: 3 },
    { title: '视频题', rel: 'content/d.md', form: 'video', product: '甲产品', status: '待创作', heat: 800, mtime: 4 },
    { title: '没形态', rel: 'content/e.md', form: '', product: '甲产品', status: '待创作', heat: 700, mtime: 5 },
  ]
  const r = pickTopic({ queue, delegation: dlg })
  assert.equal(r.topic.title, '甲高热')
  assert.equal(r.left, 3) // 甲低热 + 甲高热 + 没形态
  assert.equal(r.reason, '')   // 留底 3 条不低于口径 2，不用报见底
})

test('本周跑过的题不再选；全被排掉时 reason 说清楚', () => {
  const queue = [{ title: '甲', rel: 'content/a.md', form: 'image', product: '甲产品', status: '待创作', heat: 1, mtime: 1 }]
  const r = pickTopic({ queue, excludeTitles: ['甲#话题'], delegation: dlg })
  assert.equal(r.topic, null)
  assert.match(r.reason, /本周已运行/)
})

test('人格内容（品牌留空）不占品牌委托的题', () => {
  const queue = [{ title: '无品牌', rel: 'content/a.md', form: 'image', product: '', status: '待创作', heat: 500, mtime: 1 }]
  const r = pickTopic({ queue, delegation: dlg })
  assert.equal(r.topic, null)
  assert.match(r.reason, /品牌/)
})

test('关键词只做命中过滤，不参与打分', () => {
  const queue = [
    { title: 'AI 提效实录', rel: 'content/a.md', form: 'image', product: '甲产品', status: '待创作', heat: 100, mtime: 1 },
    { title: '周末去哪玩', rel: 'content/b.md', form: 'image', product: '甲产品', status: '待创作', heat: 900, mtime: 2 },
  ]
  const r = pickTopic({ queue, delegation: { ...dlg, queue: { ...dlg.queue, keywords: ['AI', '提效'] } } })
  assert.equal(r.topic.title, 'AI 提效实录')
  assert.equal(r.left, 1)
})

test('留底不够只报数：立项与补采都不在挑题里做', () => {
  const queue = [{ title: '只剩一条', rel: 'content/a.md', form: 'image', product: '甲产品', status: '待创作', heat: 1, mtime: 1 }]
  const r = pickTopic({ queue, delegation: dlg })
  assert.equal(r.topic.title, '只剩一条')
  assert.equal(r.left, 1)
  assert.match(r.reason, /保留 1 条，低于下限 2/)
  assert.equal('fill' in r, false, '挑题不碰采集卡，也不替人立项')
})

test('queuePeek：界面那块队列拿的是同一串题，还够跑几天按一天几集算', () => {
  const queue = [
    { title: '甲高热', rel: 'content/b.md', form: 'image', product: '甲产品', status: '待创作', heat: 900, mtime: 2 },
    { title: '甲低热', rel: 'content/a.md', form: 'image', product: '甲产品', status: '待创作', heat: 100, mtime: 1 },
    { title: '甲中热', rel: 'content/c.md', form: 'image', product: '甲产品', status: '待创作', heat: 500, mtime: 3 },
    { title: '甲第四', rel: 'content/d.md', form: 'image', product: '甲产品', status: '待创作', heat: 400, mtime: 4 },
    { title: '甲第五', rel: 'content/e.md', form: 'image', product: '甲产品', status: '待创作', heat: 300, mtime: 5 },
    { title: '甲第六', rel: 'content/f.md', form: 'image', product: '甲产品', status: '待创作', heat: 200, mtime: 6 },
  ]
  const q = queuePeek({ queue, delegation: dlg, perDay: 2 })
  assert.deepEqual(q.top.map((t) => t.title), ['甲高热', '甲中热', '甲第四', '甲第五', '甲第六'])
  assert.equal(q.left, 6)
  assert.equal(q.days, 3)          // 一天两集 → 六条跑三天
  assert.deepEqual(queuePeek({ queue, delegation: dlg, perDay: 0 }).days, 6, '没有时刻按一天一集算')
  // 同一套筛选：top[0] 必须就是 pickTopic 挑中的那一题
  assert.equal(q.top[0].title, pickTopic({ queue, delegation: dlg }).topic.title)
})

test('delegateJobs：停用的与今天不该跑的都不出任务', () => {
  const now = new Date(2026, 10, 4, 0, 0, 0).getTime() // 本机历法的 2026-11-04 周三
  const list = [
    { id: 'a', name: 'A', enabled: true, at: ['08:40', '14:20'], days: [3, 4] },
    { id: 'b', name: 'B', enabled: false, at: ['09:00'], days: [3] },
    { id: 'c', name: 'C', enabled: true, at: ['07:00'], days: [6, 7] },
  ]
  const jobs = delegateJobs(list, { now })
  assert.deepEqual(jobs, [
    { name: 'delegate:a@08:40', task: 'delegate:a', at: '08:40', jitterMin: 10, graceMin: 120 },
    { name: 'delegate:a@14:20', task: 'delegate:a', at: '14:20', jitterMin: 10, graceMin: 120 },
  ])
})

test('周日要单独认（getDay 的 0 记成 7）', () => {
  const now = new Date(2026, 10, 8, 0, 0, 0).getTime() // 本机历法的 2026-11-08 周日
  assert.equal(delegateJobs([{ id: 'a', enabled: true, at: ['10:00'], days: [7] }], { now }).length, 1)
  assert.equal(delegateJobs([{ id: 'a', enabled: true, at: ['10:00'], days: [1] }], { now }).length, 0)
})

// 折算的基准都取「本机历法上的周三/周日」：getDay 本来就按本机日历算，
// 用例钉住同一天几集/停用/星期三轴，不因跑测试的时区换判据。
const wed = new Date(2026, 10, 4, 8, 0, 0).getTime() // 2026-11-04 周三

test('delegateJobs：时刻乱序按早到晚排，带空格与重复的时刻都只出一行——排班按名字记账，重名会把一集跑两遍', () => {
  const jobs = delegateJobs(
    [{ id: 'a', enabled: true, at: ['14:20', '08:40 ', '14:20', ''], days: [3] }],
    { now: wed },
  )
  assert.deepEqual(jobs, [
    { name: 'delegate:a@08:40', task: 'delegate:a', at: '08:40', jitterMin: 10, graceMin: 120 },
    { name: 'delegate:a@14:20', task: 'delegate:a', at: '14:20', jitterMin: 10, graceMin: 120 },
  ])
})

test('delegateJobs：days 缺省或 null 天天出，空数组一天都不出', () => {
  assert.equal(delegateJobs([{ id: 'a', enabled: true, at: ['08:40'] }], { now: wed }).length, 1)
  assert.equal(delegateJobs([{ id: 'a', enabled: true, at: ['08:40'], days: null }], { now: wed }).length, 1)
  assert.deepEqual(delegateJobs([{ id: 'a', enabled: true, at: ['08:40'], days: [] }], { now: wed }), [])
})

test('delegateJobs：enabled 缺省算开；没 id 的不进排班；at 给单个字符串也接得住', () => {
  assert.equal(delegateJobs([{ id: 'a', at: ['08:40'], days: [3] }], { now: wed }).length, 1)
  assert.deepEqual(delegateJobs([{ at: ['08:40'], days: [3] }], { now: wed }), [])
  assert.deepEqual(delegateJobs([{ id: 'a', at: '08:40', days: [3] }], { now: wed }).map((j) => j.at), ['08:40'])
  assert.deepEqual(delegateJobs([], { now: wed }), [])
})

test('delegateJobs 吃 readDelegations 的原样产出：名字用委托 id，改显示名挪不走账', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const d = planDelegation({ name: '每天一集甲', brand: '甲产品', accounts: ['xhs-main'], at: ['14:20', '08:40'] }, opts)
  upsertDelegation(d, root)
  const jobs = delegateJobs(readDelegations(root), { now: wed })
  assert.deepEqual(jobs.map((j) => j.name), [`delegate:${d.id}@08:40`, `delegate:${d.id}@14:20`])
  assert.deepEqual(jobs.map((j) => j.task), [`delegate:${d.id}`, `delegate:${d.id}`])
})

test('delegateIdOf：只认 delegate: 打头的排班任务，既有定时一律回 null', () => {
  assert.equal(delegateIdOf('delegate:abc123'), 'abc123')
  assert.equal(delegateIdOf('viral'), null)
  assert.equal(delegateIdOf('collect-daily'), null)
  assert.equal(delegateIdOf(undefined), null)
  assert.equal(delegateIdOf(''), null)
  // 委托 id 里带冒号也接得住：切的是第一个前缀，不是按冒号分词
  assert.equal(delegateIdOf('delegate:a:b'), 'a:b')
})

test('stageCheck：稿缺段落就点名缺哪一段', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  mkdirSync(join(root, 'content/Projects/发布排期/小红书/待发布'), { recursive: true })
  mkdirSync(join(root, 'content/Projects/发布排期/抖音/待发布'), { recursive: true })
  const xhs = 'content/Projects/发布排期/小红书/待发布/甲.md'
  const dy = 'content/Projects/发布排期/抖音/待发布/甲.md'
  writeFileSync(join(root, xhs), '# 甲标题\n\n## 备忘录正文\n\n')
  writeFileSync(join(root, dy), '# 抖音标题\n\n## 抖音文案\n\n')
  const drafts = [{ rel: xhs, platform: '小红书' }, { rel: dy, platform: '抖音' }]
  const r = stageCheck({ root, drafts, form: 'image', expectPages: 1 })
  assert.equal(r.copy.ok, false)
  assert.match(r.copy.error, /小红书版没有正文/)
  assert.match(r.copy.error, /抖音文案是空的/)
})

test('stageCheck：卡面与渲染按文件判，Agent 说做完不算', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  mkdirSync(join(root, 'content/Projects/卡片'), { recursive: true })
  mkdirSync(join(root, 'public/cards/jia'), { recursive: true })
  const md = '# 甲\n\n## 备忘录正文\n\n真的正文一段。\n\n卡片数据：jia.json\n'
  const rel = 'content/Projects/发布排期/小红书/待发布/甲.md'
  mkdirSync(join(root, 'content/Projects/发布排期/小红书/待发布'), { recursive: true })
  writeFileSync(join(root, rel), md)
  // 卡面要过的是 card-core 的机械核查：封面硬性只要标题，echo 与核心观点缺了只提示不拦——夹具照核查认的样子写
  const cardJson = { slug: 'jia', brand: '甲', title: '甲', pages: [{ layout: 'cover', title: '甲钩子', echo: '一句回声', items: [{ zh: '核心观点一', en: 'Point one' }] }] }
  writeFileSync(join(root, 'content/Projects/卡片/jia.json'), JSON.stringify(cardJson))
  const drafts = [{ rel, platform: '小红书', slug: 'jia' }]
  const noPng = stageCheck({ root, drafts, form: 'image', expectPages: 1 })
  assert.equal(noPng.card.ok, true)
  assert.equal(noPng.render.ok, false)
  assert.match(noPng.render.error, /png/)
  writeFileSync(join(root, 'public/cards/jia/01.png'), 'x')
  assert.equal(stageCheck({ root, drafts, form: 'image', expectPages: 1 }).render.ok, true)
  // 上面那份卡面是过了机械核查的样子；换一张连标题都没有的封面，判定要按 checkCard 的清单打回
  writeFileSync(join(root, 'content/Projects/卡片/jia.json'), JSON.stringify({ slug: 'jia', brand: '甲', title: '甲', pages: [{ layout: 'cover' }] }))
  const badCard = stageCheck({ root, drafts, form: 'image', expectPages: 1 })
  assert.equal(badCard.card.ok, false)
  assert.match(badCard.card.error, /机械核查不过/)
  assert.match(badCard.card.error, /封面缺标题/)
})

test('stageCheck：卡面页数对不上设定就点名差几页，渲染跟着按设定要几张', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  mkdirSync(join(root, 'content/Projects/卡片'), { recursive: true })
  mkdirSync(join(root, 'public/cards/jia'), { recursive: true })
  const rel = 'content/Projects/发布排期/小红书/待发布/甲.md'
  mkdirSync(join(root, 'content/Projects/发布排期/小红书/待发布'), { recursive: true })
  writeFileSync(join(root, rel), '# 甲\n\n## 备忘录正文\n\n真的正文一段。\n\n卡片数据：jia.json\n')
  const cardJson = { slug: 'jia', brand: '甲', title: '甲', pages: [{ layout: 'cover', title: '甲钩子', echo: '一句回声', items: [{ zh: '核心观点一', en: 'Point one' }] }] }
  writeFileSync(join(root, 'content/Projects/卡片/jia.json'), JSON.stringify(cardJson))
  const drafts = [{ rel, platform: '小红书', slug: 'jia' }]
  // 设定要 5 页，Agent 只写 1 页：卡面那段判据的最后一句是「页数 == card.pages」，少四页必须打回
  const r = stageCheck({ root, drafts, form: 'image', expectPages: 5 })
  assert.equal(r.card.ok, false)
  assert.match(r.card.error, /只写了 1 页/)
  assert.match(r.card.error, /设定要 5 页/)
  assert.match(r.render.error, /要 5 张/)
  // 页数对上设定的那一版照过；此时渲染才该数 png
  writeFileSync(join(root, 'content/Projects/卡片/jia.json'), JSON.stringify({ ...cardJson, pages: Array.from({ length: 5 }, (_, i) => (i === 0 ? cardJson.pages[0] : { layout: 'point', title: `观点${i}`, echo: `回声${i}`, items: [{ zh: `核心观点${i + 1}`, en: `Point ${i + 1}` }] })) }))
  assert.equal(stageCheck({ root, drafts, form: 'image', expectPages: 5 }).card.ok, true)
})

test('stageCheck：没挂卡片声明行的图文稿判卡面失败', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const rel = 'content/Projects/发布排期/小红书/待发布/乙.md'
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), '# 乙\n\n## 备忘录正文\n\n一段正文。\n')
  const r = stageCheck({ root, drafts: [{ rel, platform: '小红书', slug: 'yi' }], form: 'image', expectPages: 5 })
  assert.equal(r.card.ok, false)
  assert.match(r.card.error, /卡片/)
})

test('视频形态只看成片在不在', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const rel = 'content/Projects/发布排期/抖音/待发布/丙.md'
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), '# 丙\n\n## 抖音文案\n\n口播一两句。\n')
  const drafts = [{ rel, platform: '抖音', slug: 'bing' }]
  assert.equal(stageCheck({ root, drafts, form: 'video', expectPages: 0 }).render.ok, false)
  mkdirSync(join(root, 'public/videos'), { recursive: true })
  writeFileSync(join(root, 'public/videos/bing.mp4'), 'x')
  assert.equal(stageCheck({ root, drafts, form: 'video', expectPages: 0 }).render.ok, true)
})

test('正文两种写法都认；没标题与稿没落回来各说各的', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const rel = 'content/Projects/发布排期/小红书/待发布/丁.md'
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  const copyOf = (md) => {
    writeFileSync(join(root, rel), md)
    return stageCheck({ root, drafts: [{ rel, platform: '小红书' }], form: 'image', expectPages: 1 }).copy
  }
  // 仓里的小红书稿既有 ## 正文 也有 ## 备忘录正文，两种都得认，否则真稿会被判成没正文
  assert.equal(copyOf('# 丁\n\n## 正文\n\n一段正文。\n').ok, true)
  assert.equal(copyOf('# 丁\n\n## 备忘录正文\n\n一段正文。\n').ok, true)
  assert.match(copyOf('## 备忘录正文\n\n一段正文。\n').error, /没有标题/)
  const missing = stageCheck({
    root,
    drafts: [{ rel: 'content/Projects/发布排期/小红书/待发布/戊.md', platform: '小红书' }],
    form: 'image',
    expectPages: 1,
  })
  assert.equal(missing.copy.ok, false)
  assert.match(missing.copy.error, /稿文件不存在/)
})

test('episodeOutcome：五种结局各一条，判定表不留空档', () => {
  // press = 就地发布接通的账号 id；本机每个号都有推草稿脚本，脚本又一律停在「保存草稿」，
  // 所以「要人按那一下」只能认这一个事实，不许拿 script 字段当判据
  // press 就是「就地发布接通的那几个号」：服务端两道闸今天只放小红书（抖音停在只读探针）
  assert.deepEqual(PRESS_PLATFORMS, ['小红书'])
  const press = ['小红书']
  assert.deepEqual(episodeOutcome({ aborted: true, pushSteps: [], press }), { outcome: 'stopped', error: '人按了停止', waiting: [] })
  assert.deepEqual(episodeOutcome({ dryRun: true, pushSteps: [], press }), { outcome: 'drafted', error: '', waiting: [] })
  // 试运行跑砸了必须报 failed，不许被 dryRun 盖成「草稿已就位」
  assert.deepEqual(episodeOutcome({ dryRun: true, error: '写稿超时', pushSteps: [], press }), { outcome: 'failed', error: '写稿超时', waiting: [] })
  assert.deepEqual(episodeOutcome({ error: '写稿超时', pushSteps: [], press }), { outcome: 'failed', error: '写稿超时', waiting: [] })
  // 前五段齐了但没放行推：这一段没推过草稿，也是「草稿已就位」
  assert.deepEqual(episodeOutcome({ pushSteps: [], press }), { outcome: 'drafted', error: '', waiting: [] })
  assert.deepEqual(episodeOutcome({ pushSteps: [{ platform: '小红书', ok: true }], press }), { outcome: 'waiting-publish', error: '', waiting: ['小红书'] })
  assert.deepEqual(episodeOutcome({ pushSteps: [{ platform: '公众号', ok: true }], press }), { outcome: 'pushed', error: '', waiting: [] })
  const half = episodeOutcome({ pushSteps: [{ platform: '公众号', ok: true }, { platform: '小红书', ok: false, error: '登录掉了' }], press })
  assert.equal(half.outcome, 'pushed')
  assert.match(half.error, /小红书/)
})

test('就地发布接了两个号：waiting 把两个都列出来，一个都不许漏', () => {
  const r = episodeOutcome({
    pushSteps: [{ platform: '小红书', ok: true }, { platform: '小红书-老己', ok: true }, { platform: '公众号', ok: true }],
    press: ['小红书', '小红书-老己'],   // 同一平台的第二个号：id 带昵称，平台名还是小红书
  })
  assert.equal(r.outcome, 'waiting-publish')
  assert.deepEqual(r.waiting, ['小红书', '小红书-老己'])
})

test('推草稿一个号都没推成 = 失败，不算草稿已就位', () => {
  const r = episodeOutcome({ pushSteps: [{ platform: '小红书', ok: false, error: '风控' }], press: ['小红书'] })
  assert.equal(r.outcome, 'failed')
  assert.match(r.error, /风控/)
})

test('台账：编号按委托自增；开集就落盘，每段跑完原地重写同一行', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const now = Date.now()
  assert.equal(nextEpisodeNo([], 'a'), 1)
  assert.equal(nextEpisodeNo([{ id: 'a', no: 3, startedAt: now }, { id: 'b', no: 9, startedAt: now }], 'a'), 4)
  const e = openEpisode({ id: 'a', name: '甲', episodeNo: 1, topicRel: 'content/t.md', startedAt: now })
  assert.deepEqual(readRuns(root), [])
  assert.equal(e.outcome, 'running')
  assert.deepEqual(e.stages, {})
  assert.deepEqual(e.stageSec, {})
  assert.deepEqual(e.waiting, [])
  saveEpisode(e, root)
  assert.equal(readRuns(root).length, 1, '开集就要有行：进程下一秒死了也认得出跑过这一集')
  e.stages.copy = 'ok'
  e.stageSec.copy = 41
  saveEpisode(e, root)
  assert.equal(readRuns(root).length, 1, '同一集只有一行，段段覆写')
  assert.equal(readRuns(root)[0].stages.copy, 'ok')
  assert.equal(readRuns(root)[0].stageSec.copy, 41)
  const done = closeEpisode(e, { finishedAt: now + 60_000, outcome: 'waiting-publish', error: '', stages: { pick: 'ok', copy: 'ok' }, stageSec: { pick: 3, copy: 41 }, minutes: 1, drafts: [], cardRel: '', pngCount: 0, pushSteps: [], waiting: ['小红书'], dryRun: false })
  saveEpisode(done, root)
  assert.equal(readRuns(root).length, 1)
  assert.equal(readRuns(root)[0].no, 1)
  assert.deepEqual(readRuns(root)[0].waiting, ['小红书'])
})

test('滚动窗口：满 200 条砍旧的，超过 90 天的也砍——天天出集也不会把文件堆大', () => {
  const now = Date.UTC(2026, 10, 5)
  const rows = (n, startedAt) => Array.from({ length: n }, (_, i) => ({ id: 'a', no: i, startedAt }))
  assert.equal(trimRuns(rows(250, now), { now }).length, 200)
  assert.equal(trimRuns(rows(250, now), { now }).at(-1).no, 249, '砍的是最旧的')
  assert.deepEqual(trimRuns([{ id: 'a', no: 1, startedAt: now - 91 * 86400_000 }, { id: 'a', no: 2, startedAt: now }], { now }), [{ id: 'a', no: 2, startedAt: now }])
  assert.deepEqual(trimRuns([{ id: 'a', no: 1 }], { now }), [], '没有 startedAt 的脏行不留着')
  assert.equal(trimRuns([{ id: 'a', no: 1, startedAt: now - 89 * 86400_000 }], { now }).length, 1, '尺就是 90 天：89 天前的还留着，别把历史悄悄砍短')
})

test('开机回收：进程断了留下的在跑行判失败，正在跑的那一集不许被回收', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const now = Date.now()
  // 分钟数一律按 RUNS_STALE_MIN 加减：用例钉的是「过了阈值才收」这条规则，调阈值不该改测试
  const past = (RUNS_STALE_MIN + 1) * 60_000
  const stale = { id: 'a', no: 1, startedAt: now - past, outcome: 'running', stages: { pick: 'ok', copy: 'ok' }, stageSec: { pick: 3, copy: 41 } }
  const live = { id: 'a', no: 2, startedAt: now - 60_000, outcome: 'running', stages: {}, stageSec: {} }
  const closed = { id: 'a', no: 3, startedAt: now - past, outcome: 'pushed', stages: {}, stageSec: {} }
  writeRuns([stale, live, closed], root)
  const taken = reconcileRuns({ root, live: [{ id: 'a', episodeNo: 2 }], now })
  assert.equal(taken.length, 1)
  assert.equal(taken[0].no, 1)
  assert.equal(taken[0].outcome, 'failed')
  assert.match(taken[0].error, /进程断了/)
  assert.equal(readRuns(root).find((r) => r.no === 1).outcome, 'failed', '回收要落盘')
  assert.equal(readRuns(root).find((r) => r.no === 2).outcome, 'running', '本进程正在跑的不能动')
  assert.equal(readRuns(root).find((r) => r.no === 3).outcome, 'pushed', '已结集的不能动')
})

test('超上限还没结集的行才回收；live 空表就是整机重启', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const now = Date.now()
  writeRuns([{ id: 'a', no: 1, startedAt: now - (RUNS_STALE_MIN - 1) * 60_000, outcome: 'running', stages: {}, stageSec: {} }], root)
  assert.deepEqual(reconcileRuns({ root, live: [], now }), [], '还差一分钟到阈值：可能真在跑补采，先别判死')
  assert.equal(reconcileRuns({ root, live: [], now: now + 2 * 60_000 }).length, 1)
})

test('episodesToday：只数这一条委托本机日历今天开过的集', () => {
  const at = (day, h, m = 0) => new Date(2026, 10, 4 + day, h, m, 0).getTime()   // 2026-11-04 是周三
  const now = at(0, 8, 30)
  const runs = [
    { id: 'a', no: 1, startedAt: at(0, 0, 20), outcome: 'pushed' },        // 今天刚过午夜那一集
    { id: 'a', no: 2, startedAt: at(0, 8, 40), outcome: 'running' },       // 正在跑的也算开过
    { id: 'a', no: 3, startedAt: at(0, 9, 0), outcome: 'drafted', dryRun: true },
    { id: 'a', no: 4, startedAt: at(-1, 23, 50), outcome: 'pushed' },      // 昨天差十分钟过夜那一集
    { id: 'a', no: 5, startedAt: at(1, 8, 40), outcome: 'pushed' },
    { id: 'b', no: 1, startedAt: at(0, 8, 40), outcome: 'pushed' },
  ]
  assert.equal(episodesToday(runs, 'a', { now }), 2, '跨日边界按本机日历日：昨天 23:50 那集不许记到今天头上')
  assert.equal(episodesToday(runs, 'b', { now }), 1, '两条委托各数各的，不串数')
  assert.equal(episodesToday(runs, 'c', { now }), 0)
  assert.equal(episodesToday([], 'a', { now }), 0)
})

test('episodesToday 不给 now 就按此刻算：没 startedAt 的脏行不算今天开过的', () => {
  const d = new Date()
  const at = (day, h) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, h, 0, 0).getTime()
  assert.equal(episodesToday([{ id: 'a', no: 1, startedAt: at(0, 9) }], 'a'), 1)
  assert.equal(episodesToday([{ id: 'a', no: 1, startedAt: at(-1, 9) }], 'a'), 0)
  assert.equal(episodesToday([{ id: 'a', no: 1 }], 'a'), 0)
})

test('本周用掉的题：只认这一条委托近 7 天开过的那些，空 topicRel 不进排除表', () => {
  const now = Date.UTC(2026, 10, 5)
  const runs = [
    { id: 'a', no: 1, startedAt: now - 2 * 86400_000, topicRel: 'content/甲.md' },
    { id: 'a', no: 2, startedAt: now - 9 * 86400_000, topicRel: 'content/上周.md' },
    { id: 'b', no: 1, startedAt: now - 86400_000, topicRel: 'content/乙.md' },
    { id: 'a', no: 3, startedAt: now - 86400_000 },                       // 停在挑题之前
    { id: 'a', no: 4, startedAt: now - 86400_000, topicRel: '' },
  ]
  assert.deepEqual(weekTopicTitles(runs, { id: 'a', now }), ['甲'])
  assert.deepEqual(weekTopicTitles(runs, { now }), ['甲', '乙'], '不分委托时把别条用过的也算上')
})

test('队列读数：还几天按时刻个数算，前 5 条就是机器接下来要挑的那几题', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  mkdirSync(join(root, 'config'), { recursive: true })
  mkdirSync(join(root, 'src/data'), { recursive: true })
  writeFileSync(join(root, 'config/delegations.json'), JSON.stringify({
    delegations: [{ id: 'a', name: '甲', brand: '甲产品', form: 'image', accounts: ['xhs-main'], at: ['08:40', '14:20'], days: [1, 2, 3, 4, 5, 6, 7], enabled: true }],
  }))
  const topics = Array.from({ length: 7 }, (_, i) => ({ title: `题${i}`, file: `content/t${i}.md`, status: '待创作', product: '甲产品', form: 'image', likes: 700 - i * 100 }))
  writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({ topics, viral: [] }))
  const q = delegateQueues(root)
  assert.equal(q.a.left, 7)
  assert.equal(q.a.days, 3, '一天两集，七条跑三天')
  // 热度 = 赞 + 藏×2 + 评×3（heatScore 那份），这里只给赞，所以序就是 题0 → 题6
  assert.deepEqual(q.a.top.map((t) => t.title), ['题0', '题1', '题2', '题3', '题4'])
})

test('台账落盘走 tmp + rename；读写同一条尺，手改的裸数组与半截 JSON 都读得回来', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const now = Date.now()
  assert.equal(RUNS_REL, 'metrics/delegate-runs.json', '账本落在 metrics：这份是机器产物，不进 git')
  const rows = Array.from({ length: 250 }, (_, i) => ({ id: 'a', no: i, startedAt: now }))
  assert.equal(writeRuns(rows, root).length, 200, '写进去就砍：落盘的那份已经是窗口内的')
  assert.equal(readRuns(root).length, 200, '读回来还是 200 条：尺只有一把')
  assert.ok(!existsSync(join(root, `${RUNS_REL}.tmp`)), '不许留半截 tmp')
  assert.match(readFileSync(join(root, RUNS_REL), 'utf8'), /^\{\n {2}"runs": \[/, '外面包一层 runs 再落盘')
  // 这文件 gitignore、人会手改：裸数组那种写法照读，别让人对着空界面猜
  writeFileSync(join(root, RUNS_REL), JSON.stringify([{ id: 'a', no: 1, startedAt: now }]))
  assert.deepEqual(readRuns(root), [{ id: 'a', no: 1, startedAt: now }])
  writeFileSync(join(root, RUNS_REL), '{半截')
  assert.deepEqual(readRuns(root), [])
})

test('同一集那一行按 id + no 认；两条委托的同集号不互相顶掉', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const now = Date.now()
  const a1 = openEpisode({ id: 'a', name: '甲', episodeNo: 1, topicRel: 'content/甲.md', startedAt: now })
  const b1 = openEpisode({ id: 'b', name: '乙', episodeNo: 1, topicRel: 'content/乙.md', startedAt: now })
  saveEpisode(a1, root)
  saveEpisode(b1, root)
  saveEpisode({ ...a1, stages: { pick: 'ok' } }, root)
  assert.equal(readRuns(root).length, 2, '两个委托各一行，段段覆写不追加')
  assert.deepEqual(readRuns(root).find((r) => r.id === 'a').stages, { pick: 'ok' })
  assert.deepEqual(readRuns(root).find((r) => r.id === 'b').stages, {}, '别把甲的段写进乙那一行')
})

test('结集那一下：没给的字段退回开集那一份或空值，界面读到的键永远在', () => {
  const now = Date.now()
  const e = openEpisode({ id: 'a', name: '甲', episodeNo: 1, topicRel: 'content/甲.md', startedAt: now })
  e.stages = { pick: 'ok', copy: 'ok' }
  e.stageSec = { pick: 3, copy: 41 }
  const closed = closeEpisode(e, { finishedAt: now + 61_000, outcome: 'drafted', minutes: 1.02 })
  assert.deepEqual(closed.stages, { pick: 'ok', copy: 'ok' }, '没传 stages 就留着段段写进去的那一份')
  assert.deepEqual(closed.stageSec, { pick: 3, copy: 41 })
  assert.equal(closed.minutes, 1, '分钟取整：界面那一格不许出现 1.02')
  assert.equal(closed.no, 1)
  assert.equal(closed.finishedAt, now + 61_000)
  assert.deepEqual([closed.drafts, closed.pushSteps, closed.waiting], [[], [], []])
  assert.deepEqual([closed.pngCount, closed.cardRel, closed.error, closed.dryRun], [0, '', '', false])
})

test('回收留下验尸报告：跑到第几段就停在第几段，分钟数按真实时长算', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const now = Date.now()
  // 阈值加减一分钟：用例钉的是「过了阈值才收」这条规则，不是那个数——调阈值不该改测试
  const stale = (RUNS_STALE_MIN + 1) * 60_000
  writeRuns([{ id: 'a', no: 1, startedAt: now - stale, outcome: 'running', stages: { pick: 'ok', copy: 'ok' }, stageSec: { pick: 3, copy: 41 } }], root)
  const taken = reconcileRuns({ root, live: [], now })
  assert.deepEqual(taken[0].stages, { pick: 'ok', copy: 'ok' }, 'stages 是崩溃后唯一可读的痕迹，一个字都不许改')
  assert.deepEqual(taken[0].stageSec, { pick: 3, copy: 41 })
  assert.equal(taken[0].minutes, RUNS_STALE_MIN + 1, '分钟数就是它跑了多久：超阈值那一截真空要看得见')
  assert.equal(readRuns(root)[0].finishedAt, now)
  // 真在跑的那一集就算超过阈值也不能被回收：live 那一侧认的是 episodeNo，台账这一行存的是 no，两个名字都要用上
  writeRuns([{ id: 'a', no: 9, startedAt: now - stale, outcome: 'running', stages: {}, stageSec: {} }], root)
  assert.deepEqual(reconcileRuns({ root, live: [{ id: 'a', episodeNo: 9 }], now }), [], '本进程跑到阈值之外的那一集还在说话，判死要留给不在 live 的行')
})

test('队列读数吃台账的排除表：界面列的那几条不会就是本周跑过的题', () => {
  const root = mkdtempSync(join(tmpdir(), 'dlg-'))
  const now = Date.UTC(2026, 10, 5)
  mkdirSync(join(root, 'config'), { recursive: true })
  mkdirSync(join(root, 'src/data'), { recursive: true })
  writeFileSync(join(root, 'config/delegations.json'), JSON.stringify({
    delegations: [{ id: 'a', name: '甲', brand: '甲产品', form: 'image', accounts: ['xhs-main'], at: ['08:40'], days: [1, 2, 3, 4, 5, 6, 7], enabled: true }],
  }))
  const topics = Array.from({ length: 7 }, (_, i) => ({ title: `题${i}`, file: `content/题${i}.md`, status: '待创作', product: '甲产品', form: 'image', likes: 700 - i * 100 }))
  writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({ topics, viral: [] }))
  writeRuns([
    { id: 'a', no: 1, startedAt: now - 86400_000, topicRel: 'content/题0.md', outcome: 'pushed' },
    // 别条委托用过的题同样进排除表：两条委托撞同一题，界面上看着像机器挑错了
    { id: 'b', no: 7, startedAt: now - 2 * 86400_000, topicRel: 'content/题1.md', outcome: 'pushed' },
  ], root)
  const q = delegateQueues(root, { now })
  assert.equal(q.a.left, 5, '本周跑过的题不再进读数')
  assert.deepEqual(q.a.top.map((t) => t.title), ['题2', '题3', '题4', '题5', '题6'])
  assert.equal(q.a.days, 5)
})

test('补采清单：只认新出现的、有热度读数的，按热度取前几条', () => {
  const before = [{ rel: 'content/Inbox/爆款采集/小红书/old.md', title: '老卡', heat: 900, hasHeat: true, converted: '', mtime: 1 }]
  const after = [
    ...before,
    { rel: 'content/a.md', title: '高热', heat: 800, hasHeat: true, converted: '', mtime: 2 },
    { rel: 'content/b.md', title: '没读数', heat: 0, hasHeat: false, converted: '', mtime: 3 },
    { rel: 'content/c.md', title: '低热', heat: 100, hasHeat: true, converted: '', mtime: 4 },
    { rel: 'content/d.md', title: '已立项', heat: 700, hasHeat: true, converted: '2026-11-04', mtime: 5 },
  ]
  assert.deepEqual(newFillItems({ before, after, count: 2 }).map((x) => x.title), ['高热', '低热'])
})

test('补采清单：一条新的都没有就返空，不许把老卡再立一遍', () => {
  const rows = [{ rel: 'content/a.md', title: '甲', heat: 1, hasHeat: true, converted: '', mtime: 1 }]
  assert.deepEqual(newFillItems({ before: rows, after: rows, count: 3 }), [])
})

test('补采清单：count 兜到 1，配置给了脏值也不许一条都不补', () => {
  const after = [{ rel: 'content/a.md', title: '甲', heat: 1, hasHeat: true, converted: '', mtime: 1 }]
  assert.equal(newFillItems({ before: [], after, count: 0 }).length, 1)
})
