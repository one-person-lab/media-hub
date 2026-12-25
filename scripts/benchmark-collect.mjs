
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()

const { step, progress, plan, stopRequested, skipUnlessWanted, writeSearchJson, readSearchJson, BENCH_SEARCH_FILE } = await import(`file://${ROOT}/scripts/sync-step.mjs`)

const coreMod = await import(pathToFileURL(join(ROOT, 'scripts/collect-note-core.mjs')).href)
const { douyinPublishedAt, parseProfileUrl, writeBenchmarkMd } = coreMod
const { localDay } = await import(pathToFileURL(join(ROOT, 'scripts/day-core.mjs')).href)

const cfg = JSON.parse(readFileSync(join(ROOT, 'config/benchmarks.json'), 'utf8'))
const OUT_DIR = join(ROOT, 'content/Resources/对标账号')
const AVATAR_DIR = join(ROOT, 'public/benchmarks')

const TODAY = localDay()
const SAMPLE = cfg.noteSample || 30

const VISITS = cfg.visitLimit || 18
const PER_PLATFORM = cfg.dailyLimitPerPlatform ?? 5

const SCROLL_ROUNDS = cfg.scrollRounds ?? 2

const REFILL_LIMIT = (() => {
  const arg = process.argv.find((a) => a.startsWith('--refill-limit='))
  return arg ? Number(arg.split('=')[1]) || 1 : (cfg.avatarRefillLimit ?? 10)
})()

const REFILL_ONLY = process.argv.includes('--refill-only')


function toNum(s) {
  const t = String(s ?? '').trim()
  const m = t.match(/([\d.]+)\s*([万千wW]?)/)
  if (!m) return 0
  const n = parseFloat(m[1])
  if (isNaN(n)) return 0
  const u = m[2]
  return Math.round(n * (u === '万' || u.toLowerCase() === 'w' ? 10000 : u === '千' ? 1000 : 1))
}
const fmt = (n) => (n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万` : String(n))
const age = (d) => (d <= 0 ? '今天' : `${d} 天前`)
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0)

const scoreOf = ({ fans, top, med, days }) => +(
  100 * (0.45 * Math.min(fans / 100000, 1)
    + 0.35 * (0.6 * Math.min(top / 10000, 1) + 0.4 * Math.min(med / 1000, 1))
    + 0.20 * Math.max(0, 1 - days / 90))
).toFixed(1)

const byMaxLikes = (list) => list.sort(
  (a, b) => Math.max(0, ...b.likes) - Math.max(0, ...a.likes) || b.likes.length - a.likes.length,
)

function yaml(s) {
  const t = String(s ?? '').replace(/\s*\n\s*/g, ' ').trim()
  return `"${t.replace(/["“”]/g, '”')}"`
}


async function downloadAvatar(url, platform, uid) {
  if (!url) return ''
  try {
    const res = await fetch(url)
    if (!res.ok) return ''
    const type = res.headers.get('content-type') || ''
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg'
    mkdirSync(join(AVATAR_DIR, platform), { recursive: true })
    writeFileSync(join(AVATAR_DIR, platform, `${uid}.${ext}`), Buffer.from(await res.arrayBuffer()))
    return `/benchmarks/${platform}/${uid}.${ext}`
  } catch {
    return ''
  }
}


