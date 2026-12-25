import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { currentPath, readCurrent, readVault, writeVault } from './cookie-vault.mjs'
import { egoProfileBinding, writeEgoProfileBinding } from './ego-profiles.mjs'
import {
  guardJar,
  openSpace,
  openAccountSpace,
  ensureAccountPage,
  openStagingSpace,
  cleanupStagingProfile,
  openAccountPublishPage,
} from './ego-space.mjs'


function egoStub({ spaces = [] } = {}) {
  const calls = { taskSpace: [], claim: [], takeOver: [] }
  const g = globalThis
  g.listTaskSpaces = async () => spaces
  g.taskSpace = async (name, options) => { calls.taskSpace.push({ name, options }); return { name, kind: 'new', finish: async () => 'finished', handOff: async () => 'handed-off' } }
  g.claimTaskSpace = async (id) => { calls.claim.push(id); return { id, kind: 'claim' } }
  g.takeOverTaskSpace = async (id) => { calls.takeOver.push(id); return { id, kind: 'takeOver' } }
  return calls
}


function jar(cookies = []) {
  const live = [...cookies]
  return {
    live,
    async cdp(method, params = {}) {
      if (method === 'Network.getAllCookies') return { cookies: live.map((x) => ({ ...x })) }
      if (method === 'Network.deleteCookies') {
        const at = live.findIndex((x) => x.domain === params.domain && x.name === params.name && (x.path || '/') === (params.path || '/'))
        if (at >= 0) live.splice(at, 1)
        return {}
      }
      if (method === 'Network.setCookie') {
        const at = live.findIndex((x) => x.domain === params.domain && x.name === params.name && (x.path || '/') === (params.path || '/'))
        const next = { path: '/', ...params }
        if (at >= 0) live[at] = next
        else live.push(next)
        return {}
      }
      throw new Error(`假浏览器不认 ${method}`)
    },
  }
}

const c = (domain, name, value = 'v') => ({ domain, name, value, path: '/' })


function machineRoot(accounts) {
  const r = join(tmpdir(), `ego-space-${Math.random().toString(36).slice(2)}`)
  mkdirSync(`${r}/config`, { recursive: true })
  mkdirSync(`${r}/metrics/account-cookies`, { recursive: true })
  writeFileSync(`${r}/config/accounts.json`, JSON.stringify(accounts))
  return r
}

test('同名空间先认领回来；认领不动就改用接管（上次 finish 交还的空间是这一种）', async () => {
  let calls = egoStub({ spaces: [{ id: 7, name: 'publish-check', ownership: 'user' }] })
  assert.deepEqual(await openSpace('publish-check'), { id: 7, kind: 'claim' })
  assert.equal(calls.taskSpace.length, 0)

  calls = egoStub({ spaces: [{ id: 7, name: 'xhs-publish' }] })
  globalThis.claimTaskSpace = async () => { throw new Error('EGO_TASK_SPACE_NAME_IN_USE') }
  assert.equal((await openSpace('xhs-publish')).kind, 'takeOver')

  egoStub()
  assert.equal((await openSpace('brand-new')).kind, 'new')
})

test('一个平台只有一个账号，会话里就是他本人：不切换会话，只把刷新后的会话落回库', async () => {
  const root = machineRoot([{ id: '抖音', platform: '抖音', key: 'douyin', nickname: '' }])
  writeVault('douyin', [c('douyin.com', 'n_mh', '主'), c('douyin.com', 'sid', '主')], root)
  writeFileSync(currentPath('抖音', root), JSON.stringify({ key: 'douyin' }))
  const page = jar([c('douyin.com', 'n_mh', '新'), c('douyin.com', 'sid', '新')])
  const hit = await guardJar({}, page, { accountKey: 'douyin', platform: '抖音', root })
  assert.equal(hit.applied, 'already')
  assert.deepEqual(page.live.map((x) => x.value).sort(), ['新', '新'], '本人登着时一条命令都不发')
})

test('一个平台只有一个账号，浏览器那一套会话却过期了：换上库里那份，收尾把新会话落回库', async () => {
  const root = machineRoot([{ id: '视频号', platform: '视频号', key: 'sph', nickname: '' }])
  writeVault('sph', [c('channels.weixin.qq.com', 'sessionid', '库')], root)
  const page = jar([c('channels.weixin.qq.com', '别的', '脏')])
  const task = { finish: async () => 'finished', handOff: async () => 'handed-off' }

  const hit = await guardJar(task, page, { accountKey: 'sph', platform: '视频号', root })
  assert.equal(hit.applied, 'swapped')
  assert.deepEqual(page.live.map((x) => x.value), ['库'], '浏览器里那套过期的要换成库里这份')
  assert.equal(readCurrent('视频号', root), 'sph')

  page.live.push(c('channels.weixin.qq.com', 'sessionid', '刷新'))
  assert.equal(await task.finish(), 'finished', '包一层不能改收尾的返回值')
  assert.equal(readVault('sph', root).some((x) => x.value === '刷新'), true, '收尾要把刷新后的会话落回库')
})

