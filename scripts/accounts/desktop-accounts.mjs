import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { planAccount, platformTemplates, readAccounts, writeAccounts } from '../accounts-core.mjs'
import { identityVerdict } from '../account-identity-core.mjs'
import { resolveCollectTargets } from '../collect-targets.mjs'
import { holdSlot, slotBusy } from '../env/slot-lock.mjs'
import { labelOf, nextOf } from '../error-catalog.mjs'
import { creators, normalizeIdentity } from './platform-identity.mjs'

export function accountFailure(code) {
  return { ok: false, code, error: labelOf(code), action: nextOf(code) }
}

export const validPartition = id => typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)

function readFile(root, name, initial) {
  try { return JSON.parse(readFileSync(join(root, 'metrics', name), 'utf8')) }
  catch (error) {
    if (error.code === 'ENOENT') return initial
    throw error
  }
}

function saveFile(root, name, value) {
  const dir = join(root, 'metrics')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, name)
  const temp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true })
  renameSync(temp, file)
}

export function setLogin(root, account, who, code = '') {
  const doc = readFile(root, 'login-state.json', { platforms: {} })
  const checkedAt = new Date().toISOString()
  if (!who && !code) delete doc.platforms[account.id]
  else doc.platforms[account.id] = {
    state: !code ? 'ok' : ['login_expired', 'wrong_account', 'account_unauthorized'].includes(code) ? 'out' : 'error',
    checkedAt, code, label: labelOf(code), action: nextOf(code), error: labelOf(code),
    ...(who && !code ? { account: who.nickname, avatar: who.avatar || '', verified: true } : {}),
  }
  saveFile(root, 'login-state.json', { ...doc, checkedAt })
}

export function removedAccounts(root) {
  return readFile(root, 'removed-accounts.json', [])
}

// 分区日志先于窗口创建，崩溃重启后只清理未被账号引用的分区。
export function createDesktopAccounts({ root, browser }) {
  const journal = 'account-partitions.json'
  function track(id, keep) {
    const ids = new Set(readFile(root, journal, []))
    if (keep) ids.add(id)
    else ids.delete(id)
    saveFile(root, journal, [...ids])
  }
  async function discard(id) {
    if (!validPartition(id) || readAccounts(root).some(a => a.partitionId === id)) return
    await browser.clear(id)
    track(id, false)
  }
  async function recover() {
    for (const id of readFile(root, journal, [])) await discard(id)
  }
  const find = key => readAccounts(root).find(a => a.key === key)
  function preflight(account) {
    const live = find(account.key)
    if (!live || live.id !== account.id || live.platform !== account.platform || live.partitionId !== account.partitionId ||
        live.platformUid !== account.platformUid) return accountFailure('account_changed')
    if (!validPartition(live.partitionId)) return accountFailure('account_unauthorized')
    if (!live.platformUid) return accountFailure('identity_unknown')
    return null
  }

  async function authorize({ task, arg, signal, progress, allowed = () => true }) {
    const adding = task === 'login-new'
    const prior = adding ? null : find(arg)
    const platform = adding ? arg : prior?.platform
    if (!Object.hasOwn(creators, platform)) return accountFailure('account_unregistered')
    const id = randomUUID()
    let committed = false
    try {
      track(id, true)
      const result = await browser.login({ id, platform, signal, progress })
      if (signal.aborted || result.cancelled) return { ok: true, logged: false, outcome: 'cancelled' }
      if (result.code) return accountFailure(result.code)
      const who = normalizeIdentity(result.who)
      if (!who) return accountFailure('identity_unknown')
      const list = readAccounts(root)
      const live = prior && list.find(a => a.key === prior.key)
      if (prior && (!live || live.id !== prior.id || live.partitionId !== prior.partitionId || live.platform !== platform ||
          live.platformUid !== prior.platformUid)) return accountFailure('account_changed')
      if (live?.platformUid && identityVerdict(live, who) !== 'match') return accountFailure('wrong_account')
      if (live && !live.platformUid && live.nickname !== who.nickname) return accountFailure('wrong_account')
      if (list.some(a => a !== live && a.platform === platform &&
          (a.platformUid ? a.platformUid === who.id : a.nickname === who.nickname))) return accountFailure('account_duplicate')
      if (adding && !allowed(list.length)) return accountFailure('account_limit')
      const entry = live || planAccount({
        templates: platformTemplates(root), list: [...list, ...removedAccounts(root)], platform, nickname: who.nickname,
      })
      if (!live) list.push(entry)
      const old = entry.partitionId
      Object.assign(entry, { partitionId: id, platformUid: who.id, nickname: who.nickname })
      if (old) track(old, true)
      writeAccounts(root, list)
      committed = true
      setLogin(root, entry, who)
      if (old) await discard(old)
      return { ok: true, logged: true, loginState: 'written', bound: { id: entry.id, key: entry.key, nickname: entry.nickname } }
    } finally {
      if (!committed) await discard(id)
    }
  }

  async function checked(account, options = {}) {
    const rejected = preflight(account)
    if (rejected) return rejected
    const result = await browser.inspect({ id: account.partitionId, platform: account.platform, ...options })
    if (options.signal?.aborted) return { ok: false, outcome: 'cancelled' }
    const changed = preflight(account)
    if (changed) return changed
    const who = normalizeIdentity(result.who)
    const code = result.code || (!who ? 'identity_unknown' : identityVerdict(account, who) !== 'match' ? 'wrong_account' : '')
    setLogin(root, account, who, code)
    if (code) return accountFailure(code)
    return { ok: true, logged: true }
  }

  async function run({ task, arg, signal, progress, allowed }) {
    try {
      if (task === 'login-probe') {
        const results = []
        for (const a of resolveCollectTargets(readAccounts(root), arg)) {
          if (signal.aborted) break
          if (slotBusy(a.key)) { results.push(accountFailure('account_busy')); continue }
          const release = holdSlot(a.key, '检查登录状态')
          try {
            const result = await checked(a, { signal })
            if (result.code === 'account_unauthorized') setLogin(root, a, null, result.code)
            results.push(result)
          } catch { results.push(accountFailure('account_storage')) }
          finally { release() }
        }
        return results.find(r => !r.ok) || { ok: true }
      }
      if (task === 'open-backend') {
        const account = find(arg)
        if (!account) return accountFailure('account_unregistered')
        const status = await checked(account, { signal, show: true, progress })
        return ['account_unauthorized', 'login_expired'].includes(status.code) ? { ok: true, outcome: 'need-scan' } : status
      }
      return await authorize({ task, arg, signal, progress, allowed })
    } catch { return accountFailure('account_storage') }
  }

  async function remove(accountId) {
    const list = readAccounts(root)
    const a = list.find(x => x.id === accountId)
    if (!a) return accountFailure('account_unregistered')
    if (slotBusy(a.key)) return accountFailure('account_busy')
    const release = holdSlot(a.key, '移除账号')
    try {
      // 历史作品仍引用原账号，保留目录标识且永久禁止分配给另一个账号。
      const removed = removedAccounts(root).filter(x => x.key !== a.key)
      saveFile(root, 'removed-accounts.json', [...removed, { id: a.id, key: a.key, platform: a.platform }])
      if (a.partitionId) {
        track(a.partitionId, true)
        await browser.clear(a.partitionId)
      }
      setLogin(root, a, null)
      writeAccounts(root, readAccounts(root).filter(x => x.key !== a.key))
      if (a.partitionId) track(a.partitionId, false)
      return { ok: true }
    } catch { return accountFailure('account_cleanup') }
    finally { release() }
  }
  return { run, remove, recover, preflight, checked, close: () => browser.close() }
}
