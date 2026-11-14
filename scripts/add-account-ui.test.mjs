import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'
import * as Vue from 'vue'
import ts from 'typescript'

/** 添加账号 = 先扫码后取名：选平台直接进扫码弹层；名字由脚本扫完从后台读，
 *  真读不到才在弹层里补一个名字框（进度 phase「填名字」），填完走 nickname 信号递给脚本。 */
const file = new URL('../src/views/AccountsView.vue', import.meta.url)
const { descriptor } = parse(readFileSync(file, 'utf8'))
const { code } = compile(descriptor.template.content, { mode: 'function', prefixIdentifiers: true })
const render = new Function('Vue', code)({ ...Vue, resolveComponent: name => name, resolveDirective: () => ({}), withDirectives: node => node })

function nodes(vnode) {
  return !vnode || typeof vnode !== 'object' ? [] : [vnode, ...(Array.isArray(vnode.children) ? vnode.children.flatMap(nodes) : [])]
}
const textOf = all => all.filter(n => typeof n.children === 'string').map(n => n.children).join('')
function context(extra = {}) {
  return new Proxy({
    bind: null, detail: null, showAdd: false, showAddGroup: false,
    accounts: [], accountGroups: [], groupRows: [], groupId: '', groups: [], shown: [], platformChoices: [],
    catalog: [], qrSrc: '', qrReady: false, bindName: '', busy: '',
    submitName: () => {}, closeOrCancel: () => {},
    ...extra,
  }, { has: () => true, get: (o, k) => k === Symbol.unscopables ? undefined : o[k] })
}