test('没传账号或平台（老参数文件）时一条命令都不发', async () => {
  const page = jar([c('douyin.com', 'n_mh', '主')])
  assert.equal((await guardJar({}, page, { root: machineRoot([]) })).applied, 'noop')
  assert.equal(page.live.length, 1)
})

test('替第二个账号干活：换进他的会话，收尾（finish）时自动换回主号', async () => {
  const root = machineRoot([
    { id: '抖音', platform: '抖音', key: 'douyin', nickname: '' },
    { id: '抖音-成长号', platform: '抖音', key: 'douyin-2', nickname: '成长号' },
  ])
  const 主号 = [c('douyin.com', 'n_mh', '主'), c('douyin.com', 'sid', '主')]
  writeVault('douyin', 主号, root)
  writeVault('douyin-2', [c('douyin.com', 'n_mh', '二'), c('douyin.com', 'sid', '二')], root)
  writeFileSync(currentPath('抖音', root), JSON.stringify({ key: 'douyin' }))
  const page = jar(主号)
  const task = { finish: async () => 'finished', handOff: async () => 'handed-off' }

  const hit = await guardJar(task, page, { accountKey: 'douyin-2', platform: '抖音', root })
  assert.equal(hit.applied, 'swapped')
  assert.deepEqual(page.live.map((x) => x.value).sort(), ['二', '二'])
  assert.equal(readCurrent('抖音', root), 'douyin-2')

  assert.equal(await task.finish(), 'finished', '包一层不能改收尾的返回值')
  assert.deepEqual(page.live.map((x) => x.value).sort(), ['主', '主'], '收尾必须把会话换回动手前那位')
  assert.equal(readCurrent('抖音', root), 'douyin')
})

test('交还（handOff）同样换回：验证码那条路也会走出脚本', async () => {
  const root = machineRoot([
    { id: '抖音', platform: '抖音', key: 'douyin', nickname: '' },
    { id: '抖音-成长号', platform: '抖音', key: 'douyin-2', nickname: '成长号' },
  ])
  writeVault('douyin', [c('douyin.com', 'n_mh', '主')], root)
  writeVault('douyin-2', [c('douyin.com', 'n_mh', '二')], root)
  const page = jar([c('douyin.com', 'n_mh', '主')])
  const task = { handOff: async () => 'handed-off' }

  await guardJar(task, page, { accountKey: 'douyin-2', platform: '抖音', root })
  assert.deepEqual(page.live.map((x) => x.value), ['二'])
  assert.equal(await task.handOff(), 'handed-off')
  assert.deepEqual(page.live.map((x) => x.value), ['主'])
})

test('平台第一次分号：库里一套都没有，先把会话里这位认作主号，才谈得上切换登录信息', async () => {
  const root = machineRoot([
    { id: '抖音', platform: '抖音', key: 'douyin', nickname: '' },
    { id: '抖音-成长号', platform: '抖音', key: 'douyin-2', nickname: '成长号' },
  ])
  const page = jar([c('douyin.com', 'n_mh', '主')])
  const hit = await guardJar({}, page, { accountKey: 'douyin', platform: '抖音', root })
  assert.equal(hit.applied, 'claimed')
  assert.deepEqual(readVault('douyin', root), [c('douyin.com', 'n_mh', '主')])
  assert.equal(readCurrent('抖音', root), 'douyin')
})

test('切换登录信息从没跑过、又要替非主号干活：宁可报错，不拿别人的会话冒充', async () => {
  const root = machineRoot([
    { id: '抖音', platform: '抖音', key: 'douyin', nickname: '' },
    { id: '抖音-成长号', platform: '抖音', key: 'douyin-2', nickname: '成长号' },
  ])
  writeVault('douyin', [c('douyin.com', 'n_mh', '主')], root)
  const page = jar([c('douyin.com', 'n_mh', '主')])
  await assert.rejects(
    () => guardJar({}, page, { accountKey: 'douyin-2', platform: '抖音', root }),
    /「抖音·成长号」还没扫过码：到「账号」页给它扫一次码/,
  )
  assert.deepEqual(page.live.map((x) => x.value), ['主'], '报错前也不许动会话')
})

test('账号表读不到时不切换会话子：宁可什么都不做，别清错别人的登录信息', async () => {
  const page = jar([c('douyin.com', 'n_mh', '主')])
  assert.equal((await guardJar({}, page, { accountKey: 'douyin', platform: '抖音', root: '/不存在的那台机器' })).applied, 'unstored')
  assert.equal(page.live.length, 1)
})

