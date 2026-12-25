
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, readdirSync, copyFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()

const { notePublishedAt, douyinPublishedAt } = await import(
  pathToFileURL(join(ROOT, 'scripts/collect-note-core.mjs')).href
)
const { localDay } = await import(pathToFileURL(join(ROOT, 'scripts/day-core.mjs')).href)
const { heatScore } = await import(pathToFileURL(join(ROOT, 'scripts/viral-heat-core.mjs')).href)
const { captureNoteSource } = await import(pathToFileURL(join(ROOT, 'scripts/note-source-core.mjs')).href)
const { faceCloseup, frameSamples, frameDir } = await import(pathToFileURL(join(ROOT, 'scripts/face-core.mjs')).href)
const { nightlyAccountFor } = await import(pathToFileURL(join(ROOT, 'scripts/viral-account-core.mjs')).href)
const { egoProfileBinding } = await import(pathToFileURL(join(ROOT, 'scripts/ego-profiles.mjs')).href)

const { step, progress, plan, stopRequested, skipUnlessWanted, writeSearchJson, readSearchJson } = await import(
  pathToFileURL(join(ROOT, 'scripts/sync-step.mjs')).href
)
const cfg = JSON.parse(readFileSync(join(ROOT, 'config/viral.json'), 'utf8'))
const OUT_DIR = join(ROOT, 'content/Inbox/爆款采集')

const FAV_DIR = join(ROOT, 'content/Inbox/采集笔记/收藏')
const COVER_DIR = join(ROOT, 'public/viral')

const TODAY = localDay()


const MIN_LIKES = cfg.minLikes ?? 10000

const WITHIN_DAYS = cfg.withinDays ?? 90
const CUTOFF = localDay(Date.now() - WITHIN_DAYS * 86400000)

const PER_PLATFORM = cfg.dailyLimitPerPlatform ?? 5

const SCROLL_ROUNDS = cfg.scrollRounds ?? 3

const MIN_COMMENTS = cfg.minComments ?? 0

const SKIP_FACES = cfg.skipFaces !== false


function toNum(s) {
  const t = String(s ?? '').trim()
  const m = t.match(/([\d.]+)\s*([万千wW]?)/)
  if (!m) return 0
  const n = parseFloat(m[1])
  if (isNaN(n)) return 0
  const u = m[2]
  return Math.round(n * (u === '万' || u.toLowerCase() === 'w' ? 10000 : u === '千' ? 1000 : 1))
}



async function downloadCover(url, dirRel, id) {
  if (!url) return ''
  try {
    const res = await fetch(url)
    if (!res.ok) return ''
    const type = res.headers.get('content-type') || ''
    const ext = type.includes('jpeg') || type.includes('jpg') ? 'jpg' : type.includes('png') ? 'png' : 'webp'
    mkdirSync(join(ROOT, 'public', dirRel), { recursive: true })
    writeFileSync(join(ROOT, 'public', dirRel, `${id}.${ext}`), Buffer.from(await res.arrayBuffer()))
    return `/${dirRel}/${id}.${ext}`
  } catch {
    return ''
  }
}


const MAX_BYTES = cfg.maxSourceBytes ?? 200 * 1024 * 1024

