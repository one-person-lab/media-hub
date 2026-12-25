// 登录页、作品作者和推荐账号都不能证明当前创作者的身份。
export const creators = {
  小红书: 'https://creator.xiaohongshu.com/new/note-manager',
  抖音: 'https://creator.douyin.com/creator-micro/content/manage',
  公众号: 'https://mp.weixin.qq.com/',
  视频号: 'https://channels.weixin.qq.com/platform',
  快手: 'https://cp.kuaishou.com/profile',
}

export function normalizeIdentity(raw) {
  if (!raw || typeof raw.nickname !== 'string') return null
  const nickname = raw.nickname.replace(/\s+/g, ' ').trim()
  if (!nickname || /^(登录|未登录|扫码登录|游客|未命名)$/.test(nickname)) return null
  const id = typeof raw.id === 'string' || Number.isSafeInteger(raw.id) ? String(raw.id).trim() : ''
  if (!/^[a-zA-Z0-9_.@:-]{1,160}$/.test(id) || /^(0+|undefined|null|-1)$/i.test(id)) return null
  const who = { nickname: nickname.slice(0, 24), id }
  try {
    const avatar = new URL(raw.avatar)
    if (avatar.protocol === 'https:' && !avatar.username && !avatar.password &&
        /(^|\.)(xhscdn\.com|douyinpic\.com|douyin\.com|byteimg\.com|qpic\.cn|qlogo\.cn|kwimgs\.com|kwaicdn\.com|kuaishou\.com)$/i.test(avatar.hostname)) {
      who.avatar = avatar.origin + avatar.pathname
    }
  } catch { /* 头像为空时使用平台标志。 */ }
  return who
}

// 仅在对应平台的创作者后台读取本人资料，不向主进程传递页面数据或登录凭据。
export async function readPlatformIdentity(page, platform) {
  if (!Object.hasOwn(creators, platform)) return null
  const raw = await page.evaluate(async ({ platform, origin }) => {
    if (location.origin !== origin || /\/(login|passport|signin|qrconnect|wxamp)(\/|$)/i.test(location.pathname)) return null
    const profile = async (path) => {
      const res = await fetch(path, { credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000) })
      return res.ok ? res.json() : null
    }
    if (platform === '抖音') {
      const json = await profile('/web/api/media/user/info/')
      const user = json?.user
      return { nickname: user?.nickname, id: user?.uid_str || user?.uid, avatar: user?.avatar_medium?.url_list?.[0] }
    }
    if (platform === '小红书') {
      const user = (await profile('/api/galaxy/user/info'))?.data
      return { nickname: user?.userName, id: user?.userId, avatar: user?.userAvatar }
    }
    if (platform === '公众号') {
      const user = window.wx?.cgiData
      return { nickname: user?.nick_name || document.querySelector('.account_box-panel-head__nickname')?.textContent,
        id: user?.user_name, avatar: user?.head_img || user?.head_img_url }
    }
    if (platform === '快手') {
      const user = (await profile('/rest/cp/creator/pc/home/userInfo'))?.data?.coreUserInfo
      return { nickname: user?.userName, id: user?.userId, avatar: user?.headUrl }
    }
    const profileBox = document.querySelector('header [data-finder-username], .finder-account[data-username]')
    return { nickname: profileBox?.querySelector('.finder-nickname,[class*=nick-name]')?.textContent,
      id: profileBox?.dataset.finderUsername || profileBox?.dataset.username,
      avatar: profileBox?.querySelector('img')?.src }
  }, { platform, origin: new URL(creators[platform]).origin })
  return normalizeIdentity(raw)
}
