#!/usr/bin/env node
/**
 * 账号添加的读写：config/accounts.json 是本机账号的唯一事实源，
 * 授权页「新增账号」与「改昵称」都从这里写进文件，界面不碰 JSON 也不碰路径。
 *
 * 为什么要有 config/platforms.json 这张模板表：
 *   一个账号的后台地址、存草稿脚本、形态说明都是**平台级**的固定信息，
 *   只有 id / key / 昵称是账号级的。新增时照模板抄前者、现推后者，
 *   人才不必去手工编辑 JSON——上一轮手工加的那个账号，昵称至今写着「待改成真实昵称」。
 *
 * 账号级三件套的规则（scripts/collect-note-core.mjs 的 listAccounts 逐条校验）：
 *   id    号在本仓的身份：发布排期目录名、md 里「草稿已推-x」后缀、登录态键
 *   key   metrics 数据桶名，同平台两个账号必须各有各的，否则读数叠在一起
 *         它同时是本机登录态库的文件名（metrics/account-cookies/<key>.json）：
 *         同平台的第二个账号靠换 cookie 隔离，不再要人在 Ego Lite 里多建一只 profile
 *   group 这个账号属于哪个分组（config/account-groups.json 的 id，见 account-groups-core.mjs）。
 *         推送与发布以分组为单位，所以分组是账号的属性，不是稿子或平台的属性。
 * 一平台第一个账号沿用旧规则：id = 平台名、key = 平台模板键。
 * id 是身份不是标签，改名只动 nickname——动了 id，发布排期目录和登录态读数会当场断链。
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/** 目录名安全：账号 id 直接当发布排期的目录名，分隔符和 Windows 保留字符得挡掉 */
const UNSAFE_IN_ID = /[/\\:*?"<>|.\s]+/g

/** 默认分组的 id：老添加没写 group 就归它，删不掉（见 account-groups-core） */
export const DEFAULT_GROUP_ID = 'default'

/** 发布方式三档：存草稿 / 直接发布 / 定时发布。顺序就是界面上从左到右的顺序。
 *  存草稿是底线（铁律：发布那一下由人点），所以任何平台都至少支持它。
 *  一个平台具体能选哪几档，写在 config/platforms.json 的 publishModes 里（唯一事实源），
 *  账号的默认发布方式只能从平台支持的那几档里挑。 */
export const PUBLISH_MODES = ['draft', 'publish', 'schedule']
export const DEFAULT_PUBLISH_MODE = 'draft'

/** 发布方式的人话名字：界面、报错都用它，别把 draft/publish 这种内部键摆给人看 */
export const PUBLISH_MODE_LABEL = { draft: '存草稿', publish: '直接发布', schedule: '定时发布' }

export function readAccounts(root = ROOT) {
  const list = readJson(join(root, 'config/accounts.json'))
  if (!Array.isArray(list)) throw new Error('config/accounts.json 读不到或不是数组，先从 config/accounts.example.json 复制一份')
  return list.map((a) => ({ ...a, id: a.id || a.platform, group: a.group || DEFAULT_GROUP_ID, publishMode: a.publishMode || DEFAULT_PUBLISH_MODE }))
}

/** 这个平台能选哪几档发布方式：照 config/platforms.json 的 publishModes，没写就只支持存草稿。
 *  只认 PUBLISH_MODES 里的键、按固定顺序排，存草稿永远在——别的档配错了也不至于把底线弄丢。 */
export function publishModesOf(platform, root = ROOT) {
  const tpl = platformTemplates(root).find((t) => t.platform === platform)
  const raw = Array.isArray(tpl?.publishModes) ? tpl.publishModes : []
  const modes = PUBLISH_MODES.filter((m) => m === DEFAULT_PUBLISH_MODE || raw.includes(m))
  return modes.length ? modes : [DEFAULT_PUBLISH_MODE]
}

export function platformTemplates(root = ROOT) {
  const j = readJson(join(root, 'config/platforms.json'))
  const list = Array.isArray(j?.platforms) ? j.platforms : []
  if (!list.length) throw new Error('config/platforms.json 里没有平台模板')
  return list
}

export function writeAccounts(root, list) {
  const abs = join(root, 'config/accounts.json')
  // tmp + rename：半截 JSON 会被 gen:data 读成「账号表缺失」，整站账号当场消失
  writeFileSync(`${abs}.tmp`, `${JSON.stringify(list, null, 2)}\n`)
  renameSync(`${abs}.tmp`, abs)
}

/** 昵称：必填、不许带换行。留空就会长出「未添加昵称」这种空位，正是要治的病 */
function cleanNickname(raw) {
  const n = String(raw ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!n) throw new Error('昵称要填：这是这一行显示的名字，也是账号 id 的一部分')
  if (n.length > 24) throw new Error('昵称最长 24 字')
  return n
}

/** 界面 → 脚本的「名字」信号：扫完码后台读不出名字时，人在弹层里填的那个显示名。
 *  服务端写信号文件前用 encode 校验（与添加昵称同一套规则），脚本用 decode 取回。
 *  信号文件里只有这一种带值的信号，其余（raise/cancel/quick/swap）都是裸动作词。 */
export function encodeNicknameSignal(value) {
  return `nickname:${cleanNickname(value)}`
}
export function decodeNicknameSignal(signal) {
  const s = String(signal || '')
  if (!s.startsWith('nickname:')) return null
  return s.slice('nickname:'.length).trim() || null
}

function uniqueId(want, list) {
  const taken = new Set(list.map((a) => a.id))
  if (!taken.has(want)) return want
  const base = want.replace(/-\d+$/, '')
  for (let i = 2; ; i += 1) {
    const next = `${base}-${i}`
    if (!taken.has(next)) return next
  }
}

function uniqueKey(want, list) {
  const taken = new Set(list.map((a) => a.key))
  if (!taken.has(want)) return want
  const base = want.replace(/-\d+$/, '')
  for (let i = 2; ; i += 1) {
    const next = `${base}-${i}`
    if (!taken.has(next)) return next
  }
}

/** 照模板算出这条添加该长什么样（不写进文件，测试与预览都用它） */
export function planAccount({ templates, list, platform, nickname: raw, group = DEFAULT_GROUP_ID }) {
  const tpl = templates.find((t) => t.platform === platform)
  if (!tpl) throw new Error(`「${platform}」还没有平台模板（config/platforms.json）与登录态采集器，加不了`)
  const nickname = cleanNickname(raw)
  const rivals = list.filter((a) => a.platform === platform)
  const first = rivals.length === 0

  const entry = {
    id: uniqueId(first ? platform : `${platform}-${nickname.replace(UNSAFE_IN_ID, '')}`, list),
    platform,
    key: uniqueKey(first ? tpl.key : `${tpl.key}-${rivals.length + 1}`, list),
    group: group || DEFAULT_GROUP_ID,
    script: tpl.script,
    backend: tpl.backend,
  }
  if (tpl.quickLogin) entry.quickLogin = tpl.quickLogin
  entry.nickname = nickname
  if (tpl.note) entry.note = tpl.note
  return entry
}

export function addAccount({ platform, nickname, group = DEFAULT_GROUP_ID }, root = ROOT) {
  const list = readAccounts(root)
  const entry = planAccount({ templates: platformTemplates(root), list, platform, nickname, group })
  writeAccounts(root, [...list, entry])
  return entry
}

/** 只改昵称：id / key 是发布排期目录名与登录态桶名，动了会断链 */
export function renameAccount({ id, nickname: raw }, root = ROOT) {
  const list = readAccounts(root)
  const at = list.findIndex((a) => a.id === id)
  if (at < 0) throw new Error(`未知账号「${id}」`)
  const nickname = cleanNickname(raw)
  list[at] = { ...list[at], nickname }
  writeAccounts(root, list)
  return list[at]
}

/** 把号移进某个分组：只动 group，id/key 照旧不碰。
 *  分组表在 account-groups-core 里校验，调用方得先确认目标组存在——移进一个不存在的组，
 *  授权页左栏就长出一个没有名字的空位。 */
export function setAccountGroup({ id, group }, root = ROOT) {
  const list = readAccounts(root)
  const at = list.findIndex((a) => a.id === id)
  if (at < 0) throw new Error(`未知账号「${id}」`)
  const to = String(group || '').trim() || DEFAULT_GROUP_ID
  list[at] = { ...list[at], group: to }
  writeAccounts(root, list)
  return list[at]
}

/** 设账号的默认发布方式：只动 publishMode，id/key 照旧不碰。
 *  只能挑这个平台支持的那几档（publishModesOf）；挑了不支持的当场报错，不悄悄退回存草稿——
 *  不然人以为设成了直接发布，实际还是存草稿，到推送那一刻才发现。 */
export function setAccountPublishMode({ id, mode }, root = ROOT) {
  const list = readAccounts(root)
  const at = list.findIndex((a) => a.id === id)
  if (at < 0) throw new Error(`未知账号「${id}」`)
  const want = String(mode || '').trim() || DEFAULT_PUBLISH_MODE
  if (!PUBLISH_MODES.includes(want)) throw new Error('发布方式不对：只能存草稿、直接发布或定时发布')
  const allowed = publishModesOf(list[at].platform, root)
  if (!allowed.includes(want)) throw new Error(`「${list[at].platform}」暂不支持「${PUBLISH_MODE_LABEL[want]}」，只能存草稿`)
  list[at] = { ...list[at], publishMode: want }
  writeAccounts(root, list)
  return list[at]
}

/** 整组挪走（删组时用）：把 from 里的号全部挪进 to，返回挪了几个。一次写进文件。 */
export function moveGroupAccounts({ from, to = DEFAULT_GROUP_ID }, root = ROOT) {
  const list = readAccounts(root)
  let moved = 0
  const next = list.map((a) => {
    if ((a.group || DEFAULT_GROUP_ID) !== from) return a
    moved += 1
    return { ...a, group: to }
  })
  if (moved) writeAccounts(root, next)
  return moved
}

/** 授权页的平台选择器：模板 + 这台机器已经挂了几个账号 */
export function accountCatalog(root = ROOT) {
  const list = existsSync(join(root, 'config/accounts.json')) ? readAccounts(root) : []
  return platformTemplates(root).map((t) => ({
    platform: t.platform,
    quickLogin: t.quickLogin || '',
    hasScript: existsSync(join(root, t.script || '')),
    publishModes: publishModesOf(t.platform, root),
    accounts: list.filter((a) => a.platform === t.platform).length,
  }))
}
