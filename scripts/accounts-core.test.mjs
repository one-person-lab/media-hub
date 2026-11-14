import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { planAccount, addAccount, renameAccount, readAccounts, platformTemplates, encodeNicknameSignal, decodeNicknameSignal, setAccountPublishMode, publishModesOf, accountCatalog, PUBLISH_MODES, DEFAULT_PUBLISH_MODE } from './accounts-core.mjs'

const TEMPLATES = [
  { platform: '抖音', key: 'douyin', script: './scripts/publish-douyin.mjs', backend: 'https://creator.douyin.com/x', note: '图文单槽覆盖' },
  { platform: '视频号', key: 'sph', script: './scripts/publish-sph.mjs', backend: 'https://channels.weixin.qq.com/x', quickLogin: '微信快捷登录', note: '只存草稿箱' },
]

function fixture(accounts = []) {
  const root = join(tmpdir(), `accounts-${Math.random().toString(36).slice(2)}`)
  const w = (rel, text) => {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  w('config/platforms.json', JSON.stringify({ platforms: TEMPLATES }))
  w('config/accounts.json', JSON.stringify(accounts))
  w('scripts/publish-douyin.mjs', '')
  w('scripts/publish-sph.mjs', '')
  return root
}
const plan = (root, platform, nickname) =>
  planAccount({ templates: platformTemplates(root), list: readAccounts(root), platform, nickname })

test('一个平台的第一个账号沿用旧规则：id 就是平台名，key 就是模板键，没选组就落默认分组', () => {
  const e = plan(fixture(), '抖音', '醒醒老己')
  assert.deepEqual(
    e,
    { id: '抖音', platform: '抖音', key: 'douyin', group: 'default', script: './scripts/publish-douyin.mjs', backend: 'https://creator.douyin.com/x', nickname: '醒醒老己', note: '图文单槽覆盖' },
  )
})

test('同平台第二个账号：id 带昵称、key 往后排，形态说明照抄模板', () => {
  const root = fixture([{ id: '抖音', platform: '抖音', key: 'douyin', nickname: '醒醒老己' }])
  const e = plan(root, '抖音', '成长号')
  assert.equal(e.id, '抖音-成长号')
  assert.equal(e.key, 'douyin-2')
  assert.equal(e.note, '图文单槽覆盖')
})

test('昵称撞了已有账号就往后排，不许写出两条同 id 的添加', () => {
  const root = fixture([
    { id: '抖音', platform: '抖音', key: 'douyin', nickname: '醒醒老己' },
    { id: '抖音-成长号', platform: '抖音', key: 'douyin-2', nickname: '成长号' },
  ])
  const e = plan(root, '抖音', '成长号')
  assert.equal(e.id, '抖音-成长号-2')
  assert.equal(e.key, 'douyin-3')
})

test('带斜杠的昵称不会写出一个目录名外的账号 id', () => {
  const root = fixture([{ id: '抖音', platform: '抖音', key: 'douyin', nickname: '醒醒老己' }])
  const e = plan(root, '抖音', 'A/B 号')
  assert.equal(e.id, '抖音-AB号')
  assert.equal(e.nickname, 'A/B 号')
})

test('有快捷登录按钮的平台照模板带上，界面据此多给一个按钮', () => {
  const e = plan(fixture(), '视频号', '醒醒老己')
  assert.equal(e.quickLogin, '微信快捷登录')
})

test('昵称留空直接拒：宁可报错，不许落一条「未添加昵称」的空位', () => {
  assert.throws(() => plan(fixture(), '抖音', '   '), /昵称要填/)
  assert.throws(() => plan(fixture(), '快手', '醒醒老己'), /还没有平台模板/)
})

test('改名只动昵称：id/key 是目录名、数据桶与登录态库文件名，动了就断链', () => {
  const root = fixture([{ id: '抖音', platform: '抖音', key: 'douyin', nickname: '旧名' }])
  addAccount({ platform: '抖音', nickname: '第二个账号' }, root)
  const r = renameAccount({ id: '抖音-第二个账号', nickname: '真正的昵称' }, root)
  assert.equal(r.nickname, '真正的昵称')
  assert.equal(r.id, '抖音-第二个账号')
  assert.equal(r.key, 'douyin-2')
  const onDisk = JSON.parse(readFileSync(join(root, 'config/accounts.json'), 'utf8'))
  assert.deepEqual(onDisk.map((a) => a.nickname), ['旧名', '真正的昵称'])
})

test('写进文件是整表重写：老条目一个字段都不掉', () => {
  const root = fixture([{ id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '醒醒老己', note: '号 510414382' }])
  writeFileSync(join(root, 'config/platforms.json'), JSON.stringify({ platforms: [...TEMPLATES, { platform: '小红书', key: 'xiaohongshu', script: './scripts/publish-xhs.mjs', backend: 'b' }] }))
  addAccount({ platform: '抖音', nickname: '醒醒老己' }, root)
  const list = readAccounts(root)
  assert.equal(list.length, 2)
  assert.equal(list[0].note, '号 510414382')
  assert.equal(list[1].id, '抖音')
})

/** profile 概念已退役（2026-10-23）：同平台多号靠本机按号存 cookie 隔离，
 *  不再要人在 Ego Lite 界面里建一只浏览器。这里钉住「新添加里不许再长出 profile 字段」。
 *  group 是 2026-11-05 加的：推送与发布以分组为单位，号上只存组 id，组名住在 config/account-groups.json。 */
test('新添加的号不带 profile / profileId：多号不靠浏览器 profile 隔离', () => {
  const root = fixture([{ id: '抖音', platform: '抖音', key: 'douyin', nickname: '醒醒老己' }])
  const second = addAccount({ platform: '抖音', nickname: '成长号' }, root)
  assert.equal(second.profileId, undefined)
  assert.equal(second.profile, undefined)
  assert.deepEqual(Object.keys(second).sort(), ['backend', 'group', 'id', 'key', 'nickname', 'note', 'platform', 'script'])
})

/** 扫完码后台读不出名字时，界面填的那个名字走信号文件递给脚本（nickname:<名字>）。
 *  服务端写文件前与脚本读文件后共用这一套编解码，校验规则与添加昵称同一份（cleanNickname）。 */
test('名字信号：服务端按添加规则校验后编码，脚本解码取回名字', () => {
  assert.equal(encodeNicknameSignal('成长号'), 'nickname:成长号')
  assert.equal(encodeNicknameSignal('  成长 号  '), 'nickname:成长 号')
  assert.equal(encodeNicknameSignal('a\nb'), 'nickname:a b')
  assert.equal(decodeNicknameSignal('nickname:成长号'), '成长号')
  assert.equal(decodeNicknameSignal('nickname: 成长号 '), '成长号')
})

test('名字信号：空名与超长名在编码这一步就拒，不许写进信号文件', () => {
  assert.throws(() => encodeNicknameSignal(''), /昵称要填/)
  assert.throws(() => encodeNicknameSignal('   '), /昵称要填/)
  assert.throws(() => encodeNicknameSignal(undefined), /昵称要填/)
  assert.throws(() => encodeNicknameSignal('x'.repeat(25)), /昵称最长 24 字/)
})

test('名字信号：别的动作与半截信号都解不出名字', () => {
  assert.equal(decodeNicknameSignal('cancel'), null)
  assert.equal(decodeNicknameSignal('raise'), null)
  assert.equal(decodeNicknameSignal(''), null)
  assert.equal(decodeNicknameSignal(null), null)
  assert.equal(decodeNicknameSignal('nickname:'), null)
  assert.equal(decodeNicknameSignal('nickname:   '), null)
})

/* ==================== 默认发布方式（2026-11-12 加） ====================
 * 账号层一个默认值，选项受平台能力约束（config/platforms.json 的 publishModes），默认存草稿。
 * 这里钉住三件事：能力表怎么读、设值只认平台支持的那几档、新添加不带这个字段（默认即存草稿）。 */

const XHS_TPL = { platform: '小红书', key: 'xiaohongshu', script: './scripts/publish-xhs.mjs', backend: 'https://creator.xiaohongshu.com/x', publishModes: ['draft', 'publish', 'schedule'], note: '单槽覆盖' }

/** 在基础夹具上补一个支持三档的小红书模板（抖音/视频号仍只支持存草稿） */
function modesFixture(accounts = []) {
  const root = fixture(accounts)
  writeFileSync(join(root, 'config/platforms.json'), JSON.stringify({ platforms: [...TEMPLATES, XHS_TPL] }))
  writeFileSync(join(root, 'scripts/publish-xhs.mjs'), '')
  return root
}

test('平台能力表：没写 publishModes 的平台只支持存草稿，写了的照挑，未知平台回落存草稿', () => {
  const root = modesFixture()
  assert.deepEqual(publishModesOf('抖音', root), ['draft'])
  assert.deepEqual(publishModesOf('小红书', root), ['draft', 'publish', 'schedule'])
  assert.deepEqual(publishModesOf('不存在的平台', root), ['draft'])
})

test('能力表只认三档、按固定顺序：配置写乱了、写了别的键，也不丢掉存草稿这条底线', () => {
  const root = fixture()
  writeFileSync(join(root, 'config/platforms.json'), JSON.stringify({ platforms: [{ platform: '小红书', key: 'x', script: './s.mjs', backend: 'b', publishModes: ['schedule', 'bogus', 'publish'] }] }))
  assert.deepEqual(publishModesOf('小红书', root), ['draft', 'publish', 'schedule'])
  assert.deepEqual(PUBLISH_MODES, ['draft', 'publish', 'schedule'])
  assert.equal(DEFAULT_PUBLISH_MODE, 'draft')
})

test('没写默认发布方式的号读出来就是存草稿：别让界面去猜 undefined', () => {
  const root = modesFixture([{ id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '醒醒老己' }])
  assert.equal(readAccounts(root)[0].publishMode, 'draft')
})

test('设默认发布方式：支持的写进去，只动 publishMode，id/key/备注一个不掉', () => {
  const root = modesFixture([{ id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '醒醒老己', note: '号 510414382' }])
  const r = setAccountPublishMode({ id: '小红书', mode: 'publish' }, root)
  assert.equal(r.publishMode, 'publish')
  assert.equal(r.id, '小红书')
  assert.equal(r.key, 'xiaohongshu')
  assert.equal(r.note, '号 510414382')
  const onDisk = JSON.parse(readFileSync(join(root, 'config/accounts.json'), 'utf8'))
  assert.equal(onDisk[0].publishMode, 'publish')
})

test('设回存草稿也行：从直接发布改回来，落的是 draft', () => {
  const root = modesFixture([{ id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '醒醒老己', publishMode: 'publish' }])
  assert.equal(setAccountPublishMode({ id: '小红书', mode: 'draft' }, root).publishMode, 'draft')
})

test('平台不支持那一档：当场报错，不悄悄退回存草稿，盘上也不许动', () => {
  const root = modesFixture([{ id: '抖音', platform: '抖音', key: 'douyin', nickname: '醒醒老己' }])
  assert.throws(() => setAccountPublishMode({ id: '抖音', mode: 'publish' }, root), /暂不支持/)
  assert.throws(() => setAccountPublishMode({ id: '抖音', mode: 'schedule' }, root), /暂不支持/)
  const onDisk = JSON.parse(readFileSync(join(root, 'config/accounts.json'), 'utf8'))
  assert.equal(onDisk[0].publishMode, undefined)
})

test('乱填的方式与查无此号都拒', () => {
  const root = modesFixture([{ id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '醒醒老己' }])
  assert.throws(() => setAccountPublishMode({ id: '小红书', mode: 'bogus' }, root), /发布方式不对/)
  assert.throws(() => setAccountPublishMode({ id: '查无此号', mode: 'draft' }, root), /未知账号/)
})

test('方式留空回落存草稿：和添加昵称同一套，不留空位', () => {
  const root = modesFixture([{ id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '醒醒老己', publishMode: 'schedule' }])
  assert.equal(setAccountPublishMode({ id: '小红书', mode: '' }, root).publishMode, 'draft')
  assert.equal(setAccountPublishMode({ id: '小红书', mode: '   ' }, root).publishMode, 'draft')
})

test('平台选择器带上各平台的发布方式：界面据此把不支持的那几档置灰', () => {
  const root = modesFixture([{ id: '小红书', platform: '小红书', key: 'xiaohongshu', nickname: '醒醒老己' }])
  const cat = accountCatalog(root)
  assert.deepEqual(cat.find((c) => c.platform === '小红书').publishModes, ['draft', 'publish', 'schedule'])
  assert.deepEqual(cat.find((c) => c.platform === '抖音').publishModes, ['draft'])
})

test('新添加的号不带 publishMode：默认就是存草稿，等人设了才长这个字段', () => {
  const root = modesFixture()
  const e = addAccount({ platform: '小红书', nickname: '醒醒老己' }, root)
  assert.equal(e.publishMode, undefined)
  assert.equal(readAccounts(root).find((a) => a.id === '小红书').publishMode, 'draft')
})
