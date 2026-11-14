import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'
import * as Vue from 'vue'
import ts from 'typescript'

/* 创作台的多账号规则：同平台第二个账号（抖音-二号）与主号（抖音）是两条版本，
 * 建版、判「已存草稿」、重试提示都必须认账号 id，不许拿平台名顶替，也不许拿别号的标记充数。 */

const file = new URL('../src/views/StudioView.vue', import.meta.url)
const { descriptor } = parse(readFileSync(file, 'utf8'))
const { code } = compile(descriptor.template.content, { mode: 'function', prefixIdentifiers: true, expressionPlugins: ['typescript'] })
// 模板里的 TS 非空断言（active!.platform）由后续 TS 转译剥掉，与 vite 的 SFC 管线同一道工序
const renderCode = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText
const render = new Function('Vue', renderCode)({ ...Vue, resolveComponent: name => name, resolveDirective: () => ({}), withDirectives: node => node })

const script = ts.createSourceFile('StudioView.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const setupCode = ts.transpileModule(script.statements.filter(s => !ts.isImportDeclaration(s)).map(s => s.getText(script)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText

/* ---------- 夹具：形状照 src/data/store.ts 的 Article / TopicItem / TopicVersion / TopicGroup ---------- */

const articleOf = (account, extra = {}) => ({
  id: `测试作品-${account}`,
  title: '测试作品',
  file: `Projects/发布排期/${account}/待发布/测试作品.md`,
  date: null,
  touchedAt: '2026-11-10',
  stage: 'pending',
  account,
  status: 'ready',
  identity: '', intent: '', source: '', openingType: '', campaign: '', product: '',
  body: '正文写好了', copy: '正文写好了', copyLabel: '正文', caption: '', tags: '',
  firstComment: '', music: '', card: null,
  metrics: {}, metricsFilled: false, dataState: 'not_collected', lesson: '',
  publishedPlatforms: [], publishLinks: {}, draftPushed: {}, detected: {}, conversion: {},
  landing: { primary: '', byPlatform: {} },
  ...extra,
})
const itemOf = (account, extra = {}) => {
  const article = articleOf(account, extra)
  return {
    id: article.id, kind: article.status === 'not_start' ? 'draft' : 'article',
    title: article.title, status: article.status, date: article.date,
    platforms: [account], account, article,
  }
}
const versionOf = (account, platform, item) => ({ account, platform, item })
const groupFixture = (versions) => ({
  key: '测试作品', title: '测试作品', versions, status: 'ready',
  date: null, touchedAt: '2026-11-10', topicFile: 'Projects/作品/测试作品.md',
})
const accountFixtures = [
  { id: '小红书', platform: '小红书', key: 'xhs', nickname: '主号', group: 'default' },
  { id: '抖音', platform: '抖音', key: 'dy', nickname: '主号', group: 'default' },
  { id: '抖音-二号', platform: '抖音', key: 'dy2', nickname: '成长号', group: 'buildhub' },
]
const cardFixture = { file: 'Projects/作品/测试作品.md', title: '测试作品', script: '', sourceFile: '', sourceUrl: '', analysis: null }

const flush = () => new Promise(resolve => setImmediate(resolve))

function setupView({ groups = [], accounts = accountFixtures, key = '测试作品' } = {}) {
  const cleanups = [], requests = [], messages = [], confirms = []
  let selfWrites = 0
  const genStub = {
    agentTask: async () => '', teardown: async () => '',
    runningKind: Vue.ref(''), genError: Vue.ref(''), errorKey: Vue.ref(''), busy: Vue.ref(false),
    dismissError: () => {}, runningText: Vue.ref(''), progress: Vue.ref(''), elapsed: Vue.ref(0), limitMs: Vue.ref(0),
  }
  const deps = {
    ref: Vue.ref, computed: Vue.computed, watch: Vue.watch, nextTick: Vue.nextTick,
    onMounted: () => {}, onBeforeUnmount: fn => cleanups.push(fn),
    withDefaults: (p, d) => ({ ...d, ...p }), defineProps: () => ({}),
    errLine: (e, f) => e?.message || f,
    topicGroups: () => groups,
    accounts,
    accountById: id => accounts.find(a => a.id === id),
    accountLabel: id => {
      const a = accounts.find(x => x.id === id)
      if (!a) return id
      const rivals = accounts.filter(x => x.platform === a.platform).length
      return rivals > 1 && a.nickname ? `${a.platform}·${a.nickname}` : a.platform
    },
    loginVerdict: () => ({ level: 'ok' }),
    isAccountDeadCode: () => false,
    TODAY: '2026-11-11',
    ANALYSIS_SECTIONS: [],
    findCard: () => cardFixture,
    setHoldAutoRefresh: () => {},
    motherOf: () => null,
    studioKeyFromHash: () => key,
    studioHashFor: (k, cur) => `#/${cur}/${k}`,
    pushJobProbe: Promise.resolve(null),
    hasPushBridge: () => true,
    isRemote: Vue.ref(false),
    topicFormat: () => 'image',
    holdSelfWrite: () => { selfWrites++ },
    stopRunningJob: async () => ({ ok: true }),
    accountGroups: [{ id: 'default', name: '默认分组' }, { id: 'buildhub', name: 'BuildHub' }],
    groupOf: id => accounts.find(a => a.id === id)?.group || 'default',
    groupName: id => id,
    dropTopicLocal: () => {},
    formOf: () => ({ blocks: [], actions: { publish: '发布', schedule: '定时发布' } }),
    useGenerate: () => genStub,
    diffWords: () => [], diffRatio: () => 0,
    useConfirm: () => ({ confirm: async (opts) => { confirms.push(opts); return false } }),
    useToast: () => ({ toast: (m) => messages.push(m) }),
    window: { addEventListener: () => {}, removeEventListener: () => {}, open: () => {} },
    location: { hash: '', reload: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { querySelector: () => null },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async (url, options) => {
      requests.push({ url, body: options?.body ? JSON.parse(options.body) : null })
      return { json: async () => ({ ok: true }) }
    },
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    CSS: { escape: s => s },
    URLSearchParams,
  }
  const scope = Vue.effectScope()
  const view = scope.run(() => new Function(...Object.keys(deps),
    `${setupCode}; return { isPushed, stageOf, addVersion, wanted, pushOne, group, active, addableAccounts: typeof addableAccounts === 'undefined' ? undefined : addableAccounts }`)(...Object.values(deps)))
  return { view, requests, messages, confirms, selfWrites: () => selfWrites, unmount: () => { cleanups.forEach(fn => fn()); scope.stop() } }
}

/* ---------- 判「已存草稿」：只认这一版自己的标记 ---------- */

test('别的账号的草稿标记不算这一版已存草稿', () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书', { draftPushed: { 小红书: '2026-11-10 09:00' } })),
    versionOf('抖音-二号', '抖音', itemOf('抖音-二号', { draftPushed: { 小红书: '2026-11-10 09:00' } })),
  ])
  const h = setupView({ groups: [g] })
  assert.equal(h.view.isPushed(g.versions[0]), true)
  assert.equal(h.view.isPushed(g.versions[1]), false, '抖音-二号 的稿里只有小红书的标记，它自己还没存草稿')
  h.unmount()
})

