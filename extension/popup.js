

const $ = (id) => document.getElementById(id)
const statusEl = $('status')
const btn = $('collectBtn')
const btnLabel = $('btnLabel')
const btnIcon = $('btnIcon')
const pageStateEl = $('pageState')
let currentTab = null


function setBtn(label, kind = '') {
  btnLabel.textContent = label
  btn.className = kind
  btnIcon.innerHTML = kind === 'done'
    ? '<path d="M20 6 9 17l-5-5"/>'
    : '<path d="M7 17 17 7M9 7h8v8"/>'
}

function setPageState(text, ok = false) {
  pageStateEl.className = ok ? 'ok' : ''
  pageStateEl.innerHTML = `<i class="dot"></i><span></span>`
  pageStateEl.lastElementChild.textContent = text
}

function setStatus(text, kind = '') {
  statusEl.textContent = text
  statusEl.className = kind
  statusEl.style.display = text ? 'block' : 'none'
}


function scrapeNote() {
  const pick = (sel) => document.querySelector(sel)?.innerText?.trim() ?? null
  const counters = [
    ...document.querySelectorAll("[class*='count-wrapper'] span, .interact-container .count"),
  ].map((e) => e.innerText.trim())

  const container = document.querySelector('.note-detail, #noteContainer, .note-container')
  const webpics = container
    ? [...new Set([...container.querySelectorAll('img')].filter((i) => /sns-webpic/.test(i.src)).map((i) => i.src))]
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
  if (!images.length) images = webpics

  const tags = [...document.querySelectorAll('.tag, #detail-desc .tag')]
    .map((e) => e.innerText.trim())
    .filter((t) => t.startsWith('#'))
    .slice(0, 10)

  
  const xhsVideo = document.querySelector('video')
  const xhsElSrc = (xhsVideo && (xhsVideo.currentSrc || xhsVideo.src)) || ''
  let xhsSrc = /^https?:/.test(xhsElSrc) ? xhsElSrc : ''
  if (!xhsSrc) {
    try {
      const map = window.__INITIAL_STATE__?.note?.noteDetailMap
      const key = map && Object.keys(map)[0]
      const entry = key ? map[key] : null
      const n = entry?._rawValue?.note ?? entry?.note ?? entry?._rawValue ?? entry
      const streams = Object.values(n?.video?.media?.stream || {}).flat()
      xhsSrc = streams.map((s) => s && s.masterUrl).filter(Boolean).sort((a, b) => b.length - a.length)[0]
        || (n?.video?.url && /^https?:/.test(n.video.url) ? n.video.url : '')
    } catch {}
  }

  return {
    title: pick('#detail-title') || '',
    desc: pick('#detail-desc') || '',
    author: pick('.username') || '',
    postedAt: pick('.date') || '',
    likes: counters[0] ?? '',
    collects: counters[1] ?? '',
    comments: counters[2] ?? '',
    image: img,
    images,
    tags,
    videoSrc: /^https?:/.test(xhsSrc) ? xhsSrc : '',
    format: xhsSrc ? 'video' : 'image',
  }
}


