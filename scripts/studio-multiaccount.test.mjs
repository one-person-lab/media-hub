import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'
import * as Vue from 'vue'
import ts from 'typescript'
import { t, useI18n } from './i18n-test.mjs'



const file = new URL('../src/views/StudioView.vue', import.meta.url)
const { descriptor } = parse(readFileSync(file, 'utf8'))
const { code } = compile(descriptor.template.content, { mode: 'function', prefixIdentifiers: true, expressionPlugins: ['typescript'] })

const renderCode = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText
const renderBase = new Function('Vue', renderCode)({ ...Vue, resolveComponent: name => name, resolveDirective: () => ({}), withDirectives: node => node })
const render = (ctx, ...rest) => { if (ctx && typeof ctx === 'object') ctx.t = t; return renderBase(ctx, ...rest) }

const script = ts.createSourceFile('StudioView.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const setupCode = ts.transpileModule(script.statements.filter(s => !ts.isImportDeclaration(s)).map(s => s.getText(script)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText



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

function setupView({ groups = [], accounts = accountFixtures, key = '测试作品', form = 'image', approve = false, verdict = () => ({ level: 'ok', text: '已登录', tip: '', code: '' }) } = {}) {
  const cleanups = [], requests = [], messages = [], confirms = [], genCalls = []
  let selfWrites = 0
  let resyncCount = 0
  const genStub = {
    agentTask: async (...args) => { genCalls.push(args); return '' }, teardown: async () => '',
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
    loginVerdict: verdict,
    loginOf: () => ({ state: 'ok', checkedAt: new Date().toISOString() }),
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
    topicFormat: () => form,
    topicImagesOf: () => [],
    supportsVideoDraft: (platform) => platform === '抖音',
    supportsVideoDirectPublish: () => false,
    holdSelfWrite: () => { selfWrites++ },
    stopRunningJob: async () => ({ ok: true }),
    accountGroups: [{ id: 'default', name: '默认分组' }, { id: 'buildhub', name: 'BuildHub' }],
    groupOf: id => accounts.find(a => a.id === id)?.group || 'default',
    groupName: id => id,
    dropTopicLocal: () => {},
    formOf: () => ({ blocks: [], actions: { publish: '发布', schedule: '定时发布' } }),
    useGenerate: () => genStub,
    usePublishCheckOnReturn: () => ({ checking: Vue.ref(''), openForPublishing: async () => {} }),
    useCreationGroup: () => Vue.ref('default'),
    cloneVersionsByTopic: Vue.ref({}),
    fetchCloneVersions: async () => {},
    openCloneVersionPreview: () => {},
    diffWords: () => [], diffRatio: () => 0,
    useConfirm: () => ({ confirm: async (opts) => { confirms.push(opts); return approve } }),
    useI18n, useToast: () => ({ toast: (m) => messages.push(m) }),
    window: { addEventListener: () => {}, removeEventListener: () => {}, open: () => {} },
    location: { hash: '', reload: () => {} },
    resync: async () => { resyncCount++ },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { querySelector: () => null },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async (url, options) => {
      requests.push({ url, body: options?.body ? JSON.parse(options.body) : null })
      return {
        json: async () => ({
          ok: true,
          ...(url === '/__push' ? { job: { steps: [] } } : {}),
          ...(url === '/__topic' ? { drafts: [{ platform: '抖音', rel: 'content/Projects/发布排期/抖音/待发布/测试作品.md' }] } : {}),
        }),
      }
    },
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    CSS: { escape: s => s },
    URLSearchParams,
  }
  const scope = Vue.effectScope()
  const view = scope.run(() => new Function(...Object.keys(deps),
    `${setupCode}; return { isPushed, stageOf, publishedSummary, setVersionSkipped, addVersion, copyToPlatform, copying, displayPlatform, wanted, startPush, pushOne, pushVideoDraft, confirmPushDraft, confirmDraftReplacement, pushDraft, group, active, platformVersions, addableAccounts: typeof addableAccounts === 'undefined' ? undefined : addableAccounts }`)(...Object.values(deps)))
  return { view, requests, messages, confirms, genCalls, resyncs: () => resyncCount, selfWrites: () => selfWrites, unmount: () => { cleanups.forEach(fn => fn()); scope.stop() } }
}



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
  assert.equal(h.view.wanted.value, '抖音', '建完落到它那个平台的页签上，页签不按账号分')
  h.unmount()
})

