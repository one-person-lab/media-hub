#!/usr/bin/env node
/**
 * 创作委托的判据与读写：config/delegations.json 是唯一事实源。
 * 界面（/__delegate）保存走这里，排班与编排线只读它——改口径只有这一个入口。
 *
 * 校验口径：
 *  - 品牌必须是登记过的品牌档案；账号必须是 config/accounts.json 里的 id
 *  - 版式/主题只认 config/card-layouts.json / card-themes.json 的枚举，留空 = 创作时自己定
 *  - 时刻 1–4 个、每个 HH:MM（一个时刻 = 一天一集），星期 1–7，两者交给排班器算抖动与宽限
 *  - limitMinutes 是单集硬止损（写稿段撞上限就判失败），不是「大概多久」
 *
 * 类型（界面侧那份 delegate-core.d.mts 同步这一份）：
 *
 *   type Delegation = {
 *     id: string; name: string; icon: string; enabled: boolean
 *     brand: string; form: 'image' | 'video'; brief: string
 *     accounts: string[]; at: string[]; days: number[]
 *     card: { layout: string; theme: string; pages: number }
 *     queue: { minLeft: number; keywords: string[]; fillCount: number }
 *     limitMinutes: number
 *     createdAt: string; updatedAt: string
 *   }
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { hasHeatData, heatScore } from './viral-heat-core.mjs'
import { SHORT_COPY_SECTION, publishTextFor, readCardSidecar, listAccounts } from './collect-note-core.mjs'
import { localDay } from './day-core.mjs'
import { checkCard, summarize } from './card-core.mjs'

const ROOT = process.env.MEDIA_HUB_ROOT || process.cwd()
export const DELEGATIONS_REL = 'config/delegations.json'

/** 「这一集还在跑」只许一种说法：端点先挡与编排自己挡撞的是同一件事，两处各写一遍迟早漂移。 */
export const busyEpisodeText = (name) => `「${name}」这一集还在跑`

const DEFAULTS = {
  icon: 'clapperboard',
  enabled: true,
  form: 'image',
  brief: '',
  at: ['08:40'],
  days: [1, 2, 3, 4, 5, 6, 7],
  limitMinutes: 40,
}

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/** 读全量委托：文件不在/读崩 = 一条没设，不炸调用方 */
export function readDelegations(root = ROOT) {
  const j = readJson(join(root, DELEGATIONS_REL))
  return Array.isArray(j?.delegations) ? j.delegations : Array.isArray(j) ? j : []
}

const hhmm = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || ''))
const uniq = (list) => [...new Set(list)]
const nowIso = () => new Date().toISOString()

/** 校验并补全一份委托（不落盘；界面保存与测试都用它）。
 *  root 是给「找回旧条目保 createdAt」那一步用的：调用方读写的是它那一棵树，
 *  认错了树就会把一条老委托的建账日冲成今天。 */