const PLATFORMS = {
  xiaohongshu: {
    label: '小红书',
    searchUrl: (kw) => `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(kw)}`,
    publishedAt: notePublishedAt,
    
    
    ready: () => {
      const s = window.__INITIAL_STATE__
      const se = s?.search?._value || s?.search?._rawValue || s?.search
      const f = se?.feeds?._value || se?.feeds || se?.feedsSearch || []
      return f.length > 0
    },
    scrape: () => {
      const out = []
      const push = (o) => o.id && o.title && out.push(o)
      try {
        const state = window.__INITIAL_STATE__
        const search = state?.search?._value || state?.search?._rawValue || state?.search
        const feeds = search?.feeds?._value || search?.feeds || search?.feedsSearch || []
        for (const f of feeds) {
          const card = f?.noteCard
          if (!card) continue
          push({
            id: f.id,
            token: f.xsecToken || '',
            title: card.displayTitle || '',
            author: card.user?.nickname || card.user?.nickName || '',
            likes: card.interactInfo?.likedCount || '',
            format: f.modelType === 'video' ? 'video' : 'image',
            cover: card.cover?.urlDefault || card.cover?.url || (Array.isArray(card.cover?.urlList) ? card.cover.urlList[0] : '') || '',
          })
        }
      } catch {}
      if (out.length) return out
      for (const el of document.querySelectorAll('section.note-item, .note-item')) {
        push({
          id: (el.querySelector('a[href*="/explore/"]')?.getAttribute('href') || '').match(/\/explore\/([0-9a-f]+)/)?.[1] || '',
          token: '',
          title: el.querySelector('.title, [class*="title"]')?.innerText?.trim() || '',
          author: el.querySelector('.author .name, [class*="author"]')?.innerText?.trim() || '',
          likes: el.querySelector('.like-wrapper .count, [class*="like"] .count')?.innerText?.trim() || '',
          cover: el.querySelector('img')?.src || '',
        })
      }
      return out
    },
    link: (r) => `https://www.xiaohongshu.com/explore/${r.id}${r.token ? `?xsec_token=${encodeURIComponent(r.token)}&xsec_source=pc_search` : ''}`,
  },

  douyin: {
    label: '抖音',
    searchUrl: (kw) => `https://www.douyin.com/search/${encodeURIComponent(kw)}`,
    publishedAt: douyinPublishedAt,
    
    waitUntil: 'commit',
    ready: () => document.querySelectorAll('div[id^="waterfall_item_"]').length > 0,
    
    scrape: () => {
      const out = []
      for (const el of document.querySelectorAll('div[id^="waterfall_item_"]')) {
        const id = (el.id.match(/waterfall_item_(\d+)/) || [])[1] || ''
        const raw = el.innerText.replace(/\s+/g, ' ').trim()
        
        const body = raw.replace(/^\d{1,2}:\d{2}(:\d{2})?\s*/, '')
        const likes = (body.match(/^([\d.]+\s*[万千wW]?)/) || [])[1] || ''
        const title = body.replace(/^[\d.]+\s*[万千wW]?\s*/, '').split(/@[^\s]/)[0].trim()
        const author = (raw.match(/@\s*([^·@]+?)\s*·\s*[\d年月日\-:.]+$/) || [])[1]?.trim() || ''
        if (!id || !title || !likes) continue
        
        out.push({ id, title: title.slice(0, 80), author, likes, format: raw === body ? 'image' : 'video', cover: el.querySelector('img')?.src || '' })
      }
      return out
    },
    link: (r) => `https://www.douyin.com/${r.format === 'image' ? 'note' : 'video'}/${r.id}`,
  },
}



const argValue = (flag) => {
  const i = process.argv.indexOf(flag)
  if (i >= 0 && process.argv[i + 1]) return String(process.argv[i + 1])
  return (process.argv.find((a) => a.startsWith(`${flag}=`)) || '').slice(flag.length + 1)
}
const SEARCH_ARG = argValue('--search')
const CAPTURE_ARG = argValue('--capture')
const CAPTURE_POOL = CAPTURE_ARG ? readSearchJson() : null
const SEARCH_ACCT = (() => {
  const i = SEARCH_ARG ? SEARCH_ARG.indexOf(':') : -1
  const head = i < 0 ? '' : SEARCH_ARG.slice(0, i)
  return (head.match(/@([a-z0-9-]+)$/) || [])[1] || ''
})()
const ACCOUNT_KEY = SEARCH_ACCT || CAPTURE_POOL?.account || ''

const DATA_ROOT = process.env.MEDIA_HUB_USER_WORKSPACE || ROOT
const accountsCfg = JSON.parse(readFileSync(join(DATA_ROOT, 'config/accounts.json'), 'utf8'))
const acctEntry = ACCOUNT_KEY ? accountsCfg.find((a) => a.key === ACCOUNT_KEY) : null
if (ACCOUNT_KEY && !acctEntry) {
  console.log(`[viral] 账号「${ACCOUNT_KEY}」没在 config/accounts.json 添加`)
  process.exit(2)
}

let task
let page

const PLATFORM_CN = { xiaohongshu: '小红书', douyin: '抖音' }
async function openAccountPage(spaceTag, accountKey, { platform, backend } = {}) {
  const { openAccountSpace, ensureAccountPage, prepareAccountPage } = await import(pathToFileURL(join(ROOT, 'scripts/ego-space.mjs')).href)
  const entry = accountsCfg.find((a) => a.key === accountKey) || { key: accountKey, platform, backend, nickname: '' }
  task = await openAccountSpace(spaceTag, entry.key, {
    root: ROOT,
    profileName: entry.nickname ? `${entry.platform}·${entry.nickname}` : '',
  })
  page = await ensureAccountPage(task)
  const seed = await prepareAccountPage(task, page, { accountKey: entry.key, platform: entry.platform, backend: entry.backend, root: ROOT })
  console.log(`[viral] ${entry.key} Profile：${seed.seeded ? `已播种 ${seed.source} ${seed.count} 条` : seed.reason}`)
}

if (acctEntry) {
  await openAccountPage(`viral-${SEARCH_ARG ? 'search' : 'capture'}`, acctEntry.key)
}

