import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getAgentAdapter, isNativeAgent, parseAgyModelsOutput } from './registry.mjs'

test('registry exposes antigravity as native agent with proper CLI invocation', () => {
  assert.equal(isNativeAgent('antigravity'), true)
  const adapter = getAgentAdapter('antigravity')
  assert.ok(adapter)
  const inv = adapter.buildInvocation({
    command: '/usr/local/bin/agy',
    prompt: '写一段开场白',
    model: 'gemini-4-neon-medium',
    effort: 'medium',
    skipPermissions: true,
    extraArgs: [],
  })
  assert.equal(inv.stdinPrompt, false)
  assert.equal(inv.partialStreaming, false)
  assert.deepEqual(inv.args, [
    '--output-format', 'stream-json',
    '--dangerously-skip-permissions',
    '--model', 'gemini-4-neon-medium',
    '--effort', 'medium',
    '-p', '写一段开场白',
  ])
})

test('parseAgyModelsOutput strips spinner frames and parses id/label pairs', () => {
  const raw = '\r⠋ Fetching available models...\r\n\rgemini-4-neon-medium          Gemini Neon (Medium)\nclaude-sonnet-5-5-high        Claude Sonnet 5.5 (High)\n'
  assert.deepEqual(parseAgyModelsOutput(raw), [
    { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
    { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
  ])
})

test('antigravity adapter parses stream-json init, delta and result events', () => {
  const adapter = getAgentAdapter('antigravity')
  assert.deepEqual(
    adapter.parseEvent({ event: 'init', conversation_id: 'conv-1' }),
    { sessionId: 'conv-1' },
  )
  assert.deepEqual(
    adapter.parseEvent({ event: 'step_update', step_update: { conversation_id: 'conv-1', step_type: 'agent_response', text_delta: '你好' } }),
    { sessionId: 'conv-1', delta: '你好' },
  )
  assert.deepEqual(
    adapter.parseEvent({ event: 'result', result: { conversation_id: 'conv-1', status: 'SUCCESS', response: '你好\n' } }),
    { sessionId: 'conv-1', answer: '你好' },
  )
})
