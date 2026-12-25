import { readCreationSnapshot, stripCreationSnapshot } from './creation/creation-context.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, relative, basename } from 'node:path'
import vm from 'node:vm'
import * as snapshotCore from './raw-snapshot-core.mjs'
import { shiftDay, localDay } from './day-core.mjs'
import { commentsLine } from './lesson-core.mjs'
import { SHORT_COPY_SECTION, publishTextFor, stripAssetDeclarations, PUBLISH_MUSIC } from './collect-note-core.mjs'
import { normalizeProduct } from './products-core.mjs'



const buildSource = readFileSync(new URL('./build-data.mjs', import.meta.url), 'utf8')
const publishSource = readFileSync(new URL('./publish-check.mjs', import.meta.url), 'utf8')
const block = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
const plain = (value) => JSON.parse(JSON.stringify(value))
const metricAt = '2026-11-01T10:00:00.000Z'
const laterAt = '2026-11-02T10:00:00.000Z'
const commentEvidence = {
  status: 'collected', collectedAt: metricAt, source: 'creator', coverage: 'sample',
  total: 7, sampled: 1, cursor: 'next-page',
  items: [{ id: 'c1', text: '什么时候更新？', likes: 2, replies: [{ id: 'r1', text: '明天' }] }],
}
const accounts = [{ id: '主号', key: 'a', platform: '抖音' }, { id: '二号', key: 'b', platform: '抖音' }]
const article = (extra = {}) => ({
  title: '同一个完整标题', copy: '', account: '主号', date: '2026-11-01', status: 'ready',
  detected: {}, publishLinks: {}, metrics: {}, ...extra,
})
const raw = (date, notes, publishedList = []) => ({
  date, collectedAt: date === '2026-11-01' ? metricAt : laterAt,
  platforms: { a: { notes, publishedList } },
})

function buildPipeline(raws, articles = []) {
  const files = Object.fromEntries(raws.map((r, i) => [`${i}.json`, JSON.stringify(r)]))
  const context = vm.createContext({
    ...snapshotCore, structuredClone, URL, join, ROOT: '/fixture', METRICS_ROOT: '/fixture/metrics', console,
    existsSync: () => true, readdirSync: () => Object.keys(files),
    readFileSync: (path) => {
      assert.ok(path.startsWith('/fixture/metrics/raw/'), 'only fixture snapshots may be read')
      return files[path.split('/').pop()]
    },
    localDay: () => '2026-11-03', shiftDay, accounts, articles, commentsLine,
  })
  vm.runInContext(block(buildSource, 'function toNum(', 'const SCRIPT_SECTION ='), context)
  context.snapshots = vm.runInContext('parseSnapshots()', context)
  vm.runInContext(block(buildSource, 'const normTitle =', 'const quotes = parseQuotes()'), context)
  return { snapshots: plain(context.snapshots), articles: plain(articles) }
}

async function runCheck(platform, payload) {
  const result = { platforms: {}, notes: {} }
  const context = vm.createContext({
    result, stats: {}, authed: new Set(), KEY: 'a', ACCT: { nickname: '测试账号' }, BACKEND: { a: 'https://example.com' },
    fmt: (value) => value ? '2026-11-01 10:00' : null,
    gotoTolerant: async () => {}, clearLog: async () => {}, sleep: async () => {}, readNum: async () => null,
    waitApi: async () => payload, poll: async () => ({ token: 'fixture' }),
    notRead: async () => 'fixture unavailable',
    page: { fetch: async () => ({ body: JSON.stringify(payload) }) },
  })
  vm.runInContext(block(publishSource, 'const CHECKS =', 'const onlyAt ='), context)
  await vm.runInContext(`CHECKS[${JSON.stringify(platform)}]()`, context)
  return plain(result)
}

