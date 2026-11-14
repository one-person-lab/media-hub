/** 人在 OpenFilm 编辑器里改过的元素属性，重排画面时要捡回来。
 *  工作台那条链路（film-project.mjs）与手写画面的工程（各片目录下的 make.mjs）共用这一份。 */
import fs from 'node:fs'
import path from 'node:path'

/** build 每次都整份重写 film.html，而人在 Studio 里改的就写在这份文件的元素上——
 *  重排一次画面就把人家摆好的位置抹掉，Studio 等于白开。
 *  所以留一份「上次我们生成的」当基准（film.gen.html）：某个属性现在跟基准不一样，就是人在 Studio 动过，这次重写把它捡回来。
 *  捡的只有元素自己的样子；哪一镜在第几秒、排第几轨仍以工作台为准，那本来就是排片这一步要改的东西。 */
export const GEN_FILM = 'film.gen.html'
const STUDIO_KEYS = ['class', 'style', 'size', 'volume', 'speed', 'overrides']

/** 从 `from` 起找到这枚标签的收尾 `>`：引号里的 `>`（人写的文案）不算收尾。 */
function tagEnd(text, from) {
  let quote = ''
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (quote) { if (c === quote) quote = ''; continue }
    if (c === '"' || c === "'") quote = c
    else if (c === '>') return i
  }
  return -1
}

/** 标签体内的一串属性摊成表；overrides 那种带引号的 JSON 靠引号分组整段吃下，不会拆碎 */
function attrsOf(body) {
  const out = new Map()
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m
  while ((m = re.exec(body))) out.set(m[1], m[2] !== undefined ? m[2] : m[3])
  return out
}

const attrText = (k, v) => `${k}="${String(v).replace(/"/g, '&quot;')}"`

/** 逐个片元素（iframe/video/audio）走一遍 html，cb 回它的属性表；返回新表就重排这一枚，返回原表就一字不动 */
function eachClip(html, cb) {
  const re = /<(iframe|video|audio)(?=[\s>])/g
  let out = ''
  let at = 0
  let m
  while ((m = re.exec(html))) {
    const bodyAt = m.index + m[0].length
    const end = tagEnd(html, bodyAt)
    if (end < 0) break
    const head = html.slice(at, m.index)
    const attrs = attrsOf(html.slice(bodyAt, end))
    const next = cb(attrs)
    out += head + (next && next !== attrs
      ? `<${m[1]} ${[...next].map(([k, v]) => attrText(k, v)).join(' ')}>`
      : html.slice(m.index, end + 1))
    at = end + 1
    re.lastIndex = at
  }
  return out + html.slice(at)
}

const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)

/** film.html 里的片元素摊成 id → 属性表 */
function clipsOf(html) {
  const out = new Map()
  eachClip(html, (a) => { if (a.get('id')) out.set(a.get('id'), a); return a })
  return out
}

/** 把磁盘上那一份里人改过的元素属性与 overrides 搬到这次生成的这一份上。 */
export function keepStudioEdits(root, film) {
  const cur = readText(path.join(root, 'film.html'))
  if (cur === null) return { html: film, kept: 0 }
  const held = clipsOf(cur)
  const base = clipsOf(readText(path.join(root, GEN_FILM)) || '')
  let kept = 0
  const html = eachClip(film, (attrs) => {
    const id = attrs.get('id')
    const mine = id && held.get(id)
    if (!mine) return attrs
    const was = id && base.get(id)
    let next = null
    for (const k of STUDIO_KEYS) {
      const v = mine.get(k)
      if (v === undefined) continue
      // overrides 只由人写，见到就搬；其余那些这次也生成了的位置，只在人动过时填人的值，
      // 没动过就用这次的新摆位（没生成的位置不搬回来，免得挂着一枚已经不该在那儿的属性）
      const theirs = k === 'overrides' ? attrs.get(k) !== v : attrs.has(k) && !!was && was.get(k) !== v
      if (theirs && attrs.get(k) !== v) {
        next = next || new Map(attrs)
        next.set(k, v)
        kept++
      }
    }
    return next || attrs
  })
  return { html, kept }
}

