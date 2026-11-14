import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeSnapshot, isBlank } from './raw-snapshot-core.mjs'
import * as core from './raw-snapshot-core.mjs'

const evidence = (status, collectedAt, items = []) => ({ status, collectedAt, source: 'test', coverage: 'sample', items })

test('同账号以作品 ID 合并，失败尝试保留上次评论及原采集时间', () => {
  const old = { platforms: { a: { notes: [{ postId: 'p1', title: '旧标题', url: 'https://example.com/1', views: 9,
    commentEvidence: evidence('collected', '2026-11-01T00:00:00Z', [{ id: 'c1', text: '提问' }]) }] } } }
  const fresh = { platforms: { a: { notes: [{ postId: 'p1', title: '新标题', views: 12,
    commentEvidence: { ...evidence('unavailable', null), lastAttemptAt: '2026-11-02T00:00:00Z' } }] }, b: { notes: [{ postId: 'p1', title: '别的账号' }] } } }
  const merged = mergeSnapshot(old, fresh)
  const n = merged.platforms.a.notes[0]
  assert.equal(n.views, 12)
  assert.equal(n.url, 'https://example.com/1')
  assert.equal(n.commentEvidence.status, 'collected')
  assert.equal(n.commentEvidence.collectedAt, '2026-11-01T00:00:00Z')
  assert.equal(n.commentEvidence.lastAttemptAt, '2026-11-02T00:00:00Z')
  assert.equal(n.commentEvidence.lastAttemptStatus, 'unavailable')
  assert.equal(merged.platforms.b.notes[0].commentEvidence, undefined)
  n.commentEvidence.items[0].text = 'changed'
  assert.equal(old.platforms.a.notes[0].commentEvidence.items[0].text, '提问')
})

test('缺 ID 的旧表格按唯一标题补齐身份，不同 ID 的同名作品不得合并', () => {
  const old = { platforms: { a: { notes: [{ '笔记基础信息': '同一个标题 发布于 2026-11-01 10:00', views: 10 }, { title: '重名', postId: 'old', views: 5 }] } } }
  const fresh = { platforms: { a: { notes: [{ title: '同一个标题', postId: 'new', url: 'https://example.com/original' }, { title: '重名', postId: 'other', views: 8 }] } } }
  const notes = mergeSnapshot(old, fresh).platforms.a.notes
  assert.equal(notes.length, 3)
  assert.equal(notes.find(n => n.postId === 'new').views, 10)
  assert.equal(notes.find(n => n.postId === 'old').views, 5)
})

test('回认优先 ID，已有不同 ID 禁止标题降级；同名不唯一时不硬认', () => {
  assert.equal(typeof core.matchPost, 'function')
  const rows = [{ postId: 'a', title: '旧标题' }, { postId: 'b', title: '新标题' }]
  assert.equal(core.matchPost({ postId: 'a', title: '新标题' }, rows)?.postId, 'a')
  assert.equal(core.matchPost({ postId: 'c', title: '新标题' }, rows), null)
  assert.equal(core.matchPost({ title: '新标题' }, rows)?.postId, 'b')
  assert.equal(core.matchPost({ title: '重名' }, [{ postId: 'a', title: '重名' }, { postId: 'b', title: '重名' }]), null)
})

/** 当天文件里已有的内容：早上 publish-check 写的发布列表 + 上一次采集的读数 */
const prevDoc = () => ({
  collectedAt: '2026-10-28T00:42:00.000Z',
  date: '2026-10-28',
  publishedListAt: '2026-10-28T00:42:00.000Z',
  platforms: {
    xiaohongshu: { publishedList: [{ title: '早上那篇', at: '10-27' }], followers: 61 },
    douyin: { publishedList: [{ title: '早上那条', at: '10-27' }], followers: 359, daily: [{ d: '10-26', v: 1 }] },
    kuaishou: { publishedList: [{ title: '快手' }] },
  },
  errors: { mp: '发表记录返回 0 条' },
})