test('openAccountSpace：复用同名已有 ego Profile 避免重复建档，并写入 metrics/ego-profiles.json', async () => {
  const root = machineRoot([{ id: '公众号', platform: '公众号', key: 'mp', nickname: '醒醒老己' }])
  const calls = egoStub({ spaces: [] })
  let created = 0
  globalThis.profiles = async () => [{ id: 'Profile 14', name: '公众号·醒醒老己' }]
  globalThis.ego = {
    createProfile: async (name) => { created += 1; return { id: `Profile ${90 + created}`, name } },
  }
  await openAccountSpace('account', 'mp', { root, profileName: '公众号·醒醒老己' })
  assert.equal(created, 0, '已有同名 Profile 时应直接复用')
  assert.deepEqual(calls.taskSpace[0], { name: 'loop-account-mp', options: { profileId: 'Profile 14' } })
  assert.equal(egoProfileBinding('mp', root)?.profileId, 'Profile 14')
})

test('openAccountSpace：无同名 Profile 时新建并绑定，换机后旧 profileId 失效自动重建', async () => {
  const root = machineRoot([{ id: '公众号-今晚整花活', platform: '公众号', key: 'mp-2', nickname: '今晚整花活' }])
  writeEgoProfileBinding('mp-2', { profileId: 'Profile 999', profileName: '公众号·今晚整花活', spaceName: 'loop-account-mp-2' }, root)
  const calls = egoStub({ spaces: [] })
  const created = []
  globalThis.profiles = async () => [{ id: 'Profile 6', name: 'Default' }]
  globalThis.ego = {
    createProfile: async (name) => { created.push(name); return { id: 'Profile 21', name } },
  }
  await openAccountSpace('account', 'mp-2', { root, profileName: '公众号·今晚整花活' })
  assert.deepEqual(created, ['公众号·今晚整花活'])
  assert.deepEqual(calls.taskSpace[0], { name: 'loop-account-mp-2', options: { profileId: 'Profile 21' } })
  assert.equal(egoProfileBinding('mp-2', root)?.profileId, 'Profile 21')
})

test('ensureAccountPage：claim 后 pages() 为空时自动 adopt 保留标签页，不重复开新标签', async () => {
  const adopted = []
  const rawTab = { id: 'tab-1' }
  const fakeTask = {
    pages: async () => [],
    tabs: async () => [{ active: true, page: rawTab }],
    adopt: async (p) => { adopted.push(p); return { label: 'p1', adopted: true } },
    newPage: async () => assert.fail('不应重复新开标签页'),
  }
  const page = await ensureAccountPage(fakeTask)
  assert.equal(page.label, 'p1')
  assert.equal(adopted.length, 1)
})

test('openStagingSpace 与 cleanupStagingProfile：新建干净临时 Profile，取消时可清理', async () => {
  const root = machineRoot([])
  const calls = egoStub({ spaces: [] })
  const deleted = []
  globalThis.ego = {
    createProfile: async (name) => ({ id: 'Profile 88', name }),
    deleteProfile: async (id) => { deleted.push(id) },
  }
  const st = await openStagingSpace('公众号', { root })
  assert.equal(st.profileId, 'Profile 88')
  assert.equal(calls.taskSpace[0].options.profileId, 'Profile 88')
  assert.equal(await cleanupStagingProfile(st.profileId), true)
  assert.deepEqual(deleted, ['Profile 88'])
})

test('openAccountPublishPage：有 accountKey 时进账号专属 ego Profile，与授权/采集同源', async () => {
  const root = machineRoot([{ id: '公众号-今晚整花活', platform: '公众号', key: 'mp-2', nickname: '今晚整花活' }])
  writeEgoProfileBinding('mp-2', { profileId: 'Profile 15', profileName: '公众号·今晚整花活', spaceName: 'loop-account-mp-2' }, root)
  const calls = egoStub({ spaces: [] })
  globalThis.profiles = async () => [{ id: 'Profile 15', name: '公众号·今晚整花活' }]
  const fakePage = jar([c('mp.weixin.qq.com', 'slave_sid', 'live')])
  globalThis.taskSpace = async (name, options) => {
    calls.taskSpace.push({ name, options })
    return {
      name,
      pages: async () => [{ ...fakePage, label: 'p1' }],
      finish: async () => {},
    }
  }
  const { isolated, seed } = await openAccountPublishPage('publish', {
    accountKey: 'mp-2',
    platform: '公众号',
    backend: 'https://mp.weixin.qq.com/',
    profileName: '公众号·今晚整花活',
  }, { root })
  assert.equal(isolated, true)
  assert.equal(seed.reason, 'profile-session')
  assert.deepEqual(calls.taskSpace[0], { name: 'loop-publish-mp-2', options: { profileId: 'Profile 15' } })
})
