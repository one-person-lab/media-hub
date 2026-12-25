

const { readFileSync } = await import('node:fs')

const argUrl = process.argv.slice(2).map((a) => a.replace(/^--url=/, '')).find((a) => /^https?:\/\//.test(a))
let URL_RAW = argUrl || process.env.NOTE_URL || ''
if (!URL_RAW) {
  try {
    URL_RAW = readFileSync('/tmp/note-url.txt', 'utf8').trim()
  } catch {}
}
if (!URL_RAW) {
  console.error("[collect:note] 缺少笔记链接。用法：node scripts/run-ego.mjs scripts/collect-note.mjs --args --url '<链接>'")
  process.exit(1)
}



const { pathToFileURL } = await import('node:url')
const { join } = await import('node:path')
const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
const sync = await import(pathToFileURL(join(ROOT, 'scripts/sync-step.mjs')).href)

const stopped = () => {
  if (!sync.stopRequested()) return
  console.log('[collect:note] 人在界面上按了停止，这条不采了')
  process.exit(3)
}
stopped()

const task = await taskSpace('collect-xhs-note')
const page = task.page('p1')
await page.goto(URL_RAW)
await page.waitForTimeout(8000)
stopped() 
const data = await page.evaluate(() => {
  const pick = (sel) => document.querySelector(sel)?.innerText?.trim() ?? null
  const counters = [
    ...document.querySelectorAll("[class*='count-wrapper'] span, .interact-container .count"),
  ].map((e) => e.innerText.trim())

  const container = document.querySelector('.note-detail, #noteContainer, .note-container')
  const webpics = container
    ? [...container.querySelectorAll('img')].filter((i) => /sns-webpic/.test(i.src)).map((i) => i.src)
    : []
  const img = webpics[0] || ''

  
  let images = []
  try {
    const state = window.__INITIAL_STATE__
    const map = state?.note?.noteDetailMap || state?._rawValue?.note?.noteDetailMap
    const noteKey = map && Object.keys(map)[0]
    const list = noteKey ? (map[noteKey]?.note?.imageList || map[noteKey]?._rawValue?.note?.imageList) : null
    images = (list || [])
      .map((it) => it?.urlDefault || it?.url || (Array.isArray(it?.urlList) ? it.urlList[0] : ''))
      .filter(Boolean)
  } catch {}
  if (!images.length) images = [...new Set(webpics)]

  const tags = [...document.querySelectorAll('.tag, #detail-desc .tag')]
    .map((e) => e.innerText.trim())
    .filter((t) => t.startsWith('#'))
    .slice(0, 10)

  return {
    title: pick('#detail-title') || '',
    desc: pick('#detail-desc') || '',
    author: pick('.username') || '',
    postedAt: pick('.date') || '',
    likes: counters[0] ?? '',
    collects: counters[1] ?? '',
    comments: counters[2] ?? '',
    image: img ? img.src : '',
    images,
    tags,
  }
})

if (!data.title && !data.desc) {
  console.error('[collect:note] 没抓到内容——页面可能没加载完或不是笔记页。URL:', await page.url())
  process.exit(1)
}


const core = await import(pathToFileURL(join(ROOT, 'scripts/collect-note-core.mjs')).href)

stopped()
const result = await core.handleCollect({ ...data, url: URL_RAW })
console.log(`[collect:note] 已保存 ${result.file}`)
console.log(`[collect:note] 封面 public${result.image} · 源图 ${result.sourceImages.count} 页 → public/inspiration/${result.sourceImages.dir}/`)
console.log('[collect:note] 下一步：跑 npm run gen:data 后在「灵感库」可见；让 AI 补 analysis 拆解')
