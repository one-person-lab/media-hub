import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'
import * as Vue from 'vue'
import ts from 'typescript'

const file = new URL('../src/views/AccountsView.vue', import.meta.url)
const { descriptor } = parse(readFileSync(file, 'utf8'))
const { code } = compile(descriptor.template.content, { mode: 'function', prefixIdentifiers: true })
const render = new Function('Vue', code)({ ...Vue, resolveComponent: name => name, resolveDirective: () => ({}), withDirectives: node => node })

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

function setupView(startResponse = Promise.resolve({ ok: true, startedAt: 1000 })) {
  const cleanups = [], scheduled = new Map(), requests = [], messages = []
  let timerId = 0, held = false
  const schedule = fn => { scheduled.set(++timerId, fn); return timerId }
  const deps = {
    ref: Vue.ref, computed: Vue.computed, nextTick: Vue.nextTick,
    // 顶层 watch(accounts, …) 只管详情弹层换对象，这组测试不碰它：给个 stop handle 即可
    watch: () => () => {},
    onMounted: () => {}, onBeforeUnmount: fn => cleanups.push(fn),
    useToast: () => ({ toast: message => messages.push(message) }), useConfirm: () => ({ confirm: async () => false }),
    accounts: [], DEFAULT_GROUP_ID: 'default', accountLabel: () => '测试账号',
    holdSelfWrite: () => {}, loginOf: () => ({ state: 'out' }),
    setHoldAutoRefresh: value => { held = value },
    setInterval: schedule, clearInterval: id => scheduled.delete(id),
    setTimeout: schedule, clearTimeout: id => scheduled.delete(id),
    window: { removeEventListener: () => {} }, errLine: (error, fallback) => error?.message || fallback,
    fetch: async (url, options) => {
      requests.push({ url, body: options?.body && JSON.parse(options.body) })
      return { json: async () => url === '/__run-script' ? startResponse : { ok: true } }
    },
  }
  const view = new Function(...Object.keys(deps), `${setupCode}; return { bindLogin, waitForAccount, runCheck, qrSrc, bind, busy }`)(...Object.values(deps))
  return { view, scheduled, requests, messages, held: () => held, unmount: () => cleanups.forEach(fn => fn()) }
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
