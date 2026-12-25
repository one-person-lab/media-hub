import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'
import * as Vue from 'vue'
import ts from 'typescript'
import { t, useI18n } from './i18n-test.mjs'

const file = new URL('../src/views/AccountsView.vue', import.meta.url)
const { descriptor } = parse(readFileSync(file, 'utf8'))
const { code } = compile(descriptor.template.content, { mode: 'function', prefixIdentifiers: true })
const renderBase = new Function('Vue', code)({ ...Vue, resolveComponent: name => name, resolveDirective: () => ({}), withDirectives: node => node })
const render = (ctx, ...rest) => { if (ctx && typeof ctx === 'object') ctx.t = t; return renderBase(ctx, ...rest) }

function nodes(vnode) {
  return !vnode || typeof vnode !== 'object' ? [] : [vnode, ...(Array.isArray(vnode.children) ? vnode.children.flatMap(nodes) : [])]
}
function context() {
  return new Proxy({
    bind: { platform: '公众号', nick: '测试账号', phase: 'scan', quick: false, err: '' },
    accounts: [], groupRows: [], groupId: '', groups: [], shown: [], platformChoices: [],
    qrSrc: '/__login-qr', qrReady: false,
  }, { has: () => true, get: (o, k) => k === Symbol.unscopables ? undefined : o[k] })
}
const qrOf = ctx => nodes(render(ctx, [])).find(n => n.type === 'img' && n.props?.src === '/__login-qr')

