import test from 'node:test'
import assert from 'node:assert/strict'
import { loginSignalFile } from './server-core.mjs'

/** 授权弹层 → 脚本的信号文件内容：四个动作原样透传，nickname 先过添加同一套校验再拼成 nickname:<名字>。
 *  服务端在写文件前调它，半截名字与非法动作都挡在 400，不进信号文件。 */
test('四个老动作原样写进信号文件', () => {
  assert.equal(loginSignalFile({ action: 'raise' }), 'raise')
  assert.equal(loginSignalFile({ action: 'cancel' }), 'cancel')
  assert.equal(loginSignalFile({ action: 'quick' }), 'quick')
  assert.equal(loginSignalFile({ action: 'swap' }), 'swap')
})

test('nickname 动作带上名字：校验后编码成 nickname:<名字>', () => {
  assert.equal(loginSignalFile({ action: 'nickname', value: '成长号' }), 'nickname:成长号')
  assert.equal(loginSignalFile({ action: 'nickname', value: '  成长 号 ' }), 'nickname:成长 号')
})

test('nickname 没带名字或名字不合法：抛错，不许写文件', () => {
  assert.throws(() => loginSignalFile({ action: 'nickname' }), /昵称要填/)
  assert.throws(() => loginSignalFile({ action: 'nickname', value: '   ' }), /昵称要填/)
  assert.throws(() => loginSignalFile({ action: 'nickname', value: 'x'.repeat(25) }), /昵称最长 24 字/)
})

test('没添加的动作一律拒', () => {
  assert.throws(() => loginSignalFile({ action: 'drop' }), /action/)
  assert.throws(() => loginSignalFile({}), /action/)
  assert.throws(() => loginSignalFile({ action: '' }), /action/)
})