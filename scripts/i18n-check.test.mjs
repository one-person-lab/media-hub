import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { t as dictT } from './i18n-test.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(ROOT, 'src')

// ---- 收集词典 ----
const dictDir = join(SRC, 'locales/zh-CN')
const leafValues = new Map() // 'a.b.c' -> string | object
function walk(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, key, out)
    else out.set(key, v)
  }
}
const allMessages = {}
for (const f of readdirSync(dictDir).filter((f) => f.endsWith('.ts'))) {
  const mod = await import(join(dictDir, f))
  Object.assign(allMessages, mod.default)
}
walk(allMessages, '', leafValues)

// ---- 收集源码中的 t() 调用 ----
const files = []
function collect(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name !== 'locales') collect(p)
    } else if (/\.(vue|ts)$/.test(e.name)) files.push(p)
  }
}
collect(SRC)

// 字面量 key：t('a.b') / te("a.b") / $t('a.b') / i18n.global.t('a.b')
const literalRe = /(?:^|[^\w$])(?:\$?t|te|tm|tt)\(\s*['"`]([a-zA-Z][\w.-]*)['"`]/g
// 模板动态 key：t(`a.b.${x}`) —— 取 ${ 之前的静态前缀
const tplPrefixRe = /(?:^|[^\w$])(?:\$?t|te|tm|tt)\(\s*`([a-zA-Z][\w.-]*)\$\{/g

const usedKeys = new Set()
const dynPrefixes = new Set()
const litKeyLiterals = new Set() // 仅用于「死 key」反向检查
const callsWithParams = [] // { key, params:Set }

for (const f of files) {
  const src = readFileSync(f, 'utf8')
  for (const m of src.matchAll(literalRe)) usedKeys.add(m[1])
  for (const m of src.matchAll(tplPrefixRe)) dynPrefixes.add(m[1])
  // 变量拼 key：const k = `a.b.${x}` 再传给 t(k)；要求含点，排除 sp-/label- 这类普通 id
  for (const m of src.matchAll(/`([a-zA-Z][\w-]*(?:\.[\w-]+)+\.?)\$\{/g)) dynPrefixes.add(m[1])
  // key 常量：navItems 里 label: 'nav.chat' 这类整串 key 字面量
  for (const m of src.matchAll(/[\x27"`]([a-zA-Z][\w-]*(?:\.[\w-]+)+)[\x27"`]/g)) litKeyLiterals.add(m[1])
  // 带参数的静态调用：t('key', { a: 1, ... })（单层对象）
  for (const m of src.matchAll(/(?:^|[^\w$])(?:\$?t|te|tm|tt)\(\s*['"`]([\w.-]+)['"`]\s*,\s*\{([^{}]*)\}/g)) {
    const params = new Set()
    // 对象属性 k: v 与简写 { k } 都算传入；m[2] 已排除嵌套花括号，按逗号切分即可
    for (const part of m[2].split(',')) {
      const kv = part.match(/^\s*([A-Za-z_]\w*)\s*:/)
      const short = part.match(/^\s*([A-Za-z_]\w*)\s*$/)
      if (kv) params.add(kv[1])
      else if (short) params.add(short[1])
    }
    callsWithParams.push({ key: m[1], params, file: f })
  }
}

const rel = (f) => f.slice(ROOT.length + 1)

test('i18n：所有 t() 引用的 key 在词典中存在', () => {
  const missing = []
  for (const k of usedKeys) {
    if (!leafValues.has(k)) missing.push(k)
  }
  for (const p of dynPrefixes) {
    const hit = [...leafValues.keys()].some((k) => k.startsWith(p))
    if (!hit) missing.push(`${p}…（动态前缀无匹配）`)
  }
  assert.deepEqual(missing, [], `缺失的 i18n key：\n${missing.join('\n')}`)
})

test('i18n：词典叶子 key 都能被源码引用到', () => {
  // 动态前缀或字面量覆盖：叶子 key K 被覆盖当且仅当存在字面量 K 或前缀 P 使 K.startsWith(P)
  const patterns = [...usedKeys, ...dynPrefixes, ...litKeyLiterals]
  const orphans = [...leafValues.keys()].filter(
    (k) => !patterns.some((p) => k === p || k.startsWith(p)),
  )
  assert.deepEqual(orphans, [], `疑似未被引用的词典 key（死文案）：\n${orphans.join('\n')}`)
})

test('i18n：t() 传参与词典占位符一致', () => {
  const bad = []
  for (const { key, params, file } of callsWithParams) {
    const val = leafValues.get(key)
    if (typeof val !== 'string') continue
    const need = new Set([...val.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))
    for (const n of need) {
      if (!params.has(n)) bad.push(`${rel(file)}: t('${key}') 缺参数 {${n}}`)
    }
    for (const n of params) {
      // 词典允许不声明全部传入参数（vue-i18n 会忽略多余），只查缺失方向
      void n
    }
  }
  assert.deepEqual(bad, [], `占位符不匹配：\n${bad.join('\n')}`)
})

test('i18n：词典字符串花括号配对', () => {
  const bad = []
  for (const [k, v] of leafValues) {
    if (typeof v !== 'string') continue
    const opens = (v.match(/\{/g) || []).length
    const closes = (v.match(/\}/g) || []).length
    if (opens !== closes) bad.push(`${k}: ${v}`)
  }
  assert.deepEqual(bad, [], `花括号不配对：\n${bad.join('\n')}`)
})

// 模板裸中文：<template> 内去掉 {{ }} 与注释后不许有 CJK。
// 白名单：平台名等作为数据属性值出现的行（platform="微信" 一类），新增需人工确认是数据不是文案。
const TEMPLATE_CJK_ALLOW = [
  /platform="[^"]*[\u4e00-\u9fa5]/, // <PlatformLogo platform="微信" /> 数据属性
  /platform === '[\u4e00-\u9fa5]/, // platform === '抖音' 数据比较
]

test('i18n：模板中不出现裸中文文案', () => {
  const hits = []
  for (const f of files.filter((x) => x.endsWith('.vue'))) {
    const src = readFileSync(f, 'utf8')
    const m = src.match(/<template>([\s\S]*?)<\/template>/)
    if (!m) continue
    m[1].split('\n').forEach((ln, i) => {
      const code = ln
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\{\{[\s\S]*?\}\}/g, '{{}}')
      if (!/[\u4e00-\u9fa5]/.test(code)) return
      if (TEMPLATE_CJK_ALLOW.some((re) => re.test(ln))) return
      hits.push(`${rel(f)}:${i + 1}: ${ln.trim().slice(0, 120)}`)
    })
  }
  assert.deepEqual(hits, [], `模板裸中文：\n${hits.join('\n')}`)
})
