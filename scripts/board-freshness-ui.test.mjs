import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'

const { descriptor } = parse(readFileSync(new URL('../src/views/BoardView.vue', import.meta.url), 'utf8'))
const template = descriptor.template.content

test('看板页头不单独展示数据新鲜度小字', () => {
  assert.doesNotMatch(template, /数据截至/)
  assert.doesNotMatch(template, /上次刷新/)
})

test('看板页头把刷新入口放在账号筛选旁', () => {
  const actions = template.match(/<PageHeader[^>]*>[\s\S]*?<template #actions>([\s\S]*?)<\/template>/)?.[1]
  assert.ok(actions)
  const filters = actions.match(/<FilterSelect\b[\s\S]*?\/>/g) ?? []
  assert.deepEqual(filters.map((filter) => filter.match(/v-model="(\w+)"/)?.[1]), ['selectedGroup', 'selectedAccount'])
  assert.ok(actions.indexOf('selectedAccount') < actions.indexOf('SyncButton'))
  assert.match(actions, /:data-as-of="DATA_AS_OF"/)
  assert.match(actions, /:refresh-accounts="refreshAccounts"/)
})
