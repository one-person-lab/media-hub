#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hasCli, justVersion } from './env-core.mjs'
import { readLlmKey } from './llm-core.mjs'
import { checkTool, REQUIRED_TOOLS, HOST_ARCH } from './fetch-binaries.mjs'
import { lastArtifactDay } from './collect-runs.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')


const STALE_MS = 2 * 60 * 60 * 1000

const CRON_DAYS = 2

const TASK_CN = { collect: '数据', viral: '爆款', favorites: '收藏', 'publish-check': '发布核对', benchmark: '对标' }
const TASK_PAGE = { collect: '复盘', viral: '爆款', favorites: '灵感库', 'publish-check': '日历', benchmark: '对标' }

function readJson(p) {
  try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null }
}

function frontmatter(md) {
  const m = String(md).match(/^---\n([\s\S]*?)\n---/)
  if (!m) return {}
  const out = {}
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/)
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '')
  }
  return out
}

function newestMd(dir) {
  if (!existsSync(dir)) return null
  let best = null
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.md') && (!best || statSync(p).mtimeMs > statSync(best).mtimeMs)) best = p
    }
  }
  walk(dir)
  return best
}

const item = (id, title, state, detail, next) => ({ id, title, state, detail, next })

const basenameNoExt = (p) => p.split('/').pop().replace(/\.json$/, '')


function rebuildData(root) {
  const r = spawnSync(process.execPath, ['scripts/build-data.mjs'], { cwd: root, encoding: 'utf8' })
  const out = `${r.stdout || ''}${r.stderr || ''}`
  const msg = String(out).split('\n').map((l) => l.trim()).find((l) => /^Error:/i.test(l)) || ''
  return { ok: r.status === 0, error: msg.replace(/^Error:\s*/i, '').slice(0, 200) }
}