async function ensureDefaultPage() {
  if (page) return page
  task = await taskSpace('viral-collect')
  
  page = (await task.pages()).find((p) => p.label === 'p1') || (await task.newPage())
  return page
}


const captureSource = async (platform, r) => {
  if (!page) await ensureDefaultPage()
  return captureNoteSource(page, platform, { id: r.id, link: r.link || PLATFORMS[platform].link(r), format: r.format }, `viral/${platform}/${r.id}`, {
    root: ROOT,
    maxBytes: MAX_BYTES,
  })
}


function scriptPlaceholder(mat) {
  if (mat.videoFile) {
    return `> 原文素材：视频原片在 \`public/${mat.videoFile}\`${mat.muted ? '（只有画面——字幕文字照样识别，语音转写用不了）' : '（带音轨）'}。文字是采集时在本机识别出来的，不联网、不花额度；未生成文案时点「重新生成原文」再跑一次。`
  }
  if (mat.sourceImages) {
    return `> 原文素材：每一页的原图共 ${mat.pages} 页在 \`public/${mat.sourceImages}/\`。文字是采集时在本机逐页识别出来的，不联网、不花额度；未生成文案时点「重新生成原文」再跑一次。`
  }
  return `> 现在还是空的：采集时未获取到原图和原视频${mat.error ? `（${mat.error}）` : ''}。点「重新生成原文」会先回详情页把原图和原视频下载下来再生成文案，也可以去灵感库把整篇搬回来（说法见 forge/knowledge-base/Knowledge/产品/产品研究/内容传播研究.md「拆的输入：完整脚本」）。`
}


const BACKFILL_ARG = (process.argv.find((a) => a.startsWith('--backfill-fav')) || process.argv.find((a) => a.startsWith('--backfill')) || '')
const BACKFILL_FAV = BACKFILL_ARG.startsWith('--backfill-fav')
const BACKFILL = !!BACKFILL_ARG
const BACKFILL_N = Number(BACKFILL_ARG.split('=')[1] || (BACKFILL_FAV ? 30 : 8))


function patchFrontmatter(md, kv) {
  let out = md
  for (const [k, v] of Object.entries(kv)) {
    const re = new RegExp(`^${k}:.*$`, 'm')
    out = re.test(out) ? out.replace(re, `${k}: ${v}`) : out.replace(/^(coverImage: .*)$/m, `$1\n${k}: ${v}`)
  }
  return out
}