async function downloadPreviewAvatar(url, platform, uid) {
  if (!url) return ''
  try {
    const res = await fetch(url)
    if (!res.ok) return ''
    const type = res.headers.get('content-type') || ''
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg'
    const dir = join(ROOT, 'public/benchmark-search', platform)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${uid}.${ext}`), Buffer.from(await res.arrayBuffer()))
    return `/benchmark-search/${platform}/${uid}.${ext}`
  } catch {
    return ''
  }
}


function patchFrontmatter(file, key, value) {
  const text = readFileSync(file, 'utf8')
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  if (!m) return false
  const lines = m[1].split(/\r?\n/)
  const i = lines.findIndex((l) => l.startsWith(`${key}:`))
  const cur = i >= 0 ? lines[i].slice(key.length + 1).trim() : ''
  if (i >= 0 && cur && cur !== '""') return false
  if (i >= 0) lines[i] = `${key}: ${value}`
  else lines.push(`${key}: ${value}`)
  writeFileSync(file, `---\n${lines.join('\n')}\n---\n${text.slice(m[0].length)}`)
  return true
}

async function scrollMore(page, rounds = SCROLL_ROUNDS, label = 'load more') {
  for (let i = 0; i < rounds; i++) {
    await page.mouse.wheel(0, 4000, { label })
    await page.waitForTimeout(2200)
  }
}


async function expandDouyinBio(page) {
  try {
    await page.click('text="更多" >> nth=0', { label: 'expand douyin bio' })
    await page.waitForTimeout(800)
  } catch {
    
  }
}


function indexed() {
  const byUser = new Map()
  if (!existsSync(OUT_DIR)) return byUser
  const scan = (dir, archived = false) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, name.name)
      if (name.isDirectory()) { scan(p, archived || name.name === '归档'); continue }
      if (!name.name.endsWith('.md') || name.name === 'README.md') continue
      const text = readFileSync(p, 'utf8')
      const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
      const uid = fm?.[1].match(/^userId:\s*(\S+)\s*$/m)?.[1]
      const platform = fm?.[1].match(/^platform:\s*(\S+)\s*$/m)?.[1] || 'xiaohongshu'
      const pick = (k) => (fm?.[1].match(new RegExp(`^${k}:\\s*(\\S+)\\s*$`, 'm')) || [])[1] || ''
      if (uid) byUser.set(`${platform}:${uid}`, { file: p, uid, platform, archived, avatar: pick('avatar'), url: pick('url') })
    }
  }
  scan(OUT_DIR)
  return byUser
}

const PLATFORMS = {
  xiaohongshu: {
    label: '小红书',
    
    async candidates(page, kw) {
      await page.goto(`https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(kw)}`)
      await page.waitForTimeout(7000)
      return page.evaluate(() => {
        const val = (x) => (x && typeof x === 'object' && '_value' in x ? x._value : x)
        const feeds = val(val(window.__INITIAL_STATE__?.search)?.feeds) || []
        const links = [...document.querySelectorAll('a[href*="/user/profile/"]')].map((a) => a.getAttribute('href'))
        const out = []
        for (const f of feeds) {
          const nc = val(f?.noteCard)
          const us = val(nc?.user)
          if (!us?.userId) continue
          out.push({
            uid: us.userId,
            nick: us.nickname || us.nickName || '',
            
            avatar: [val(us.avatar), val(us.image)].find((s) => String(s || '').startsWith('http')) || '',
            likes: val(nc?.interactInfo)?.likedCount || '',
            
            href: links.find((h) => h.startsWith(`/user/profile/${us.userId}`)) || `/user/profile/${us.userId}`,
          })
        }
        return out
      })
    },
    
    visitUrl: (c) => `https://www.xiaohongshu.com${c.href}`,
    ready: (page) => page.waitForTimeout(6000),
    
    async avatar(page) {
      return page.evaluate(() => {
        const val = (x) => (x && typeof x === 'object' && '_value' in x ? x._value : x)
        const bi = val(val(val(window.__INITIAL_STATE__?.user)?.userPageData)?.basicInfo) || {}
        const raw = val(bi.images) || val(bi.imageb) || ''
        if (String(raw).startsWith('http')) return String(raw)
        const img = document.querySelector('img[class*="avatar"], .user-info img')
        return img?.currentSrc || img?.src || ''
      })
    },
    async profile(page) {
      return page.evaluate((sample) => {
        const val = (x) => (x && typeof x === 'object' && '_value' in x ? x._value : x)
        const u = val(window.__INITIAL_STATE__?.user)
        const up = val(u?.userPageData) || {}
        const bi = val(up.basicInfo) || {}
        const inter = val(up.interactions) || []
        const count = (type) => val(inter.find((i) => i?.type === type))?.count || ''
        const flat = (val(u?.notes) || []).flatMap((col) => val(col) || [])
        const notes = flat
          .map((it) => {
            const nc = val(it?.noteCard) || {}
            return { title: (nc.displayTitle || '').trim(), likes: val(nc.interactInfo)?.likedCount || '', time: nc.time || 0 }
          })
          .filter((n) => n.time)
          .slice(0, sample)
        return {
          nick: bi.nickname || bi.nickName || '',
          accountId: bi.redId || '', desc: bi.desc || '', ip: bi.ipLocation || '',
          fans: count('fans'), likesCollects: count('interaction'), works: '', notes,
        }
      }, SAMPLE)
    },
    rank: byMaxLikes,
    profileUrl: (uid) => `https://www.xiaohongshu.com/user/profile/${uid}`,
  },

  douyin: {
    label: '抖音',
    
    async candidates(page, kw) {
      await page.goto(`https://www.douyin.com/search/${encodeURIComponent(kw)}`, { waitUntil: 'commit', timeout: 30000 })
      try {
        await page.waitForFunction(() => document.querySelectorAll('div[id^="waterfall_item_"]').length > 0, undefined, { timeout: 25000, polling: 1000 })
      } catch {
        throw new Error('搜索结果始终没出现（风控页或登录信息失效）')
      }
      await scrollMore(page, SCROLL_ROUNDS, 'load more videos')
      return page.evaluate(() => {
        const infoOf = (el) => {
          const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber'))
          let n = fk && el[fk]
          for (let i = 0; i < 40 && n; i++) {
            const p = n.memoizedProps
            const cand = p && (p.item || p.data || p)
            if (cand && cand.awemeInfo && cand.awemeInfo.awemeId) return cand.awemeInfo
            n = n.return
          }
          return null
        }
        const out = []
        for (const el of document.querySelectorAll('div[id^="waterfall_item_"]')) {
          const ai = infoOf(el)
          
          const a = ai && ai.authorInfo
          if (!a || !a.secUid) continue
          out.push({
            uid: a.secUid,
            nick: a.nickname || '',
            avatar: (a.avatarMedium || a.avatarThumb || {}).urlList?.[0] || '',
            likes: String((ai.stats && ai.stats.diggCount) ?? ''),
          })
        }
        return out
      })
    },
    rank: byMaxLikes,
    visitUrl: (c) => `https://www.douyin.com/user/${c.uid}`,
    
    ready: (page) => page.waitForFunction(
      () => /粉丝\s*[\d.]+\s*[万千wW]?/.test((document.querySelector('[data-e2e="user-detail"]')?.innerText || '').replace(/\s+/g, ' ')),
      undefined, { timeout: 20000, polling: 1000 },
    ).then(() => page.waitForTimeout(1500)),
    
    async avatar(page) {
      return page.evaluate(() => {
        const area = (i) => {
          const r = i.getBoundingClientRect()
          return r.width * r.height
        }
        return [...document.querySelectorAll('img[src*="aweme-avatar"]')]
          .filter((i) => i.getBoundingClientRect().width >= 60)
          .sort((a, b) => area(b) - area(a))[0]?.src || ''
      })
    },
    async profile(page, c) {
      await expandDouyinBio(page)
      await scrollMore(page, 1, 'load more works')
      return page.evaluate(({ nick }) => {
        const detail = (document.querySelector('[data-e2e="user-detail"]')?.innerText || '').replace(/\s+/g, ' ')
        const pick = (label) => (detail.match(new RegExp(label + '\\s*([\\d.]+\\s*[万千wW]?)')) || [])[1] || ''
        
        
        const text = (el) => (el.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim()
        const more = [...document.querySelectorAll('span,div')]
          .find((e) => !e.children.length && (e.textContent || '').trim() === '更多')
        const box = more ? more.parentElement.parentElement : null
        const desc = box
          ? [...box.children].map(text).filter((t) => t && t !== '更多' && t !== '收起')
            .sort((a, b) => b.length - a.length)[0] || ''
          
          : ((ui) => ui ? [...ui.querySelectorAll('div,span,p')]
            .filter((e) => [...e.children].every((x) => x.tagName === 'IMG' || x.tagName === 'BR'))
            .map(text).filter((t) => t && t !== nick).sort((a, b) => b.length - a.length)[0] || ''
            : '')(document.querySelector('[data-e2e="user-info"]'))
        const cards = [...document.querySelectorAll('[data-e2e="user-post-list"] a[href*="/video/"]')]
          .map((a) => {
            const id = (a.getAttribute('href').match(/\/video\/(\d+)/) || [])[1] || ''
            const t = (a.innerText || '').replace(/\s+/g, ' ').trim().replace(/^置顶\s*/, '')
            return { id, likes: (t.match(/^([\d.]+\s*[万千wW]?)\s/) || [])[1] || '', title: t.replace(/^[\d.]+\s*[万千wW]?\s*/, '').slice(0, 80) }
          })
          .filter((c, i, arr) => c.id && c.likes && arr.findIndex((x) => x.id === c.id) === i)
        return {
          
          nick: (document.querySelector('[data-e2e="user-info"] h1')?.innerText || '').trim()
            || (document.title || '').replace(/的抖音.*$/, '').trim(),
          accountId: (detail.match(/抖音号[：:]\s*(\S+)/) || [])[1] || '',
          ip: (detail.match(/IP属地[：:]\s*(\S+)/) || [])[1] || '',
          desc,
          fans: pick('粉丝'), likesCollects: pick('获赞'),
          works: (document.querySelector('[data-e2e="user-tab-count"]')?.innerText || '').trim(),
          notes: cards,
        }
      }, { nick: c && c.nick ? c.nick : '' })
    },
    
    lastPublishTs: (note) => {
      const d = douyinPublishedAt(note.id)
      return d ? new Date(d + 'T00:00:00Z').getTime() : 0
    },
    profileUrl: (uid) => `https://www.douyin.com/user/${uid}`,
    
    gotoOpts: { waitUntil: 'commit', timeout: 30000 },
  },
}


