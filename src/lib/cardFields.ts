import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})


export interface CardField {
  
  path: (string | number)[]
  label: string
  value: string
}


const GROUPS: Record<string, string> = { title: tt('cardField.groups.title'), head: tt('cardField.groups.head'), items: tt('cardField.groups.items'), lines: tt('cardField.groups.lines'), bubbles: tt('cardField.groups.bubbles') }

const FIELDS: Record<string, string> = {
  zh: tt('cardField.fields.zh'),
  en: tt('cardField.fields.en'),
  src: tt('cardField.fields.src'),
  srcEn: tt('cardField.fields.srcEn'),
  echo: tt('cardField.fields.echo'),
  echoZh: tt('cardField.fields.echoZh'),
  quote: tt('cardField.fields.quote'),
  hl: tt('cardField.fields.hl'),
  quoteEn: tt('cardField.fields.quoteEn'),
  who: tt('cardField.fields.who'),
  role: tt('cardField.fields.role'),
  kicker: tt('cardField.fields.kicker'),
  cta: tt('cardField.fields.cta'),
  title: tt('cardField.fields.title'),
  titleEn: tt('cardField.fields.titleEn'),
  head: tt('cardField.fields.head'),
  text: tt('cardField.fields.text'),
  caption: tt('cardField.fields.caption'),
  brand: tt('cardField.fields.brand'),
  group: tt('cardField.fields.group'),
  qrTitle: tt('cardField.fields.qrTitle'),
  qrSub: tt('cardField.fields.qrSub'),
  qrTag: tt('cardField.fields.qrTag'),
}

const isText = (k: string) => k in FIELDS || k in GROUPS


export function pageTextFields(page: Record<string, any>): CardField[] {
  const out: CardField[] = []
  const add = (path: (string | number)[], label: string, value: string) => out.push({ path, label, value })

  for (const [key, val] of Object.entries(page || {})) {
    if (!isText(key)) continue
    if (typeof val === 'string') {
      add([key], FIELDS[key], val)
    } else if (Array.isArray(val)) {
      val.forEach((row, i) => {
        const ctx = `${GROUPS[key]}${i + 1}`
        if (Array.isArray(row)) {
          
          if (typeof row[0] === 'string') add([key, i, 0], ctx, row[0])
        } else if (row && typeof row === 'object') {
          
          if (key === 'bubbles' && typeof row.text === 'string') {
            const who = typeof row.who === 'string' && row.who ? `${row.who}：` : ''
            add([key, i, 'text'], ctx, row.type === 'time' ? row.text : who + row.text)
            return
          }
          for (const [k, v] of Object.entries(row)) {
            if (!isText(k)) continue
            if (typeof v === 'string') add([key, i, k], `${ctx}·${FIELDS[k]}`, v)
            else if (Array.isArray(v)) v.forEach((s, j) => typeof s === 'string' && add([key, i, k, j], `${ctx}·${FIELDS[k]}${j + 1}`, s))
          }
        } else if (typeof row === 'string') {
          add([key, i], ctx, row)
        }
      })
    }
  }
  return out
}


export function applyField(
  page: Record<string, any>,
  path: (string | number)[],
  value: string,
): Record<string, any> {
  const clone = JSON.parse(JSON.stringify(page))
  let node: any = clone
  for (let i = 0; i < path.length - 1; i++) node = node[path[i]]
  node[path[path.length - 1]] = value
  return clone
}