test('添加平台只列这条作品还没有的平台，同平台第二个号不单独列', () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书')),
  ])
  const h = setupView({ groups: [g] })
  assert.deepEqual(h.view.addableAccounts.value.map(a => a.platform), ['抖音'])
  h.unmount()
})

test('添加平台照当前这版复制：图片和正文一起带过去，不重新生成也不让人对着空稿重写', async () => {
  const g = groupFixture([
    versionOf('公众号', '公众号', itemOf('公众号')),
  ])
  const h = setupView({ groups: [g] })
  await h.view.copyToPlatform('抖音')
  const req = h.requests.find(r => r.url === '/__topic')
  assert.ok(req, '先建目标平台那一版')
  assert.deepEqual(req.body.platforms, ['公众号', '抖音'])
  assert.equal(req.body.copyFrom, 'content/Projects/发布排期/公众号/待发布/测试作品.md', '照手上这一版复制')
  assert.equal(h.selfWrites(), 1, '界面自己发起的写要挂住自动刷新')
  assert.equal(h.resyncs(), 1, '建完就地换表，不整页刷')
  assert.equal(h.view.wanted.value, '抖音', '页签落到新那一版')
  assert.equal(h.genCalls.length, 0, '复制不跑生成')
  h.unmount()
})

test('手上这一版还没有正文时只建版，不带原稿去复制', async () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书', { copy: '', body: '' })),
  ])
  const h = setupView({ groups: [g] })
  await h.view.copyToPlatform('抖音')
  const req = h.requests.find(r => r.url === '/__topic')
  assert.equal(req.body.copyFrom, '', '空稿没有可带的东西')
  h.unmount()
})

test('视频作品添加平台也只建版，不复制图文稿', async () => {
  const g = groupFixture([
    versionOf('抖音', '抖音', itemOf('抖音')),
  ])
  const h = setupView({ groups: [g], form: 'video' })
  await h.view.copyToPlatform('视频号')
  const req = h.requests.find(r => r.url === '/__topic')
  assert.equal(req.body.copyFrom, '')
  h.unmount()
})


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



function nodes(vnode) {
  return !vnode || typeof vnode !== 'object' ? [] : [vnode, ...(Array.isArray(vnode.children) ? vnode.children.flatMap(nodes) : [])]
}
function detailContext(overrides = {}) {
  const base = {
    group: null, active: null, item: null, topicCard: null, deck: null,
    menuOpen: false, addAccountOpen: false, addableAccounts: [], addableGroups: [],
    basisOpen: false, exportOpen: false, checkOpen: false, versionsOpen: false, topicVersions: [], previewAccount: null, press: null,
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
const textOf = n => nodes(n).filter(c => typeof c.children === 'string' && c.type !== Vue.Comment).map(c => c.children).join('')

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

test('渠道页签旁的添加平台只列缺的平台，点一下照当前这版复制一版', () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书')),
  ])
  const second = accountFixtures[2]
  const calls = []
  const ctx = detailContext({
    group: g, active: g.versions[0], addableAccounts: [second],
    accountLabel: () => '抖音·成长号', copyToPlatform: (...args) => calls.push(args),
  })
  const plus = nodes(render(ctx, [])).find(n => n.type === 'button' && n.props?.['aria-label'] === '添加平台')
  assert.ok(plus, '渠道页签旁要有添加平台入口')
  plus.props.onClick()
  assert.equal(ctx.addAccountOpen, true)
  const entry = nodes(render(ctx, [])).find(n => n.type === 'button' && textOf(n).includes('抖音'))
  assert.ok(entry, '菜单里要列出还没建版的平台，不写账号名')
  entry.props.onClick()
  assert.deepEqual(calls, [['抖音-二号']], '交给适配的是账号 id，不是平台名')
  assert.equal(ctx.addAccountOpen, false, '点完菜单要收起')
})
test('视频草稿可选同平台多个账号，提交时共用当前稿件', async (t) => {
  const source = versionOf('抖音', '抖音', itemOf('抖音', { card: { video: 'public/videos/测试作品.mp4', urls: [] } }))
  const g = groupFixture([source])
  const h = setupView({ groups: [g], form: 'video' })
  t.after(h.unmount)
  await h.view.pushVideoDraft(source)
  assert.deepEqual(h.view.pushDraft.value.groups.flatMap((group) => group.targets.map((target) => target.account)), [
    '抖音', '抖音-二号',
  ])
  assert.deepEqual(h.view.pushDraft.value.initial, [])
  await h.view.confirmPushDraft(['抖音', '抖音-二号', '小红书'])
  const push = h.requests.find((request) => request.url === '/__push')
  assert.deepEqual(push.body.items, ['抖音', '抖音-二号'].map((account) => ({
    rel: `content/${source.item.article.file}`, platform: account,
  })))
  assert.equal(h.requests.some((request) => request.url === '/__topic'), false)
})