function sectionRange(text, name) {
  const start = text.indexOf(`## ${name}`)
  if (start < 0) return null
  const next = text.indexOf('\n## ', start)
  return { start, end: next < 0 ? text.length : next }
}


function appendSnapshot(file, line) {
  const text = readFileSync(file, 'utf8')
  const r = sectionRange(text, '数据数据')
  if (!r) return false
  const block = text.slice(r.start, r.end)
  if (block.includes(`- ${TODAY}`)) return false
  writeFileSync(file, text.slice(0, r.start) + block.replace(/\s+$/, '') + `\n- ${line}\n` + text.slice(r.end))
  return true
}

/** 「值得偷的模式」只在该段一条没有时填证据（高赞作品标题）——具体做法留给人写 */
function fillPatternEvidence(file, notes) {
  const text = readFileSync(file, 'utf8')
  const r = sectionRange(text, '值得偷的模式')
  if (!r || /^-\s+\S/m.test(text.slice(r.start, r.end))) return false
  const bullets = notes.filter((n) => n.title).map((n) => `- 「${n.title}」${fmt(n.likes)} 赞`)
  if (!bullets.length) return false
  writeFileSync(file, text.slice(0, r.start) + text.slice(r.start, r.end).replace(/\s+$/, '') + '\n\n' + bullets.join('\n') + '\n' + text.slice(r.end))
  return true
}