async function writePublishSnapshot(prev, result, stats = {}) {
  let written
  const context = vm.createContext({
    ...snapshotCore, structuredClone, ROOT: '/fixture', DATA_ROOT: '/fixture', DATE: '2026-11-02', result, stats,
    fs: {
      readFile: async (path) => {
        assert.equal(path, '/fixture/metrics/raw/2026-11-02.json')
        if (!prev) throw new Error('ENOENT')
        return JSON.stringify(prev)
      },
      mkdir: async () => {},
      writeFile: async (path, text) => {
        assert.equal(path, '/fixture/metrics/raw/2026-11-02.json')
        written = JSON.parse(text)
      },
    },
  })
  await vm.runInContext(`(async () => { ${block(publishSource, 'const outPath =', 'const loginPath =')} })()`, context)
  return written
}

test('XHS published list preserves the known post ID', async () => {
  const result = await runCheck('小红书', { data: { notes: [{ id: 'x1', display_title: '小红书标题', time: '2026-11-01 10:00', permission_code: 0 }] } })
  assert.equal(result.platforms.a[0].postId, 'x1')
  assert.equal(result.platforms.a[0].url, 'https://www.xiaohongshu.com/explore/x1')
})

test('Douyin aliases and metric note preserve the same known identity', async () => {
  const result = await runCheck('抖音', { aweme_list: [{ aweme_id: '7650000000000000001', item_title: '母题', desc: '发布文案', create_time: 1, statistics: { play_count: 0 } }] })
  assert.deepEqual(result.platforms.a.map((n) => n.postId), ['7650000000000000001', '7650000000000000001'])
  assert.equal(result.notes.a[0].postId, '7650000000000000001')
  assert.equal(result.notes.a[0].url, 'https://www.douyin.com/video/7650000000000000001')
  assert.equal(result.notes.a[0].views, 0)
})

test('Kuaishou metric notes retain the known ID and URL', async () => {
  const result = await runCheck('快手', { data: { list: [{ workId: 'k1', title: '快手标题\n正文', publishStatus: 4, uploadTime: 1, playCount: 8 }] } })
  assert.equal(result.platforms.a[0].postId, 'k1')
  assert.equal(result.notes.a[0].postId, 'k1')
  assert.equal(result.notes.a[0].url, 'https://www.kuaishou.com/short-video/k1')
})

test('WeChat metric notes retain the actual content URL without inventing an ID', async () => {
  const result = await runCheck('公众号', { publish_page: JSON.stringify({ publish_list: [{ publish_info: JSON.stringify({ sent_info: { time: 1 }, appmsg_info: [{ title: '公众号标题', content_url: 'https://mp.weixin.qq.com/s/actual', read_num: 3 }] }) }] }) })
  assert.equal(result.notes.a[0].url, 'https://mp.weixin.qq.com/s/actual')
  assert.ok(!result.notes.a[0].postId)
})

test('publish-check merges notes rather than deleting prior comment evidence or unmatched posts', async () => {
  const prev = raw('2026-11-01', [
    { postId: 'p1', title: '旧标题', views: 9, commentEvidence },
    { postId: 'p2', title: '未在本轮列表出现', views: 5 },
  ])
  prev.platforms.a.daily = [{ date: '2026-11-01', views: 11 }]
  const result = { collectedAt: laterAt, platforms: { a: [{ postId: 'p1', title: '新标题' }] }, notes: { a: [{ postId: 'p1', title: '新标题', views: 12 }] } }
  const written = await writePublishSnapshot(prev, result, { a: { followers: 3 } })
  assert.equal(written.platforms.a.notes.length, 2)
  assert.deepEqual(written.platforms.a.notes.find((n) => n.postId === 'p1').commentEvidence, commentEvidence)
  assert.equal(written.platforms.a.notes.find((n) => n.postId === 'p1').views, 12)
  assert.equal(written.collectedAt, metricAt)
  assert.equal(written.publishedListAt, laterAt)
  assert.equal(written.platforms.a.followers, 3)
  assert.deepEqual(written.platforms.a.daily, [{ date: '2026-11-01', views: 11 }])
})

test('publish-check retains original collectedAt semantics for a new snapshot', async () => {
  const written = await writePublishSnapshot(null, { collectedAt: laterAt, platforms: {}, notes: {} })
  assert.equal(written.collectedAt, laterAt)
  assert.equal(written.publishedListAt, laterAt)
})

