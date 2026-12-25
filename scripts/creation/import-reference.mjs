import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'

const reserved = new BlockList()
for (const [network, mask] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
]) reserved.addSubnet(network, mask, 'ipv4')

const MAX_BYTES = 1024 * 1024

async function loadPage(url, signal, depth = 0) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password || isIP(url.hostname) || depth > 3) {
    throw new Error('Public HTTPS URL required')
  }
  const addresses = await lookup(url.hostname, { family: 4, all: true })
  signal.throwIfAborted()
  if (!addresses.length || addresses.some(({ address }) => reserved.check(address, 'ipv4'))) {
    throw new Error('Public address required')
  }
  // Bind the connection to the checked address even if DNS changes before the request.
  const response = await new Promise((resolve, reject) => {
    const req = request(url, {
      family: 4, autoSelectFamily: false, signal, agent: false,
      lookup: (_hostname, _options, callback) => callback(null, addresses[0].address, 4),
      headers: { Accept: 'text/html,text/plain' },
    }, resolve)
    req.on('error', reject)
    req.end()
  })
  if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
    response.destroy()
    return loadPage(new URL(response.headers.location, url), signal, depth + 1)
  }
  const type = response.headers['content-type'] || ''
  if (response.statusCode !== 200 || !/^text\/(html|plain)\b/i.test(type)) {
    response.destroy()
    throw new Error('Page could not be read')
  }
  const chunks = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > MAX_BYTES) throw new Error('Page exceeds size limit')
    chunks.push(chunk)
  }
  return { raw: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)), html: /^text\/html/i.test(type), url }
}

function visibleText(value) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return value.replace(/<!--[^]*?-->/g, '').replace(/<[^>]*>/g, ' ')
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_match, entity) => entities[entity])
    .replace(/[\t ]+/g, ' ').replace(/\n\s*\n\s*\n/g, '\n\n').trim()
}

export async function importWebReference(rawUrl) {
  const result = await loadPage(new URL(String(rawUrl || '')), AbortSignal.timeout(10000))
  const body = result.html
    ? result.raw.replace(/<(script|style|noscript|nav|footer|header|svg)\b[^>]*>[^]*?<\/\1\s*>/gi, '')
    : result.raw
  const main = body.match(/<(?:main|article)\b[^>]*>([^]*?)<\/(?:main|article)\s*>/i)?.[1]
    || body.match(/<body\b[^>]*>([^]*?)<\/body\s*>/i)?.[1] || body
  const text = (result.html ? visibleText(main.replace(/<\/(?:p|div|h[1-6]|li|section)>|<br\s*\/?>/gi, '\n')) : main.trim()).slice(0, 60000)
  if (text.length < 30) throw new Error('Page has no readable text')
  return {
    title: (result.html ? visibleText(body.match(/<title\b[^>]*>([^]*?)<\/title>/i)?.[1] || '') : '').slice(0, 120) || result.url.hostname,
    text,
    source: result.url.href,
  }
}
