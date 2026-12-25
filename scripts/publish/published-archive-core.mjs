
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, renameSync, rmSync, lstatSync, linkSync, constants, copyFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { join, dirname, basename } from 'node:path'
import { resolveContentRoot } from '../data-root.mjs'

export const SCHEDULE_REL = 'Projects/发布排期'
export const PUBLISHED_DIR = '已发布'

export const SOURCE_SUBDIR = '稿件'


export function safeName(title) {
  let name = String(title ?? '')
    .replace(/[\/\\:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  // 给日期和同名作品的标识留出空间。部分文件系统按 UTF-8 字节数限制文件名。
  while (Buffer.byteLength(name) > 226) name = name.slice(0, -1)
  return name.replace(/[\uD800-\uDBFF]$/, '') || '未命名'
}


function validAccount(name) {
  return typeof name === 'string' && !!name.trim() && !/^[.]|[\/\\:*?"<>|\x00-\x1f]/.test(name)
}

function validDate(value) {
  const text = String(value || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}(?:[ T]|$)/.test(text)) return ''
  const day = text.slice(0, 10)
  const date = new Date(day)
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day) ? text : ''
}

function publishUrl(value) {
  const text = String(value || '').trim()
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return ''
  const u = new URL(text)
  return u.username || u.password ? '' : text
}

export function recordRelPath(account, publishedAt, title) {
  if (!validAccount(account)) throw new Error('请检查发布账号名称')
  const day = validDate(publishedAt).slice(0, 10) || '未标日期'
  const month = day.slice(0, 7)
  return join(SCHEDULE_REL, account, PUBLISHED_DIR, month, `${day}-${safeName(title)}.md`)
}


export function renderRecord({ title, account, publishedAt, url, source }) {
  const q = (v) => JSON.stringify(String(v ?? ''))
  const lines = [
    '---',
    `title: ${q(title)}`,
    `platform: ${q(account)}`,
    `published_at: ${q(publishedAt)}`,
    `url: ${q(url || '')}`,
    `source: ${q(source)}`,
    '---',
    '',
    `# ${title}`,
    '',
  ]
  return lines.join('\n')
}


function manualLinks(art) {
  const links = new Map()
  for (const [id, link] of Object.entries(art.publishLinks || {})) {
    const url = publishUrl(link)
    if (validAccount(id) && url) links.set(id, url)
  }
  // metrics.link 也可能由第一个带账号的链接生成，不能重复计入稿件所属账号。
  const url = publishUrl(art.metrics?.link)
  if (url && validAccount(art.account) && !links.has(art.account) && ![...links.values()].includes(url)) {
    links.set(art.account, url)
  }
  return links
}

function distinctPath(rel, evidence) {
  const tag = createHash('sha256').update(evidence).digest('hex').slice(0, 12)
  return rel.replace(/\.md$/, `-${tag}.md`)
}

export function buildArchive(data) {
  const accounts = new Set(Array.isArray(data?.accounts) ? data.accounts.map((a) => a.id || a.platform) : [])
  const byPublication = new Map()
  for (const art of data?.articles || []) {
    const source = art.file || ''
    const title = art.title || ''
    const links = manualLinks(art)
    for (const account of new Set([...Object.keys(art.detected || {}), ...links.keys()])) {
      if (!validAccount(account) || (accounts.size && !accounts.has(account))) continue
      const det = art.detected?.[account] || {}
      const publishedAt = validDate(det.publishedAt)
      const url = publishUrl(det.url) || links.get(account) || ''
      if (!publishedAt && !url) continue
      // 只有链接时保留原稿日期作为目录线索，不把排期日写成平台发布时间。
      const rel = recordRelPath(account, publishedAt || art.date, title)
      const evidence = JSON.stringify([account, url || det.postId || [publishedAt, title]])
      const rec = { rel, title, account, publishedAt, url, source }
      byPublication.set(evidence, { ...rec, content: renderRecord(rec) })
    }
  }
  const occupied = new Set()
  const rows = [...byPublication.entries()].sort(([a], [b]) => a.localeCompare(b))
  for (const [key, record] of rows) {
    if (occupied.has(record.rel)) record.rel = distinctPath(record.rel, key)
    occupied.add(record.rel)
  }
  return rows.map(([, r]) => r).sort((a, b) =>
    a.publishedAt === b.publishedAt ? a.rel.localeCompare(b.rel) : a.publishedAt.localeCompare(b.publishedAt))
}

function archivePath(root, rel) {
  const parts = rel.split(/[\\/]/)
  if (parts.length !== 6 || parts.slice(0, 2).join('/') !== SCHEDULE_REL ||
      parts[3] !== PUBLISHED_DIR || !parts[5].endsWith('.md') ||
      parts.some((p) => !p || p === '.' || p === '..')) throw new Error('归档目录无效，请核对稿件位置')
  return noLinksPath(root, parts)
}

function noLinksPath(root, parts) {
  let path = root
  for (const part of parts) {
    path = join(path, part)
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('归档目录包含符号链接，请检查后重试')
    }
  }
  return path
}

