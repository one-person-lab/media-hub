const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_TEXT_LENGTH = 60000

async function wordText(bytes: ArrayBuffer) {
  const view = new DataView(bytes)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let end = view.byteLength - 22
  const floor = Math.max(0, end - 65535)
  while (end >= floor && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < floor) throw new Error('Invalid Word document')
  const count = view.getUint16(end + 10, true)
  let cursor = view.getUint32(end + 16, true)
  for (let i = 0; i < count && cursor + 46 <= end; i++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break
    const size = view.getUint32(cursor + 20, true)
    const outputSize = view.getUint32(cursor + 24, true)
    const nameSize = view.getUint16(cursor + 28, true)
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameSize))
    if (name === 'word/document.xml') {
      const local = view.getUint32(cursor + 42, true)
      if (outputSize > MAX_FILE_BYTES || view.getUint32(local, true) !== 0x04034b50) break
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
      if (start + size > cursor) break
      const method = view.getUint16(cursor + 10, true)
      const blob = new Blob([bytes.slice(start, start + size)])
      if (method !== 0 && method !== 8) break
      const stream = method === 0 ? blob.stream() : blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))
      const reader = stream.getReader()
      let xml = ''
      let total = 0
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          total += value.byteLength
          if (total > MAX_FILE_BYTES) throw new Error('Word document too large')
          xml += decoder.decode(value, { stream: true })
        }
        xml += decoder.decode()
      } finally {
        await reader.cancel()
      }
      const document = new DOMParser().parseFromString(xml, 'application/xml')
      if (document.querySelector('parsererror')) break
      const word = document.documentElement.namespaceURI || ''
      return [...document.getElementsByTagNameNS(word, 'p')].map((paragraph) =>
        [...paragraph.getElementsByTagNameNS(word, 't')].map((part) => part.textContent || '').join(''),
      ).join('\n')
    }
    cursor += 46 + nameSize + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true)
  }
  throw new Error('Invalid Word document')
}

export async function importCreationDocument(file: File) {
  if (!file.size || file.size > MAX_FILE_BYTES || !/\.(txt|md|csv|docx)$/i.test(file.name)) throw new Error()
  const bytes = await file.arrayBuffer()
  const text = (/\.docx$/i.test(file.name)
    ? await wordText(bytes) : new TextDecoder('utf-8', { fatal: true }).decode(bytes)).trim()
  if (!text || text.length > MAX_TEXT_LENGTH) throw new Error()
  return { title: file.name.replace(/\.[^.]+$/, '').slice(0, 120), text }
}
