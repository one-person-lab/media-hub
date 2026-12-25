
const fs = await import('node:fs/promises')
const { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } = await import('node:fs')
const { join, basename } = await import('node:path')

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()

const { step, progress, plan, stopRequested, skipUnlessWanted } = await import(`file://${ROOT}/scripts/sync-step.mjs`)
const { openAccountSpace, ensureAccountPage, prepareAccountPage } = await import(`file://${ROOT}/scripts/ego-space.mjs`)
const { localDay } = await import(`file://${ROOT}/scripts/day-core.mjs`)
const { cleanAlbums } = await import(`file://${ROOT}/scripts/favorites-config-core.mjs`)
const { notePublishedAt, douyinPublishedAt } = await import(`file://${ROOT}/scripts/collect-note-core.mjs`)
const cfg = JSON.parse(readFileSync(join(ROOT, 'config/favorites.json'), 'utf8'))
const OUT_DIR = join(ROOT, 'content/Inbox/采集笔记/收藏')

const TODAY = localDay()
const MAX_SCROLL = cfg.maxScrollRounds ?? 30

const KNOWN_STREAK = cfg.knownStreak ?? 5
const ALBUMS = cleanAlbums(cfg.albums)


const SELF = new Set(
  JSON.parse(readFileSync(join(process.env.MEDIA_HUB_USER_WORKSPACE || ROOT, 'config/accounts.json'), 'utf8'))
    .map((a) => a.nickname)
    .filter(Boolean),
)


function existingNoteIds() {
  const ids = new Set()
  const scan = (dir) => {
    if (!existsSync(dir)) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) scan(p)
      else if (e.name.endsWith('.md')) {
        ids.add(basename(e.name, '.md'))
        for (const m of readFileSync(p, 'utf8').matchAll(/\/(?:explore|note|video|item)\/([0-9a-f]{16,}|\d{15,})/g)) ids.add(m[1])
      }
    }
  }
  scan(join(ROOT, 'content/Inbox/采集笔记'))
  scan(join(ROOT, 'content/Inbox/爆款采集'))
  return ids
}

const y = (v) => JSON.stringify(String(v ?? ''))


function matchAlbums(items) {
  const hit = items.filter((it) => ALBUMS.includes(it.name))
  const missing = ALBUMS.filter((n) => !items.some((it) => it.name === n))
  return { hit, missing, all: items.map((it) => it.name) }
}


async function saveCover(url, id, referer) {
  if (!url) return ''
  try {
    const res = await fetch(url.replace(/^http:/, 'https:'), { headers: { 'User-Agent': 'Mozilla/5.0', Referer: referer } })
    if (!res.ok) return ''
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length < 500) return ''
    const ext = buf.slice(0, 4).toString('ascii') === 'RIFF' ? 'webp' : buf[0] === 0x89 ? 'png' : 'jpg'
    mkdirSync(join(ROOT, 'public/inspiration'), { recursive: true })
    await fs.writeFile(join(ROOT, 'public/inspiration', `fav-${id}.${ext}`), buf)
    return `/inspiration/fav-${id}.${ext}`
  } catch {
    return ''
  }
}


function cardMd(r, platform) {
  const title = `${r.title}`.replace(/\s+/g, ' ').trim().slice(0, 80) || r.title
  const likes = r.likes || ''
  const collects = r.collects || ''
  const desc = `${r.desc || ''}`.replace(/\s+/g, ' ').trim()
  const tags = (r.tags || []).map((t) => `#${t}`)
  const fm = [
    `noteId: ${r.id}`,
    `platform: ${platform}`,
    `format: ${r.format}`,
    `title: ${y(title)}`,
    desc ? `desc: ${y(desc)}` : '',
    tags.length ? `tags: ${tags.join(' ')}` : '',
    `author: ${y(r.author)}`,
    'source: favorite',
    `album: ${y(r.album)}`,
    `url: ${y(r.link)}`,
    `collected: ${TODAY}`,
    
    `favOrder: ${r.rank}`,
    r.publishedAt ? `publishedAt: ${r.publishedAt}` : '',
    r.cover ? `coverImage: ${r.cover}` : '',
    'noteData:',
    `  likes: ${y(likes)}`,
    `  collects: ${y(collects)}`,
    `  comments: ${y(r.comments || '')}`,
  ].filter(Boolean)
  return `---
${fm.join('\n')}
---

# ${title}

> ${platform}收藏 · 专辑「${r.album}」· 搬回于 ${TODAY} · @${r.author}${likes ? ` · ${likes} 赞` : ''}
> 原帖：${r.link}

<!-- 收藏笔记：只到索引 -->
`
}