async function readProfile(impl, page, visitUrl, hint = {}) {
  await page.goto(visitUrl, impl.gotoOpts)
  await impl.ready(page, hint)
  const p = await impl.profile(page, hint)
  const notes = (p.notes || []).slice(0, SAMPLE).map((n) => ({
    title: n.title, likes: toNum(n.likes), time: n.time || impl.lastPublishTs?.(n) || 0,
  }))
  const fans = toNum(p.fans)
  if (!notes.length || !fans) throw new Error('主页没读出粉丝数或作品列表（风控页、未登录或页面没加载完）')
  const likes = notes.map((n) => n.likes)
  const lastTime = Math.max(0, ...notes.map((n) => n.time || 0))
  const days = lastTime ? Math.floor((Date.now() - lastTime) / 86400000) : 999
  const top = Math.max(0, ...likes)
  const med = median(likes)
  return {
    p, notes, fans, days, top, med,
    likesCollects: toNum(p.likesCollects),
    score: scoreOf({ fans, top, med, days }),
    nick: String(p.nick || '').trim(),
    
    avatarPath: await downloadAvatar((await impl.avatar(page).catch(() => '')) || hint.avatarUrl || '', hint.platform, hint.uid),
  }
}


function applyReadings(rec, d) {
  const { p, notes, fans, days, top, med, score, nick, avatarPath } = d
  patchFrontmatter(rec.file, 'nickname', nick)
  patchFrontmatter(rec.file, 'accountId', p.accountId || '')
  patchFrontmatter(rec.file, 'ipLocation', p.ip || '')
  patchFrontmatter(rec.file, 'desc', yaml(p.desc))
  patchFrontmatter(rec.file, 'position', ((p.desc || '').split(/[\n|｜]/).find((l) => l.trim()) || '').trim().slice(0, 50))
  patchFrontmatter(rec.file, 'followers', fans)
  patchFrontmatter(rec.file, 'likesCollects', toNum(p.likesCollects))
  if (p.works) patchFrontmatter(rec.file, 'works', toNum(p.works))
  patchFrontmatter(rec.file, 'recentSample', notes.length)
  patchFrontmatter(rec.file, 'recentTopLikes', top)
  patchFrontmatter(rec.file, 'recentMedianLikes', med)
  patchFrontmatter(rec.file, 'lastPublishDays', days)
  patchFrontmatter(rec.file, 'score', score)
  patchFrontmatter(rec.file, 'capturedAt', TODAY)
  if (d.keywords?.length) patchFrontmatter(rec.file, 'matchedKeywords', [...d.keywords].join(', '))
  if (avatarPath) patchFrontmatter(rec.file, 'avatar', avatarPath)
  appendSnapshot(rec.file, `${TODAY}：粉丝 ${fmt(fans)} · ${p.works ? `作品 ${p.works} 条 · ` : ''}获赞 ${fmt(toNum(p.likesCollects))} · 近 ${notes.length} 条最高 ${fmt(top)} 赞（中位 ${fmt(med)}）· 最近发布 ${age(days)}`)
  fillPatternEvidence(rec.file, [...notes].sort((a, b) => b.likes - a.likes).slice(0, 5))
}


async function captureOne(raw) {
  const { platform, userId, url } = parseProfileUrl(raw)
  const impl = PLATFORMS[platform]
  const rec = indexed().get(`${platform}:${userId}`)
  if (!rec) throw new Error(`没有这个账号的数据（${platform} ${userId}）——先在页面上添加`)
  if (rec.archived) throw new Error('这个账号已从对标列表移除，要重新对标就在页面上再添加一次')
  const task = await taskSpace('benchmark-collect')
  const page = (await task.pages()).find((p) => p.label === 'p1') || (await task.newPage())
  const d = await readProfile(impl, page, url, { platform, uid: userId })
  applyReadings(rec, d)
  console.log(`[bench:单号] ${d.nick || userId}：${fmt(d.fans)}粉 · 最高${fmt(d.top)}赞 · ${d.days}天前更新 · 分 ${d.score}${d.avatarPath ? ' · 头像已存' : ''}`)
}