async function scrapeDouyin() {
  const isModal = /[?&]modal_id=\d{15,20}/.test(location.href)
  const root = document.querySelector('[data-e2e="feed-active-video"]')
    || document.querySelector('[data-e2e="note-detail"], [data-e2e="video-detail"]')
    || document.body
  const e2e = (k) => root.querySelector(`[data-e2e="${k}"]`)?.innerText?.trim() || ''
  
  const h1 = document.querySelector('h1')?.innerText?.trim() || ''
  
  const titleGuess = (h1 || document.title).replace(/\s*-\s*抖音.*$/, '').replace(/\s+#\S+/g, '').trim()

  
  const seen = new Set()
  const rootImgs = [...root.querySelectorAll('img')]
    .map((i) => i.src)
    .filter((s) => s && !seen.has(s) && (seen.add(s), true))
  const images = rootImgs.filter((s) => /aweme_images/.test(s))
  const isNote = /\/note\//.test(location.pathname) || images.length > 0
  let image = (isNote ? images[0] : '') || rootImgs.find((s) => /pcweb_cover/.test(s)) || ''

  
  let cap = null
  for (const e of root.querySelectorAll('div,span,p')) {
    const t = (e.innerText || '').trim()
    if (t.includes('发布时间：') && t.length < 1000 && t.startsWith(titleGuess.slice(0, 8))) {
      if (!cap || t.length < cap.innerText.length) cap = e
    }
  }
  const capText = cap ? cap.innerText.trim() : ''
  let postedAt = (capText.match(/发布时间：([0-9: -]+)/) || [])[1] || ''
  let desc = capText.replace(/\s*发布时间：[\s\S]*$/, '').replace(/\n*展开$/, '').trim()
  if (!desc) desc = e2e('video-desc').replace(/\n*展开$/, '').trim()
  if (!postedAt) {
    
    postedAt = (e2e('video-info').match(/·\s*([0-9]{4}年[0-9]{1,2}月[0-9]{1,2}日|[0-9]{1,2}月[0-9]{1,2}日)/) || [])[1] || ''
  }
  
  const descHead = desc.replace(/#[^\s#]+/g, '').trim()
  const firstSentence = (descHead.match(/^[^。！？!?]{2,}?[。！？!?]/) || [descHead.slice(0, 30)])[0].trim()
  const title = h1
    ? h1.replace(/\s+#\S+/g, '').trim()
    : firstSentence.length <= 30 ? firstSentence : firstSentence.slice(0, 30)

  const author = [...(root.querySelector('[data-e2e="user-info"]')?.querySelectorAll('span,a') || [])]
    .map((e) => e.innerText.trim()).find((t) => t && t.length < 15 && !/\d/.test(t))
    || e2e('feed-video-nickname').replace(/^@/, '').split(/\s*·\s*/)[0]

  
  
  
  let videoSrc = ''
  let imageData = ''
  
  const readVideoSrc = () => {
    const awemeId = (location.pathname.match(/\/(?:video|note)\/(\d{15,20})/) || location.href.match(/[?&]modal_id=(\d{15,20})/) || [])[1] || ''
    const el = root.querySelector('video')
    const elSrc = el ? el.currentSrc || el.src || '' : ''
    if (/^https?:/.test(elSrc)) return elSrc
    try {
      const ld = window._ROUTER_DATA?.loaderData
      const key = ld && Object.keys(ld).find((k) => /video|note/.test(k))
      const detail = key ? (ld[key]?.videoInfoRes?.item_list?.[0] || ld[key]?.noteInfoRes?.item_list?.[0]) : null
      const s = detail?.video?.play_addr?.url_list?.[0] || detail?.video?.play_api || ''
      if (/^https?:\/\//.test(s) && !s.includes('[')) return s
    } catch {}
    if (awemeId && /\/(?:video|note)\/\d{15,20}/.test(location.pathname)) return ''
    const res = performance.getEntriesByType('resource').map((e) => e.name)
    const cdn = res.filter((n) => /^https?:/.test(n) && /media-video|\.mp4\?/.test(n) && !n.startsWith(location.origin))
    const mine = awemeId ? cdn.filter((n) => n.includes(awemeId)) : cdn
    return mine.length ? mine[mine.length - 1] : ''
  }
  const isVideoPost = !isNote || /\/video\//.test(location.pathname)
  if (isVideoPost) {
    const v = root.querySelector('video')
    for (let i = 0; i < 3 && !videoSrc; i++) {
      videoSrc = readVideoSrc()
      if (videoSrc || !v) break
      
      try {
        v.muted = true
        await v.play()
      } catch {}
      await new Promise((r) => setTimeout(r, 1500))
    }
    try {
      if (v && !v.paused) {
        v.pause()
        v.muted = false
      }
      if (v && v.videoWidth > 0) {
        v.currentTime = Math.min(1, (v.duration || 2) / 2)
        await Promise.race([
          new Promise((r) => v.addEventListener('seeked', r, { once: true })),
          new Promise((r) => setTimeout(r, 1500)),
        ])
        await new Promise((r) => setTimeout(r, 250))
        const c = document.createElement('canvas')
        c.width = v.videoWidth
        c.height = v.videoHeight
        c.getContext('2d').drawImage(v, 0, 0)
        const url = c.toDataURL('image/jpeg', 0.85)
        
        if (url.length > 20000) imageData = url
        else {
          v.currentTime = Math.min(2, v.duration || 3)
          await Promise.race([
            new Promise((r) => v.addEventListener('seeked', r, { once: true })),
            new Promise((r) => setTimeout(r, 1500)),
          ])
          await new Promise((r) => setTimeout(r, 250))
          c.getContext('2d').drawImage(v, 0, 0)
          imageData = c.toDataURL('image/jpeg', 0.85)
        }
      }
    } catch {}
  }

  const tags = (desc.match(/#[^\s#]+/g) || []).slice(0, 10)
  const v0 = document.querySelector('video')

  return {
    title, desc, author, postedAt,
    likes: e2e('video-player-digg'),
    collects: e2e('video-player-collect'),
    comments: e2e('feed-comment-icon'),
    image, images, imageData, videoSrc, tags,
    
    videoDuration: v0 && Number.isFinite(v0.duration) ? Math.round(v0.duration) : 0,
    format: isNote ? 'image' : 'video',
  }
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  currentTab = tab
  const url = tab?.url || ''
  if (/xiaohongshu\.com\/(explore|discovery\/item)\//.test(url)) {
    setPageState('小红书笔记页已识别', true)
    btn.disabled = false
  } else if (/douyin\.com\/(video|note)\/\d+/.test(url) || (/douyin\.com/.test(url) && /[?&]modal_id=\d{15,20}/.test(url))) {
    setPageState('抖音作品页已识别', true)
    btn.disabled = false
  } else if (/xiaohongshu\.com/.test(url)) {
    setPageState('当前是小红书，不是笔记详情页')
    setStatus('请先打开某条笔记的详情页再采集。')
  } else if (/douyin\.com/.test(url)) {
    setPageState('当前是抖音，不是作品详情页')
    setStatus('请先打开某条视频或图文的详情页再采集。')
  } else {
    setPageState('当前页面不支持')
    setStatus('打开小红书笔记或抖音作品详情页后，再点本插件。')
  }
}

btn.addEventListener('click', async () => {
  if (!currentTab?.id) return
  btn.disabled = true
  setBtn('采集中…')
  setStatus('')
  try {
    
    const isDouyin = /douyin\.com/.test(currentTab.url || '')
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: currentTab.id },
      world: 'MAIN',
      func: isDouyin ? scrapeDouyin : scrapeNote,
    })
    const data = res?.result
    if (!data || (!data.title && !data.desc)) {
      throw new Error('页面还没加载完（标题和正文都为空），等两秒重试')
    }

    
    let url = currentTab.url || ''
    const mid = url.match(/[?&]modal_id=(\d{15,20})/)
    if (isDouyin && mid && !/douyin\.com\/(video|note)\//.test(url)) {
      url = `https://www.douyin.com/${data.format === 'image' ? 'note' : 'video'}/${mid[1]}`
    }
    const resp = await fetch('http://127.0.0.1:5173/__collect', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, platform: isDouyin ? '抖音' : '小红书', ...data }),
    })
    const out = await resp.json()
    if (!resp.ok || !out.ok) throw new Error(out.error || `HTTP ${resp.status}`)

    
    setBtn('已采集', 'done')
    const lines = ['已存进灵感库']
    if (out.image) lines.push('封面图已存')
    if (data.format === 'video') {
      lines.push(out.videoFile ? '视频已存：工作台里能直接播' : '未获取到视频：请等画面开始播放后重新采集')
    }
    lines.push('原文和拆解会自动补齐，稍后在工作台看结果')
    if (out.converted) lines.push(`这条已建好作品「${out.converted}」`)
    setStatus(lines.join('\n'), 'ok')
  } catch (e) {
    setBtn('采集当前笔记')
    btn.disabled = false
    const msg = String(e?.message || e)
    setStatus(
      msg.includes('Failed to fetch')
        ? '无法连接工作台：请先启动工作台，然后重试。'
        : `采集失败：${msg}`,
      'error',
    )
  }
})

init()
