import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatTurnPrompt } from './chat-history.mjs'

test('第一轮没有历史：只有这一次的要求', () => {
  assert.equal(chatTurnPrompt([], '把最新那篇渲成配图'), '把最新那篇渲成配图')
})

test('多轮对话把之前的问答带上，并标明以这一次为准', () => {
  const p = chatTurnPrompt([
    { role: 'user', text: '拆最新那条爆款' },
    { role: 'assistant', text: '拆完了，钩子是第一句', ok: true },
  ], '那就照这个结构写一篇')
  assert.match(p, /之前的对话[\s\S]*用户：拆最新那条爆款[\s\S]*助手：拆完了，钩子是第一句/)
  assert.match(p, /这一次的要求[\s\S]*那就照这个结构写一篇$/)
  assert.ok(p.indexOf('拆最新那条爆款') < p.indexOf('那就照这个结构写一篇'))
})

test('没跑完的那一轮如实标出来，不当成已完成的结论', () => {
  const p = chatTurnPrompt([
    { role: 'user', text: '推草稿' },
    { role: 'assistant', text: '超时', ok: false },
  ], '再试一次')
  assert.match(p, /助手（未运行完）：超时/)
})

test('历史太长时留最近的几轮，单条过长截掉中段', () => {
  const old = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `第${i}轮 ${'字'.repeat(900)}`, ok: true }))
  const p = chatTurnPrompt([...old, { role: 'assistant', text: `开头${'长'.repeat(20000)}结尾`, ok: true }], '继续')
  assert.ok(p.length < 16000, `提示词 ${p.length} 字`)
  assert.doesNotMatch(p, /第0轮/)
  assert.match(p, /开头[\s\S]*结尾/)
  assert.match(p, /继续$/)
})
