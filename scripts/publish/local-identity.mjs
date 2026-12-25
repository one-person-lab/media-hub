import { creators, readPlatformIdentity } from '../accounts/platform-identity.mjs'
import { identityVerdict } from '../account-identity-core.mjs'
import { readAccounts } from '../accounts-core.mjs'
import { accountFor, checkAccount, publishError } from './safety.mjs'

function liveAccount(root, payload) {
  const dataRoot = process.env.MEDIA_HUB_USER_WORKSPACE || root
  const account = accountFor(readAccounts(dataRoot), payload.accountKey)
  if (account.id !== payload.account || account.platform !== payload.platform ||
      account.key !== payload.accountKey ||
      (payload.platformUid && account.platformUid && account.platformUid !== payload.platformUid)) {
    throw publishError('wrong_account')
  }
  checkAccount(account, dataRoot)
  return account
}

async function verificationRequired(page) {
  return page.evaluate(() => {
    const visible = (node) => node.getClientRects().length > 0
    const selectors = '.r-captcha-modal,iframe[src*="captcha"],[role="dialog"],[role="alertdialog"],[class*="captcha"]'
    if ([...document.querySelectorAll(selectors)].some((node) => visible(node) &&
      (node.matches('.r-captcha-modal,iframe[src*="captcha"]') ||
        /验证码|滑动完成|安全验证|请完成验证|访问验证|限制访问/.test(node.innerText || '')))) return true
    const text = (document.body?.innerText || '').trim()
    return text.length < 300 && /滑动完成拼图|请完成安全验证|限制访问|浏览器异常/.test(text)
  })
}

export async function verifyLocalIdentity(task, page, payload, root, { read = readPlatformIdentity } = {}) {
  const account = liveAccount(root, payload)
  const origin = new URL(creators[account.platform]).origin
  if (new URL(await page.url()).origin !== origin) throw publishError('identity_unknown')
  if (await verificationRequired(page)) {
    if (typeof task.handOff !== 'function') throw publishError('risk_verify')
    await task.handOff()
    if (typeof task.waitForControl !== 'function') throw publishError('risk_verify')
    try {
      await task.waitForControl({ timeout: 180000 })
    } catch {
      throw publishError('risk_verify')
    }
    if (await verificationRequired(page)) throw publishError('risk_verify')
  }
  const who = await read(page, account.platform)
  if (!who?.id && !who?.nickname) throw publishError('identity_unknown')
  // 人工验证或网络请求期间可能切换账号，写入前须重新读授权记录。
  if (new URL(await page.url()).origin !== origin || identityVerdict(liveAccount(root, payload), who) !== 'match') {
    throw publishError('wrong_account')
  }
}