function restampOrder(file, rank) {
  const md = readFileSync(file, 'utf8')
  const next = /^favOrder:.*$/m.test(md)
    ? md.replace(/^favOrder:.*$/m, `favOrder: ${rank}`)
    : md.replace(/^(collected: .*[^\n]*)$/m, `$1\nfavOrder: ${rank}`)
  if (next !== md) writeFileSync(file, next)
}


function bumpUnseenOrder(platformLabel, touchedIds, inserted) {
  if (inserted <= 0) return
  const dir = join(OUT_DIR, platformLabel)
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue
    const id = basename(name, '.md')
    if (touchedIds.has(id)) continue
    const file = join(dir, name)
    const md = readFileSync(file, 'utf8')
    const m = md.match(/^favOrder:\s*(\d+)\s*$/m)
    if (!m) continue
    restampOrder(file, Number(m[1]) + inserted)
  }
}


function hitKnownStreak(items, idOf, authorOf, knownIds) {
  if (!knownIds.size) return false
  let streak = 0
  for (const it of items) {
    if (SELF.has(authorOf(it))) continue
    if (knownIds.has(idOf(it))) {
      if (++streak >= KNOWN_STREAK) return true
    } else {
      streak = 0
    }
  }
  return false
}

const HOOK = `(() => {
  if (window.__favHooked) return
  window.__favHooked = 1
  window.__api = []
  const push = (u, resp) => {
    try {
      if (typeof resp !== 'string' || resp.charCodeAt(0) !== 123) return
      window.__api.push({ url: String(u), body: resp })
    } catch (e) {}
  }
  const oF = window.fetch
  window.fetch = async function (i) {
    const u = typeof i === 'string' ? i : i && i.url
    const r = await oF.apply(this, arguments)
    try { const c = r.clone(); c.text().then((t) => push(u, t)) } catch (e) {}
    return r
  }
  const oX = XMLHttpRequest.prototype.open
  const oS = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (m, u) { this.__u = u; return oX.apply(this, arguments) }
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', () => { try { push(this.__u, this.responseText) } catch (e) {} })
    return oS.apply(this, arguments)
  }
})()`


async function openSpace(name) {
  const hit = (await listTaskSpaces()).find((s) => s.name === name)
  if (!hit) return await taskSpace(name)
  console.log(`[fav] 认领已存在的空间「${name}」(id ${hit.id}, ownership ${hit.ownership})`)
  try {
    return await claimTaskSpace(hit.id)
  } catch {
    return await takeOverTaskSpace(hit.id)
  }
}

const PLATFORM_CN = { xiaohongshu: '小红书', douyin: '抖音' }
const accountsCfg = JSON.parse(readFileSync(join(process.env.MEDIA_HUB_USER_WORKSPACE || ROOT, 'config/accounts.json'), 'utf8'))
const accountOf = (key) => accountsCfg.find((a) => a.platform === PLATFORM_CN[key]) || null

let task = null
let page = null

async function openPlatformSpace(key) {
  const acct = accountOf(key)
  if (!acct) {
    task = await openSpace('favorites-collect')
    page = (await task.pages()).find((p) => p.label === 'p1') || (await task.newPage())
    await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: HOOK })
    return { acct: null, seed: null }
  }
  task = await openAccountSpace('favorites', acct.key, {
    root: ROOT,
    profileName: acct.nickname ? `${acct.platform}·${acct.nickname}` : '',
  })
  page = await ensureAccountPage(task)
  const seed = await prepareAccountPage(task, page, {
    accountKey: acct.key, platform: acct.platform, backend: acct.backend, root: ROOT,
  })
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: HOOK })
  return { acct, seed }
}


const readResponses = (pattern) =>
  page.evaluate(
    (src) => {
      const re = new RegExp(src)
      const out = []
      for (const a of window.__api || []) {
        if (!re.test(a.url)) continue
        try {
          out.push(JSON.parse(a.body))
        } catch (e) {}
      }
      return out
    },
    pattern.source,
  )