export function writeArchive(contentRoot, records) {
  let created = 0
  let updated = 0
  let unchanged = 0
  // 回采可能晚于手填链接。沿用第一次归档的路径，避免同一稿件跨日重复出现。
  const bySource = new Map()
  const byUrl = new Map()
  for (const prev of readArchive(contentRoot)) {
    const rel = join(SCHEDULE_REL, prev.file)
    if (prev.source) bySource.set(JSON.stringify([prev.account, prev.source]), rel)
    if (prev.url) byUrl.set(JSON.stringify([prev.account, prev.url]), rel)
  }
  const occupied = new Set()
  for (const rec of records) {
    const key = JSON.stringify([rec.account, rec.source])
    const previous = bySource.get(key) || (rec.url && byUrl.get(JSON.stringify([rec.account, rec.url])))
    let rel = previous || rec.rel
    if (occupied.has(rel)) rel = distinctPath(rec.rel, key)
    let abs = archivePath(contentRoot, rel)
    if (previous !== rel && existsSync(abs)) {
      const old = readFileSync(abs, 'utf8')
      const same = old.includes(`\nsource: ${JSON.stringify(rec.source)}\n`) ||
        (rec.publishedAt && old.includes(`\npublished_at: ${JSON.stringify(rec.publishedAt)}\n`) &&
          old.includes(`\nurl: ${JSON.stringify(rec.url)}\n`))
      if (!same) {
        rel = distinctPath(rec.rel, key)
        abs = archivePath(contentRoot, rel)
        if (existsSync(abs)) throw new Error('归档记录重名，请核对两份稿件后重试')
      }
    }
    occupied.add(rel)
    const was = existsSync(abs)
    if (was && readFileSync(abs, 'utf8') === rec.content) {
      unchanged++
      continue
    }
    mkdirSync(dirname(abs), { recursive: true })
    const tmp = join(dirname(abs), `.${randomUUID()}.tmp`)
    try {
      writeFileSync(tmp, rec.content, { flag: 'wx', mode: 0o600 })
      renameSync(tmp, abs)
    } finally {
      rmSync(tmp, { force: true })
    }
    was ? updated++ : created++
  }
  return { created, updated, unchanged, total: records.length }
}


export function readArchive(contentRoot) {
  const root = noLinksPath(contentRoot, SCHEDULE_REL.split('/'))
  const out = []
  if (!existsSync(root)) return out
  for (const account of readdirSync(root, { withFileTypes: true })) {
    if (!account.isDirectory() || account.name.startsWith('.')) continue
    const pubRoot = join(root, account.name, PUBLISHED_DIR)
    if (!existsSync(pubRoot) || lstatSync(pubRoot).isSymbolicLink()) continue
    for (const month of readdirSync(pubRoot, { withFileTypes: true })) {
      if (!month.isDirectory() || month.name.startsWith('.')) continue
      const dir = join(pubRoot, month.name)
      for (const file of readdirSync(dir)) {
        if (!file.endsWith('.md') || !lstatSync(join(dir, file)).isFile()) continue
        const text = readFileSync(join(dir, file), 'utf8')
        const get = (key) => {
          const m = text.match(new RegExp(`^${key}: (.+)$`, 'm'))
          if (!m) return ''
          try { return String(JSON.parse(m[1]) ?? '') } catch { return '' }
        }
        out.push({
          title: get('title') || file.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, ''),
          account: account.name,
          publishedAt: get('published_at') || '',
          url: get('url'),
          source: get('source'),
          file: join(account.name, PUBLISHED_DIR, month.name, file),
        })
      }
    }
  }
  return out.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))
}


export function localDayNow(now = new Date()) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}