test('视频页签按平台显示，优先打开已有成片，添加菜单只列缺少的平台', (t) => {
  const blank = versionOf('抖音-二号', '抖音', null)
  const finished = versionOf('抖音', '抖音', itemOf('抖音', { card: { video: 'public/videos/测试作品.mp4', urls: [] } }))
  const g = groupFixture([blank, finished])
  const h = setupView({ groups: [g], form: 'video' })
  t.after(h.unmount)
  assert.deepEqual(h.view.platformVersions.value, [finished])
  h.view.wanted.value = '抖音'
  assert.equal(h.view.active.value, finished)
  assert.deepEqual(h.view.addableAccounts.value.map((account) => account.platform), ['小红书'])
  const ctx = detailContext({
    group: g, active: finished, topicForm: 'video', platformVersions: h.view.platformVersions.value,
    tabs: h.view.platformVersions.value,
  })
  const tabs = nodes(render(ctx, [])).filter((node) => node.props?.role === 'tab')
  assert.deepEqual(tabs.map((tab) => textOf(tab).trim()), ['抖音'])
  tabs[0].props.onClick()
  assert.equal(ctx.wanted, '抖音')
})

test('抖音草稿冲突取消时保留原稿，确认只重试冲突账号', async (t) => {
  const source = versionOf('抖音', '抖音', itemOf('抖音'))
  const g = groupFixture([source])
  const conflict = {
    code: 'video_draft_exists', state: 'fail', platform: '抖音-二号',
    file: 'Projects/发布排期/抖音/已排期/测试作品.md',
    rel: `content/${source.item.article.file}`,
  }
  for (const approve of [false, true]) {
    const h = setupView({ groups: [g], form: 'video', approve })
    t.after(h.unmount)
    await h.view.confirmDraftReplacement([conflict])
    assert.equal(h.confirms[0].cancelText, '保留原草稿')
    assert.match(h.confirms[0].message, /成长号/)
    assert.deepEqual(h.requests.filter(({ url }) => url === '/__push').map(({ body }) => body),
      approve ? [{
        items: [{ rel: `content/${conflict.file}`, platform: conflict.platform, replaceExistingDraft: true }],
        date: '',
      }] : [])
  }
})

test('已有视频草稿在底栏显示待核对，处理草稿才进入确认', () => {
  const g = groupFixture([versionOf('抖音', '抖音', null)])
  const step = { platform: '抖音', code: 'video_draft_exists', state: 'fail' }
  let opened = 0
  const ctx = detailContext({
    group: g, active: g.versions[0], topicForm: 'video', platformVersions: g.versions, barLive: true,
    pushSteps: [step], draftConflicts: [step], pushOutcome: '', pipeSegs: [], gen: { busy: { value: false } },
    compactDraftResult: true, draftResultCount: '1 个待核对', handleDraftResult: () => { opened++ },
  })
  const page = render(ctx, [])
  assert.match(textOf(page), /1 个待核对/)
  assert.match(textOf(page), /有 1 个账号需要核对草稿/)
  assert.doesNotMatch(textOf(page), /草稿保存结果|重试/)
  assert.equal(opened, 0)
  const button = nodes(page).find((node) => node.type === 'button' && textOf(node).includes('处理草稿'))
  button.props.onClick()
  assert.equal(opened, 1)
})

