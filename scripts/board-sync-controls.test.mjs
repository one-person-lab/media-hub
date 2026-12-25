import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'
import * as Vue from 'vue'
import ts from 'typescript'
import { t, useI18n } from './i18n-test.mjs'

const compilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
const transpile = (code) => ts.transpileModule(code, { compilerOptions }).outputText
const storeText = readFileSync(new URL('../src/data/store.ts', import.meta.url), 'utf8')
const store = ts.createSourceFile('store.ts', storeText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const readingNames = new Set([
  'RUN_DUE', 'RUN_GAP_DAYS', 'startOfDay', 'DAY', 'runLabel', 'dueMoment',
  'runsOf', 'lastRunOf', 'lastOkRunOf', 'atMs', 'runReading',
])
const readingCode = store.statements.filter((statement) => {
  const name = ts.isFunctionDeclaration(statement)
    ? statement.name?.getText(store)
    : ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1
      ? statement.declarationList.declarations[0].name.getText(store)
      : ''
  return readingNames.has(name)
}).map((statement) => statement.getText(store).replace(/^export\s+/, '')).join('\n')

function runReadingFor(run) {
  const accounts = [{ key: 'xiaohongshu', platform: '小红书' }]
  return new Function('accounts', 'collectRuns', 'PLATFORM_META', 'tt',
    `${transpile(readingCode)}; return runReading`)(accounts, [run], {}, t)('collect')
}

test('人工停止只报告已停止，不追加进度判断', () => {
  const reading = runReadingFor({
    task: 'collect', ok: false, partial: false, stopped: true,
    finishedAt: Date.now(), failedPlatforms: [], platforms: {},
  })
  assert.equal(reading.state, 'failed')
  assert.equal(reading.reason, '已停止')
  assert.equal(reading.action, '')
})

const { descriptor } = parse(
  readFileSync(new URL('../src/components/SyncButton.vue', import.meta.url), 'utf8'),
)
const component = ts.createSourceFile('SyncButton.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const capture = component.statements.find((statement) =>
  ts.isFunctionDeclaration(statement) && statement.name?.text === 'captureResult')

test('刚停止的采集结果也只显示已停止', () => {
  const justDone = { value: null }
  const captureResult = new Function('justDone', 'platLabel', 't',
    `${transpile(capture.getText(component))}; return captureResult`)(justDone, (key) => key, t)
  captureResult({ running: false, task: 'collect', exitCode: 3, stopped: true, finishedAt: Date.now(), steps: [] })
  assert.equal(justDone.value.surface, 'failed')
  assert.equal(justDone.value.reason, '已停止')
})

const { code } = compile(descriptor.template.content, {
  mode: 'function', prefixIdentifiers: true, expressionPlugins: ['typescript'],
})
const renderBase = new Function('Vue', 'IconRefreshCw', 'IconSquare',
  transpile(code))({ ...Vue, resolveComponent: (name) => name, resolveDirective: () => ({}), withDirectives: (node) => node }, 'i', 'i')
const render = (ctx, ...rest) => { if (ctx && typeof ctx === 'object') ctx.t = t; return renderBase(ctx, ...rest) }
const rootDiv = (vnode) => (vnode.type === 'div' ? vnode : vnode.children.find((node) => node.type === 'div'))

test('紧凑刷新按钮与账号筛选之间不画分隔线', () => {
  const root = rootDiv(render({
    quiet: true, compact: true, tipOpen: false, isRemote: false, verb: '采集',
    actionDisabled: false, actionText: '刷新数据', tipId: 'tip', isStop: false,
    isBad: false,
    view: { surface: 'fresh', at: null, platforms: {}, failed: [] }, dataAsOf: null,
  }))
  assert.doesNotMatch(root.props.class, /\bborder-l\b/)
  assert.doesNotMatch(root.props.class, /-ml-1/)
  assert.doesNotMatch(root.props.class, /\bpl-1\b/)
})

test('收藏同步过期时只在提示层显示上次同步时间', () => {
  const context = {
    task: 'favorites', quiet: true, isRemote: false, isStop: false, isBad: false,
    tipId: 'tip', actionText: '同步收藏', shortAt: () => '11-25 22:13',
    view: { surface: 'stale', at: '2026-11-25', failed: ['xiaohongshu'] },
  }
  const root = (tipOpen) => rootDiv(render({ ...context, tipOpen }))
  assert.equal(root(false).children.some((node) => node.type === 'span' || node.props?.role === 'tooltip'), false)
  const tooltip = root(true).children.find((node) => node.props?.role === 'tooltip')
  assert.ok(tooltip.children.some((node) => node.children === '上次同步 11-25 22:13'))
})

test('同步运行时提示停止动作与用时', () => {
  const root = rootDiv(render({
    task: 'favorites', quiet: true, isRemote: false, isStop: true, isBad: false,
    tipId: 'tip', tipOpen: true, actionText: '停止下载素材',
    elapsed: 49, clock: () => '0:49', chipText: '下载素材中 0:49 / 最多 45 分',
    view: { surface: 'running', at: '2026-11-25', failed: [] },
  }))
  const tooltip = root.children.find((node) => node.props?.role === 'tooltip')
  const lines = tooltip.children.filter((node) => node.type === 'p').map((node) => node.children)
  assert.deepEqual(lines, ['停止下载素材', '已用时 0:49'])
})

const runningFav = {
  task: 'favorites', quiet: true, compact: false, isRemote: false, isFav: true,
  isStop: true, isBad: false, tipOpen: false, actionText: '停止同步', elapsed: 18,
  live: { stopping: false }, chipClass: 'status-ready',
  view: { surface: 'running', at: null, failed: [] },
  counts: { added: 18, existing: 6, failed: 0, total: 0 },
  countTiles: [
    { label: '新增收藏', value: 18 }, { label: '已存在', value: 6 }, { label: '失败', value: 0 },
  ],
  IconRefreshCw: 'i', IconChevronDown: 'i', IconX: 'i',
}


const flat = (node, out = []) => {
  if (!node) return out
  if (Array.isArray(node)) {
    node.forEach((n) => flat(n, out))
    return out
  }
  out.push(node)
  if (Array.isArray(node.children)) node.children.forEach((n) => flat(n, out))
  return out
}
const textOf = (node) => flat(node).map((n) => (typeof n.children === 'string' ? n.children : '')).join('')

test('收藏同步运行时按钮显示同步中与新增条数', () => {
  const tree = render({ ...runningFav, open: false, runPillText: '同步中 · 18 条' })
  const pill = flat(tree).find((node) => node.type === 'button' && textOf(node).includes('同步中 · 18 条'))
  assert.ok(pill, '运行中应显示带条数的同步按钮')
})

test('收藏同步进度卡显示新增、已存在和失败条数', () => {
  const tree = render({
    ...runningFav, open: true, runPillText: '同步中 · 18 条',
    phaseLine: '', processed: 24, progressPct: 0, clockPad: () => '00:18',
  })
  const card = flat(tree).find((node) => node.type === 'div' && /w-\[19rem\]/.test(node.props?.class || ''))
  assert.ok(card, '点开同步按钮应展开进度卡')
  const text = textOf(card)
  for (const want of ['收藏同步', '正在同步收藏', '00:18', '新增收藏', '已存在', '失败', '已处理 24 条', '总量未知', '停止同步']) {
    assert.ok(text.includes(want), `进度卡里应有「${want}」`)
  }
})

test('看板刷新按所选账号执行，已有失败记录不改变当前刷新范围', async () => {
  const action = component.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === 'clickAction')
  const requests = []
  const props = { task: 'collect', refreshAccounts: ['douyin-2'] }
  const handler = new Function('props', 'actionDisabled', 'isRemote', 'isStop', 'view', 'scopeKeys',
    'fetch', 'justDone', 'job', 'startTick', `${transpile(action.getText(component))}; return clickAction`)(
    props, { value: false }, { value: false }, { value: false },
    { value: { surface: 'partial', failed: ['xiaohongshu'] } }, { value: ['xiaohongshu'] },
    async (url, request) => {
      requests.push([url, JSON.parse(request.body)])
      return { json: async () => ({ ok: true }) }
    }, { value: null }, { value: null }, () => {},
  )
  await handler()
  props.refreshAccounts = 'all'
  await handler()
  assert.deepEqual(requests, [
    ['/__run-script', { task: 'collect', arg: 'douyin-2' }],
    ['/__run-script', { task: 'collect' }],
  ])
})