test('actual snapshot normalization preserves note identity, URLs, evidence fields and metric time', () => {
  const output = buildPipeline([raw('2026-11-01', [{ postId: 123, title: '笔记标题', url: 'https://example.com/p1', views: '1,200', commentEvidence }], [{ postId: 123, title: '笔记标题', url: 'https://example.com/p1' }])])
  const p = output.snapshots[0].platforms.a
  assert.equal(p.notes[0].postId, '123')
  assert.equal(p.publishedList[0].postId, '123')
  assert.equal(p.notes[0].url, 'https://example.com/p1')
  assert.equal(p.notes[0].views, 1200)
  assert.deepEqual(p.notes[0].commentEvidence, commentEvidence)
  assert.equal(p.notes[0].metricsCollectedAt, metricAt)
})

test('detection does not conflate different-ID same-title posts', () => {
  const output = buildPipeline([raw('2026-11-01', [], [
    { postId: 'p1', title: '同一个完整标题', publishedAt: '2026-11-01 10:00', url: 'https://example.com/p1' },
    { postId: 'p2', title: '同一个完整标题', publishedAt: '2026-11-01 11:00', url: 'https://example.com/p2' },
  ])], [article()])
  assert.equal(output.articles[0].status, 'ready')
  assert.deepEqual(output.articles[0].detected, {})
})

test('legacy empty-ID entry and later ID entry with the same title are one published work', () => {
  
  
  const full = '人生的运行规则。今天练了，今天为什么不会变壮\n一切都是延迟发生的'
  const output = buildPipeline([
    raw('2026-11-01', [], [{ title: full, publishedAt: '2026-11-01 10:00', url: 'https://example.com/note' }]),
    raw('2026-11-02', [{ postId: '7689', title: full, views: 249, published: '2026-11-01 10:00' }],
      [{ postId: '7689', title: full, publishedAt: '2026-11-01 10:00', url: 'https://example.com/note' }]),
  ], [article({ title: '人生的运行规则', copy: '人生的运行规则。今天练了，今天为什么不会变壮\n正文' })])
  const a = output.articles[0]
  assert.equal(a.status, 'published')
  assert.equal(a.detected.主号.postId, '7689')
  assert.equal(a.metrics.views, 249)
})

test('known per-account ID wins over a changed title during detection and metric backfill', () => {
  const output = buildPipeline([raw('2026-11-01', [
    { postId: 'p1', title: '旧的完整标题', views: 12, commentEvidence },
    { postId: 'p2', title: '同一个完整标题', views: 99 },
  ], [{ postId: 'p1', title: '旧的完整标题', publishedAt: '2026-11-01 10:00', url: 'https://example.com/p1' }])], [article({ detected: { 主号: { postId: 'p1' } } })])
  const a = output.articles[0]
  assert.equal(a.detected.主号.postId, 'p1')
  assert.equal(a.detected.主号.url, 'https://example.com/p1')
  assert.equal(a.metrics.views, 12)
  assert.equal(a.metricsCollectedAt, metricAt)
  assert.deepEqual(a.commentEvidence, commentEvidence)
})

test('manual publication URL identifies the right post among duplicate titles', () => {
  const output = buildPipeline([raw('2026-11-01', [
    { postId: 'p1', title: '同一个完整标题', url: 'https://example.com/p1', views: 12 },
    { postId: 'p2', title: '同一个完整标题', url: 'https://example.com/p2', views: 99 },
  ])], [article({ status: 'published', publishLinks: { 主号: 'https://example.com/p1' } })])
  assert.equal(output.articles[0].detected.主号.postId, 'p1')
  assert.equal(output.articles[0].metrics.views, 12)
})

