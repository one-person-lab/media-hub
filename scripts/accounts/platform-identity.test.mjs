import test from 'node:test'
import assert from 'node:assert/strict'
import { alreadyAuthorized, identityVerdict } from '../account-identity-core.mjs'
import { creators, normalizeIdentity, readPlatformIdentity } from './platform-identity.mjs'
import { runInNewContext } from 'node:vm'

const who = { nickname: '同名', id: 'auth_65' }
for (const [platform, address] of Object.entries(creators)) {
  test(platform + ' 按平台身份区分同名账号，拒绝未知身份或其他来源', async () => {
    const account = { platform, platformUid: who.id, nickname: '旧名' }
    assert.equal(identityVerdict(account, who), 'match')
    assert.equal(identityVerdict(account, { ...who, id: 'other' }), 'mismatch')
    assert.equal(identityVerdict(account, { nickname: '旧名' }), 'unknown')
    assert.equal(alreadyAuthorized([account], who, platform), account)
    assert.equal(alreadyAuthorized([account], { nickname: '旧名', id: 'other' }, platform), null)
    const json = {
      data: { userName: who.nickname, userId: who.id, coreUserInfo: { userName: who.nickname, userId: who.id } },
      user: { nickname: who.nickname, uid: who.id, short_id: 'not-stable' },
    }
    const context = {
      location: new URL(address), AbortSignal,
      fetch: async () => ({ ok: true, json: () => json }),
      window: { wx: { cgiData: { user_name: who.id, nick_name: who.nickname } } },
      document: { querySelector: () => ({ dataset: { finderUsername: who.id }, querySelector: () => ({ textContent: who.nickname }) }) },
    }
    const page = { evaluate: (fn, arg) => runInNewContext('(' + fn + ')(arg)', { ...context, arg }) }
    assert.deepEqual(await readPlatformIdentity(page, platform), who)
    context.location = new URL('https://example.org/')
    assert.equal(await readPlatformIdentity(page, platform), null)
  })
}
test('不保存未经核实的头像、签名参数、手机号或不精确的数字标识', () => {
  assert.equal(normalizeIdentity({ ...who, id: 2 ** 57 }), null)
  assert.deepEqual(normalizeIdentity({ ...who, phone: 'private', avatar: 'https://invalid.example/1' }), who)
  assert.equal(normalizeIdentity({ ...who, avatar: 'https://a.qpic.cn/avatar?secret=1' }).avatar, 'https://a.qpic.cn/avatar')
})