const ONE_URL = (() => {
  const i = process.argv.indexOf('--url')
  if (i >= 0 && process.argv[i + 1]) return String(process.argv[i + 1])
  return (process.argv.find((a) => a.startsWith('--url=')) || '').slice(6)
})()
if (ONE_URL) {
  try {
    await captureOne(ONE_URL)
    process.exit(0)
  } catch (e) {
    console.log(`[bench:单号] ${String(e.message || e).slice(0, 200)}`)
    process.exit(2)
  }
}



const argValue = (flag) => {
  const i = process.argv.indexOf(flag)
  if (i >= 0 && process.argv[i + 1]) return String(process.argv[i + 1])
  return (process.argv.find((a) => a.startsWith(`${flag}=`)) || '').slice(flag.length + 1)
}
const SEARCH_ARG = argValue('--search')
const CAPTURE_ARG = argValue('--capture')
const CAPTURE_POOL = CAPTURE_ARG ? readSearchJson(BENCH_SEARCH_FILE) : null
const SEARCH_ACCT = (() => {
  const i = SEARCH_ARG ? SEARCH_ARG.indexOf(':') : -1
  const head = i < 0 ? '' : SEARCH_ARG.slice(0, i)
  return (head.match(/@([a-z0-9-]+)$/) || [])[1] || ''
})()
const ACCOUNT_KEY = SEARCH_ACCT || CAPTURE_POOL?.account || ''

const accountsCfg = JSON.parse(readFileSync(join(process.env.MEDIA_HUB_USER_WORKSPACE || ROOT, 'config/accounts.json'), 'utf8'))
const acctEntry = ACCOUNT_KEY ? accountsCfg.find((a) => a.key === ACCOUNT_KEY) : null
if (ACCOUNT_KEY && !acctEntry) {
  console.log(`[bench] 账号「${ACCOUNT_KEY}」没在 config/accounts.json 添加`)
  process.exit(2)
}

let task
let page
if (acctEntry) {
  const { openAccountSpace, ensureAccountPage, prepareAccountPage } = await import(pathToFileURL(join(ROOT, 'scripts/ego-space.mjs')).href)
  task = await openAccountSpace(`benchmark-${SEARCH_ARG ? 'search' : 'capture'}`, acctEntry.key, {
    root: ROOT,
    profileName: acctEntry.nickname ? `${acctEntry.platform}·${acctEntry.nickname}` : '',
  })
  page = await ensureAccountPage(task)
  const seed = await prepareAccountPage(task, page, { accountKey: acctEntry.key, platform: acctEntry.platform, backend: acctEntry.backend, root: ROOT })
  console.log(`[bench] ${acctEntry.key} Profile：${seed.seeded ? `已播种 ${seed.source} ${seed.count} 条` : seed.reason}`)
} else {
  task = await taskSpace('benchmark-collect')
  
  page = (await task.pages()).find((p) => p.label === 'p1') || (await task.newPage())
}

const seen = indexed()
const allSaved = []



const SEARCH_SHOW = cfg.searchLimit ?? 5


function parseSearchArg(s) {
  const list = (t) => t.split(/[,，]/).map((x) => x.trim()).filter(Boolean)
  const all = (cfg.platforms || Object.keys(PLATFORMS)).filter((p) => PLATFORMS[p])
  const i = s.indexOf(':')
  if (i < 0) return { plats: all, kws: list(s) }
  const plats = list(s.slice(0, i).replace(/@[a-z0-9-]+$/, '')).filter((p) => PLATFORMS[p])
  return { plats: plats.length ? plats : all, kws: list(s.slice(i + 1)) }
}