async function drain(pattern, listOf, idOf, authorOf, label, knownIds) {
  const seen = new Map()
  let responded = false
  let prev = 0
  let stalled = 0
  
  const spot = await page.evaluate(() => ({ x: Math.round(innerWidth * 0.6), y: Math.round(innerHeight * 0.7) }))
  await page.mouse.move(spot.x, spot.y, { label: `hover ${label} list` })
  for (let i = 0; i < MAX_SCROLL; i++) {
    const before = (await readResponses(pattern)).length
    await page.mouse.wheel(0, 8000, { label: `load more ${label}` })
    
    for (let waited = 0; waited < 2000; waited += 250) {
      await page.waitForTimeout(250)
      if ((await readResponses(pattern)).length > before) break
    }
    for (const j of await readResponses(pattern)) {
      responded = true
      for (const it of listOf(j)) {
        const id = idOf(it)
        if (id && !seen.has(id)) seen.set(id, it)
      }
    }
    const items = [...seen.values()]
    if (hitKnownStreak(items, idOf, authorOf, knownIds)) break
    if (seen.size === prev) {
      if (++stalled >= 3) break
    } else {
      stalled = 0
      prev = seen.size
    }
  }
  return { items: [...seen.values()], responded }
}


function readBoards() {
  const text = document.body?.innerText || ''
  if (text.includes('电脑设备登录超限')) return { error: '电脑设备登录超限，请重新登录' }
  if (text.includes('手机号登录') && text.includes('获取验证码')) return { error: '小红书未登录，请扫码登录' }
  const unwrap = (o) => (o && typeof o === 'object' && ('_rawValue' in o || '_value' in o) ? unwrap(o._rawValue ?? o._value) : o)
  const list = unwrap(unwrap(window.__INITIAL_STATE__?.board)?.userBoardList)
  return Array.isArray(list) && list.length ? { boards: list.map((b) => ({ name: b.name, id: b.id })) } : null
}


async function readBoardNotes(boardId, knownIds) {
  const seen = new Map()
  let prev = 0
  let stalled = 0
  const idOf = (n) => n.noteId
  const authorOf = (n) => n.user?.nickName || ''
  const read = () =>
    page.evaluate(
      (id) => {
        const u = (o) => (o && typeof o === 'object' && ('_rawValue' in o || '_value' in o) ? u(o._rawValue !== undefined ? o._rawValue : o._value) : o)
        const st = window.__INITIAL_STATE__
        if (!st) return []
        const map = u(st.board && st.board.boardFeedsMap) || {}
        const v = u(map[id])
        return v && Array.isArray(v.notes) ? v.notes : []
      },
      boardId,
    )
  const spot = await page.evaluate(() => ({ x: Math.round(innerWidth * 0.6), y: Math.round(innerHeight * 0.7) }))
  await page.mouse.move(spot.x, spot.y, { label: 'hover xhs board list' })
  for (let i = 0; i < MAX_SCROLL; i++) {
    for (const n of await read()) if (n.noteId && !seen.has(n.noteId)) seen.set(n.noteId, n)
    const items = [...seen.values()]
    if (hitKnownStreak(items, idOf, authorOf, knownIds)) break
    if (seen.size === prev) {
      if (++stalled >= 2) break
    } else {
      stalled = 0
      prev = seen.size
    }
    await page.mouse.wheel(0, 8000, { label: 'load more xhs board' })
    await page.waitForTimeout(1500)
  }
  return [...seen.values()]
}

const xhsRow = (n, album) => ({
  id: n.noteId,
  title: (n.displayTitle || '').trim() || '（无标题）',
  author: n.user?.nickName || '',
  likes: n.interactInfo?.likedCount ?? '',
  collects: n.interactInfo?.collectedCount ?? '',
  format: n.type === 'video' ? 'video' : 'image',
  publishedAt: notePublishedAt(n.noteId),
  coverUrl: n.cover?.urlDefault || n.cover?.urlPre || n.cover?.infoList?.[1]?.url || n.cover?.infoList?.[0]?.url || '',
  
  link: `https://www.xiaohongshu.com/explore/${n.noteId}${n.xsecToken ? `?xsec_token=${encodeURIComponent(n.xsecToken)}&xsec_source=pc_user` : ''}`,
  album,
})