test('视频草稿保存失败沿用同一个紧凑底栏', () => {
  const g = groupFixture([versionOf('抖音', '抖音', null)])
  const step = { platform: '抖音', code: 'not_found', state: 'fail' }
  const ctx = detailContext({
    group: g, active: g.versions[0], topicForm: 'video', platformVersions: g.versions, barLive: true,
    pushSteps: [step], pushFailed: [step], draftConflicts: [], pushOutcome: '1 项失败', pipeSegs: [],
    gen: { busy: { value: false } }, compactDraftResult: true, draftResultCount: '1 项失败',
    retryableDraftSteps: [step], pushFailLabel: () => '未找到所需的页面内容',
  })
  const text = textOf(render(ctx, []))
  assert.match(text, /1 项失败/)
  assert.match(text, /重试保存/)
  assert.match(text, /未找到所需的页面内容/)
  assert.doesNotMatch(text, /草稿保存结果|收起详情/)
})



test('存草稿前当场问一遍登录：问出来掉线就不起队列，直接说去授权', async () => {
  const g = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书')),
  ])
  const h = setupView({ groups: [g], verdict: () => ({ level: 'blocked', text: '登录已失效', tip: '', code: 'login_expired' }) })
  const ok = await h.view.startPush([{ rel: 'content/Projects/发布排期/小红书/待发布/测试作品.md', platform: '小红书' }])
  assert.equal(ok, false)
  const probe = h.requests.find((r) => r.url === '/__run-script')
  assert.ok(probe, '存草稿前先问一次登录')
  assert.equal(probe.body.task, 'login-probe')
  assert.equal(probe.body.arg, 'xhs', '按账号 key 问，不按平台名')
  assert.ok(!h.requests.some((r) => r.url === '/__push'), '掉线的号不进队列')
  assert.match(h.messages.at(-1), /要授权/)
  h.unmount()
})

test('问不出直连的平台不空跑：快手没有速检，仍按缓存判', async () => {
  const g = groupFixture([
    versionOf('快手', '快手', itemOf('快手')),
  ])
  const h = setupView({ groups: [g] })
  await h.view.startPush([{ rel: 'content/Projects/发布排期/快手/待发布/测试作品.md', platform: '快手' }])
  assert.ok(!h.requests.some((r) => r.url === '/__run-script'), '快手问不到，不跑速检')
  assert.ok(h.requests.some((r) => r.url === '/__push'), '照常交排')
  h.unmount()
})

test('部分平台已发布时归入待发布，不再拖回草稿；其余跳过即算完成', async () => {
  const partial = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书', { status: 'published' })),
    versionOf('抖音', '抖音', itemOf('抖音', { status: 'ready', draftPushed: {} })),
  ])
  const h = setupView({ groups: [partial] })
  assert.equal(h.view.stageOf(partial), 'todo', '任意平台已发布即离开草稿，进入待发布')
  assert.deepEqual(h.view.publishedSummary(partial), { done: 1, total: 2 })

  const skippedRest = groupFixture([
    versionOf('小红书', '小红书', itemOf('小红书', { status: 'published' })),
    versionOf('抖音', '抖音', itemOf('抖音', { status: 'void' })),
  ])
  assert.equal(h.view.stageOf(skippedRest), 'done', '剩余平台跳过后整篇完成退出创作台')
  assert.deepEqual(h.view.publishedSummary(skippedRest), { done: 1, total: 1 })

  await h.view.setVersionSkipped(partial.versions[1], true)
  const req = h.requests.find((r) => r.url === '/__article-status')
  assert.ok(req, '跳过单平台应请求 /__article-status')
  assert.equal(req.body.action, 'skip')
  assert.equal(req.body.account, '抖音')
  h.unmount()
})