const script = ts.createSourceFile('AccountsView.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const setupCode = ts.transpileModule(script.statements.filter(s => !ts.isImportDeclaration(s)).map(s => s.getText(script)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText

const CATALOG = ['公众号', '视频号', '抖音', '小红书', '快手'].map(platform => ({ platform, quickLogin: platform === '视频号' ? '微信快捷登录' : '', hasScript: true, accounts: 0 }))
const draft = { id: '', platform: '公众号', key: '', nickname: '', quickLogin: '' }
const flush = () => new Promise(resolve => setImmediate(resolve))

function setupView() {
  const cleanups = [], scheduled = new Map(), requests = [], messages = []
  let timerId = 0, held = false
  const schedule = fn => { scheduled.set(++timerId, fn); return timerId }
  const pollBox = { job: { task: 'login-new', startedAt: 1000, running: true, progress: { current: { phase: '搬二维码', note: '' } } } }
  const deps = {
    ref: Vue.ref, computed: Vue.computed, nextTick: Vue.nextTick,
    // 顶层 watch(accounts, …) 只管详情弹层换对象，这组测试不碰它：给个 stop handle 即可
    watch: () => () => {},
    onMounted: () => {}, onBeforeUnmount: fn => cleanups.push(fn),
    useToast: () => ({ toast: message => messages.push(message) }), useConfirm: () => ({ confirm: async () => false }),
    accounts: [], accountGroups: [], DEFAULT_GROUP_ID: 'default', accountLabel: () => '测试账号',
    holdSelfWrite: () => {}, loginOf: () => ({ state: 'out' }),
    setHoldAutoRefresh: value => { held = value },
    setInterval: schedule, clearInterval: id => scheduled.delete(id),
    setTimeout: schedule, clearTimeout: id => scheduled.delete(id),
    window: { addEventListener: () => {}, removeEventListener: () => {} }, errLine: (error, fallback) => error?.message || fallback,
    fetch: async (url, options) => {
      requests.push({ url, body: options?.body && JSON.parse(options.body) })
      if (url === '/__run-script' && options?.method === 'POST') return { json: async () => ({ ok: true, startedAt: 1000 }) }
      if (url.startsWith('/__run-script?')) return { json: async () => pollBox }
      return { json: async () => ({ ok: true }) }
    },
  }
  const view = new Function(...Object.keys(deps), `${setupCode}; return { bindLogin, pickPlatform, submitName, closeOrCancel, bind, busy, showAdd, bindName, catalog, qrSrc }`)(...Object.values(deps))
  const tick = async () => { for (const fn of [...scheduled.values()]) await fn() }
  return { view, scheduled, requests, messages, pollBox, tick, held: () => held, unmount: () => cleanups.forEach(fn => fn()) }
}

/** 起一趟 login-new 并把进度推进到「填名字」那一相 */
async function intoName(h) {
  h.view.bindLogin(draft, { task: 'login-new', arg: '公众号' })
  await flush()
  assert.equal(h.view.bind.value.phase, 'scan')
  h.pollBox.job.progress.current.phase = '填名字'
  await h.tick()
}

test('添加面板只有平台格子，没有名字输入框：名字扫完再取', () => {
  const ctx = context({ showAdd: true, catalog: CATALOG, addPick: CATALOG[0], addNick: '旧设计留下的名字' })
  const all = nodes(render(ctx, []))
  assert.equal(all.filter(n => n.type === 'input').length, 0, '选平台这一步不许再问名字')
  for (const p of CATALOG) {
    assert.ok(all.some(n => n.type === 'button' && n.props?.['aria-label'] === p.platform), `${p.platform} 的格子要在`)
  }
})

test('选平台直接进扫码：没有身份接口的平台也走 login-new，不再先填名字', async () => {
  const h = setupView()
  h.view.catalog.value = CATALOG
  h.view.showAdd.value = true
  h.view.pickPlatform(CATALOG[0]) // 公众号：没有身份接口，名字扫完读页面
  await flush()
  assert.equal(h.view.showAdd.value, false)
  assert.equal(h.view.bind.value?.phase, 'scan')
  assert.equal(h.view.bind.value?.platform, '公众号')
  const start = h.requests.find(r => r.url === '/__run-script' && r.body?.task)
  assert.deepEqual(start.body, { task: 'login-new', arg: '公众号' })
  h.unmount()
  await flush()
})

test('脚本喊「填名字」时，弹层从扫码切到名字框', async () => {
  const h = setupView()
  await intoName(h)
  assert.equal(h.view.bind.value.phase, 'name')
  assert.equal(h.view.qrSrc.value, '', '名字那一屏不再摆二维码')
  h.unmount()
  await flush()
})

test('名字那一屏：一个输入框 + 提交，不再摆扫码文案', () => {
  const ctx = context({ bind: { platform: '公众号', nick: '公众号', phase: 'name', quick: false, err: '', a: draft } })
  const all = nodes(render(ctx, []))
  const input = all.find(n => n.type === 'input')
  assert.ok(input, 'name 相要有一个输入框')
  assert.equal(input.props.placeholder, '后台没读出名字，填一个显示名')
  assert.equal(input.props.maxlength, '24')
  assert.ok(all.some(n => n.type === 'form' && typeof n.props?.onSubmit === 'function'))
  const text = textOf(all)
  assert.ok(!text.includes('等待扫码'), '名字那一屏不摆扫码文案')
  assert.ok(!text.includes('正在打开登录页'))
})

test('填完名字提交：nickname 信号递给脚本，弹层进确认', async () => {
  const h = setupView()
  await intoName(h)
  h.view.bindName.value = '成长号'
  await h.view.submitName()
  await flush()
  const sig = h.requests.find(r => r.url === '/__login-signal' && r.body?.action === 'nickname')
  assert.deepEqual(sig.body, { action: 'nickname', value: '成长号' })
  assert.equal(h.view.bind.value.phase, 'check')
  h.unmount()
  await flush()
})

test('名字留空不递信号', async () => {
  const h = setupView()
  await intoName(h)
  h.view.bindName.value = '   '
  await h.view.submitName()
  await flush()
  assert.ok(!h.requests.some(r => r.url === '/__login-signal' && r.body?.action === 'nickname'))
  assert.equal(h.view.bind.value.phase, 'name')
  h.unmount()
  await flush()
})

test('名字那一屏点 X：取消这一趟', async () => {
  const h = setupView()
  await intoName(h)
  await h.view.closeOrCancel()
  assert.ok(h.requests.some(r => r.url === '/__login-signal' && r.body.action === 'cancel'))
  assert.equal(h.view.bind.value, null)
  h.unmount()
  await flush()
})

test('名字那一屏离开页面：也取消这一趟', async () => {
  const h = setupView()
  await intoName(h)
  h.unmount()
  await flush()
  assert.ok(h.requests.some(r => r.url === '/__login-signal' && r.body.action === 'cancel'))
  assert.equal(h.view.bind.value, null)
  assert.equal(h.held(), false)
})