export async function checkItems({ root = ROOT, data = rebuildData(root), probe = {} } = {}) {
  const {
    hasEgo = hasCli('ego-browser'),
    llmKey = readLlmKey(),
    bins = () => Promise.all(REQUIRED_TOOLS.map((t) => checkTool(HOST_ARCH, t))),
  } = probe
  const items = []
  const now = Date.now()

  
  const gen = readJson(join(root, 'src/data/generated.json'))
  if (!data.ok) items.push(item('data', '界面数据读得到', 'missing', data.error || '界面数据生成失败', '按报错提示修复后，再点一次自检'))
  else if (!gen) items.push(item('data', '界面数据读得到', 'missing', '数据生成完成，但界面仍读不到数据', '请重新运行自检；若仍失败请重启应用'))
  else items.push(item('data', '界面数据读得到', 'ready', `作品 ${(gen.topics || []).length} · 稿件 ${(gen.articles || []).length} · 平台数据 ${(gen.snapshots || []).length}`, ''))

  
  for (const r of await bins()) {
    items.push(item(`bin-${r.tool}`, r.tool === 'ffmpeg' ? '视频处理组件 ffmpeg' : '时长读取 ffprobe', r.ready ? 'ready' : 'missing',
      r.ready ? justVersion(r.version) || '已安装' : r.reason === 'invalid' ? r.detail : '未安装',
      r.ready ? '' : '到「环境」页点「安装」，装完回来再检一次'))
  }
  items.push(item('cli-ego', '浏览器组件', hasEgo ? 'ready' : 'missing', hasEgo ? '已安装' : '未安装',
    hasEgo ? '' : '安装浏览器组件（Ego Lite），装完点「重新检查」'))

  
  items.push(item('llm', 'AI 模型密钥', llmKey ? 'ready' : 'missing', llmKey ? '已填写' : '未填写',
    llmKey ? '' : '到「设置 → AI 模型」填写密钥，拆解和创作都要用它'))

  
  const accounts = readJson(join(root, 'config/accounts.json')) || []
  const broken = accounts.filter((a) => !a.platform || !a.key || !a.script || !existsSync(join(root, String(a.script))))
  items.push(item('accounts', `已添加 ${accounts.length} 个账号`, accounts.length && !broken.length ? 'ready' : 'missing',
    accounts.length ? (broken.length ? `缺少发布组件：${broken.map((a) => a.platform || a.key).join('、')}` : '平台、后台地址、发布组件都齐') : '没有添加任何账号',
    accounts.length && !broken.length ? '' : '在「账号」页把账号补全'))

  
  const got = readJson(join(root, 'metrics/login-state.json'))?.platforms || {}
  const ok = [], out = [], stale = [], none = []
  for (const a of accounts) {
    const r = got[a.platform]
    if (!r) none.push(a.platform)
    else if (r.state !== 'ok') out.push(a.platform)
    else if (now - new Date(r.checkedAt || 0).getTime() > STALE_MS) stale.push(a.platform)
    else ok.push(a.platform)
  }
  const loginState = out.length ? 'missing' : stale.length || none.length ? 'stale' : ok.length ? 'ready' : 'missing'
  items.push(item('login', '账号登录状态', loginState,
    [ok.length && `${ok.length} 个已登录`, out.length && `要重新扫码：${out.join('、')}`, stale.length && `登录检查超过 2 小时：${stale.join('、')}`, none.length && `未检测：${none.join('、')}`].filter(Boolean).join(' · '),
    loginState === 'ready' ? '' : '在「账号」页逐个扫码；检测会占用浏览器，别和采集同时点'))

  
  const cardFile = newestMd(join(root, 'content/Inbox/采集笔记'))
  if (!cardFile) {
    items.push(item('collect', '采集来的东西', 'missing', '一条笔记都没有', '到「收集 → 灵感库」粘一条链接采集一次'))
  } else {
    const fm = frontmatter(readFileSync(cardFile, 'utf8'))
    const cover = fm.coverImage ? existsSync(join(root, 'public', fm.coverImage.replace(/^\//, ''))) : false
    const pages = fm.sourceImages ? existsSync(join(root, 'public/inspiration', fm.sourceImages)) : false
    const miss = [!cover && '封面', !pages && '逐页原图'].filter(Boolean)
    items.push(item('collect', '采集来的东西', miss.length ? 'stale' : 'ready',
      `最近一条「${fm.title || '无标题'}」${miss.length ? `缺${miss.join('和')}` : '：封面与原图都在'}`,
      miss.length ? '这条只采集了一半；到那条笔记上点重新采集把图补回来' : ''))
  }

  
  const rawDir = join(root, 'metrics/raw')
  const days = existsSync(rawDir)
    ? readdirSync(rawDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse().slice(0, 7)
    : []
  const snaps = days.map((f) => ({ day: f.replace('.json', ''), plats: Object.values(readJson(join(rawDir, f))?.platforms || {}) }))
  const fansOf = (ps) => ps.filter((p) => Number(p?.followers) > 0).length
  const listsOf = (ps) => ps.filter((p) => (p?.publishedList || []).length).length
  const fanHit = snaps.find((x) => fansOf(x.plats))
  const listHit = snaps.find((x) => listsOf(x.plats))
  items.push(item('daily', '粉丝与作品数据', fanHit ? 'ready' : 'missing',
    fanHit ? `${fanHit.day} 有 ${fansOf(fanHit.plats)} 个平台读到粉丝数` : '最近 7 天没有一次采集读到粉丝数',
    fanHit ? '' : '跑一次数据同步；数据一直是 0，通常是账号登录失效了，先到「账号」页检查'))
  items.push(item('publish-list', '已发布列表', listHit ? 'ready' : 'missing',
    listHit ? `${listHit.day} 有 ${listsOf(listHit.plats)} 个平台列出了已发条目` : '最近 7 天没有一次采集列出已发条目',
    listHit ? '' : '跑一次发布检测；采不到不等于没发，检测失败只会留「未检测」'))
  
  for (const t of ['collect', 'viral', 'favorites', 'publish-check']) {
    const day = lastArtifactDay(root, t)
    const gap = day ? Math.floor((now - new Date(`${day}T23:59:59`).getTime()) / 86400000) : null
    const live2 = day && gap <= CRON_DAYS
    items.push(item(`task-${t}`, `${TASK_CN[t]}记录`, live2 ? 'ready' : day ? 'stale' : 'missing',
      day ? `最近 ${day}${live2 ? '' : ` · 隔了 ${gap} 天`}` : '本机没有它采集来的东西',
      live2 ? '' : `到「${TASK_PAGE[t]}」页点立即${t === 'publish-check' ? '检测' : '采集'}；先确认那个平台还是登录状态`))
  }
  
  const benchDay = lastArtifactDay(root, 'benchmark')
  if (!benchDay) items.push(item('task-benchmark', '对标账号收录', 'missing', '一个对标账号都没有', '已暂停自动采集；要用的话在「对标」页手动跑一次'))

  
  const cardsDir = join(root, 'content/Projects/配图')
  const jsons = existsSync(cardsDir) ? readdirSync(cardsDir).filter((f) => f.endsWith('.json')) : []
  if (!jsons.length) {
    items.push(item('cards', '配图成片', 'missing', '一套配图都没有', '先在创作台写一篇稿子，再渲染配图'))
  } else {
    const newest = jsons.map((f) => join(cardsDir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
    const c = readJson(newest)
    const want = (c?.pages || []).length
    const dir = join(root, 'public/cards', String(c?.slug || basenameNoExt(newest)))
    const have = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d+\.png$/.test(f)).length : 0
    items.push(item('cards', '配图成片', want && have >= want ? 'ready' : 'missing',
      `最近一套「${c?.title || ''}」${have}/${want} 页`, want && have >= want ? '' : '到那篇稿子上点重新渲染'))
  }

  
  items.push(item('push', '草稿保存到平台草稿箱', 'manual', '这一步只能人工确认', '到对应平台的创作者后台，草稿箱里看到那条才算完成'))

  return {
    ok: !items.some((i) => i.state === 'missing'),
    at: new Date().toISOString(),
    arch: HOST_ARCH,
    items,
  }
}


export async function runSelfCheck({ root = ROOT, logger = console } = {}) {
  const result = await checkItems({ root })
  const out = join(root, 'metrics/selfcheck.json')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify(result, null, 2))
  logger.info(`[selfcheck] ${result.ok ? '全过' : '有没过的项目'}：${result.items.filter((i) => i.state !== 'ready' && i.state !== 'manual').length} 项待处理`)
  return result
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await runSelfCheck()
  for (const i of r.items) console.log(`${i.state === 'ready' ? '✓' : i.state === 'manual' ? '·' : '✗'} ${i.title} — ${i.detail}${i.next ? `｜${i.next}` : ''}`)
  process.exit(r.ok ? 0 : 1)
}