if (SEARCH_ARG) {
  const { plats, kws } = parseSearchArg(SEARCH_ARG)
  plan(plats)
  
  const accByPlat = new Map()
  const avatarOf = new Map()
  const poolRows = () => {
    const rows = []
    for (const [platform, acc] of accByPlat) {
      const impl = PLATFORMS[platform]
      for (const a of byMaxLikes([...acc.values()]).slice(0, SEARCH_SHOW)) {
        rows.push({
          platform,
          uid: a.uid,
          nick: a.nick,
          url: impl.profileUrl(a.uid),
          
          href: a.href,
          avatarUrl: a.avatar,
          avatar: avatarOf.get(`${platform}/${a.uid}`) || '',
          topLikes: Math.max(0, ...a.likes),
          hits: a.likes.length,
          keywords: [...a.keywords],
          already: seen.has(`${platform}:${a.uid}`),
          captured: false,
        })
      }
    }
    return rows.sort((x, y) => y.topLikes - x.topLikes || y.hits - x.hits)
  }
  
  async function flush() {
    for (const [platform, acc] of accByPlat) {
      for (const a of byMaxLikes([...acc.values()]).slice(0, SEARCH_SHOW)) {
        const key = `${platform}/${a.uid}`
        if (!avatarOf.has(key)) avatarOf.set(key, await downloadPreviewAvatar(a.avatar, platform, a.uid))
      }
    }
    writeSearchJson(
      {
        at: new Date().toISOString(),
        keywords: kws,
        platforms: plats,
        account: ACCOUNT_KEY,
        minFollowers: cfg.minFollowers ?? 0,
        rows: poolRows(),
      },
      BENCH_SEARCH_FILE,
    )
  }

  let blockedAll = true
  for (const platform of plats) {
    if (stopRequested()) break
    const impl = PLATFORMS[platform]
    const acc = accByPlat.get(platform) || new Map()
    accByPlat.set(platform, acc)
    let blocked = 0
    for (const [ki, kw] of kws.entries()) {
      if (stopRequested()) break
      progress(platform, '搜索关键词', ki + 1, kws.length, kw)
      let rows = []
      try {
        rows = await impl.candidates(page, kw)
      } catch (e) {
        blocked++
        console.log(`[bench:search] ${impl.label} ${kw} 的结果没出现：${String(e.message || e).slice(0, 80)}`)
        continue
      }
      blockedAll = false
      for (const r of rows) {
        const a = acc.get(r.uid) || { uid: r.uid, nick: r.nick, href: r.href || '', avatar: '', likes: [], keywords: new Set() }
        if (r.likes !== undefined) a.likes.push(toNum(r.likes))
        if (!a.avatar && r.avatar) a.avatar = r.avatar
        
        if (r.href && !String(a.href).includes('xsec_token') && String(r.href).includes('xsec_token')) a.href = r.href
        a.keywords.add(kw)
        acc.set(r.uid, a)
      }
      console.log(`[bench:search] ${impl.label} ${kw} → ${rows.length} 条命中，累计候选 ${acc.size} 个账号`)
      await flush()
      
      if (acc.size >= SEARCH_SHOW) break
    }
    
    step(platform, blocked === kws.length && !acc.size ? 'error' : 'ok', {
      note: blocked === kws.length && !acc.size ? `${blocked} 个关键词的结果始终没出现（登录信息失效或被风控）` : '',
    })
  }
  const rows = poolRows()
  console.log(`[bench:search] ${kws.join('、')} → 候选 ${rows.length} 个账号（每平台最多 ${SEARCH_SHOW} 个）`)
  if (blockedAll && !rows.length) {
    console.log(`${plats.map((p) => PLATFORMS[p].label).join('、')}的结果始终没出现（登录信息失效或被风控）`)
    process.exitCode = 2
  }
  
  if (stopRequested() && process.exitCode !== 2) process.exitCode = 3
  await task.finish({ keep: [] })
  process.exit(process.exitCode || 0)
}

if (CAPTURE_ARG) {
  const pool = CAPTURE_POOL
  const ids = CAPTURE_ARG.split(',').map((s) => s.trim()).filter(Boolean)
  const chosen = ids.map((id) => (pool?.rows || []).find((r) => `${r.platform}:${r.uid}` === id)).filter(Boolean)
  if (!chosen.length) {
    console.log('界面上挑的那几个不在备选里了，重新搜一轮再收')
    process.exitCode = 1
    await task.finish({ keep: [] })
    process.exit(process.exitCode || 0)
  }
  let saved = 0
  let dup = 0
  let failed = 0
  for (const [i, row] of chosen.entries()) {
    if (stopRequested()) break
    progress(row.platform, '读取主页', i + 1, chosen.length, row.nick)
    const key = `${row.platform}:${row.uid}`
    
    if (seen.get(key) && !seen.get(key).archived) {
      dup++
      row.captured = true
      continue
    }
    const impl = PLATFORMS[row.platform]
    try {
      
      const d = await readProfile(impl, page, impl.visitUrl({ uid: row.uid, href: row.href }), {
        nick: row.nick, avatarUrl: row.avatarUrl, platform: row.platform, uid: row.uid,
      })
      const r = writeBenchmarkMd({
        url: impl.profileUrl(row.uid),
        nickname: d.nick || row.nick,
        why: `人工挑入（${TODAY}）：命中「${(row.keywords || []).join('、')}」`,
      })
      applyReadings({ file: join(ROOT, r.rel), uid: row.uid, platform: row.platform }, { ...d, keywords: row.keywords })
      row.captured = true
      saved++
      console.log(`[bench:添加对标账号] ${d.nick || row.uid}：${fmt(d.fans)}粉 · 最高${fmt(d.top)}赞 · ${d.days}天前更新 · 分 ${d.score}`)
    } catch (e) {
      const msg = String(e.message || e)
      if (/已经在对标列表里/.test(msg)) { dup++; row.captured = true; continue }
      failed++
      console.log(`[bench:添加对标账号] ${row.nick || row.uid} 添加失败：${msg.slice(0, 90)}`)
      
      if (failed >= 2) { console.log('[bench:添加对标账号] 连续两个主页取不到数据，停止添加剩余账号'); break }
    }
  }
  if (pool) writeSearchJson(pool, BENCH_SEARCH_FILE)
  console.log(`[bench:capture] 挑中 ${chosen.length} 个 → 添加 ${saved} 个${dup ? ` · 库里已有 ${dup} 个` : ''}`)
  if (stopRequested() && process.exitCode !== 2) process.exitCode = 3
  await task.finish({ keep: [] })
  process.exit(process.exitCode || 0)
}

