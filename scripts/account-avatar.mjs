
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const EXT_BY_TYPE = (type) => (type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg')


export async function saveAvatar(url, key, root) {
  const name = String(key || '').replace(/[^a-zA-Z0-9._-]/g, '')
  if (!url || !name) return ''
  try {
    const res = await fetch(url)
    if (!res.ok) return ''
    const ext = EXT_BY_TYPE(res.headers.get('content-type') || '')
    const dir = join(root, 'public/accounts')
    mkdirSync(dir, { recursive: true })
    
    for (const e of ['jpg', 'jpeg', 'png', 'webp']) if (e !== ext) rmSync(join(dir, `${name}.${e}`), { force: true })
    const file = join(dir, `${name}.${ext}`)
    writeFileSync(`${file}.tmp`, Buffer.from(await res.arrayBuffer()))
    renameSync(`${file}.tmp`, file)
    return `/accounts/${name}.${ext}`
  } catch {
    return ''
  }
}