function patchScriptBody(md, mat) {
  const start = md.search(/^## 脚本/m)
  if (start < 0) return `${md.trimEnd()}\n\n## 脚本（拆解与创作的唯一材料）\n\n${scriptPlaceholder(mat)}\n`
  const rest = md.slice(start)
  const bodyLen = rest.indexOf('\n## ', 1)
  const tail = bodyLen < 0 ? '' : rest.slice(bodyLen)
  return `${md.slice(0, start)}## 脚本（拆解与创作的唯一材料）\n\n${scriptPlaceholder(mat)}\n${tail}`
}


function writeSourceIntoCard(file, md, mat) {
  const fmPatch = mat.sourceImages
    ? { sourceImages: mat.sourceImages, format: 'image' }
    : { videoFile: mat.videoFile, format: 'video' }
  
  
  if (!/^noteData:/m.test(md)) {
    for (const k of ['likes', 'collects', 'comments', 'durationSec']) if (mat[k]) fmPatch[k] = mat[k]
  }
  if (mat.desc) fmPatch.desc = JSON.stringify(mat.desc)
  if (mat.tags?.length) fmPatch.tags = mat.tags.map((t) => `#${t}`).join(' ')
  if (mat.timeMs) fmPatch.publishedAt = localDay(mat.timeMs)
  
  const next = patchScriptBody(patchFrontmatter(md, fmPatch), mat).replace(/^<!-- 收藏笔记：[^\n]*-->\n/gm, '')
  writeFileSync(file, next)
}

async function backfillSources({ favoritesOnly = false } = {}) {
  
  const fmOf = (md, k) => (md.match(new RegExp('^' + k + ':\\s*(.*)$', 'm')) || [])[1]?.trim().replace(/^["']|["']$/g, '') || ''
  const pending = []
  for (const [platform, impl] of Object.entries(PLATFORMS)) {
    const dirs = favoritesOnly
      ? [join(FAV_DIR, impl.label)]
      : [join(OUT_DIR, platform)]
    for (const dir of dirs) {
      if (!existsSync(dir)) continue
      for (const f of readdirSync(dir).filter((n) => n.endsWith('.md'))) {
        const file = join(dir, f)
        const md = readFileSync(file, 'utf8')
        if (fmOf(md, 'sourceImages') || fmOf(md, 'videoFile') || fmOf(md, 'videoSrc')) continue
        const id = fmOf(md, 'noteId') || basename(f, '.md')
        const order = Number(fmOf(md, 'favOrder'))
        pending.push({
          platform,
          file,
          md,
          id,
          order: Number.isFinite(order) ? order : Number.MAX_SAFE_INTEGER,
          r: {
            id,
            format: fmOf(md, 'format') || (/\/video\//.test(fmOf(md, 'url')) ? 'video' : 'image'),
            link: fmOf(md, 'url'),
          },
        })
      }
    }
  }
  
  if (favoritesOnly) pending.sort((a, b) => a.order - b.order)
  const todo = pending.slice(0, BACKFILL_N)
  if (!todo.length) {
    console.log(`[viral] ${favoritesOnly ? '收藏' : '爆款'}卡源料已齐，无需补齐`)
    return 0
  }
  plan([...new Set(todo.map((t) => t.platform))])
  let done = 0
  
  const groups = new Map()
  for (const [i, item] of todo.entries()) {
    if (!groups.has(item.platform)) groups.set(item.platform, [])
    groups.get(item.platform).push({ item, i })
  }
  for (const [platform, entries] of groups) {
    if (stopRequested()) {
      console.log(`[viral] 源料补齐被停止（已完成 ${done}/${todo.length}）`)
      break
    }
    if (skipUnlessWanted(platform)) continue
    const acct = accountsCfg.find((a) => a.platform === PLATFORM_CN[platform])
    try {
      if (acct) await openAccountPage('viral-backfill', acct.key)
    } catch (e) {
      for (const { item } of entries) console.log(`[viral:${platform}] 补齐失败 ${item.id}：无法打开这个账号的浏览器（${String(e.message || e).slice(0, 100)}）`)
      continue
    }
    for (const { item, i } of entries) {
      if (stopRequested()) {
        console.log(`[viral] 源料补齐被停止（已完成 ${done}/${todo.length}）`)
        break
      }
      progress(platform, '下载原图和原视频', i + 1, todo.length, item.id)
      const mat = await captureSource(item.platform, item.r)
      if (mat.error) {
        console.log(`[viral:${item.platform}] 补齐失败 ${item.id}：${mat.error}`)
        continue
      }
      writeSourceIntoCard(item.file, item.md, mat)
      console.log(`[viral:${item.platform}] 补齐 ${item.id} → ${mat.sourceImages ? `逐页原图 ${mat.pages} 页` : `源片${mat.muted ? '（无音轨）' : ''}`}`)
      done++
    }
    
    if (task) {
      await task.finish({ keep: [] })
      task = null
      page = null
    }
  }
  console.log(`[viral] 源料补齐完成 ${done} 张（本轮 ${todo.length}/${pending.length}，上限 ${BACKFILL_N}）`)
  return done
}


const SOURCE_ARG = (process.argv.find((a) => a.startsWith('--source=')) || '').slice(9)

async function captureSourceForCard(name) {
  
  const fmOf = (md, k) => (md.match(new RegExp('^' + k + ':\\s*(.*)$', 'm')) || [])[1]?.trim().replace(/^["']|["']$/g, '') || ''
  const out = (o) => console.log(`[viral:source] ${JSON.stringify(o)}`)
  for (const [platform, impl] of Object.entries(PLATFORMS)) {
    const file = [join(OUT_DIR, platform, name), join(FAV_DIR, impl.label, name)].find((f) => existsSync(f))
    if (!file) continue
    const md = readFileSync(file, 'utf8')
    const id = fmOf(md, 'noteId') || basename(name, '.md')
    const r = { id, format: fmOf(md, 'format') || (/\/video\//.test(fmOf(md, 'url')) ? 'video' : 'image'), link: fmOf(md, 'url') }
    
    const acct = accountsCfg.find((a) => a.platform === PLATFORM_CN[platform])
    if (acct) await openAccountPage('viral-source', acct.key)
    const mat = await captureSource(platform, r)
    if (mat.error) return out({ ok: false, error: mat.error })
    writeSourceIntoCard(file, md, mat)
    return out({ ok: true, id, ...mat })
  }
  out({ ok: false, error: `找不到笔记：${name}` })
}

if (SOURCE_ARG || BACKFILL) {
  if (SOURCE_ARG) {
    await captureSourceForCard(SOURCE_ARG)
  } else {
    const n = await backfillSources({ favoritesOnly: BACKFILL_FAV })
    
    if (BACKFILL_FAV && n > 0 && !stopRequested()) {
      progress('', '本机转写', 0, 0, '正在本机识别文字与转写语音')
      try {
        const { stdout } = await run(process.env.MEDIA_HUB_NODE || 'node', ['scripts/capture-script.mjs', '--pending'], {
          cwd: ROOT,
          timeout: 50 * 60_000,
          maxBuffer: 8 * 1024 * 1024,
        })
        console.log(stdout.trimEnd())
      } catch (e) {
        console.log(`[viral] 自动提取脚本没成功（${String(e?.message || e).slice(0, 120)}）——源料已落，可在详情里重跑`)
      }
    }
  }
  
  if (task) await task.finish({ keep: [] })
  process.exit(0)
}




function qualify(impl, seen) {
  let belowLikes = 0
  let stale = 0
  let undated = 0
  const qualified = []
  for (const r of seen.values()) {
    const n = toNum(r.likes)
    if (n < MIN_LIKES) {
      belowLikes++
      continue
    }
    const publishedAt = impl.publishedAt(r.id)
    if (!publishedAt) undated++
    else if (publishedAt < CUTOFF) stale++
    
    else qualified.push({ ...r, publishedAt, n, heat: heatScore(r) })
  }
  return { qualified: qualified.sort((a, b) => b.heat - a.heat), belowLikes, stale, undated }
}


async function searchOneKeyword(platform, impl, kw, { scrollRounds = SCROLL_ROUNDS } = {}) {
  const seen = new Map()
  await ensureDefaultPage()
  try {
    await page.goto(impl.searchUrl(kw), { waitUntil: impl.waitUntil || 'load', timeout: 30000 })
    try {
      await page.waitForFunction(impl.ready, undefined, { timeout: 25000, polling: 1000 })
    } catch {
      console.log(`[viral:${platform}] ${kw} 结果始终没出现（风控页或登录信息失效），本关键词跳过`)
      return { qualified: [], blocked: true }
    }
    for (let i = 0; i < scrollRounds; i++) {
      await page.mouse.wheel(0, 4000, { label: 'load more results' })
      await page.waitForTimeout(2500)
    }
    const rows = await page.evaluate(impl.scrape)
    for (const r of rows) if (!seen.has(r.id)) seen.set(r.id, { ...r, keyword: kw })
    console.log(`[viral:${platform}] ${kw} → 全量 ${rows.length} 条候选`)
  } catch (e) {
    console.log(`[viral:${platform}] ${kw} 抓取失败：${String(e.message || e).slice(0, 80)}`)
    return { qualified: [], blocked: true }
  }
  const { qualified, belowLikes, stale, undated } = qualify(impl, seen)
  console.log(
    `[viral:${platform}] 候选 ${seen.size} → 不足 ${MIN_LIKES} 赞筛掉 ${belowLikes}、窗口外 ${stale}${undated ? `、日期解不出 ${undated}` : ''} → 达标 ${qualified.length}`,
  )
  return { qualified, blocked: false }
}


async function searchCandidates(platform, impl, kws) {
  const seen = new Map()
  let blocked = 0
  for (const [ki, kw] of kws.entries()) {
    progress(platform, '搜索关键词', ki + 1, kws.length, kw)
    const r = await searchOneKeyword(platform, impl, kw)
    if (r.blocked) blocked++
    for (const q of r.qualified) if (!seen.has(q.id)) seen.set(q.id, q)
  }
  return { qualified: [...seen.values()].sort((a, b) => b.heat - a.heat), blocked }
}


function dropCardFiles(platform, id) {
  for (const ext of ['jpg', 'png', 'webp']) rmSync(join(COVER_DIR, platform, `${id}.${ext}`), { force: true })
  rmSync(join(COVER_DIR, platform, id), { recursive: true, force: true })
}


async function faceGate(platform, id, cover, mat) {
  if (!SKIP_FACES) return { hit: false, width: 0, checked: 0 }
  const imgs = []
  const coverAbs = join(ROOT, 'public', String(cover || '').replace(/^\/+/, ''))
  if (existsSync(coverAbs)) imgs.push(coverAbs)
  let tmp = ''
  if (mat.videoFile) {
    tmp = frameDir(`${platform}-${id}`)
    mkdirSync(tmp, { recursive: true })
    imgs.push(...(await frameSamples(join(ROOT, 'public', mat.videoFile), tmp, { root: ROOT })))
  } else if (mat.sourceImages) {
    const dir = join(ROOT, 'public', mat.sourceImages)
    if (existsSync(dir)) {
      const pages = readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort().slice(0, 4)
      imgs.push(...pages.map((f) => join(dir, f)))
    }
  }
  try {
    return await faceCloseup(imgs, { root: ROOT })
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  }
}


async function saveViralCard(platform, impl, r, { commentGate = true, localCover = '' } = {}) {
  const file = join(OUT_DIR, platform, `${r.id}.md`)
  
  if (existsSync(file) || existsSync(join(OUT_DIR, '归档', platform, `${r.id}.md`))) return { skipped: '已有' }
  mkdirSync(join(OUT_DIR, platform), { recursive: true })
  let cover = ''
  if (localCover && existsSync(join(ROOT, 'public', localCover))) {
    const ext = localCover.split('.').pop()
    mkdirSync(join(COVER_DIR, platform), { recursive: true })
    copyFileSync(join(ROOT, 'public', localCover), join(COVER_DIR, platform, `${r.id}.${ext}`))
    cover = `/viral/${platform}/${r.id}.${ext}`
  } else {
    cover = await downloadCover(r.cover, `viral/${platform}`, r.id)
  }
  
  if (!cover) {
    console.log(`[viral:${platform}] 跳过（封面未获取到）：${r.title}`)
    return { skipped: '封面未获取到' }
  }
  const mat = await captureSource(platform, r)
  
  const face = await faceGate(platform, r.id, cover, mat)
  if (face.hit) {
    dropCardFiles(platform, r.id)
    console.log(`[viral:${platform}] 跳过（含人脸，脸宽占画面 ${Math.round(face.width * 100)}%）：${r.title}`)
    return { skipped: '含人脸' }
  }
  
  if (commentGate && MIN_COMMENTS > 0 && mat.comments && toNum(mat.comments) < MIN_COMMENTS) {
    dropCardFiles(platform, r.id)
    console.log(`[viral:${platform}] 跳过（${mat.comments} 评论，不到 ${MIN_COMMENTS}）：${r.title}`)
    return { skipped: '评论不足' }
  }
  
  const format = mat.videoFile ? 'video' : mat.sourceImages ? 'image' : r.format || 'image'
  
  const publishedAt = mat.timeMs ? localDay(mat.timeMs) : r.publishedAt
  const fmLines = [
    `noteId: ${r.id}`,
    `platform: ${platform}`,
    `format: ${format}`,
    `title: ${r.title}`,
    mat.desc ? `desc: ${JSON.stringify(mat.desc)}` : '',
    mat.tags?.length ? `tags: ${mat.tags.map((t) => `#${t}`).join(' ')}` : '',
    `author: ${r.author}`,
    `likes: ${mat.likes || r.likes}`,
    mat.collects ? `collects: ${mat.collects}` : '',
    mat.comments ? `comments: ${mat.comments}` : '',
    mat.durationSec ? `durationSec: ${mat.durationSec}` : '',
    `coverImage: ${cover}`,
    mat.sourceImages ? `sourceImages: ${mat.sourceImages}` : '',
    mat.videoFile ? `videoFile: ${mat.videoFile}` : '',
    `url: ${r.link || impl.link(r)}`,
    `keyword: ${r.keyword}`,
    `publishedAt: ${publishedAt}`,
    `capturedAt: ${TODAY}`,
    `source: viral`,
  ].filter(Boolean)
  writeFileSync(file, `---
${fmLines.join('\n')}
---

# ${r.title}

> ${impl.label}爆款笔记片 · 采集于 ${TODAY} · 发布于 ${publishedAt} · ${mat.likes || r.likes} 赞${mat.collects ? ` · ${mat.collects} 藏` : ''}${mat.comments ? ` · ${mat.comments} 评` : ''} · 关键词「${r.keyword}」

## 脚本（拆解与创作的唯一材料，缺它不许拆、不许写）

${scriptPlaceholder(mat)}
`)
  console.log(
    `[viral:${platform}] ${mat.sourceImages ? `源图 ${mat.sourceImages}（${mat.pages} 页）` : mat.videoFile ? `源片 ${mat.videoFile}${mat.muted ? '（无音轨）' : ''}` : `未获取到素材：${mat.error}`}`,
  )
  return { saved: true, mat }
}


async function ocrPending() {
  try {
    
    progress('', '本机转写', 0, 0, 'OCR 与语音转写，不再动浏览器')
    const { stdout } = await run(process.env.MEDIA_HUB_NODE || 'node', ['scripts/capture-script.mjs', '--pending'], { cwd: ROOT, timeout: 50 * 60_000, maxBuffer: 8 * 1024 * 1024 })
    console.log(stdout.trimEnd())
  } catch (e) {
    console.log(`[viral] 自动生成文案没成功（${String(e?.message || e).slice(0, 120)}）——笔记已入库，可在详情页点「重新生成原文」`)
  }
}



const SEARCH_SHOW = cfg.searchLimit ?? 5

const SEARCH_SCROLL_ROUNDS = cfg.searchScrollRounds ?? 1


function parseSearchArg(s) {
  const list = (t) => t.split(/[,，]/).map((x) => x.trim()).filter(Boolean)
  const all = Object.keys(PLATFORMS).filter((p) => (cfg.platforms || Object.keys(PLATFORMS)).includes(p))
  const i = s.indexOf(':')
  if (i < 0) return { plats: all, kws: list(s) }
  const plats = list(s.slice(0, i).replace(/@[a-z0-9-]+$/, '')).filter((p) => PLATFORMS[p])
  return { plats: plats.length ? plats : all, kws: list(s.slice(i + 1)) }
}


function alreadyCollected(platform, id) {
  return existsSync(join(OUT_DIR, platform, `${id}.md`)) || existsSync(join(OUT_DIR, '归档', platform, `${id}.md`))
}

if (SEARCH_ARG) {
  const { plats, kws } = parseSearchArg(SEARCH_ARG)
  plan(plats)
  
  const accByPlat = new Map()
  const coverOf = new Map()
  
  const skipped = new Set()
  
  const faceSkipped = new Set()
  const poolRows = () => {
    const rows = []
    for (const [platform, list] of accByPlat) {
      const impl = PLATFORMS[platform]
      for (const r of list.filter((x) => !x.faceOut).slice(0, SEARCH_SHOW)) {
        rows.push({
          platform,
          id: r.id,
          title: r.title,
          author: r.author,
          likes: r.likes,
          format: r.format,
          url: impl.link(r),
          coverUrl: r.cover,
          cover: coverOf.get(`${platform}/${r.id}`) || '',
          keyword: r.keyword,
          publishedAt: r.publishedAt,
          heat: r.heat,
        })
      }
    }
    return rows.sort((a, b) => b.heat - a.heat)
  }
  
  async function faceFilterPool() {
    if (!SKIP_FACES) return
    for (const [platform, list] of accByPlat) {
      for (const r of list) {
        if (r.faceOut !== undefined) continue
        const rel = coverOf.get(`${platform}/${r.id}`)
        if (!rel) continue 
        const j = await faceCloseup([join(ROOT, 'public', rel.replace(/^\/+/, ''))], { root: ROOT })
        if (!j.checked) continue 
        r.faceOut = j.hit
        if (j.hit) {
          faceSkipped.add(`${platform}/${r.id}`)
          console.log(`[viral:search] 跳过（含人脸，脸宽 ${Math.round(j.width * 100)}%）：${r.title}`)
        }
      }
    }
  }
  
  async function flush() {
    for (const [platform, list] of accByPlat) {
      
      for (const r of list.filter((x) => !x.faceOut).slice(0, SEARCH_SHOW + 3)) {
        const key = `${platform}/${r.id}`
        if (!coverOf.has(key)) coverOf.set(key, await downloadCover(r.cover, `viral-search/${platform}`, r.id))
      }
    }
    await faceFilterPool()
    writeSearchJson({
      at: new Date().toISOString(),
      keywords: kws,
      platforms: plats,
      account: ACCOUNT_KEY,
      minLikes: MIN_LIKES,
      withinDays: WITHIN_DAYS,
      alreadyCollected: skipped.size,
      skippedFaces: faceSkipped.size,
      rows: poolRows(),
    })
  }

  let blockedAll = true
  for (const platform of plats) {
    if (stopRequested()) break
    const impl = PLATFORMS[platform]
    const acc = accByPlat.get(platform) || []
    accByPlat.set(platform, acc)
    let blocked = 0
    for (const [ki, kw] of kws.entries()) {
      if (stopRequested()) break
      progress(platform, '搜索关键词', ki + 1, kws.length, kw)
      const r = await searchOneKeyword(platform, impl, kw, { scrollRounds: SEARCH_SCROLL_ROUNDS })
      if (r.blocked) {
        blocked++
        continue
      }
      blockedAll = false
      for (const q of r.qualified) {
        if (acc.some((x) => x.id === q.id)) continue
        if (alreadyCollected(platform, q.id)) {
          skipped.add(`${platform}/${q.id}`)
          continue
        }
        acc.push(q)
      }
      acc.sort((a, b) => b.heat - a.heat)
      await flush()
      
      if (acc.filter((x) => !x.faceOut).length >= SEARCH_SHOW) break
    }
    
    step(platform, blocked === kws.length && !acc.length ? 'error' : 'ok', {
      note: blocked === kws.length && !acc.length ? `${blocked} 个关键词的结果始终没出现（登录信息失效或被风控）` : '',
    })
  }
  const rows = poolRows()
  console.log(
    `[viral:search] ${kws.join('、')} → 达标候选 ${rows.length} 条（门槛 ${MIN_LIKES} 赞 / 近 ${WITHIN_DAYS} 天）${skipped.size ? `，已采集过跳过 ${skipped.size} 条` : ''}${faceSkipped.size ? `，含人脸摘掉 ${faceSkipped.size} 条` : ''}`,
  )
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
  const chosen = ids.map((id) => (pool?.rows || []).find((r) => r.id === id)).filter(Boolean)
  if (!chosen.length) {
    console.log('界面上挑的那几条不在备选里了，重新搜一轮再收')
    process.exitCode = 1
    await task.finish({ keep: [] })
    process.exit(process.exitCode || 0)
  }
  let saved = 0
  let faceOut = 0
  for (const [i, row] of chosen.entries()) {
    if (stopRequested()) break
    progress('', '下载原图和原视频', i + 1, chosen.length, row.title)
    const out = await saveViralCard(row.platform, PLATFORMS[row.platform], { ...row, cover: row.coverUrl, link: row.url }, { commentGate: false, localCover: row.cover })
    if (out.saved) saved++
    else if (out.skipped === '含人脸') faceOut++
    
    row.captured = true
  }
  if (pool) writeSearchJson(pool)
  console.log(`[viral:capture] 挑中 ${chosen.length} 条 → 新入库 ${saved} 条${faceOut ? `，含人脸退掉 ${faceOut} 条` : ''}`)
  if (stopRequested() && process.exitCode !== 2) process.exitCode = 3
  await ocrPending()
  await task.finish({ keep: [] })
  process.exit(process.exitCode || 0)
}

const report = []
const kws = cfg.keywords || []
plan(Object.keys(PLATFORMS).filter((p) => (cfg.platforms || Object.keys(PLATFORMS)).includes(p)))
let blockedAny = false
const hasViralBinding = (key) => !!egoProfileBinding(key, DATA_ROOT)
for (const [platform, impl] of Object.entries(PLATFORMS)) {
  if (!(cfg.platforms || Object.keys(PLATFORMS)).includes(platform)) continue
  
  if (skipUnlessWanted(platform)) continue
  if (stopRequested()) break

  const acct = nightlyAccountFor(platform, accountsCfg, PLATFORM_CN, hasViralBinding)
  if (acct) {
    if (task) {
      await task.finish({ keep: [] }).catch(() => {})
      task = null
      page = null
    }
    try {
      await openAccountPage(`viral-${platform}`, acct.key)
    } catch (e) {
      if (task) {
        await task.finish({ keep: [] }).catch(() => {})
        task = null
        page = null
      }
      console.log(`[viral:${platform}] 账号浏览器没打开起来（${String(e?.message || e).slice(0, 100)}），本平台跳过`)
      step(platform, 'error', { note: '账号浏览器没打开起来' })
      continue
    }
  }
  try {
  const { qualified, blocked } = await searchCandidates(platform, impl, kws)
  const picked = qualified.slice(0, PER_PLATFORM)
  let saved = 0
  let dropped = 0
  for (const [ri, r] of picked.entries()) {
    
    progress(platform, '下载原图和原视频', ri + 1, picked.length, r.title)
    const out = await saveViralCard(platform, impl, r)
    if (out.saved) {
      saved++
      console.log(`  · ${r.likes} 赞 | ${r.publishedAt} | ${r.title.slice(0, 30)} （${r.keyword}）`)
    } else if (out.skipped !== '已有') dropped++
  }
  console.log(`[viral:${platform}] 达标 ${qualified.length} → 取 Top ${picked.length} → 新入库 ${saved}${dropped ? `、退掉 ${dropped}` : ''}`)
  report.push({ platform, qualified: qualified.length, saved })
  
  blockedAny = blockedAny || (blocked > 0 && !qualified.length)
  step(platform, blocked > 0 && !qualified.length ? 'error' : 'ok', {
    note: blocked > 0 && !qualified.length ? `${blocked} 个关键词的结果始终没出现（登录信息失效或被风控）` : '',
    count: saved,
  })
  } finally {
    if (acct && task) {
      await task.finish({ keep: [] }).catch((e) => console.log(`[viral:${platform}] 账号空间没关干净（${String(e?.message || e).slice(0, 80)}）`))
      task = null
      page = null
    }
  }
}

if (!report.some((r) => r.saved || r.qualified)) {
  console.log(`[viral] 本轮没有任何平台采到达标内容（门槛 ${MIN_LIKES} 赞${MIN_COMMENTS ? ` + ${MIN_COMMENTS} 评论` : ''} / 近 ${WITHIN_DAYS} 天）。若持续为 0，考虑放宽窗口而非门槛。`)
}

if (blockedAny) process.exitCode = 2
if (stopRequested() && !blockedAny) process.exitCode = 3

await ocrPending()
if (task) await task.finish({ keep: [] })
