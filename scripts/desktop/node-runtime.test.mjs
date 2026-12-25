import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { nodeEnv, nodeExecutable } from './node-runtime.mjs'

test('任务使用客户端当前运行时，无需在系统中查找 Node.js', () => {
  const env = { PATH: '', MEDIA_HUB_TASK: 'collect' }
  const child = nodeEnv(env)
  assert.notEqual(child, env)
  assert.equal(child.MEDIA_HUB_TASK, 'collect')
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined)
  if (process.versions.electron) assert.equal(child.ELECTRON_RUN_AS_NODE, '1')
  const result = spawnSync(nodeExecutable, ['-e', 'console.log(process.versions.node)'], {
    encoding: 'utf8', env: child, timeout: 10_000, windowsHide: true,
  })
  assert.equal(result.status, 0, result.error?.message || result.stderr)
  assert.equal(result.stdout.trim(), process.versions.node)
})