export function staleScheduled(data, records, days = 7, today = localDayNow()) {
  const publishedSources = new Set(records.map((r) => r.source).filter(Boolean))
  const cutoff = new Date(`${today}T00:00:00`)
  cutoff.setDate(cutoff.getDate() - days)
  const limit = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`
  return (data?.articles || [])
    .filter((a) => {
      const date = String(a.date || '')
      if (!date || date > limit) return false
      if (publishedSources.has(a.file)) return false

      if (a.status === 'published' || a.status === 'void' || manualLinks(a).size) return false
      return true
    })
    .map((a) => ({ title: a.title, account: a.account, date: a.date, file: a.file }))
    .sort((a, b) => a.date.localeCompare(b.date))
}


export function readGenerated(root) {
  const p = join(root, 'src/data/generated.json')
  if (!existsSync(p)) throw new Error(`找不到 ${p}，请先运行 npm run gen:data`)
  return JSON.parse(readFileSync(p, 'utf8'))
}




export function publishedMonthOf(a, today = localDayNow()) {
  const det = a?.detected?.[a.account] || {}
  const iso = validDate(det.publishedAt) || validDate(a?.date) || today
  return iso.slice(0, 7) || today.slice(0, 7)
}


export function moveTargetRel(a) {
  const base = basename(String(a.file || ''))
  return join(SCHEDULE_REL, a.account, PUBLISHED_DIR, publishedMonthOf(a), SOURCE_SUBDIR, base)
}

const IN_PUBLISHED_SOURCE = /已发布\/\d{4}-\d{2}\/稿件\/[^/]+$/
const IN_SCHEDULE = /发布排期\/[^/]+\/(待发布|已排期)\//


export function planMoves(data) {
  const moves = []
  for (const a of data?.articles || []) {
    if (a.status !== 'published' || !validAccount(a.account)) continue
    const file = String(a.file || '')
    if (!file.startsWith(`${SCHEDULE_REL}/${a.account}/`) || file.includes('\\') ||
        file.split('/').some((part) => !part || part === '..' || part === '.') ||
        !IN_SCHEDULE.test(file) || IN_PUBLISHED_SOURCE.test(file)) continue
    moves.push({ file, to: moveTargetRel(a), title: a.title || '', account: a.account || '' })
  }
  return moves.sort((x, y) => x.file.localeCompare(y.file))
}


export function applyMoves(contentRoot, moves) {
  const out = []
  for (const m of moves) {
    const from = m.file.split(/[\\/]/)
    const to = m.to.split(/[\\/]/)
    if (!validAccount(m.account) || from[2] !== m.account || to[2] !== m.account ||
        from.slice(0, 2).join('/') !== SCHEDULE_REL || to.slice(0, 2).join('/') !== SCHEDULE_REL ||
        !['待发布', '已排期'].includes(from[3]) || to[3] !== PUBLISHED_DIR || to[5] !== SOURCE_SUBDIR ||
        !/^\d{4}-\d{2}$/.test(to[4]) || to.length !== 7 || from.at(-1) !== to.at(-1) ||
        !from.at(-1).endsWith('.md') || [...from, ...to].some((part) => !part || part === '.' || part === '..')) {
      throw new Error('稿件归档位置无效，请核对账号和稿件')
    }
    const src = noLinksPath(contentRoot, from)
    const dst = noLinksPath(contentRoot, to)
    if (!existsSync(src)) {
      out.push({ ...m, action: 'missing' })
      continue
    }
    if (existsSync(dst)) {
      const same = readFileSync(src).equals(readFileSync(dst))
      if (!same) {
        out.push({ ...m, action: 'conflict' })
        continue
      }
      rmSync(src)
      out.push({ ...m, action: 'dedup' })
      continue
    }
    mkdirSync(dirname(dst), { recursive: true })
    // 两个服务同时归档时，不能覆盖另一个服务刚写入的同名稿。
    try {
      try {
        linkSync(src, dst)
      } catch (error) {
        if (!['EXDEV', 'ENOTSUP', 'EPERM', 'ENOSYS'].includes(error.code)) throw error
        copyFileSync(src, dst, constants.COPYFILE_EXCL)
        if (!readFileSync(src).equals(readFileSync(dst))) {
          out.push({ ...m, action: 'conflict' })
          continue
        }
      }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      out.push({ ...m, action: 'conflict' })
      continue
    }
    rmSync(src)
    out.push({ ...m, action: 'moved' })
  }
  return out
}


export function contentRootOf(repoRoot) {
  return resolveContentRoot(repoRoot)
}
