/** 助手回的话是 markdown，原样吐给人看就是一堆星号和序号。
 *  这里只认对话里真会出现的那几种（段落、有序/无序列表、小标题、粗斜体、行内码、代码块、链接），
 *  整段先转义再拼标签，所以模型写什么都进不了 HTML；链接只放 http(s) 这一种。 */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function inline(s: string) {
  return s
    .split(/(`[^`]+`)/g)
    .map((p) => {
      if (p.length > 2 && p.startsWith('`') && p.endsWith('`')) return `<code>${p.slice(1, -1)}</code>`
      return p
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    })
    .join('')
}

export function mdLite(src: string): string {
  const out: string[] = []
  let para: string[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  let fence: string[] | null = null
  const flushPara = () => {
    if (!para.length) return
    out.push(`<p>${para.map(inline).join('<br>')}</p>`)
    para = []
  }
  const flushList = () => {
    if (!list) return
    const tag = list.ordered ? 'ol' : 'ul'
    out.push(`<${tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${tag}>`)
    list = null
  }

  for (const raw of String(src ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim()
    if (line.startsWith('```')) {
      if (fence) {
        out.push(`<pre><code>${fence.join('\n')}</code></pre>`)
        fence = null
      } else {
        flushPara()
        flushList()
        fence = []
      }
      continue
    }
    if (fence) {
      fence.push(esc(raw))
      continue
    }
    if (!line) {
      flushPara()
      flushList()
      continue
    }
    const head = /^ {0,3}#{1,4}\s+(.+)$/.exec(raw)
    if (head) {
      flushPara()
      flushList()
      out.push(`<h4>${inline(esc(head[1]))}</h4>`)
      continue
    }
    const item = /^ {0,3}([-*+]|\d{1,2}[.)])\s+(.+)$/.exec(raw)
    if (item) {
      flushPara()
      const ordered = /\d/.test(item[1])
      if (!list || list.ordered !== ordered) {
        flushList()
        list = { ordered, items: [] }
      }
      list.items.push(esc(item[2]))
      continue
    }
    para.push(esc(raw))
  }
  if (fence) out.push(`<pre><code>${fence.join('\n')}</code></pre>`)
  flushPara()
  flushList()
  return out.join('')
}
