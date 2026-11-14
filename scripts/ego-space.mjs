/**
 * ego 任务空间的统一获取方式：五个存草稿脚本、授权、登录态检测都从这里开浏览器。
 * 集中做两件散在各脚本迟早会漏一件事：
 *  1. 同名空间已存在一律先 claim、失败再 takeOver——上次 finish 交还后空间留在 user 名下，
 *     这种空间直接 taskSpace(同名) 在 ego 启动阶段就死，脚本 catch 不到。
 *  2. 替某个账号干活前要把它那套登录态换进浏览器罐子，干完必须换回去（见 guardJar）。
 *     一个浏览器 profile 只有一个 cookie 罐子，同平台的第二个账号不换气就会把第一个顶下线；
 *     Ego Lite 不给脚本建 profile（实测只列不建），所以隔离由 media-hub 自己做。
 *
 * 只能在 ego 内嵌 Node 里跑（taskSpace 等由 ego 注入）。
 */
import { readFileSync } from 'node:fs'
import { claimJarForFirstAccount, useAccount } from './cookie-vault.mjs'

export async function openSpace(name) {
  const hit = (await listTaskSpaces()).find((s) => s.name === name)
  if (hit) {
    console.log(`[ego-space] 认领已存在的空间「${name}」(id ${hit.id}, ownership ${hit.ownership})`)
    // 走哪条路拿到的空间要留在留痕里：认领成功但控制权还在人手里时，第一条浏览器命令会硬停，
    // 只有「claim 成功 / takeover 成功 / 新建」这句能分清那次卡死到底接手接到了什么。
    try {
      const t = await claimTaskSpace(hit.id)
      console.log(`[ego-space] 认领成功，ownership=${t.ownership}`)
      return await liveOrTakeover(t, hit)
    } catch (e) {
      try {
        const t = await takeOverTaskSpace(hit.id)
        console.log(`[ego-space] 接管成功，ownership=${t.ownership}`)
        return t
      } catch (e2) {
        // 两条接手路都走不通：把空间归属与两边原话报出去。脚本硬抢控制权是 ego 明令禁止的（见 ego skill），
        // 报「太慢，重试一次」会把人引进死胡同——2026-10-23 装机版点「去授权」卡死就是这个空间留在 user 名下。
        const one = (x) => String(x?.message || x).split('\n')[0].slice(0, 90)
        throw new Error(`浏览器里这个空间（id ${hit.id}）还挂在「${hit.ownership}」名下，脚本接不过来：认领说「${one(e)}」，接管说「${one(e2)}」`)
      }
    }
  }
  return await taskSpace(name)
}

/** 认领成功 ≠ 动得了：空间被浏览器那边接管时 claim 照样返回，硬停在第一条浏览器命令上
 *  （2026-10-23 实测：授权跑完之后 publish-check 核对发布结果就这么死掉，界面那一行永远停在「没测过」）。
 *  所以认领后先拿最便宜的一条只读命令试手，撞上接管那句就按 ego 的规矩改走接管重试。
 *  只认那句接管，别的错原样交回调用方——别把页面崩溃也当成归属问题盖掉。 */
async function liveOrTakeover(t, hit) {
  try {
    await t.pages()
    return t
  } catch (e) {
    if (!/Control of this task space is with the user/i.test(String(e?.message || e))) return t
    try {
      const t2 = await takeOverTaskSpace(hit.id)
      await t2.pages()
      console.log(`[ego-space] 认领下来发现控制权还在人手里，改接管成功，ownership=${t2.ownership}`)
      return t2
    } catch (e2) {
      throw new Error(`浏览器里这个空间（id ${hit.id}）正让人握着：脚本一动它就让交还，接管也没成（${String(e2?.message || e2).split('\n')[0].slice(0, 90)}）`)
    }
  }
}

/** 同平台添加了哪几个账号（顺序即清单顺序，第一个是最早添加的主号）。
 *  账号表读不到时返回空表——宁可不动罐子，别清错别人的登录态。 */
function rivals(platform, root) {
  try {
    const list = JSON.parse(readFileSync(`${root}/config/accounts.json`, 'utf8'))
    const rows = list.filter((a) => a.platform === platform)
    return { keys: rows.map((a) => a.key), backend: rows.find((a) => a.backend)?.backend || '', rows }
  } catch {
    return { keys: [], backend: '', rows: [] }
  }
}

/** 拿到 page 之后立刻调用：把罐子换成要干活的号，并把 finish/handOff 包一层——
 *  存草稿脚本的收尾分支多（存草稿、验证码交还、各种失败退出），漏一处就把别人的登录态留在罐子里。
 *  这个平台一套库都还没有（第一次分号）时，先把罐里这位认作主号，认下来才谈得上换。
 *  只有一个账号也要走这一趟（2026-11-12 视频号「明明早就授权了，推草稿报未登录」）：
 *  授权把登录态落进库里，发布页那一罐却可能已经过期（微信一家每个请求都在刷会话值），
 *  两边对不上就是「页面上写着已登录、脚本撞在登录页」。useAccount 自己认「罐里就是他本人」
 *  那一相——一致就只把新会话落回库、不动罐；对不上才换上库里那份。 */
export async function guardJar(task, page, { accountKey, platform, root = process.cwd() }) {
  if (!accountKey || !platform) return { applied: 'noop' }
  const { keys, backend, rows } = rivals(platform, root)
  if (keys.length < 2) {
    const solo = await useAccount(page, { key: accountKey, platform, backend, root })
    // swapped：库里那份上了场，收尾把它刷新后的会话落回库（不还罐——罐里原本那位就是这个号）
    if (solo.applied === 'swapped') wrapFinish(task, () => solo.save())
    // unstored：这台机器还没给这个号收过登录态。浏览器里那位就是主号本人时先认下来，
    // 下一趟才有库里那份可换；罐里读不到这个平台的 cookie 就当没认，由脚本自己撞登录页报未登录。
    if (solo.applied === 'unstored' && accountKey === keys[0]
      && await claimJarForFirstAccount(page, { key: accountKey, platform, keys, backend, root })) {
      return { applied: 'claimed' }
    }
    return solo
  }
  const hit = await useAccount(page, { key: accountKey, platform, backend, root })
  if (hit.applied === 'unstored') {
    if (accountKey === keys[0] && await claimJarForFirstAccount(page, { key: accountKey, platform, keys, backend, root })) {
      return { applied: 'claimed' }
    }
    const row = rows.find((a) => a.key === accountKey)
    // 报错会直接摆在存草稿面板上，报 douyin-2 那种内部键人看不懂是哪一行
    throw new Error(`「${row?.nickname ? `${platform}·${row.nickname}` : (row?.id || accountKey)}」还没收过登录态：在授权页给它扫一次码`)
  }
  if (hit.applied !== 'swapped') return hit
  wrapFinish(task, () => hit.restore(), '罐子没换回去')
  return hit
}

/** 把收尾两个出口（finish 交还空间、handOff 交还人工）都包上同一句换气动作。
 *  存草稿脚本的退出分支多，只包 finish 的话验证码交还那一趟就把别人的登录态留在罐子里。 */
function wrapFinish(task, off, what = '会话没落回库') {
  for (const method of ['finish', 'handOff']) {
    const orig = task[method]
    if (typeof orig !== 'function') continue
    task[method] = async (...args) => {
      await off().catch((e) => console.log(`[ego-space] ${what}（${String(e?.message || e)}），下次会按库里的重换`))
      return orig.apply(task, args)
    }
  }
}
