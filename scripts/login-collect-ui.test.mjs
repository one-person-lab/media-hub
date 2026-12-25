import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import * as Vue from 'vue'
import ts from 'typescript'
import { t, useI18n } from './i18n-test.mjs'
import { classify, labelOf, nextOf } from './error-catalog.mjs'

const file = new URL('../src/views/AccountsView.vue', import.meta.url)
const { descriptor } = parse(readFileSync(file, 'utf8'))
const script = ts.createSourceFile('AccountsView.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const setupCode = ts.transpileModule(script.statements.filter(s => !ts.isImportDeclaration(s)).map(s => s.getText(script)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText

const flush = () => new Promise(resolve => setImmediate(resolve))

function setupView({ result, collectStart = { ok: true } } = {}) {
  const cleanups = [], scheduled = new Map(), requests = [], messages = []
  const state = Vue.reactive({ accounts: [] })
  let timerId = 0, held = false
  const schedule = fn => { scheduled.set(++timerId, fn); return timerId }
  const pollBox = { job: { task: 'login', startedAt: 1000, running: true } }
  const deps = {
    classify, labelOf, nextOf,
    ref: Vue.ref, computed: Vue.computed, reactive: Vue.reactive, nextTick: Vue.nextTick,
    watch: () => () => {}, onMounted: () => {}, onBeforeUnmount: fn => cleanups.push(fn),
    useI18n, useToast: () => ({ toast: message => messages.push(message) }), useConfirm: () => ({ confirm: async () => false }),
    accounts: state.accounts, accountGroups: [], DEFAULT_GROUP_ID: 'default', accountLabel: (id) => id === 'sph-2' ? '视频号·新账号' : '新账号',
    groupIdOf: () => 'default', groupName: () => '默认分组', publishModesOf: () => [], publishModeOf: () => 'draft', PUBLISH_MODES: [],
    holdSelfWrite: () => {}, setHoldAutoRefresh: value => { held = value }, isRemote: Vue.ref(false),
    stopRunningJob: async () => ({ ok: true }),
    loginOf: () => ({ state: 'ok' }), resync: async () => {},
    setInterval: schedule, clearInterval: id => scheduled.delete(id),
    setTimeout: schedule, clearTimeout: id => scheduled.delete(id),
    window: { addEventListener: () => {}, removeEventListener: () => {} }, errLine: (error, fallback) => error?.message || fallback,
    fetch: async (url, options) => {
      requests.push({ url, body: options?.body && JSON.parse(options.body) })
      if (url === '/__run-script' && options?.method === 'POST') {
        const body = JSON.parse(options.body)
        return { json: async () => body.task === 'login' ? { ok: true, startedAt: 1000 } : collectStart }
      }
      if (url.startsWith('/__run-script?')) return { json: async () => pollBox }
      return { json: async () => ({ ok: true }) }
    },
  }
  const view = new Function(...Object.keys(deps), `${setupCode}; return { bindLogin, collectAfterLogin: typeof collectAfterLogin === 'function' ? collectAfterLogin : null, bind, pendingGroup }`)(...Object.values(deps))
  if (!view.collectAfterLogin) view.collectAfterLogin = async () => {}
  const runTimers = async () => { for (const fn of [...scheduled.values()]) await fn() }
  return { view, state, requests, messages, pollBox, scheduled, runTimers, held: () => held, unmount: () => cleanups.forEach(fn => fn()) }
}

test('登录成功后只补采刚授权的账号', async () => {
  const h = setupView({ result: { ok: true, logged: true, loginState: 'written', bound: { id: 'sph-2' } } })
  h.view.bindLogin({ id: 'sph', key: 'sph', platform: '视频号', nickname: '视频号' })
  await flush()
  h.state.accounts.push({ id: 'sph-2', key: 'sph-2', platform: '视频号', nickname: '新账号' })
  h.pollBox.job = { task: 'login', startedAt: 1000, running: false, result: { ok: true, logged: true, loginState: 'written', bound: { id: 'sph-2' } } }
  for (let i = 0; i < 4; i++) { await h.runTimers(); await flush() }
  assert.deepEqual(h.requests.filter(r => r.url === '/__run-script' && r.body?.task === 'collect').map(r => r.body), [{ task: 'collect', arg: 'sph-2' }])
  h.pollBox.job = { task: 'collect', startedAt: 2000, running: false, exitCode: 0, steps: [] }
  for (let i = 0; i < 2; i++) { await h.runTimers(); await flush() }
  h.unmount()
})

test('授权失败或取消后不补采', async () => {
  for (const result of [
    { ok: false, error: '授权失败' },
    { ok: true, logged: false, outcome: 'cancelled' },
  ]) {
    const h = setupView({ result })
    h.view.bindLogin({ id: 'sph', key: 'sph', platform: '视频号', nickname: '视频号' })
    await flush()
    h.pollBox.job = { task: 'login', startedAt: 1000, running: false, result }
    await h.runTimers()
    await h.runTimers()
    assert.equal(h.requests.filter(r => r.url === '/__run-script' && r.body?.task === 'collect').length, 0)
    h.unmount()
  }
})

test('浏览器权限阻断授权时不提供立即重试', async () => {
  const h = setupView()
  h.view.bindLogin({ id: 'xiaohongshu', key: 'xiaohongshu', platform: '小红书' })
  await flush()
  h.pollBox.job = {
    task: 'login', startedAt: 1000, running: false,
    result: { ok: false, code: 'browser_login_access_denied' },
  }
  await h.runTimers()
  assert.equal(h.view.bind.value.err, '浏览器禁止读取登录信息')
  assert.match(h.view.bind.value.advice, /Cookie 读取.*Enabled/)
  assert.equal(h.view.bind.value.errorCode, 'browser_login_access_denied')
  assert.equal(h.view.bind.value.retry, false)
  h.unmount()
})

test('补采启动失败仍保留授权结果并显示可重试提示', async () => {
  const h = setupView({ collectStart: { ok: false, error: '平台数据抓取正在进行' } })
  await h.view.collectAfterLogin({ id: 'sph-2', key: 'sph-2', platform: '视频号', nickname: '新账号' })
  assert.equal(h.view.bind.value, null)
  assert.ok(h.messages.some(message => message.includes('视频号') && message.includes('重试')))
  h.unmount()
})