export function planDelegation(input, { accounts = [], layouts = [], themes = [], products = [] } = {}, root = ROOT) {
  const src = input && typeof input === 'object' ? input : {}
  const name = String(src.name ?? '').trim()
  if (!name) throw new Error('名字得填一个：列表上那一行就是它')
  if (name.length > 24) throw new Error('名字别超 24 字：卡片那一行放不下')
  const brand = String(src.brand ?? '').trim()
  if (!brand) throw new Error('品牌要选一个：写稿、卡面与 CTA 全部回品牌档案取数')
  if (products.length && !products.includes(brand)) throw new Error(`品牌「${brand}」还没登记：先去品牌页建档案`)
  const form = src.form === 'video' ? 'video' : 'image'
  const ids = accounts.map((a) => a.id)
  const list = uniq((Array.isArray(src.accounts) ? src.accounts : []).map((x) => String(x ?? '').trim()).filter(Boolean))
  if (!list.length) throw new Error('至少选择一个发布账号')
  if (ids.length) {
    const bad = list.filter((x) => !ids.includes(x))
    if (bad.length) throw new Error(`账号不存在：${bad.join('、')}`)
  }
  const atList = uniq((Array.isArray(src.at) ? src.at : [src.at]).map((x) => String(x ?? '').trim()).filter(Boolean)).sort()
  if (!atList.length) throw new Error('至少设置一个运行时间')
  if (atList.length > 4) throw new Error('运行时间最多 4 个')
  if (atList.some((t) => !hhmm(t))) throw new Error('运行时间格式应为 08:40')
  const days = uniq((Array.isArray(src.days) ? src.days : DEFAULTS.days).map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))
  if (!days.length) throw new Error('至少选择一天')
  const rawCard = src.card && typeof src.card === 'object' ? src.card : {}
  const layout = String(rawCard.layout ?? '').trim()
  if (layout && layouts.length && !layouts.includes(layout)) throw new Error(`版式「${layout}」不存在`)
  const theme = String(rawCard.theme ?? '').trim()
  if (theme && themes.length && !themes.includes(theme)) throw new Error(`主题「${theme}」不存在`)
  const pages = Number(rawCard.pages ?? 5)
  if (!Number.isInteger(pages) || pages < 1 || pages > 12) throw new Error('页数应为 1–12 的整数')
  const rawQueue = src.queue && typeof src.queue === 'object' ? src.queue : {}
  const minLeft = Number(rawQueue.minLeft ?? 2)
  if (!Number.isInteger(minLeft) || minLeft < 0 || minLeft > 50) throw new Error('保留下限应为 0–50 的整数')
  const fillCount = Number(rawQueue.fillCount ?? 3)
  if (!Number.isInteger(fillCount) || fillCount < 1 || fillCount > 10) throw new Error('补充数量应为 1–10 的整数')
  const keywords = uniq((Array.isArray(rawQueue.keywords) ? rawQueue.keywords : []).map((k) => String(k ?? '').trim()).filter(Boolean))
  if (keywords.length > 10) throw new Error('关键词最多 10 个')
  const limitMinutes = Number(src.limitMinutes ?? DEFAULTS.limitMinutes)
  if (!Number.isInteger(limitMinutes) || limitMinutes < 15 || limitMinutes > 120) throw new Error('单集上限应为 15–120 分钟')
  const prior = readDelegations(root).find((d) => d.id === src.id)
  return {
    id: String(src.id || `dlg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    name,
    icon: String(src.icon || DEFAULTS.icon),
    enabled: src.enabled === undefined ? DEFAULTS.enabled : !!src.enabled,
    brand,
    form,
    brief: String(src.brief ?? DEFAULTS.brief).trim(),
    accounts: list,
    at: atList,
    days,
    card: { layout, theme, pages },
    queue: { minLeft, keywords, fillCount },
    limitMinutes,
    createdAt: (prior && prior.createdAt) || src.createdAt || nowIso(),
    updatedAt: nowIso(),
  }
}

function writeDelegations(root, list) {
  const abs = join(root, DELEGATIONS_REL)
  // tmp + rename：半截 JSON 会让排班与界面一起读崩。tmp 带 pid：两份进程同刻写同一份盘时，
  // 共用一个名字会互相顶掉，后 rename 的那一家拿到 ENOENT
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(`${abs}.${process.pid}.tmp`, `${JSON.stringify({ delegations: list }, null, 2)}\n`)
  renameSync(`${abs}.${process.pid}.tmp`, abs)
  return list
}

/** 新增或按 id 覆盖 */
export function upsertDelegation(delegation, root = ROOT) {
  const list = readDelegations(root)
  const i = list.findIndex((d) => d.id === delegation.id)
  if (i >= 0) list.splice(i, 1, delegation)
  else list.push(delegation)
  return writeDelegations(root, list)
}

export function removeDelegation(id, root = ROOT) {
  return writeDelegations(root, readDelegations(root).filter((d) => d.id !== id))
}

export function setEnabled(id, enabled, root = ROOT) {
  return writeDelegations(
    root,
    readDelegations(root).map((d) => (d.id === id ? { ...d, enabled: !!enabled, updatedAt: nowIso() } : d)),
  )
}

const GENERATED_REL = 'src/data/generated.json'

/** generated.json 是 gen:data 的产物；委托线只读它，不再扫一遍 markdown */
export function readGenerated(root = ROOT) {
  const j = readJson(join(root, GENERATED_REL))
  return {
    topics: Array.isArray(j?.topics) ? j.topics : [],
    viral: Array.isArray(j?.viral) ? j.viral : [],
  }
}

const asRel = (file) => (String(file || '').startsWith('content/') ? String(file) : `content/${file}`)

/** 卡片文件的真实 mtime：选题池里「新立的后写」靠它排序，读不到按 0（排到最后） */
function mtimeOf(root, rel) {
  try {
    return statSync(join(root, rel)).mtimeMs
  } catch {
    return 0
  }
}

/** 卡上没写状态就是刚立的题（build-data 的默认值同一口径） */
const topicStatus = (t) => String(t.status || '待创作')

/** 可创作的选题：status 待创作（送去创作即从选题库收起） */
export function readTopicQueue(root = ROOT) {
  return readGenerated(root).topics
    .filter((t) => t?.title && t?.file && topicStatus(t) === '待创作')
    .map((t) => ({
      title: String(t.title),
      rel: asRel(t.file),
      form: t.form === 'video' ? 'video' : t.form === 'image' ? 'image' : '',
      product: String(t.product || ''),
      status: topicStatus(t),
      heat: heatScore(t),
      hasHeat: hasHeatData(t),
      mtime: mtimeOf(root, asRel(t.file)),
    }))
}

/** 补题池：未立过项、且在时间窗内的采集卡；这里不排序，排序与截断在挑题的那一层做 */
export function readViralQueue(root = ROOT, { sinceMs = 14 * 86400_000 } = {}) {
  const cutoff = Date.now() - sinceMs
  const stamp = (v) => {
    const t = Date.parse(String(v || ''))
    return Number.isFinite(t) ? t : 0
  }
  return readGenerated(root).viral
    .filter((v) => v?.title && v?.file && !String(v.converted || '').trim())
    .map((v) => ({
      title: String(v.title),
      rel: asRel(v.file),
      platform: String(v.platform || 'xiaohongshu'),
      heat: Number.isFinite(v.heat) ? v.heat : heatScore(v),
      hasHeat: hasHeatData(v),
      mtime: Math.max(stamp(v.capturedAt), stamp(v.publishedAt)),
      converted: String(v.converted || ''),
    }))
    .filter((v) => !v.mtime || v.mtime >= cutoff)
}

/** 本机登记的号：id 是这一行稿落在哪个发布排期目录，platform 是它属于哪个平台。
 *  吃 config/accounts.json 原表——编排线推草稿认的就是这一张（collect-note-core 的 listAccounts）；吃 generated.json 那份投影会差一步：新登记的号在产物重建前会被保存拒成「账号不存在」，而删掉的号反而放行。
 *  listAccounts 遇到缺表/脏行是抛的，这里按字典那一路的规矩回落空数组（空 = 不校验）。 */
export function readAccounts(root = ROOT) {
  let list
  try {
    list = listAccounts(root)
  } catch {
    return []
  }
  return list.map((a) => ({ id: String(a.id), platform: String(a.platform) }))
}

/** 校验一份委托要对着哪几张登记表。判据只有这一份：路由里再 parse 一遍 json，
 *  界面拒的值和机器认的值就会分家。读不到的那一路给空数组——planDelegation 里
 *  每条都按「字典空就是不校验」写的，宁可不校验也不拿猜出来的枚举去拒人。 */
export function delegationDict(root = ROOT) {
  const keys = (arr, key) => (Array.isArray(arr) ? arr.map((x) => x?.[key]).filter(Boolean) : [])
  // 品牌这一路吃字符串项，与 build-data 的 parseProductProfiles 同一口径（那份先 typeof string 再取 name）
  const names = (arr) => (Array.isArray(arr) ? arr : []).map((p) => (typeof p === 'string' ? p : p?.name)).filter(Boolean)
  return {
    accounts: readAccounts(root),
    layouts: keys(readJson(join(root, 'config/card-layouts.json'))?.layouts, 'layout'),
    themes: keys(readJson(join(root, 'config/card-themes.json'))?.themes, 'key'),
    products: names(readJson(join(root, 'config/products.json'))?.products),
  }
}

/** 去重键：标题里的 #话题 与空白都不算差别（采集卡与选题卡常是同句话）。
 *  这里整块剥 `#话题`，与 collect-note-core、build-data、store 里三处私有同名 normTitle 同名不同义——那份只剥符号、留着话题文字，传 excludeTitles 或判「是否已立项」时别拿那份的键来对这份的题。 */
export function normTitle(title) {
  return String(title || '')
    .replace(/#[^\s#]+/g, '')
    .replace(/[\s\u3000]/g, '')
    .replace(/[，。、！？；：,.!?;:]/g, '')
    .toLowerCase()
}

const isToCreate = (d) => topicStatus(d) === '待创作'

/** 从选题池挑下一集。只报数，不动浏览器：`left` 低于留底时由爆款补采那一段去补题 */
export function pickTopic({ queue = [], excludeTitles = [], delegation }) {
  const brand = String(delegation?.brand || '')
  const form = delegation?.form === 'video' ? 'video' : 'image'
  const keywords = (delegation?.queue?.keywords || []).map((k) => normTitle(k)).filter(Boolean)
  const skip = new Set(excludeTitles.map(normTitle))

  const byBrand = queue.filter((t) => isToCreate(t) && (!brand || t.product === brand))
  const pool = byBrand
    .filter((t) => !t.form || t.form === form)
    .map((t) => ({ ...t, from: 'pool' }))
  const hit = keywords.length
    ? pool.filter((t) => keywords.some((k) => normTitle(t.title).includes(k)))
    : pool
  const fresh = hit.filter((t) => !skip.has(normTitle(t.title)))

  fresh.sort((a, b) => (b.heat || 0) - (a.heat || 0) || (a.mtime || 0) - (b.mtime || 0))
  const topic = fresh[0] || null
  const left = fresh.length
  const low = left < (delegation?.queue?.minLeft ?? 0)

  const reason = topic
    ? low ? `保留 ${left} 条，低于下限 ${delegation.queue.minLeft}` : ''
    : !queue.some(isToCreate)
      ? '队列里没有「待创作」的选题'
      : !byBrand.length
        ? `品牌「${brand}」下没有待创作的选题`
        : hit.some((t) => skip.has(normTitle(t.title)))
          ? '符合条件的选题本周已运行'
          : keywords.length
            ? `没有命中关键词「${delegation.queue.keywords.join('、')}」的待创作选题`
            : '没有对得上产出形态的选题'
  return { topic, left, reason, list: fresh }
}

/** 界面那块「选题队列」用：拿 pickTopic 同一套筛选的结果，取排好序的前 limit 条。
 *  判据只有一份——界面重抄一遍筛选，机器挑的题和界面列的题就会分家。
 *  perDay = 这条委托一天跑几集（= 时刻的个数），用来把「还几条」换成「还够跑几天」。 */
export function queuePeek({ queue = [], excludeTitles = [], delegation, perDay = 1, limit = 5 }) {
  const { left, list } = pickTopic({ queue, excludeTitles, delegation })
  const every = Math.max(1, Number(perDay) || 1)
  return { left, days: Math.floor(left / every), top: list.slice(0, limit).map((t) => ({ title: t.title, rel: t.rel })) }
}

/** 委托那几趟排班任务的名字前缀：排班器自己不认识委托，派发与回收都按这一个前缀判。 */
export const DELEGATE_TASK_PREFIX = 'delegate:'

/** 排班任务名 → 委托 id；不是委托的趟（viral、collect 这些既有定时）回 null。
 *  接线层拿它决定这一趟归编排线还是归 /__run-script，判据只在这一处。 */
export function delegateIdOf(task) {
  const t = String(task || '')
  return t.startsWith(DELEGATE_TASK_PREFIX) ? t.slice(DELEGATE_TASK_PREFIX.length) : null
}

/** 委托 → 排班任务：一个时刻一行，名字带时刻，改点后排班状态自然分家。
 *  名字用 id 不用标题：排班的账（metrics/auto-run.json）按名字记，改显示名不许把历史账挪走。
 *  时刻先再去重再排序：排班按名字记当天的账，同一行重复进队会把一集跑两遍。
 *  星期几：days 是 1–7（1=周一），缺省 = 每天；getDay 的 0 是周日，记作 7。
 *  今天不补昨天的欠账——宽限到点 dueJobs 自己放弃，这里不替它做决定。 */
export function delegateJobs(delegations = [], { now = Date.now() } = {}) {
  const dow = new Date(now).getDay() || 7
  return delegations
    .filter((d) => d?.id && d.enabled !== false && (Array.isArray(d.days) ? d.days.includes(dow) : true))
    .flatMap((d) => uniq((Array.isArray(d.at) ? d.at : [d.at]).map((v) => String(v).trim()).filter(Boolean)).sort()
      .map((at) => ({
        name: `${DELEGATE_TASK_PREFIX}${d.id}@${at}`,
        task: `${DELEGATE_TASK_PREFIX}${d.id}`,
        at,
        jitterMin: 10,
        graceMin: 120,
      })))
}

/** md 按 `## 段名` 切成 { 段名: 该段正文 }（标题行本身不算正文）；`#` 那一行之前归到 __head */
function sections(md) {
  const buckets = {}
  let current = '__head'
  for (const line of String(md || '').split('\n')) {
    const heading = line.match(/^##\s+(.+)$/)
    if (heading) {
      current = heading[1].trim()
      buckets[current] = buckets[current] || []
    } else {
      (buckets[current] = buckets[current] || []).push(line)
    }
  }
  return Object.fromEntries(Object.entries(buckets).map(([name, lines]) => [name, lines.join('\n').trim()]))
}

/** 分段判定只看文件：Agent 自报「写完了」不进台账，稿/json/png 三样齐才算过。
 *  发布用的文字取自 publishTextFor（与推草稿同一段），判定与真发出去的内容不会分家。 */
export function stageCheck({ root = ROOT, drafts = [], form = 'image', expectPages = 0 }) {
  const copyErrors = []
  let pageCount = 0
  let slug = ''
  let mainRel = ''

  for (const d of drafts) {
    const abs = join(root, d.rel)
    if (!existsSync(abs)) {
      copyErrors.push(`${d.platform} 版稿文件不存在：${d.rel}`)
      continue
    }
    const md = readFileSync(abs, 'utf8')
    const h1 = md.match(/^#\s+(.+)$/m)
    if (!h1 || !h1[1].trim()) copyErrors.push(`${d.platform} 版没有标题（第一行 # …）`)
    const sec = sections(md)
    if (d.platform === '小红书') {
      const body = sec['正文'] || sec['备忘录正文'] || ''
      if (!body) copyErrors.push('小红书版没有正文')
    } else if (SHORT_COPY_SECTION[d.platform]) {
      const text = publishTextFor(d.platform, sec['正文'] || '', sec[SHORT_COPY_SECTION[d.platform]] || '')
      if (!text) copyErrors.push(`${d.platform}文案是空的`)
    }
    if (!mainRel) {
      mainRel = d.rel
      slug = d.slug || slug
    }
  }

  const copy = copyErrors.length ? { ok: false, error: copyErrors.join('；') } : { ok: true }

  let card = { ok: true, detail: { pageCount: 0 } }
  if (form === 'image' && mainRel) {
    const side = readCardSidecar(mainRel, root)
    if (!side || !side.jsonRel || !side.data) {
      card = { ok: false, error: '稿末尾没挂上「卡片数据：<slug>.json」声明行，或那份 json 读不到' }
    } else {
      pageCount = Number(side.pageCount || 0)
      slug = side.slug || slug
      const { violations } = checkCard(side.data)
      card = violations?.length
        ? { ok: false, error: summarize(violations) }
        : expectPages && pageCount !== expectPages
          // 这一段的判据最后一句是「页数 == card.pages」：Agent 少写四页也算过，这条判据就等于没落地
          ? { ok: false, error: `图卡只写了 ${pageCount} 页，设定要 ${expectPages} 页` }
          : { ok: true, detail: { pageCount, jsonRel: side.jsonRel } }
    }
  }

  let render = { ok: true }
  if (form === 'image') {
    const dir = join(root, 'public/cards', slug || '')
    const pngs = slug && existsSync(dir) ? readdirSync(dir).filter((f) => /\.png$/i.test(f)) : []
    // 要几张以设定为准（卡面那一段已经把 json 页数钉在 card.pages 上）；没填设定才退回 json 实有页数
    const want = Math.max(1, expectPages || pageCount || 1)
    render = pngs.length >= want
      ? { ok: true, detail: { pngCount: pngs.length } }
      : { ok: false, error: `图卡只渲出 ${pngs.length} 张 png，要 ${want} 张（public/cards/${slug}）` }
  } else {
    const mp4 = join(root, 'public/videos', `${slug || ''}.mp4`)
    render = slug && existsSync(mp4)
      ? { ok: true }
      : { ok: false, error: `成片没落回来：public/videos/${slug || '?'}.mp4` }
  }

  return { copy, card, render }
}

export const RUNS_REL = 'metrics/delegate-runs.json'
const RUNS_KEEP = 200
const RUNS_DAYS = 90
/** 回收阈值要盖得住「真在跑的那一集最长能有多久」：补采 15 分等资源 + 62 分收工、写稿 15 分 + 单集上限最大
 *  120 分 + 轮询余量 2 分、卡面与渲染按最坏补渲算 20 分、推草稿 15 分等资源 + 四个号各 30 分钟上限再留版间停顿
 *  ——凑到 372 分。取 420：判早了会把还在跑的那一集的题顶掉重跑，同一题出两遍稿、推两遍草稿，比晚收账贵得多。 */
export const RUNS_STALE_MIN = 420

/** 本机「就地发布」接通的平台：人在工作台的弹层里按下那一下，脚本才替他点平台上的「发布」。
 *  这份名单不是新造的规矩，是照抄服务端那两道闸（改那一处就要改这一处）：
 *  `server-core.mjs` 的 `pressParams` 里那句 `if (!['小红书', '抖音'].includes(entry.platform)) throw …`，
 *  与 `press-publish.mjs` 开头那句同名单的 `die('no_adapter', …)`——但同一份脚本后面又用
 *  `die('adapter_unprobed', …)` 把抖音的 confirm 硬拦下来（抖音那一侧编辑器形态从没实测过，今天还停在只读探针），
 *  所以这里只剩小红书。两处都按句子搜，别按行号找：那个文件一直在长。
 *  推草稿的脚本每个号都有，但它们按铁律都停在「保存草稿」，所以不许拿 config 的 script 字段当「要人到场」的判据。 */
export const PRESS_PLATFORMS = ['小红书']

/** 集结局判定表：从上往下第一条命中即定
 *  aborted            → stopped        人按了停
 *  段级 error         → failed         哪一段没过就是失败，试运行也一样要报
 *  dryRun             → drafted        试运行本就不推草稿
 *  没推过草稿         → drafted        前五段齐但没放行推
 *  一个号都没推成     → failed         各号失败原因拼进 error
 *  推成的号里有 press → waiting-publish 就地发布接通的号要人按那一下，waiting 把它们列出来
 *  推成的号都不在 press → pushed       稿停在平台自己的草稿箱，失败号另记进 error
 *  pushSteps 与 press 里的 platform 一律是账号 id（同平台两个号各推各的，判据只认 id）
 *  返回值带 waiting: string[]，就是「等人点发布」的那几个账号 id，界面第六格的灰字直接读它 */
export function episodeOutcome({ aborted = false, dryRun = false, error = '', pushSteps = [], press = [] } = {}) {
  if (aborted) return { outcome: 'stopped', error: error || '人按了停止', waiting: [] }
  if (error) return { outcome: 'failed', error, waiting: [] }
  if (dryRun || !pushSteps.length) return { outcome: 'drafted', error: '', waiting: [] }
  const failed = pushSteps.filter((s) => !s.ok)
  const note = failed.map((s) => `${s.platform}：${s.error || '失败'}`).join(' / ')
  const waiting = pushSteps.filter((s) => s.ok && press.includes(s.platform)).map((s) => s.platform)
  if (failed.length === pushSteps.length) return { outcome: 'failed', error: note, waiting: [] }
  if (waiting.length) return { outcome: 'waiting-publish', error: note, waiting }
  return { outcome: 'pushed', error: note, waiting: [] }
}

/** 台账是扁平行数组，每行带委托 id；文件被手改成裸数组也照读——它是 gitignore 的本机账，不许读崩 */
export function readRuns(root = ROOT) {
  const j = readJson(join(root, RUNS_REL))
  return Array.isArray(j?.runs) ? j.runs : Array.isArray(j) ? j : []
}

/** 一次发给界面的行数：盘上留多久是 trimRuns 那两把尺（200 条 / 90 天），这里管的是「一趟发多少」，轴向不同。
 *  取末尾是按开账先后——台账就是 saveEpisode 一路 push 出来的追加序，界面自己会再按 startedAt 排。 */
export const RECENT_RUNS_LIMIT = 40
export const recentRuns = (root = ROOT) => readRuns(root).slice(-RECENT_RUNS_LIMIT)

/** 滚动窗口的两条尺：条数封顶 + 天数封顶 */
export function trimRuns(list, { now = Date.now(), keep = RUNS_KEEP, days = RUNS_DAYS } = {}) {
  return list.filter((r) => Number(r?.startedAt) >= now - days * 86400_000).slice(-keep)
}

export function writeRuns(list, root = ROOT, { now = Date.now() } = {}) {
  const abs = join(root, RUNS_REL)
  // tmp + rename：半截 JSON 会让排班与界面一起读崩；tmp 带 pid，两进程同刻写不互相顶掉
  mkdirSync(dirname(abs), { recursive: true })
  const keep = trimRuns(list, { now })
  writeFileSync(`${abs}.${process.pid}.tmp`, `${JSON.stringify({ runs: keep }, null, 2)}\n`)
  renameSync(`${abs}.${process.pid}.tmp`, abs)
  return keep
}

export function nextEpisodeNo(runs, id) {
  return runs.filter((r) => r.id === id).reduce((m, r) => Math.max(m, Number(r.no) || 0), 0) + 1
}

/** startedAt 一律 epoch 毫秒：滚动窗口和开机回收都按 Number(startedAt) 算年龄，
 *  写成 ISO 串的行会被当脏行整条删掉——崩了那一集的验尸痕迹就没了。 */
export function openEpisode({ id, name, episodeNo, topicRel, startedAt }) {
  return { id, name, no: episodeNo, startedAt, topicRel, outcome: 'running', error: '', stages: {}, stageSec: {}, minutes: 0, drafts: [], cardRel: '', pngCount: 0, pushSteps: [], waiting: [], dryRun: false }
}

/** 段段落盘：按 id + no 原地重写这一集那一行。开集先写一次，进程下一秒死了也认得出跑过这一集、跑到第几段 */
export function saveEpisode(episode, root = ROOT) {
  const list = readRuns(root)
  const i = list.findIndex((r) => r.id === episode.id && r.no === episode.no)
  if (i >= 0) list[i] = episode
  else list.push(episode)
  return writeRuns(list, root)
}

/** 开机回收：上一段进程留下的「在跑」行判成失败。live 传本进程正在跑的那几集 [{ id, episodeNo }]，整机重启时是空表。
 *  只回收超过 RUNS_STALE_MIN 的行——正在跑的那一集不能被判死，界面第七小时还在说话。
 *  stages 不动：它已经记到第几段就是第几段，那截断点就是这条集的验尸报告。 */
export function reconcileRuns({ root = ROOT, live = [], now = Date.now(), staleMin = RUNS_STALE_MIN } = {}) {
  const isLive = (r) => live.some((c) => c.id === r.id && c.episodeNo === r.no)
  const taken = []
  const next = readRuns(root).map((r) => {
    if (r.outcome !== 'running' || isLive(r) || now - Number(r.startedAt) < staleMin * 60_000) return r
    const fixed = {
      ...r,
      outcome: 'failed',
      finishedAt: now,
      minutes: Math.max(1, Math.round((now - Number(r.startedAt)) / 60_000)),
      error: '进程断了：这一集没跑完（服务重启时回收）',
    }
    taken.push(fixed)
    return fixed
  })
  if (taken.length) writeRuns(next, root, { now })
  return taken
}

export function closeEpisode(episode, { finishedAt, outcome, error, stages, stageSec, minutes, drafts, cardRel, pngCount, pushSteps, waiting, dryRun }) {
  return {
    ...episode,
    finishedAt,
    outcome,
    error: error || '',
    stages: stages || episode.stages,
    stageSec: stageSec || episode.stageSec,
    // 二十秒就砸的那一集不许在界面上显示「0 分」：回收那一条用的是同一把尺，两处不能各说各话
    minutes: Math.max(1, Math.round(minutes)),
    drafts: drafts || [],
    cardRel: cardRel || '',
    pngCount: pngCount || 0,
    pushSteps: pushSteps || [],
    waiting: waiting || [],
    dryRun: !!dryRun,
  }
}

/** 这一条委托本机日历今天已经开过几集：排班拿它顶住「一天最多几集」那道闸。
 *  这把尺只有一把：谁要这个读数都从这里拿，两边各数各的就会一个放行一个说满。
 *  人按的试运行（dryRun）不算：那一趟不该占掉机器今天的那一集。
 *  日历日用 localDay，不写 toISOString().slice(0,10)：后者截的是 UTC 日，东八区早上那几集会记到昨天头上。 */
export function episodesToday(runs, id, { now = Date.now() } = {}) {
  const day = localDay(now)
  return runs.filter((r) => r.id === id && !r.dryRun && localDay(Number(r.startedAt) || 0) === day).length
}

/** 本周（近 7 天开过）这一条委托用掉的题，按选题文件名当去重键。
 *  老台账里可能没有 topicRel（停在挑题之前），空值不能进排除表——否则所有空名字的题都会被误排。
 *  id 传空 = 不分委托（几条委托共用一个排除表，跨委托也不会撞同一题）。
 *  这里的键是题的文件名，与 normTitle 那套标题归一化无关，别拿那份去比对。 */
export function weekTopicTitles(runs, { id = '', now = Date.now() } = {}) {
  return runs
    .filter((r) => (!id || r.id === id) && now - Number(r.startedAt) < 7 * 86400_000 && r.topicRel)
    .map((r) => String(r.topicRel).split('/').pop().replace(/\.md$/, ''))
    .filter(Boolean)
}

/** GET /__delegate 的队列读数：每条委托现算一遍「还够跑几天、前 5 条是哪几条」。
 *  判据走 queuePeek（也就是 pickTopic 那一套），界面只读不算——两边各挑各的题就说不清这一集为什么是它。 */
export function delegateQueues(root = ROOT, { now = Date.now() } = {}) {
  const runs = readRuns(root)
  const queue = readTopicQueue(root)
  const out = {}
  for (const d of readDelegations(root)) {
    out[d.id] = queuePeek({
      queue,
      excludeTitles: weekTopicTitles(runs, { now }),
      delegation: d,
      perDay: (d.at || []).length,
    })
  }
  return out
}

/** 本次补采新采回来的采集卡：靠补采前后两张表做差认，按热度倒序取前 count 条。
 *  不能按采集时间戳认——卡上的 capturedAt 写的是 localDay()（scripts/viral-collect.mjs 里 const TODAY = localDay()），
 *  一天之内分不开「定时任务采的那批」和「委托刚补的这批」。
 *  `hasHeat` 是 readViralQueue 从计数串算出来的那一格：0 读数只说明没证据，不能拿来当「这条不火」的证据，
 *  所以没读数的新卡这一趟不立项，留给下一次定时采集。 */
export function newFillItems({ before = [], after = [], count = 3 } = {}) {
  const seen = new Set(before.map((v) => String(v?.rel || '')))
  return after
    .filter((v) => v?.rel && !seen.has(String(v.rel)))
    .filter((v) => v.hasHeat && !String(v.converted || '').trim())
    .sort((a, b) => (b.heat || 0) - (a.heat || 0) || (b.mtime || 0) - (a.mtime || 0))
    .slice(0, Math.max(1, Number(count) || 1))
}
