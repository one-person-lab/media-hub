import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DIRECT_PLATFORMS, isDirect, cookieHeaderFor, headersFor, loginWallOf,
  probeAccount, loginEntry, mergeLoginDoc,
} from './login-probe-core.mjs'

const acct = (over = {}) => ({
  id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '醒醒老己',
  backend: 'https://creator.xiaohongshu.com/new/note-manager', ...over,
})
const jar = { cookies: [{ name: 'a', value: '1', domain: '.xiaohongshu.com' }, { name: 'b', value: '2', domain: 'douyin.com' }] }

/** 假 get：按 URL 片段回一批预设响应。一段 URL 同时命中多个片段时取靠后那个
 *  （公众号的发表记录地址里也含「mp.weixin.qq.com/」，先命中它就把发表记录答成了首页）。 */
function fakeGet(map, by = (u) =>
  Object.keys(map)
    .map((k) => ({ k, at: u.lastIndexOf(k) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => b.at - a.at)[0]?.k) {
  const asked = []
  const get = async (url) => {
    asked.push(url)
    const hit = map[by(url)]
    if (!hit) throw new Error(`测试没准备这个地址：${url}`)
    return { status: 200, body: '', location: '', headers: { 'content-type': 'application/json' }, ...hit }
  }
  return { get, asked }
}

test('认得出哪三个平台能直连，快手与视频号不在表里', () => {
  assert.deepEqual(DIRECT_PLATFORMS, ['小红书', '抖音', '公众号'])
  assert.equal(isDirect('小红书'), true)
  assert.equal(isDirect('快手'), false)
  assert.equal(isDirect('视频号'), false)
})

test('cookie 头只收这个域名自己的那几条', () => {
  assert.equal(cookieHeaderFor(jar.cookies, 'creator.xiaohongshu.com'), 'a=1')
  assert.equal(cookieHeaderFor(jar.cookies, 'www.douyin.com'), 'b=2')
  assert.equal(cookieHeaderFor(jar.cookies, 'weixin.qq.com'), '')
  assert.match(headersFor(jar, 'https://creator.xiaohongshu.com/x', 'https://creator.xiaohongshu.com/new/note-manager').referer, /note-manager/)
})

test('小红书：身份接口报出本人即算登着，条数不在速检里判', async () => {
  const { get } = fakeGet({
    'user/info': { body: JSON.stringify({ success: true, code: 0, data: { userName: '醒醒老己', redId: '510414382' } }) },
  })
  const r = await probeAccount(acct(), { get, jar })
  assert.equal(r.state, 'ok')
  assert.equal(r.account, '醒醒老己 · 510414382')
  assert.equal(r.evidence, undefined, '直连拿不到条数，不许编一个')
})

test('小红书：读到的是别人的号就点名，不顶成已登录', async () => {
  const { get } = fakeGet({
    'user/info': { body: JSON.stringify({ data: { userName: '晓丸子君', redId: '9' } }) },
  })
  const r = await probeAccount(acct(), { get, jar, rivals: [acct(), acct({ id: '小红书-2', key: 'xiaohongshu-2', nickname: '晓丸子君' })] })
  assert.equal(r.state, 'error')
  assert.match(r.error, /读到的是「晓丸子君 · 9」/)
  assert.match(r.error, /也就是账号列表里同平台的另一个账号「小红书-2」/)
})

test('抖音：条数取 work_list，身份在 user/info 空时退到作品作者', async () => {
  const { get, asked } = fakeGet({
    'user/info': { body: JSON.stringify({ user: {} }) },
    work_list: { body: JSON.stringify({ aweme_list: [{ author: { nickname: '醒醒老己', short_id: '981278053' } }, { author: { nickname: '醒醒老己' } }] }) },
  })
  const r = await probeAccount(acct({ platform: '抖音', id: '抖音', key: 'douyin', backend: 'https://creator.douyin.com/x' }), {
    get, jar: { cookies: jar.cookies },
  })
  assert.equal(r.state, 'ok')
  assert.equal(r.count, 2)
  assert.equal(r.evidence, '2 条已发布')
  assert.equal(r.account, '醒醒老己 · 981278053')
  assert.equal(asked.length, 2, '两个接口一起问，不排队等')
})

test('抖音：两个接口都没报人也没报数，判「没测出来」而不是掉线', async () => {
  const { get } = fakeGet({ 'user/info': { body: JSON.stringify({}) }, work_list: { body: JSON.stringify({ aweme_list: [] }) } })
  const r = await probeAccount(acct({ platform: '抖音', key: 'douyin' }), { get, jar })
  assert.equal(r.state, 'error')
  assert.match(r.error, /没读到后台作品读数/)
})

test('公众号：首页 302 交出 token，发表记录按 publish_page 数条', async () => {
  const { get, asked } = fakeGet({
    'mp.weixin.qq.com/': { status: 302, location: '/cgi-bin/home?t=home/index&lang=zh_CN&token=58691161' },
    appmsgpublish: {
      body: JSON.stringify({
        base_resp: { ret: 0 },
        publish_page: JSON.stringify({ publish_list: [{ publish_info: JSON.stringify({ appmsg_info: [{ title: '一条', is_deleted: 0 }, { title: '删掉的', is_deleted: 1 }, { content: '没标题' }] }) }] }),
      }),
    },
  })
  const r = await probeAccount(acct({ platform: '公众号', key: 'mp', backend: 'https://mp.weixin.qq.com/' }), {
    get, jar: { cookies: [{ name: 'x', value: '1', domain: 'mp.weixin.qq.com' }] },
  })
  assert.equal(r.state, 'ok')
  assert.equal(r.count, 1, '删掉的与没标题的不算')
  assert.equal(r.evidence, '1 条已发布')
  assert.match(asked[1], /token=58691161/)
})

test('公众号：登的是小程序时报实话，别把空列表念成 0 条', async () => {
  const { get } = fakeGet({ 'mp.weixin.qq.com/': { status: 302, location: '/wxamp/cgi-bin/index?t=home/index&token=1' } })
  const r = await probeAccount(acct({ platform: '公众号', key: 'mp' }), { get, jar: { cookies: [{ name: 'x', value: '1', domain: 'weixin.qq.com' }] } })
  assert.equal(r.state, 'error')
  assert.match(r.error, /登的是小程序/)
})

test('公众号：会话失效那句算掉线，其它 ret 只算没测出来', async () => {
  const rows = (errmsg) => fakeGet({
    'mp.weixin.qq.com/': { status: 302, location: '/cgi-bin/home?token=7' },
    appmsgpublish: { body: JSON.stringify({ base_resp: { ret: -302, errmsg }, publish_page: '{}' }) },
  })
  const out = await probeAccount(acct({ platform: '公众号', key: 'mp' }), { ...rows('invalid session'), jar: { cookies: [{ name: 'x', value: '1', domain: 'qq.com' }] } })
  assert.equal(out.state, 'out')
  const err = await probeAccount(acct({ platform: '公众号', key: 'mp' }), { ...rows('api freq out of limit'), jar: { cookies: [{ name: 'x', value: '1', domain: 'qq.com' }] } })
  assert.equal(err.state, 'error')
})

test('弹回登录页才算失效：地址与扫码屏两种都认', () => {
  assert.match(loginWallOf({ location: 'https://passport.xiaohongshu.com/login' }), /弹回了登录页/)
  assert.match(loginWallOf({ headers: { 'content-type': 'text/html' }, body: '<p>请使用微信扫码登录</p>' }), /扫码登录页/)
  assert.equal(loginWallOf({ location: '/cgi-bin/home?token=1', headers: { 'content-type': 'application/json' }, body: '{}' }), '')
})

test('号库里没这套登录态：说「还没扫过」，不判掉线', async () => {
  const r = await probeAccount(acct(), { get: async () => { throw new Error('不该发请求') }, jar: { cookies: [] } })
  assert.equal(r.state, 'error')
  assert.match(r.error, /还没有小红书的登录态/)
})

test('不在表里的平台交回浏览器那一趟', async () => {
  const r = await probeAccount(acct({ platform: '快手', key: 'kuaishou' }), { get: async () => ({ status: 200, body: '{}' }), jar })
  assert.equal(r.state, 'skip')
})

test('读数合并：只换点名的号，条数与头像没新读数就沿用旧的', () => {
  const doc = {
    checkedAt: '2026-11-05T00:00:00.000Z',
    platforms: {
      小红书: { state: 'ok', evidence: '10 条已发布', avatar: '/accounts/xiaohongshu.jpg', account: '醒醒老己 · 510414382' },
      快手: { state: 'out', error: '旧报错', code: 'x', label: '旧标签', checkedAt: '2026-11-04T00:00:00.000Z' },
    },
  }
  const at = '2026-11-05T12:00:00.000Z'
  const next = mergeLoginDoc(doc, [
    { acct: acct(), row: { state: 'ok', account: '醒醒老己 · 510414382' } },
    { acct: acct({ platform: '快手', id: '快手', key: 'kuaishou' }), row: { state: 'skip' } },
    { acct: acct({ platform: '抖音', id: '抖音', key: 'douyin' }), row: { state: 'out', error: '抖音把人弹回了登录页（https://passport.douyin.com/login）' } },
  ], at)
  assert.equal(next.platforms.小红书.evidence, '10 条已发布', '速检没读到条数，沿用上一趟浏览器核对发布结果的')
  assert.equal(next.platforms.小红书.avatar, '/accounts/xiaohongshu.jpg')
  assert.equal(next.platforms.小红书.checkedAt, at)
  assert.equal(next.platforms.快手.state, 'out', 'skip 的平台一个字都不动')
  assert.equal(next.platforms.抖音.state, 'out')
  assert.equal(next.platforms.抖音.error.includes('passport'), true)
  assert.ok(next.platforms.抖音.checkedAt)
})

test('判成失效的号，读数里要留下那句人看得懂的报错', () => {
  const e = loginEntry(acct(), { state: 'ok', evidence: '10 条已发布' }, { state: 'error', error: '小红书把人弹回了登录页（https://passport.xiaohongshu.com/login）' }, '2026-11-05T12:00:00.000Z')
  assert.equal(e.state, 'error')
  assert.equal(e.evidence, undefined, '换状态时旧的 ok 读数要整条换掉，不留半个')
  assert.equal(e.account, undefined)
})
