import test from 'node:test'
import assert from 'node:assert/strict'
import { isHandTask, slotDecision } from './sync-slot.mjs'

const RUNNING = (task) => ({ task, startedAt: 1, finishedAt: null })

test('人在场的任务认得出：授权、打开后台、就地发布', () => {
  for (const t of ['login', 'login-new', 'open-backend', 'press-publish']) {
    assert.equal(isHandTask(t), true, `${t} 是人在等的动作`)
  }
  for (const t of ['collect', 'viral', 'favorites', 'publish-check', 'benchmark', 'backup']) {
    assert.equal(isHandTask(t), false, `${t} 是机器自己排的任务`)
  }
})

test('浏览器空着：人在场的任务立刻起', () => {
  assert.deepEqual(slotDecision({ task: 'login', running: null, queued: null }), { action: 'start' })
  assert.deepEqual(slotDecision({ task: 'collect', running: null, queued: null }), { action: 'start' })
})

test('机器任务占着浏览器：授权不等它，叫它收尾后自己排队', () => {
  assert.deepEqual(slotDecision({ task: 'login', running: RUNNING('publish-check'), queued: null }), { action: 'yield' })
  assert.deepEqual(slotDecision({ task: 'open-backend', running: RUNNING('collect'), queued: null }), { action: 'yield' })
})

test('已经有一笔在排队：不再排第二笔，前一笔还没让完路', () => {
  assert.deepEqual(slotDecision({ task: 'login', running: RUNNING('collect'), queued: RUNNING('login-new') }), { action: 'busy' })
  assert.deepEqual(slotDecision({ task: 'login', running: null, queued: RUNNING('open-backend') }), { action: 'busy' })
})

test('人在场的任务在跑（等扫码）：第二笔授权不抢，抢了会把人手里那张码换掉', () => {
  assert.deepEqual(slotDecision({ task: 'login', running: RUNNING('open-backend'), queued: null }), { action: 'busy' })
  assert.deepEqual(slotDecision({ task: 'press-publish', running: RUNNING('login'), queued: null }), { action: 'busy' })
})

test('机器任务撞车照旧拒：它自己会等下一班，不该把人在等的活儿掐掉', () => {
  assert.deepEqual(slotDecision({ task: 'viral', running: RUNNING('login'), queued: null }), { action: 'busy' })
  assert.deepEqual(slotDecision({ task: 'collect', running: RUNNING('publish-check'), queued: null }), { action: 'busy' })
  assert.deepEqual(slotDecision({ task: 'collect', running: RUNNING('publish-check'), queued: RUNNING('login') }), { action: 'busy' })
})