test('unique publication alias exposes identity and backfills the corresponding metric note', () => {
  const output = buildPipeline([raw('2026-11-01', [{ postId: 'p1', title: '平台文案首行标题', views: 0 }], [
    { postId: 'p1', title: '平台文案首行标题', publishedAt: '2026-11-01 10:00', url: 'https://example.com/p1' },
    { postId: 'p1', title: '平台文案首行标题的另一个别名', publishedAt: '2026-11-01 10:00', url: 'https://example.com/p1' },
  ])], [article({ copy: '平台文案首行标题\n内容', metrics: { likes: 7 } }), article({ account: '二号', copy: '平台文案首行标题' })])
  assert.equal(output.articles[0].detected.主号.postId, 'p1')
  assert.equal(output.articles[0].metrics.views, 0)
  assert.equal(output.articles[0].metrics.likes, 7, 'manual values retain priority')
  assert.equal(output.articles[1].status, 'ready', 'never borrow another account’s post')
})

for (const freshEvidence of [undefined, { status: 'unavailable', collectedAt: null, lastAttemptAt: laterAt, items: [] }]) {
  test(`cross-day metric backfill preserves successful comments when newer evidence is ${freshEvidence ? 'unavailable' : 'missing'}`, () => {
    const output = buildPipeline([
      raw('2026-11-01', [{ postId: 'p1', title: '同一个完整标题', published: '2026-11-01 10:00', views: 10, commentEvidence }]),
      raw('2026-11-02', [{ postId: 'p1', title: '同一个完整标题', views: 20, commentEvidence: freshEvidence }]),
    ], [article()])
    const a = output.articles[0]
    assert.equal(a.metrics.views, 20)
    assert.equal(a.metricsCollectedAt, laterAt)
    assert.equal(a.commentEvidence.status, 'collected')
    assert.equal(a.commentEvidence.collectedAt, metricAt)
    assert.deepEqual(a.commentEvidence.items, commentEvidence.items)
    if (freshEvidence) {
      assert.equal(a.commentEvidence.lastAttemptAt, laterAt)
      assert.equal(a.commentEvidence.lastAttemptStatus, 'unavailable')
    }
  })
}

test('unknown ID cannot backfill a different-ID post merely because its title matches', () => {
  const output = buildPipeline([raw('2026-11-01', [{ postId: 'other', title: '同一个完整标题', views: 99 }])], [article({ status: 'published', detected: { 主号: { postId: 'missing' } } })])
  assert.equal(output.articles[0].metrics.views, undefined)
  assert.equal(output.articles[0].dataState, 'not_collected')
})

test('legacy Chinese table notes still match a unique truncated publication title', () => {
  const output = buildPipeline([raw('2026-11-01', [{ '笔记基础信息': '同一个完整 发布于 2026-11-01 10:00', '观看': '20', '评论': '0' }])], [article()])
  assert.equal(output.articles[0].status, 'published')
  assert.equal(output.articles[0].metrics.views, 20)
  assert.equal(output.articles[0].metrics.comments, 0)
})


function parseArticleFixture(md, rel, accts = [{ id: '小红书', platform: '小红书', key: 'xhs' }]) {
  const context = vm.createContext({
    CONTENT: '/fixture/content', ROOT: '/fixture', DATA_CONFIG_ROOT: '/fixture',
    relative, basename, join, console,
    readIfThere: () => md,
    statSync: () => ({ mtime: new Date('2026-11-01T10:00:00.000Z') }),
    localDay, accounts: accts,
    SHORT_COPY_SECTION, publishTextFor, stripAssetDeclarations, PUBLISH_MUSIC,
    publishMusic: () => null, readCardSidecar: () => null, normalizeProduct, readCreationSnapshot, stripCreationSnapshot,
  })
  vm.runInContext(block(buildSource, 'function sections(', 'function parseQuotes()'), context)
  return plain(vm.runInContext(`parseArticle('/fixture/content/' + ${JSON.stringify(rel)})`, context))
}

test('就地已发标记：这一版直接判已发布，并给该账号种下检测身份（时间真、链接不编造）', () => {
  const rel = 'Projects/发布排期/小红书/待发布/2026-11-01-忘掉收入.md'
  const md = '# 忘掉自己的收入，像小学生一样花钱\n\n## 正文\n\n第一条：把收入忘掉。\n\n## 发布后数据\n\n- 草稿已推-小红书：2026-10-27 10:00\n- 就地已发-小红书：2026-11-01 12:30\n'
  const a = parseArticleFixture(md, rel)
  assert.equal(a.status, 'published')
  assert.ok(a.detected.小红书, '种下检测身份，泳道才会翻成已发布')
  assert.equal(a.detected.小红书.publishedAt, '2026-11-01 12:30')
  assert.equal(a.detected.小红书.postId, '', '直接发布只拿到时间，没有平台 ID')
  assert.equal(a.detected.小红书.url, '', '不编造发布链接')
  assert.equal(a.metricsFilled, false, '就地标记不是读数，不能据此判已复盘')
})