test('本账号的标记与旧版平台标记都算已存草稿', () => {
  const g = groupFixture([
    versionOf('抖音-二号', '抖音', itemOf('抖音-二号', { draftPushed: { '抖音-二号': '2026-11-10 09:00' } })),
    versionOf('抖音', '抖音', itemOf('抖音', { draftPushed: { 抖音: '2026-11-09 09:00' } })),
  ])
  const h = setupView({ groups: [g] })
  assert.equal(h.view.isPushed(g.versions[0]), true)
  assert.equal(h.view.isPushed(g.versions[1]), true, '旧稿按平台名打的标记仍要认')
  h.unmount()
})

test('一版只有别号的标记时，整条作品仍停在草稿档', () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书', { draftPushed: { 小红书: '2026-11-10 09:00' } })),
    versionOf('抖音-二号', '抖音', itemOf('抖音-二号', { draftPushed: { 小红书: '2026-11-10 09:00' } })),
  ])
  const h = setupView({ groups: [g] })
  assert.equal(h.view.stageOf(g), 'draft')
  h.unmount()
})

/* ---------- 新建版本：交排的是账号 id ---------- */

test('新建第二个账号时按账号 id 交排，不拿平台名顶替', async () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书')),
    versionOf('抖音', '抖音', itemOf('抖音')),
  ])
  const h = setupView({ groups: [g] })
  h.view.addVersion(g, '抖音-二号')
  await flush()
  const req = h.requests.find(r => r.url === '/__topic')
  assert.ok(req, '新建要走 /__topic')
  assert.equal(req.body.rel, 'content/Projects/作品/测试作品.md')
  assert.deepEqual(req.body.platforms, ['小红书', '抖音', '抖音-二号'])
  assert.equal(h.selfWrites(), 1, '界面自己发起的写要挂住自动刷新，就地换表不整页刷')
  assert.equal(h.view.wanted.value, '抖音-二号', '建完直接选中这一版，接着写它')
  h.unmount()
})

