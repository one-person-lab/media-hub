
import fs from 'node:fs'
import path from 'node:path'


export const GEN_FILM = 'film.gen.html'
const STUDIO_KEYS = ['class', 'style', 'size', 'volume', 'speed', 'overrides']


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


function attrsOf(body) {
  const out = new Map()
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m
  while ((m = re.exec(body))) out.set(m[1], m[2] !== undefined ? m[2] : m[3])
  return out
}

const attrText = (k, v) => `${k}="${String(v).replace(/"/g, '&quot;')}"`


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


function clipsOf(html) {
  const out = new Map()
  eachClip(html, (a) => { if (a.get('id')) out.set(a.get('id'), a); return a })
  return out
}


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

