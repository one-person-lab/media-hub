


export const IDENTITY_URL = {
  抖音: 'https://creator.douyin.com/web/api/media/user/info/',
  小红书: 'https://creator.xiaohongshu.com/api/galaxy/user/info',
}

export const hasIdentityReader = (platform) => !!IDENTITY_URL[platform]


export const IDENTITY_DOM = {
  公众号: ['.account_box-panel-head__nickname', '.acount_box-nickname', '[class*=nickname]'],
  快手: ['.user-name', '[class*=nickname]', '[class*=userName]'],
  视频号: ['.finder-nickname', '[class*=nickname]', '[class*=nick-name]'],
}
export const hasDomNameReader = (platform) => !!IDENTITY_DOM[platform]


export function readDomName(platform, texts) {
  const selectors = IDENTITY_DOM[platform]
  if (!selectors) return null
  for (const raw of texts || []) {
    const n = String(raw ?? '').replace(/\s+/g, ' ').trim()
    if (n) return n.slice(0, 24)
  }
  return null
}


function douyinIdentity(json) {
  const u = json?.user ?? json?.aweme_list?.[0]?.author
  const nickname = String(u?.nickname || '').trim()
  const id = String(u?.short_id || u?.unique_id || u?.uid || '').trim()
  const avatar = String(u?.avatar_medium?.url_list?.[0] || u?.avatar_larger?.url_list?.[0] || '').trim()
  return nickname ? { nickname, id, ...(avatar ? { avatar } : {}) } : null
}


function xhsIdentity(json) {
  const d = json?.data
  const nickname = String(d?.userName || '').trim()
  const id = String(d?.redId || d?.userId || '').trim()
  const avatar = String(d?.userAvatar || '').replace(/\/w\/\d+\//, '/w/240/').trim()
  return nickname ? { nickname, id, ...(avatar ? { avatar } : {}) } : null
}

const PARSERS = { 抖音: douyinIdentity, 小红书: xhsIdentity }


export function readIdentity(platform, json) {
  try {
    return PARSERS[platform]?.(json) ?? null
  } catch {
    return null
  }
}


export const identityLabel = (who) => (who?.nickname ? [who.nickname, who.id].filter(Boolean).join(' · ') : '')


export function identityVerdict(acct, who) {
  if (acct?.platformUid) {
    if (!who?.id) return 'unknown'
    return acct.platformUid === who.id ? 'match' : 'mismatch'
  }
  if (!hasIdentityReader(acct?.platform)) return 'unknown'
  if (!who?.nickname) return 'unknown'
  return who.nickname === String(acct?.nickname || '').trim() ? 'match' : 'mismatch'
}


export function alreadyAuthorized(accts, who, platform) {
  const n = String(who?.nickname || '').trim()
  if (!n) return null
  return (accts || []).find((a) => a?.platform === platform && (a.platformUid && who.id
    ? a.platformUid === who.id
    : String(a?.nickname || '').trim() === n)) || null
}


export function identityMismatchError(acct, who, rivals = []) {
  const hit = rivals.find((r) => r.nickname && r.nickname === who?.nickname)
  const whose = hit ? `，也就是账号列表里同平台的另一个账号「${hit.id}」` : ''
  return `后台读到的是「${identityLabel(who)}」${whose}，登录信息其实是别人的，不是「${acct?.nickname || acct?.id}」`
}
