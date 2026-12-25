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

test('浏览器拒绝读取登录信息时提示权限原因', () => {
  const tail = 'Error: Reading cookies is not allowed\n    at handleMessage (file:///test.js:1:1)\nego\'s nodejs process exited with code 1.'
  const result = loginJobResult({ exitCode: 1, tail })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'browser_login_access_denied')
  assert.equal(result.error, '浏览器禁止读取登录信息')
  assert.match(result.action, /Cookie 读取.*Enabled/)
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
  const from = source.indexOf('\n  try {', source.indexOf('if (!openOnly) {'))
  const to = source.indexOf('\n  if (!isNew) {', from)
  assert.ok(from > 0 && to > from)
  const navigate = new (Object.getPrototypeOf(async function () {}).constructor)('acct', 'page', source.slice(from, to))
  const backend = 'https://example.test/login'
  const visits = []
  await navigate({ backend }, { url: async () => backend, goto: async url => visits.push(url) })
  assert.deepEqual(visits, [backend])
})

test('只允许本轮正在进行的授权读取本轮二维码', () => {
  const job = { task: 'login', startedAt: 1000, finishedAt: null }
  assert.equal(loginQrIsCurrent(job, 1000, 1200, 1500), true)
  assert.equal(loginQrIsCurrent(job, 1000, 999, 1500), false)
  assert.equal(loginQrIsCurrent({ ...job, uniqueQrFile: true }, 1000, 999, 1500), true)
  assert.equal(loginQrIsCurrent(job, 999, 1200, 1500), false)
  assert.equal(loginQrIsCurrent(job, 1000, 1200, 200000), false)
  assert.equal(loginQrIsCurrent({ ...job, finishedAt: 1300 }, 1000, 1200, 1500), false)
  assert.equal(loginQrIsCurrent({ ...job, task: 'publish-check' }, 1000, 1200, 1500), false)
  assert.equal(loginQrIsCurrent(null, 1000, 1200, 1500), false)
})


function scanDoneRegex() {
  const source = readFileSync(new URL('./open-login.mjs', import.meta.url), 'utf8')
  const m = source.match(/const SCAN_DONE_TEXT = (\/[^\n]+?\/)\n/)
  assert.ok(m, 'open-login.mjs 里应有 SCAN_DONE_TEXT 正则')
  return new RegExp(m[1].slice(1, -1))
}

test('扫码后待确认那一屏认得出（抖音实测原文）', () => {
  const re = scanDoneRegex()
  
  const postScan = '我是创作者\n我是MCN机构\n扫码登录\n\n需在手机上进行确认\n\n取消登录\n验证码登录\n密码登录\n获取验证码\n登录'
  assert.equal(re.test(postScan), true)
  assert.equal(re.test('扫描成功\n请在手机上确认登录'), true)
  assert.equal(re.test('请在微信里确认登录'), true)
  assert.equal(re.test('扫码成功'), true, '快手常用「扫码成功」，少这一条弹层不切待确认')
})

test('还没扫码的登录页不误报成已扫码（抖音实测原文）', () => {
  const re = scanDoneRegex()
  
  const preScan = '抖音创作者的一站式创作与服务平台\n我是创作者\n我是MCN机构\n扫码登录\n如何扫码\n打开「抖音APP」点击左上角\n扫一扫\n验证码登录\n密码登录\n获取验证码\n登录\n登录即代表同意用户协议和隐私政策\nAI 赋能创作者\n作品发布及管理\n作品数据分析\n商单任务变现\n抖音社区自律公约账号授权协议用户服务协议隐私政策账号找回联系我们'
  assert.equal(re.test(preScan), false)
  assert.equal(re.test('微信扫一扫\n使用微信里扫一扫登录'), false)
})

test('快手取码要先点立即登录，再切扫码登录（2026-11-15 实测）', () => {
  
  const source = readFileSync(new URL('./open-login.mjs', import.meta.url), 'utf8')
  const body = source.slice(source.indexOf('async function grabTopDocQr'), source.indexOf('function takeSignal'))
  assert.match(body, /clickText\('扫码登录'\)/)
  assert.match(body, /clickText\('立即登录'\)/)
  assert.ok(body.indexOf("clickText('扫码登录')") < body.indexOf("clickText('立即登录')"), '先切扫码，再退到营销页的立即登录')
})