const benchPlan = (cfg.platforms || ['xiaohongshu']).filter((p) => {
  if (PLATFORMS[p]) return true
  console.log(`[bench] 不认识的平台 ${p}，跳过`)
  return false
})
plan(benchPlan)
for (const [pi, platform] of benchPlan.entries()) {
  const impl = PLATFORMS[platform]
  if (skipUnlessWanted(platform)) continue
  if (stopRequested()) break
  progress(platform, '汇总账号', pi + 1, benchPlan.length)
  if (REFILL_ONLY) console.log(`[bench:${impl.label}] 只补头像：本轮不搜新号、不添加`)

  
  const pool = new Map()
  for (const kw of REFILL_ONLY ? [] : cfg.keywords || []) {
    try {
      const rows = await impl.candidates(page, kw)
      for (const r of rows) {
        const a = pool.get(r.uid) || { uid: r.uid, nick: r.nick, href: r.href || '', desc: r.desc || '', avatar: '', fans: toNum(r.fans), likes: [], keywords: new Set() }
        if (r.likes !== undefined) a.likes.push(toNum(r.likes))
        if (!a.fans && r.fans) a.fans = toNum(r.fans)
        if (!a.desc && r.desc) a.desc = r.desc
        if (!a.avatar && r.avatar) a.avatar = r.avatar
        if (r.href && !a.href.includes('xsec_token') && r.href.includes('xsec_token')) a.href = r.href
        a.keywords.add(kw)
        pool.set(r.uid, a)
      }
      console.log(`[bench:${impl.label}] ${kw} → ${rows.length} 条命中，累计候选 ${pool.size}`)
    } catch (e) {
      console.log(`[bench:${impl.label}] ${kw} 抓取失败：${String(e.message || e).slice(0, 80)}`)
    }
  }

  
  
  const ranked = byMaxLikes([...pool.values()].filter((a) => !seen.has(`${platform}:${a.uid}`)))
  const visits = REFILL_ONLY ? [] : ranked.slice(0, VISITS)
  console.log(`[bench:${impl.label}] 候选 ${pool.size} 人 → 未添加可访 ${ranked.length} 人 → 本轮访问 ${visits.length} 个主页`)

  const scored = []
  let miss = 0
  for (const c of visits) {
    try {
      await page.goto(impl.visitUrl(c), impl.gotoOpts)
      try {
        await impl.ready(page, c)
      } catch {
        console.log(`[bench:${impl.label}] ${c.nick || c.uid} 主页没加载出读数（风控或登录信息失效），跳过`)
        continue
      }
      const p = await impl.profile(page, c)
      
      const avatarUrl = (await impl.avatar(page).catch(() => '')) || c.avatar || ''
      const notes = (p.notes || []).slice(0, SAMPLE).map((n) => ({
        title: n.title, likes: toNum(n.likes),
        time: n.time || impl.lastPublishTs?.(n) || 0,
      }))
      
      
      if (!notes.length || !toNum(p.fans)) {
        miss += 1
        console.log(`[bench:${impl.label}] ${c.nick || c.uid} 未读取到${toNum(p.fans) ? '作品列表' : '粉丝数'}（风控页或页面没加载完）`)
        if (miss >= 2) { console.log(`[bench:${impl.label}] 连续两个主页取不到数据，停止访问该平台剩余候选`); break }
        continue
      }
      miss = 0

      const likes = notes.map((n) => n.likes)
      const lastTime = Math.max(0, ...notes.map((n) => n.time || 0))
      const days = lastTime ? Math.floor((Date.now() - lastTime) / 86400000) : 999
      const fans = toNum(p.fans)
      const top = Math.max(0, ...likes)
      const med = median(likes)

      const score = scoreOf({ fans, top, med, days })

      const rejected = []
      if (fans < (cfg.minFollowers ?? 0)) rejected.push(`粉丝 ${fmt(fans)} < 门槛 ${fmt(cfg.minFollowers)}`)
      if (days > (cfg.maxInactiveDays ?? 999)) rejected.push(`${days} 天未更新 > ${cfg.maxInactiveDays} 天`)
      if (top < (cfg.minRecentTopLikes ?? 0)) rejected.push(`近 ${notes.length} 条最高 ${fmt(top)} 赞 < ${fmt(cfg.minRecentTopLikes)}`)

      scored.push({
        uid: c.uid, keywords: [...c.keywords], score, rejected,
        nickname: c.nick, accountId: String(p.accountId || ''),
        desc: p.desc || c.desc || '', ip: p.ip || '',
        avatar: avatarUrl,
        fans, likesCollects: toNum(p.likesCollects), works: p.works || '', top, med, days,
        sampleCount: notes.length,
        notes: [...notes].sort((a, b) => b.likes - a.likes).slice(0, 5),
      })
      console.log(`[bench:${impl.label}] ${c.nick || c.uid}：${fmt(fans)}粉 · 最高${fmt(top)}赞 · ${days}天前更新 · 分 ${score}${rejected.length ? ' ✗ ' + rejected.join('；') : ''}`)
      if (scored.filter((s) => !s.rejected.length).length >= PER_PLATFORM) {
        console.log(`[bench:${impl.label}] 已过门槛 ${PER_PLATFORM} 个，停止访问剩余候选`)
        break
      }
    } catch (e) {
      console.log(`[bench:${impl.label}] ${c.nick || c.uid} 主页抓取失败：${String(e.message || e).slice(0, 80)}`)
    }
  }

  
  const picked = scored.filter((s) => !s.rejected.length).sort((a, b) => b.score - a.score).slice(0, PER_PLATFORM)
  const dir = join(OUT_DIR, platform)
  mkdirSync(dir, { recursive: true })
  for (const s of picked) {
    const slug = (s.nickname || s.uid).replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40)
    const file = join(dir, `${slug}.md`)
    if (existsSync(file)) { console.log(`[bench:${impl.label}] 同名记录已存在，跳过：${slug}.md`); continue }
    const position = (s.desc.split(/[\n|｜]/).find((l) => l.trim()) || '').trim().slice(0, 50)
    const avatarPath = await downloadAvatar(s.avatar, platform, s.uid)
    writeFileSync(file, `---
nickname: ${s.nickname}
userId: ${s.uid}
platform: ${platform}
url: ${impl.profileUrl(s.uid)}
accountId: ${yaml(s.accountId)}
ipLocation: ${s.ip}
desc: ${yaml(s.desc)}
position: ${position || ''}
why: 自动选入（${TODAY}）：命中「${s.keywords.join('、')}」
source: auto
capturedAt: ${TODAY}
followers: ${s.fans}
likesCollects: ${s.likesCollects}
${s.works ? `works: ${toNum(s.works)}\n` : ''}recentSample: ${s.sampleCount}
recentTopLikes: ${s.top}
recentMedianLikes: ${s.med}
lastPublishDays: ${s.days}
matchedKeywords: ${s.keywords.join(', ')}
score: ${s.score}
avatar: ${avatarPath}
---

## 数据快照

<!-- 自动采集只在添加当天写一行；老账号的数据由人工复查时追加 -->

- ${TODAY}：粉丝 ${fmt(s.fans)} · ${s.works ? `作品 ${s.works} 条 · ` : ''}获赞 ${fmt(s.likesCollects)} · 近 ${s.sampleCount} 条最高 ${fmt(s.top)} 赞（中位 ${fmt(s.med)}）· 最近发布 ${age(s.days)}

## 值得偷的模式

<!-- 自动线只留证据（高赞作品标题），做法与模式由人工复盘时提炼 -->

${s.notes.map((n) => `- 「${n.title}」${fmt(n.likes)} 赞`).join('\n')}
`)
    allSaved.push({ platform: impl.label, nickname: s.nickname, fans: s.fans, top: s.top, score: s.score, file: `${platform}/${slug}.md` })
  }
  console.log(`[bench:${impl.label}] 打分 ${scored.length} 人 → 过门槛 ${picked.length} 人`)

  
  
  
  const pending = [...seen.values()].filter((r) => r.platform === platform && !r.archived && !r.avatar)
  let refilled = 0
  for (const rec of pending.slice(0, REFILL_LIMIT)) {
    const c = pool.get(rec.uid)
    try {
      await page.goto(c ? impl.visitUrl(c) : rec.url, impl.gotoOpts)
      await impl.ready(page, c || { nick: '' })
      const url = (await impl.avatar(page).catch(() => '')) || (c && c.avatar) || ''
      const path = await downloadAvatar(url, platform, rec.uid)
      if (path && patchFrontmatter(rec.file, 'avatar', path)) {
        rec.avatar = path
        refilled++
      } else {
        console.log(`[bench:${impl.label}] 头像未获取到（${url ? '下载失败' : '页面未提供出像'}）：${rec.uid}`)
      }
    } catch (e) {
      console.log(`[bench:${impl.label}] ${rec.uid} 补头像失败：${String(e.message || e).slice(0, 80)}`)
    }
  }
  if (pending.length) console.log(`[bench:${impl.label}] 待补头像 ${pending.length} 个 → 本轮补成 ${refilled} 个`)
  step(platform, 'ok', { count: picked.length })
}

console.log(`[bench] 本轮新添加 ${allSaved.length} 个`)
for (const s of allSaved) console.log(`  · [${s.platform}] ${s.nickname}｜${fmt(s.fans)}粉｜${fmt(s.top)}赞｜分 ${s.score}｜${s.file}`)
if (!allSaved.length) console.log('[bench] 今天没有新账号过门槛（多为已添加或粉丝/活跃不达标），属正常，不要放宽门槛重试')
if (stopRequested()) process.exitCode = 3
await task.finish({ keep: [] })