test('没有就地已发也没有发布链接：待发布稿仍是创作中，不种检测身份', () => {
  const rel = 'Projects/发布排期/小红书/待发布/2026-11-01-忘掉收入.md'
  const md = '# 忘掉自己的收入，像小学生一样花钱\n\n## 正文\n\n第一条：把收入忘掉。\n\n## 发布后数据\n\n- 草稿已推-小红书：2026-10-27 10:00\n'
  const a = parseArticleFixture(md, rel)
  assert.equal(a.status, 'creating')
  assert.deepEqual(a.detected, {})
})

test('没写预测分段：potentialScore 是 null，不许落成 0', () => {
  const rel = 'Projects/发布排期/小红书/待发布/2026-11-01-忘掉收入.md'
  const md = '# 忘掉自己的收入\n\n## 正文\n\n第一条。\n'
  const a = parseArticleFixture(md, rel)
  assert.equal(a.potentialScore, null)
})

test('稿内预测分按数字读；空键仍是 null', () => {
  const rel = 'Projects/发布排期/小红书/待发布/2026-11-01-忘掉收入.md'
  const scored = parseArticleFixture(
    '# 忘掉自己的收入\n\n## 正文\n\n第一条。\n\n## 预测分\n\n- 预测分：72\n- 评于：2026-11-01 20:00\n',
    rel,
  )
  assert.equal(scored.potentialScore, 72)
  const empty = parseArticleFixture(
    '# 忘掉自己的收入\n\n## 正文\n\n第一条。\n\n## 预测分\n\n- 评于：2026-11-01 20:00\n',
    rel,
  )
  assert.equal(empty.potentialScore, null)
})

test('已存草稿只自动核对保存后的完整标题，遇到多个同名作品保留待发布', () => {
  const saved = { 主号: '2026-11-01 10:00' }
  const title = '同一个完整标题'
  const post = (title, publishedAt, id) => ({ title, publishedAt, url: `https://example.com/${id}` })
  const result = (...posts) => buildPipeline([raw('2026-11-01', [], posts)], [article({ draftPushed: saved })]).articles[0]
  const older = post(title, '2026-11-01 09:00', 'older')
  const matching = post(title, '2026-11-01 11:00', 'matching')
  assert.equal(result(older, post(`${title}续篇`, '2026-11-01 12:00', 'similar')).status, 'ready')
  assert.equal(result(older, matching).detected.主号.url, matching.url)
  assert.equal(result(matching, post(title, '2026-11-01 12:00', 'duplicate')).status, 'ready')
})

test('稿件保留平台确认的定时时间，等作品发表后再判定为已发布', () => {
  const parsed = parseArticleFixture(
    '# 示例\n\n## 正文\n\n内容。\n\n## 发布后数据\n\n- 平台定时发布-小红书：2026-11-02 12:30\n',
    'Projects/发布排期/小红书/已排期/2026-11/2026-11-02-示例.md',
  )
  assert.deepEqual(parsed.scheduledAt, { 小红书: '2026-11-02 12:30' })
  assert.notEqual(parsed.status, 'published')
})

test('关联的公众号分享链接带推广参数时仍回填同一篇作品的数据', () => {
  const link = 'https://mp.weixin.qq.com/s/work'
  const result = buildPipeline([raw('2026-11-01', [{ title: '平台上已经改过标题', url: link, views: 52 }])],
    [article({ status: 'published', publishLinks: { 主号: link + '?scene=1#app' } })]).articles[0]
  assert.equal(result.detected.主号.url, link)
  assert.equal(result.metrics.views, 52)
})