test('添加账号只列这条作品还没有的号', () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书')),
    versionOf('抖音', '抖音', itemOf('抖音')),
  ])
  const h = setupView({ groups: [g] })
  assert.deepEqual(h.view.addableAccounts.value.map(a => a.id), ['抖音-二号'])
  h.unmount()
})

/* ---------- 重试提示：按平台查语义，第二个账号也要说得对 ---------- */

test('第二个账号重试时说的是它所属平台的重试语义', async () => {
  const g = groupFixture([
    versionOf('抖音-二号', '抖音', itemOf('抖音-二号', { draftPushed: { '抖音-二号': '2026-11-10 09:00' } })),
  ])
  const h = setupView({ groups: [g] })
  await h.view.pushOne(g.versions[0])
  assert.equal(h.confirms.length, 1)
  assert.equal(h.confirms[0].message, '草稿箱是单槽，会直接覆盖旧草稿')
  h.unmount()
})

/* ---------- 模板接线：按钮交出去的必须是账号 id ---------- */

function nodes(vnode) {
  return !vnode || typeof vnode !== 'object' ? [] : [vnode, ...(Array.isArray(vnode.children) ? vnode.children.flatMap(nodes) : [])]
}
function detailContext(overrides = {}) {
  const base = {
    group: null, active: null, item: null, topicCard: null, deck: null,
    menuOpen: false, addAccountOpen: false, addableAccounts: [],
    basisOpen: false, exportOpen: false, checkOpen: false, previewAccount: null, press: null,
    pushingPlatform: '', authDown: () => false, wanted: '',
    isRemote: false, topicForm: 'image', barLive: false, refineOpen: false,
    createEl: null, sentinelEl: null,
    accountLabel: id => id,
    versionState: v => {
      const a = v.item?.article ?? null
      if (!a) return 'missing'
      const pub = (a.publishedPlatforms || []).includes(v.account) || !!(a.detected || {})[v.account] || (!!a.metrics?.link && !(a.publishedPlatforms || []).length)
      return pub ? 'published' : (a.draftPushed || {})[v.account] ? 'drafted' : 'pending'
    },
    backToList: () => {}, addVersion: () => {}, copyText: () => {}, deleteWholeDraft: () => {},
    ...overrides,
  }
  return new Proxy(base, { has: () => true, get: (o, k) => k === Symbol.unscopables ? undefined : o[k] })
}
const textOf = n => nodes(n).filter(c => typeof c.children === 'string').map(c => c.children).join('')

test('「新建」按钮把账号 id 交给新建，不是平台名', () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书')),
    versionOf('抖音-二号', '抖音', null),
  ])
  const calls = []
  const ctx = detailContext({ group: g, active: g.versions[1], addVersion: (...args) => calls.push(args) })
  const btn = nodes(render(ctx, [])).find(n => n.type === 'button' && textOf(n).includes('新建'))
  assert.ok(btn, '缺版空态要有新建按钮')
  btn.props.onClick()
  assert.deepEqual(calls, [[g, '抖音-二号']])
})

test('渠道页签旁的添加账号只列缺的号，点一下就新建那一版', () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书')),
    versionOf('抖音', '抖音', itemOf('抖音')),
  ])
  const second = accountFixtures[2]
  const calls = []
  const ctx = detailContext({
    group: g, active: g.versions[0], addableAccounts: [second],
    accountLabel: () => '抖音·成长号', addVersion: (...args) => calls.push(args),
  })
  const plus = nodes(render(ctx, [])).find(n => n.type === 'button' && n.props?.['aria-label'] === '添加账号')
  assert.ok(plus, '渠道页签旁要有添加账号获取方式')
  plus.props.onClick()
  assert.equal(ctx.addAccountOpen, true)
  const entry = nodes(render(ctx, [])).find(n => n.type === 'button' && textOf(n).includes('抖音·成长号'))
  assert.ok(entry, '菜单里要列出还没建版的账号')
  entry.props.onClick()
  assert.deepEqual(calls, [[g, '抖音-二号']])
  assert.equal(ctx.addAccountOpen, false, '点完菜单要收起')
})