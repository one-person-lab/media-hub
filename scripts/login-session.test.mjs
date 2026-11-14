import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loginJobResult, loginQrIsCurrent } from './login-session.mjs'

test('浏览器暂停即使退出码为零也向授权界面返回中文错误', () => {
  const result = loginJobResult({ exitCode: 0, tail: 'Control of this task space is with the user, either through task.handOff() or a takeover in the browser, so browser commands are paused.\nOffer the user choices like "Continue" or "Finish task" if your harness supports it.' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'browser_takeover')
  assert.match(result.error, /浏览器/)
  assert.doesNotMatch(result.error, /Offer|Finish task/)
})

test('完整授权结果不受界面日志长度限制，也保留转义的错误文本', () => {
  const result = { ok: true, logged: false, outcome: 'wrong-account', reason: '不是账号 "测试"', extra: 'x'.repeat(800) }
  assert.deepEqual(loginJobResult({ exitCode: 0, tail: JSON.stringify(result) }), result)
})

test('已保存的完整结果不受四千字符日志截断影响', () => {
  const result = { ok: true, logged: false, outcome: 'wrong-account', reason: '不是这个账号', extra: 'x'.repeat(5000) }
  const tail = JSON.stringify(result).slice(-4000)
  assert.deepEqual(loginJobResult({ exitCode: 0, tail, result }), result)
})

test('非零退出不能凭之前输出的成功字段认作登录完成', () => {
  assert.equal(loginJobResult({ exitCode: 1, tail: '{"ok":true,"logged":true}' }).ok, false)
})

test('重试授权时同一个登录地址也重新加载，不复用过期二维码', async () => {
  const source = readFileSync(new URL('./open-login.mjs', import.meta.url), 'utf8')
  const from = source.indexOf('\n  try {', source.indexOf('const cleaned ='))
  const to = source.indexOf('\n  /** 清了 cookie', from)
  assert.ok(from > 0 && to > from)
  const navigate = new (Object.getPrototypeOf(async function () {}).constructor)('samePlatformKeys', 'acct', 'page', source.slice(from, to))
  const backend = 'https://example.test/login'
  const visits = []
  await navigate([], { backend }, { url: async () => backend, goto: async url => visits.push(url) })
  assert.deepEqual(visits, [backend])
})

test('只允许本轮正在进行的授权读取本轮二维码', () => {
  const job = { task: 'login', startedAt: 1000, finishedAt: null }
  assert.equal(loginQrIsCurrent(job, 1000, 1200, 1500), true)
  assert.equal(loginQrIsCurrent(job, 1000, 999, 1500), false)
  assert.equal(loginQrIsCurrent(job, 999, 1200, 1500), false)
  assert.equal(loginQrIsCurrent(job, 1000, 1200, 200000), false)
  assert.equal(loginQrIsCurrent({ ...job, finishedAt: 1300 }, 1000, 1200, 1500), false)
  assert.equal(loginQrIsCurrent({ ...job, task: 'publish-check' }, 1000, 1200, 1500), false)
  assert.equal(loginQrIsCurrent(null, 1000, 1200, 1500), false)
})

/** 从 open-login.mjs 里把那条正则抠出来单测：它跑在 ego 内嵌 Node 里没法直接 import，
 *  照本文件既有做法读源码截一段。判据拿 2026-11-14 抖音实测的两屏原文当基准。 */
function scanDoneRegex() {
  const source = readFileSync(new URL('./open-login.mjs', import.meta.url), 'utf8')
  const m = source.match(/const SCAN_DONE_TEXT = (\/[^\n]+?\/)\n/)
  assert.ok(m, 'open-login.mjs 里应有 SCAN_DONE_TEXT 正则')
  return new RegExp(m[1].slice(1, -1))
}

test('扫码后待确认那一屏认得出（抖音实测原文）', () => {
  const re = scanDoneRegex()
  // 抖音扫完码、还没在手机上点确认时，登录卡换成这一屏（2026-11-14 实测抠出的原文）
  const postScan = '我是创作者\n我是MCN机构\n扫码登录\n\n需在手机上进行确认\n\n取消登录\n验证码登录\n密码登录\n获取验证码\n登录'
  assert.equal(re.test(postScan), true)
  assert.equal(re.test('扫描成功\n请在手机上确认登录'), true)
  assert.equal(re.test('请在微信里确认登录'), true)
})

test('还没扫码的登录页不误报成已扫码（抖音实测原文）', () => {
  const re = scanDoneRegex()
  // 同一张登录卡没被扫时的原文：满屏营销文案 + 扫码引导，一个待确认字样都没有
  const preScan = '抖音创作者的一站式创作与服务平台\n我是创作者\n我是MCN机构\n扫码登录\n如何扫码\n打开「抖音APP」点击左上角\n扫一扫\n验证码登录\n密码登录\n获取验证码\n登录\n登录即代表同意用户协议和隐私政策\nAI 赋能创作者\n作品发布及管理\n作品数据分析\n商单任务变现\n抖音社区自律公约账号授权协议用户服务协议隐私政策账号找回联系我们'
  assert.equal(re.test(preScan), false)
  assert.equal(re.test('微信扫一扫\n使用微信里扫一扫登录'), false)
})