/** 晚上 collect 刚采到的新读数（collect 不产 publishedList） */
const freshDoc = () => ({
  collectedAt: '2026-10-28T13:47:00.000Z',
  date: '2026-10-28',
  platforms: {
    xiaohongshu: { nickname: '醒醒老己', followers: 62, metrics: { 曝光数: 1200 }, daily: [{ d: '10-27', v: 9 }], notes: [{ t: '新稿' }] },
    douyin: { nickname: '醒醒老己', followers: 360, metrics: { 播放量: 8000 }, daily: [{ d: '10-27', v: 7 }], notes: [] },
  },
  errors: {},
})

test('当天已有数据时，新采的读数不能被旧值冲掉', () => {
  const merged = mergeSnapshot(prevDoc(), freshDoc())
  const x = merged.platforms.xiaohongshu
  assert.equal(x.daily.length, 1)
  assert.equal(x.daily[0].d, '10-27', '日序列要拿本轮采到的，不是早上文件里的')
  assert.equal(x.metrics.曝光数, 1200)
  assert.equal(x.notes.length, 1)
  assert.equal(x.followers, 62)
  assert.equal(merged.platforms.douyin.daily[0].v, 7)
})

test('publish-check 写的发布列表要留着，collect 不产这个字段', () => {
  const merged = mergeSnapshot(prevDoc(), freshDoc())
  assert.deepEqual(merged.platforms.xiaohongshu.publishedList, [{ title: '早上那篇', at: '10-27' }])
  assert.deepEqual(merged.platforms.douyin.publishedList, [{ title: '早上那条', at: '10-27' }])
})

test('本轮没涉及的平台原样保留', () => {
  const merged = mergeSnapshot(prevDoc(), freshDoc())
  assert.deepEqual(merged.platforms.kuaishou, { publishedList: [{ title: '快手' }] })
})

test('某平台本轮挂了（读数字段全空）时，留旧读数不留空', () => {
  const failed = freshDoc()
  failed.platforms.douyin = { nickname: null, followers: null, metrics: {}, daily: null, notes: [] }
  failed.errors = { douyin: '人工停止，该平台本轮没跑' }
  const merged = mergeSnapshot(prevDoc(), failed)
  assert.equal(merged.platforms.douyin.followers, 359)
  assert.equal(merged.platforms.douyin.daily.length, 1)
  assert.equal(merged.platforms.douyin.daily[0].d, '10-26')
  assert.equal(merged.errors.douyin, '人工停止，该平台本轮没跑')
  assert.equal(merged.errors.mp, '发表记录返回 0 条', '别的平台的旧错误记录别被清掉')
})

test('合并结果不改动两份输入，也不与它们共用对象', () => {
  const prev = prevDoc()
  const fresh = freshDoc()
  const prevBefore = structuredClone(prev)
  const freshBefore = structuredClone(fresh)
  const merged = mergeSnapshot(prev, fresh)
  assert.deepEqual(prev, prevBefore, '当天文件那份不能被改写')
  assert.deepEqual(fresh, freshBefore, '本轮采集结果那份不能被改写——旧 bug 正是把旧块写回了 result.platforms')
  merged.platforms.xiaohongshu.followers = 999
  merged.platforms.douyin.daily.push({ d: '脏', v: 0 })
  assert.equal(fresh.platforms.xiaohongshu.followers, 62)
  assert.equal(prev.platforms.douyin.daily.length, 1)
})

test('当天还没有数据时直接落本轮结果', () => {
  const merged = mergeSnapshot(null, freshDoc())
  assert.equal(merged.platforms.xiaohongshu.daily[0].d, '10-27')
  assert.equal(merged.collectedAt, '2026-10-28T13:47:00.000Z')
  assert.equal(merged.publishedListAt, undefined)
})

test('空值判定：null、空数组、空对象都算本轮没拿到', () => {
  assert.ok(isBlank(null))
  assert.ok(isBlank(undefined))
  assert.ok(isBlank([]))
  assert.ok(isBlank({}))
  assert.ok(!isBlank(0))
  assert.ok(!isBlank(''))
  assert.ok(!isBlank([1]))
})