const dyRow = (v, album) => {
  const isImage = (v.images || []).length > 0
  
  const count = (n) => (Number(String(n ?? '').replace(/[^\d.]/g, '')) > 1e8 ? '' : n ?? '')
  
  const head = (v.desc || '').trim().split(/[\s。！!？?；;]+/)[0] || ''
  
  const tags = [
    ...(v.textExtra || []).map((t) => t?.hashtag_name || '').filter(Boolean),
    ...[...new Set((v.desc || '').match(/#[^\s#]+/g) || [])].map((s) => s.slice(1)),
  ]
  return {
    id: v.aweme_id,
    title: (head.length >= 4 ? head : (v.desc || '').replace(/\s+/g, ' ').trim().slice(0, 40)) || '（无标题）',
    desc: (v.desc || '').replace(/\s+/g, ' ').trim(),
    tags: [...new Set(tags)],
    author: v.author?.nickname || '',
    likes: count(v.statistics?.digg_count),
    collects: count(v.statistics?.collect_count),
    comments: count(v.statistics?.comment_count),
    format: isImage ? 'image' : 'video',
    publishedAt: douyinPublishedAt(v.aweme_id),
    coverUrl: isImage ? v.images[0]?.url_list?.[0] || '' : v.video?.cover?.url_list?.[0] || '',
    link: `https://www.douyin.com/${isImage ? 'note' : 'video'}/${v.aweme_id}`,
    album,
  }
}

const known = existingNoteIds()

const PLATFORMS = {
  xiaohongshu: {
    label: '小红书',
    referer: 'https://www.xiaohongshu.com/',
    async collect() {
      await page.goto(`https://www.xiaohongshu.com/user/profile/${cfg.xiaohongshuUserId}?tab=fav&subTab=board`, { waitUntil: 'commit' })
      const wait = (check, timeout) => page.waitForFunction(check, undefined, { timeout }).catch((error) => {
        if (!/timeout|timed out/i.test(error.message)) throw error
      })
      await wait(readBoards, 25000)
      let result = await page.evaluate(readBoards)
      if (result?.error?.includes('未登录')) {
        
        await wait(() => document.body?.innerText.includes('电脑设备登录超限'), 3000)
        result = await page.evaluate(readBoards)
      }
      if (result?.error) throw new Error(result.error)
      if (!result?.boards) throw new Error('小红书收藏专辑列表读取失败')
      const { boards } = result
      const { hit, missing, all } = matchAlbums(boards)
      if (!hit.length) throw new Error(`要采集的专辑（${ALBUMS.join('、')}）在小红书上未找到，专辑页上现有的是：${all.join('、')}`)
      const rows = []
      for (const b of hit) {
        await page.goto(`https://www.xiaohongshu.com/board/${b.id}?source=web_user_page`, { waitUntil: 'commit' })
        await page.waitForFunction((id) => {
          const u = (o) => (o && typeof o === 'object' && ('_rawValue' in o || '_value' in o) ? u(o._rawValue !== undefined ? o._rawValue : o._value) : o)
          const st = window.__INITIAL_STATE__
          if (!st) return false
          const map = u(st.board && st.board.boardFeedsMap) || {}
          const v = u(map[id])
          return !!(v && Array.isArray(v.notes))
        }, b.id, { timeout: 25000 })
        rows.push(...(await readBoardNotes(b.id, known)).map((n) => xhsRow(n, b.name)))
      }
      return { rows, missing }
    },
  },

  douyin: {
    label: '抖音',
    referer: 'https://www.douyin.com/',
    async collect() {
      await page.goto('https://www.douyin.com/user/self?showSubTab=favorite_folder&showTab=favorite_collection', { waitUntil: 'commit' })
      await page.waitForFunction(() => (window.__api || []).some((a) => /collects\/list/.test(a.url)), undefined, { timeout: 30000 })
      
      const { items: folders, responded } = await drain(
        /collects\/list/,
        (j) => j.collects_list || [],
        (c) => c.collects_id_str,
        () => '',
        'dy folders',
        new Set(),
      )
      
      if (!responded) throw new Error('收藏夹清单接口一次都没回应')
      const { hit, missing } = matchAlbums(folders.map((c) => ({ name: c.collects_name, id: c.collects_id_str })))
      if (!hit.length) throw new Error(`名单里的收藏夹（${ALBUMS.join('、')}）在抖音上都没有，收藏夹页上有的是：${folders.map((c) => c.collects_name).join('、') || '一个也没有'}`)
      const rows = []
      for (const f of hit) {
        
        const spot = await page.evaluate((nm) => {
          const leaf = [...document.querySelectorAll('p,span,div')].filter((e) => !e.children.length && (e.textContent || '').trim() === nm)
          if (!leaf.length) return null
          leaf[0].scrollIntoView({ block: 'center' })
          const r = leaf[0].getBoundingClientRect()
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
        }, f.name)
        if (spot) await page.mouse.click(spot.x, spot.y, { label: `open dy folder ${f.name}` })
        
        await page.waitForFunction(
          (fid) => (window.__api || []).some((a) => a.url.includes(`collects_id=${fid}&`)),
          f.id,
          { timeout: 5000 },
        ).catch(() => {})
        const { items } = await drain(
          new RegExp(`collects/video/list.*collects_id=${f.id}&`),
          (j) => j.aweme_list || [],
          (v) => v.aweme_id,
          (v) => v.author?.nickname || '',
          `dy ${f.name}`,
          known,
        )
        rows.push(...items.map((v) => dyRow(v, f.name)))
      }
      return { rows, missing }
    },
  },
}



const report = []
plan((cfg.platforms || Object.keys(PLATFORMS)).filter((k) => PLATFORMS[k]))

const tally = { added: 0, existing: 0, failed: 0, total: 0 }
let failed = 0
for (const key of cfg.platforms || Object.keys(PLATFORMS)) {
  const impl = PLATFORMS[key]
  if (!impl) continue
  if (skipUnlessWanted(key)) continue
  if (stopRequested()) break
  let rows
  let missing
  progress(key, '打开浏览器')
  try {
    const { acct, seed } = await openPlatformSpace(key)
    if (acct && seed) {
      console.log(`[fav:${impl.label}] ${acct.key} Profile：${seed.seeded ? `已播种 ${seed.source} ${seed.count} 条` : seed.reason}`)
    }
  } catch (e) {
    failed++
    tally.failed++
    step(key, 'error', { note: `无法打开这个账号的浏览器：${String(e.message || e).slice(0, 140)}` })
    console.log(`[fav:${impl.label}] 无法打开浏览器：${String(e.message || e).slice(0, 200)}`)
    continue
  }
  progress(key, '读取收藏')
  
  const knownAtStart = new Set(known)
  try {
    ;({ rows, missing } = await impl.collect())
  } catch (e) {
    failed++
    tally.failed++
    step(key, 'error', { note: String(e.message || e).slice(0, 160) })
    console.log(`[fav:${impl.label}] ${String(e.message || e).slice(0, 200)}`)
    await task.finish({ keep: [] })
    continue
  }
  tally.total += rows.length

  let mine = 0
  let dup = 0
  let noCover = 0
  const saved = []
  const touched = new Set()
  
  rows.forEach((r, i) => (r.rank = i))
  for (const r of rows) {
    if (SELF.has(r.author)) {
      mine++
      continue
    }
    if (known.has(r.id)) {
      dup++
      tally.existing++
      
      const existed = join(OUT_DIR, impl.label, `${r.id}.md`)
      if (existsSync(existed)) {
        restampOrder(existed, r.rank)
        touched.add(r.id)
      }
      continue
    }
    progress(key, '导入收藏', r.rank + 1, rows.length, r.title, { ...tally })
    r.cover = await saveCover(r.coverUrl, r.id, impl.referer)
    if (!r.cover) {
      noCover++
      tally.failed++
      continue
    }
    mkdirSync(join(OUT_DIR, impl.label), { recursive: true })
    const file = join(OUT_DIR, impl.label, `${r.id}.md`)
    await fs.writeFile(file, cardMd(r, impl.label))
    known.add(r.id)
    touched.add(r.id)
    saved.push(r)
    tally.added++
  }
  progress(key, '导入收藏', rows.length, rows.length, '', { ...tally })
  
  const inserted = rows.filter((r) => !knownAtStart.has(r.id)).length
  bumpUnseenOrder(impl.label, touched, inserted)
  const albumLine = [...new Set(rows.map((r) => r.album))].map((n) => `${n} ${rows.filter((r) => r.album === n).length}`).join('、')
  console.log(
    `[fav:${impl.label}] 专辑「${albumLine || '空'}」→ 自己的 ${mine}、已入库 ${dup}${noCover ? `、未获取到封面 ${noCover}` : ''} → 新入库 ${saved.length} 条（只到封面，源料后台补）`,
  )
  for (const r of saved) {
    console.log(`  · ${r.likes ? `${r.likes} 赞 | ` : ''}@${r.author} | ${r.title.slice(0, 30)}`)
  }
  report.push({ platform: impl.label, total: rows.length, saved: saved.length })
  step(key, 'ok', { count: saved.length, ...(missing.length ? { note: `「${missing.join('、')}」暂不支持同步收藏` } : {}) })
  
  await task.finish({ keep: [] })
}

if (!report.length) console.log('[fav] 两个平台都没取到数据，本轮没有新内容入库。')


if (failed) process.exitCode = 2