const script = ts.createSourceFile('AccountsView.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const setupCode = ts.transpileModule(script.statements.filter(s => !ts.isImportDeclaration(s)).map(s => s.getText(script)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText

function setupView(startResponse = Promise.resolve({ ok: true, startedAt: 1000 }), opts = {}) {
  const cleanups = [], scheduled = new Map(), requests = [], messages = []
  let timerId = 0, held = false, seq = 1000
  const schedule = fn => { scheduled.set(++timerId, fn); return timerId }
  const states = opts.states || {}
  const labels = opts.labels || {}
  const polls = opts.polls || new Map()
  const deps = {
    ref: Vue.ref, computed: Vue.computed, nextTick: Vue.nextTick,
    
    watch: () => () => {},
    onMounted: () => {}, onBeforeUnmount: fn => cleanups.push(fn),
    useI18n, useToast: () => ({ toast: message => messages.push(message) }), useConfirm: () => ({ confirm: async () => false }),
    accounts: [], DEFAULT_GROUP_ID: 'default', accountLabel: id => labels[id] || '测试账号',
    holdSelfWrite: () => {}, loginOf: id => ({ state: states[id] || 'out' }),
    setHoldAutoRefresh: value => { held = value },
    setInterval: schedule, clearInterval: id => scheduled.delete(id),
    setTimeout: schedule, clearTimeout: id => scheduled.delete(id),
    window: { removeEventListener: () => {} }, errLine: (error, fallback) => error?.message || fallback,
    fetch: async (url, options) => {
      const body = options?.body && JSON.parse(options.body)
      requests.push({ url, body })
      if (url === '/__run-script' && options?.method === 'POST') {
        if (typeof startResponse === 'function') return { json: async () => startResponse(body, ++seq) }
        return { json: async () => startResponse }
      }
      if (url.startsWith('/__run-script?')) {
        const at = Number((url.match(/startedAt=(\d+)/) || [])[1]) || 0
        return { json: async () => polls.get(at) || { job: { task: 'login', startedAt: at, running: true } } }
      }
      return { json: async () => ({ ok: true }) }
    },
  }
  const view = new Function(...Object.keys(deps), `${setupCode}; return { bindLogin, openBackend, openOnly, waitForAccount, runCheck, hideBind, switchBind, closeOrCancel, busyHintOf, rowActionLabel, qrSrc, bind, bindSessions, busyMap, isBusy, anyBusy }`)(...Object.values(deps))
  const runTimers = async () => { for (const fn of [...scheduled.values()]) await fn() }
  return { view, scheduled, requests, messages, polls, runTimers, held: () => held, unmount: () => cleanups.forEach(fn => fn()) }
}

const account = { id: 'mp', key: 'mp', platform: '公众号', nickname: '测试账号' }
const flush = () => new Promise(resolve => setImmediate(resolve))

test('离开授权页时取消扫码、清除轮询并结束等待', async () => {
  const h = setupView()
  let finished = false
  h.view.bindLogin(account).then(() => { finished = true })
  await flush()
  assert.ok(h.view.qrSrc.value)
  assert.equal(h.held(), true)
  h.unmount()
  await flush()
  assert.equal(h.view.qrSrc.value, '')
  assert.equal(h.scheduled.size, 0)
  assert.equal(h.held(), false)
  assert.equal(finished, true)
  assert.ok(h.requests.some(r => r.url === '/__login-signal' && r.body.action === 'cancel'))
  assert.deepEqual(h.messages, [])
})

test('离开页面后才收到启动响应也不恢复二维码轮询', async () => {
  let started
  const h = setupView(new Promise(resolve => { started = resolve }))
  let finished = false
  h.view.bindLogin(account).then(() => { finished = true })
  h.unmount()
  started({ ok: true, startedAt: 1000 })
  await flush()
  assert.equal(h.view.qrSrc.value, '')
  assert.equal(h.scheduled.size, 0)
  assert.equal(h.held(), false)
  assert.equal(finished, true)
  assert.ok(h.requests.some(r => r.url === '/__login-signal' && r.body.action === 'cancel'))
  assert.deepEqual(h.messages, [])
})

test('离开页面时等待新账号的调用也会结束', async () => {
  const h = setupView()
  let result = 'pending'
  h.view.waitForAccount('new').then(value => { result = value })
  h.unmount()
  await flush()
  assert.equal(result, null)
  assert.equal(h.scheduled.size, 0)
})

test('离开页面后不会继续启动下一组账号检测或显示完成提示', async () => {
  const h = setupView()
  const checking = h.view.runCheck([account, { id: 'sph', key: 'sph', platform: '视频号' }])
  await flush()
  h.unmount()
  await checking
  assert.equal(h.requests.filter(r => r.url === '/__run-script').length, 1)
  assert.equal(h.scheduled.size, 0)
  assert.deepEqual(h.messages, [])
})

test('二维码图片加载后退出加载状态', () => {
  const ctx = context()
  const img = qrOf(ctx)
  assert.ok(img)
  assert.equal(typeof img.props.onLoad, 'function', '图片必须处理加载完成事件')
  img.props.onLoad({ target: { naturalWidth: 240 } })
  assert.equal(ctx.qrReady, true)
})

test('二维码图片加载失败时不保留等待扫码状态', () => {
  const ctx = context()
  ctx.qrReady = true
  const img = qrOf(ctx)
  assert.equal(typeof img.props.onError, 'function', '图片失效必须退出等待扫码状态')
  img.props.onError()
  assert.equal(ctx.qrReady, false)
})

test('不同账号可并发点击去授权，互不阻塞且各自独立展示忙态与取消信号', async () => {
  const accA = { id: '公众号-今晚整花活', key: 'mp-2', platform: '公众号', nickname: '今晚整花活' }
  const accB = { id: '公众号', key: 'mp', platform: '公众号', nickname: '醒醒老己' }
  const h = setupView((_body, seq) => ({ ok: true, startedAt: seq }), {
    labels: { [accA.id]: '公众号·今晚整花活', [accB.id]: '公众号·醒醒老己' },
  })
  h.view.openBackend(accA)
  await flush()
  assert.equal(h.view.isBusy(accA.id), true)
  assert.equal(h.view.isBusy(accB.id), false)
  assert.equal(h.view.bind.value?.nick, '公众号·今晚整花活')

  
  h.view.hideBind()
  assert.equal(h.view.bind.value, null)
  assert.equal(h.view.isBusy(accA.id), true, '收起弹层后原账号仍在处理中')

  h.view.openBackend(accB)
  await flush()
  assert.deepEqual(h.messages, [], '点击第二个不同账号不应报忙线提示')
  assert.equal(h.view.isBusy(accA.id), true)
  assert.equal(h.view.isBusy(accB.id), true)
  assert.equal(h.view.bind.value?.nick, '公众号·醒醒老己')
  const starts = h.requests.filter(r => r.url === '/__run-script')
  assert.deepEqual(starts.map(r => r.body), [
    { task: 'login', arg: 'mp-2' },
    { task: 'login', arg: 'mp' },
  ])

  
  const atB = h.view.bind.value.startedAt
  await h.view.closeOrCancel()
  assert.ok(h.requests.some(r => r.url === '/__login-signal' && r.body.action === 'cancel' && r.body.startedAt === atB))
  assert.equal(h.view.isBusy(accA.id), true, '取消 B 不影响 A 继续运行')
  assert.equal(h.held(), true, 'A 仍在进行，自动刷新保持挂起')

  h.unmount()
  await flush()
  assert.equal(h.held(), false)
})

test('不同账号可并发打开后台，同一账号重复点击仍有防重入保护', async () => {
  const accA = { id: '公众号-今晚整花活', key: 'mp-2', platform: '公众号', nickname: '今晚整花活' }
  const accB = { id: '小红书', key: 'xiaohongshu', platform: '小红书', nickname: '醒醒老己' }
  const h = setupView((_body, seq) => ({ ok: true, startedAt: seq }), {
    states: { [accA.id]: 'ok', [accB.id]: 'ok' },
    labels: { [accA.id]: '公众号·今晚整花活', [accB.id]: '小红书·醒醒老己' },
  })
  h.view.openBackend(accA)
  h.view.openBackend(accB)
  await flush()

  assert.equal(h.view.isBusy(accA.id), true)
  assert.equal(h.view.isBusy(accB.id), true)
  assert.equal(h.view.busyHintOf(accA), '正在打开后台')
  assert.equal(h.view.busyHintOf(accB), '正在打开后台')
  assert.equal(h.requests.filter(r => r.url === '/__run-script').length, 2)
  assert.deepEqual(h.messages, [])

  
  await h.view.openBackend(accA)
  assert.equal(h.requests.filter(r => r.url === '/__run-script').length, 2)
  assert.equal(h.messages.length, 1)
  assert.match(h.messages[0], /公众号·今晚整花活/)

  
  h.polls.set(1001, { job: { task: 'open-backend', startedAt: 1001, running: false, result: { ok: true, outcome: 'open' } } })
  h.polls.set(1002, { job: { task: 'open-backend', startedAt: 1002, running: true } })
  await h.runTimers()
  await flush()
  assert.equal(h.view.isBusy(accA.id), false)
  assert.equal(h.view.isBusy(accB.id), true)

  h.unmount()
  await flush()
})

test('脚本报「快捷登录」那一屏：没有码也摆微信快捷登录按钮', async () => {
  const h = setupView()
  h.view.bindLogin({ ...account, quickLogin: '微信快捷登录' })
  await flush()
  assert.equal(h.view.bind.value.quick, true)
  assert.equal(h.view.bind.value.quickReady, false, '还没报上来就不许先摆按钮')

  h.polls.set(1000, { job: { task: 'login', startedAt: 1000, running: true, progress: { current: { phase: '快捷登录' } } } })
  await h.runTimers()
  await flush()
  assert.equal(h.view.bind.value.quickReady, true)

  const ctx = context()
  ctx.bind = { ...h.view.bind.value, err: '' }
  ctx.qrReady = false
  const texts = nodes(render(ctx, [])).filter(n => typeof n.children === 'string').map(n => n.children).join('')
  assert.ok(texts.includes('微信快捷登录'), '控件那一屏没有二维码，按钮要自己摆出来')
  assert.ok(texts.includes('微信已登录'), '这一屏的读数是微信已经登着，不是等待扫码')
  assert.ok(!texts.includes('等待扫码'), '没有码可扫，不许摆「等待扫码」')

  h.unmount()
  await flush()
})
