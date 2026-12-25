import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'

const { descriptor } = parse(
  readFileSync(new URL('../src/components/SyncButton.vue', import.meta.url), 'utf8'),
)
const script = descriptor.scriptSetup.content
const template = descriptor.template.content

test('同步按钮提示层显示数据截至与上次刷新', () => {
  assert.match(script, /dataAsOf\?: string \| null/)
  assert.match(template, /role="tooltip"/)
  assert.match(template, /t\('sync\.dataAsOf', \{ date: dataAsOf \}\)/)
  assert.match(template, /t\('sync\.lastRefresh', \{ at: shortAt\(view\.at\) \}\)/)
  assert.match(template, /role="tooltip"[\s\S]*t\('sync\.lastSync', \{ at: shortAt\(view\.at\) \}\)/)
})

test('同步按钮提示层支持悬浮和键盘聚焦', () => {
  assert.match(template, /@mouseenter="tipOpen = true"/)
  assert.match(template, /@mouseleave="tipOpen = false"/)
  assert.match(template, /@focusin="tipOpen = true"/)
  assert.match(template, /@focusout="tipOpen = false"/)
  assert.match(template, /:aria-describedby="tipOpen \? tipId : undefined"/)
})
