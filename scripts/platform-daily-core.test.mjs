import test from 'node:test'
import assert from 'node:assert/strict'
import { parseMpDaily, parseSphDaily, sphFollowers } from './platform-daily-core.mjs'

const MP_TREND = JSON.stringify({
  all_article_stat_tendency: {
    list: [
      { date: 1793894400, scene: 4, read_uv: 17, share_uv: 0 }, // 分渠道行不能被重复计入
      { date: 1793894400, scene: 9999, read_uv: 20, share_uv: 5, collection_uv: 2 },
      { date: 1793808000, scene: 9999, read_uv: 6, share_uv: 1, collection_uv: 0 },
    ],
  },
})
const MP_USERS = JSON.stringify({
  category_list: [{
    user_source: 99999999,
    list: [
      { date: '2026-11-06', new_user: 0, cancel_user: 0, netgain_user: 0 },
      { date: '2026-11-05', new_user: 6, cancel_user: 0, netgain_user: 6 },
    ],
  }],
})

test('公众号：内容趋势与用户增长按日期合并，秒时间戳按中国日截', () => {
  const rows = parseMpDaily([
    { url: 'https://mp.weixin.qq.com/misc/appmsganalysis?action=get_article_stat_tendency_and_source&token=1', body: MP_TREND },
    { url: 'https://mp.weixin.qq.com/misc/useranalysis?&begin_date=2026-10-07&end_date=2026-11-06', body: MP_USERS },
    { url: 'https://mp.weixin.qq.com/misc/useranalysis?token=1', body: '<!DOCTYPE html>' },
  ])
  assert.equal(rows.length, 2)
  assert.deepEqual(rows[0], {
    date: '2026-11-05', views: 6, exposure: null, likes: null, collects: 0,
    comments: null, shares: 1, new_followers: 6,
  })
  assert.deepEqual(rows[1], {
    date: '2026-11-06', views: 20, exposure: null, likes: null, collects: 2,
    comments: null, shares: 5, new_followers: 0,
  })
})

test('公众号：没有可用响应时返回 null，不摆假数', () => {
  assert.equal(parseMpDaily([]), null)
  assert.equal(parseMpDaily([{ url: 'https://mp.weixin.qq.com/misc/useranalysis?token=1', body: '<html>' }]), null)
})

const SPH_FANS_7 = JSON.stringify({
  data: { netAdd: [0, 0, 0, 0, 0, 1, 0], total: [570, 570, 570, 570, 570, 571, 571] },
})
const SPH_FANS_2 = JSON.stringify({ data: { netAdd: [1, 0], total: [571, 571] } })
const SPH_POST_7 = JSON.stringify({
  data: {
    totalData: {
      browse: ['15', '9', '10', '5', '42', '257', '228'],
      like: ['0', '0', '0', '0', '0', '2', '1'],
      comment: ['0', '0', '0', '0', '0', '0', '0'],
      forward: ['1', '0', '0', '0', '1', '5', '2'],
      fav: ['0', '0', '0', '0', '2', '4', '5'],
    },
  },
})
const SPH_POST_LIFE = JSON.stringify({
  data: { totalData: { browse: ['9', '9', '9', '9', '9', '9', '9'] } },
})

test('视频号：7 天数组右对齐到统计截止日，字段各归各位', () => {
  const rows = parseSphDaily([
    { url: 'https://channels.weixin.qq.com/cgi-bin/.../fans_trend?_pageUrl=home', body: SPH_FANS_2 },
    { url: 'https://channels.weixin.qq.com/micro/statistic/.../fans_trend?_pageUrl=%2Ffollower', body: SPH_FANS_7 },
    { url: 'https://channels.weixin.qq.com/micro/statistic/.../new_post_total_data?_pageUrl=%2Fpost', body: SPH_POST_7 },
    { url: 'https://channels.weixin.qq.com/micro/statistic/.../new_post_total_data?_pageUrl=%2FfinderNewLifeStatisticPost', body: SPH_POST_LIFE },
  ], '2026-11-06')
  assert.equal(rows.length, 7)
  assert.equal(rows[0].date, '2026-10-31')
  assert.equal(rows[0].views, 15)
  assert.equal(rows[6].date, '2026-11-06')
  assert.deepEqual(
    [rows[6].views, rows[6].likes, rows[6].comments, rows[6].shares, rows[6].collects, rows[6].new_followers],
    [228, 1, 0, 2, 5, 0],
  )
  assert.equal(rows[5].new_followers, 1)
  assert.equal(rows[6].exposure, null)
})

test('视频号：粉丝存量取最全那条的末位', () => {
  const resps = [
    { url: 'x', body: SPH_FANS_2 },
    { url: 'y', body: SPH_FANS_7 },
  ]
  assert.equal(sphFollowers(resps), 571)
  assert.equal(sphFollowers([]), null)
})

test('视频号：只有 2 天数组时不硬凑日期轴', () => {
  assert.equal(parseSphDaily([], '2026-11-06'), null)
  assert.equal(parseSphDaily([{ url: 'x', body: '{"data":{"foo":1}}' }], '2026-11-06'), null)
})
