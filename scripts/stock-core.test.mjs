import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchStockImage, pickStockCandidate, readPixabayKey, searchStock } from './stock-core.mjs'

const hit = (id, over = {}) => ({
  id,
  pageURL: `https://pixabay.com/photos/sample-${id}/`,
  user: `author-${id}`,
  tags: 'desk office',
  imageWidth: 1600,
  imageHeight: 900,
  previewURL: `https://cdn.example/${id}_150.jpg`,
  webformatURL: `https://cdn.example/${id}_640.jpg`,
  largeImageURL: `https://cdn.example/${id}_1280.jpg`,
  fullHDURL: `https://cdn.example/${id}_1920.jpg`,
  imageURL: `https://cdn.example/${id}_orig.jpg`,
  ...over,
})

const jsonResp = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])
const imageResp = (buf = JPEG, contentType = 'image/jpeg') => ({
  ok: true,
  status: 200,
  headers: { get: (name) => (name.toLowerCase() === 'content-type' ? contentType : '') },
  arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
})
const tempRoot = () => mkdtempSync(join(tmpdir(), 'stock-core-'))

test('Pixabay 检索解析：候选带多尺寸 URL 与出处，参数按要求拼', async () => {
  let seen
  const out = await searchStock('minimal desk setup', {
    key: 'test-key', limit: 5, imageType: 'photo', orientation: 'horizontal',
    fetchImpl: async (url) => {
      seen = new URL(String(url))
      return jsonResp({ hits: [hit(1), hit(2), hit(3), hit(4), hit(5), hit(6)] })
    },
  })
  assert.equal(out.length, 5)
  assert.equal(out[0].photoId, '1')
  assert.equal(out[0].pageUrl, 'https://pixabay.com/photos/sample-1/')
  assert.equal(out[0].author, 'author-1')
  assert.equal(out[0].license, 'Pixabay Content License')
  assert.equal(out[0].urls.large, 'https://cdn.example/1_1280.jpg')
  assert.equal(out[0].urls.fullHd, 'https://cdn.example/1_1920.jpg')
  assert.equal(out[0].urls.original, 'https://cdn.example/1_orig.jpg')
  assert.equal(seen.searchParams.get('key'), 'test-key')
  assert.equal(seen.searchParams.get('q'), 'minimal desk setup')
  assert.equal(seen.searchParams.get('image_type'), 'photo')
  assert.equal(seen.searchParams.get('orientation'), 'horizontal')
  assert.equal(seen.searchParams.get('per_page'), '5')
  assert.equal(seen.searchParams.get('safesearch'), 'true')
})

test('Pixabay 失败路径：缺 key、网络失败、HTTP 错误、0 结果都可读', async () => {
  const root = tempRoot()
  try {
    await assert.rejects(
      searchStock('desk', { key: '', keyFile: join(root, 'missing.key'), fetchImpl: async () => jsonResp({ hits: [] }) }),
      /Pixabay key/,
    )
    await assert.rejects(
      searchStock('desk', { key: 'k', fetchImpl: async () => { throw new Error('socket hang up') } }),
      /Pixabay 检索失败：socket hang up/,
    )
    await assert.rejects(
      searchStock('desk', { key: 'k', fetchImpl: async () => jsonResp({ error: 'Invalid key' }, 403) }),
      /HTTP 403.*Invalid key/,
    )
    assert.deepEqual(await searchStock('desk', { key: 'k', fetchImpl: async () => jsonResp({ hits: [] }) }), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('readPixabayKey 读 ~/.config/media-hub/pixabay.key', () => {
  const root = tempRoot()
  try {
    const file = join(root, 'pixabay.key')
    writeFileSync(file, '  key-from-file\n')
    assert.equal(readPixabayKey(file), 'key-from-file')
    assert.equal(readPixabayKey(join(root, 'none.key')), '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('候选挑选：默认第 1 名，支持 1 起序号与 photoId', () => {
  const candidates = [{ photoId: 'a' }, { photoId: 'b' }, { photoId: 'c' }]
  assert.equal(pickStockCandidate(candidates), candidates[0])
  assert.equal(pickStockCandidate(candidates, '2'), candidates[1])
  assert.equal(pickStockCandidate(candidates, 'c'), candidates[2])
  assert.equal(pickStockCandidate(candidates, '9'), null)
  assert.equal(pickStockCandidate([], 1), null)
})

test('下载成功：落 public/materials 并写 credit 记录', async () => {
  const root = tempRoot()
  try {
    const candidate = {
      photoId: '123', pageUrl: 'https://pixabay.com/photos/sample-123/', author: 'author-123',
      license: 'Pixabay Content License', width: 1600, height: 900,
      urls: { large: 'https://cdn.example/123_1280.jpg', web: 'https://cdn.example/123_640.jpg' },
    }
    const r = await fetchStockImage(candidate, {
      root, query: 'minimal desk setup', now: 1700000000000, seed: 'abc123',
      fetchImpl: async (url) => {
        assert.equal(String(url), 'https://cdn.example/123_1280.jpg')
        return imageResp()
      },
    })
    assert.equal(r.ok, true)
    assert.match(r.file, /^public\/materials\/minimal-desk-setup-123-.*\.jpg$/)
    assert.equal(r.bytes, JPEG.length)
    assert.ok(existsSync(join(root, r.file)))
    const credit = JSON.parse(readFileSync(join(root, 'public/materials/credits.jsonl'), 'utf8').trim())
    assert.equal(credit.source, 'pixabay')
    assert.equal(credit.photoId, '123')
    assert.equal(credit.pageUrl, candidate.pageUrl)
    assert.equal(credit.author, 'author-123')
    assert.equal(credit.license, 'Pixabay Content License')
    assert.equal(credit.fetchedAt, new Date(1700000000000).toISOString())
    assert.equal(credit.query, 'minimal desk setup')
    assert.equal(credit.file, r.file)
    assert.equal(credit.size, 'large')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('下载失败：HTTP 错误、网络错误、非图片都不留文件', async () => {
  const root = tempRoot()
  try {
    const candidate = { photoId: '9', urls: { large: 'https://cdn.example/9.jpg' } }
    const httpFail = await fetchStockImage(candidate, { root, query: 'x', fetchImpl: async () => ({ ok: false, status: 404 }) })
    assert.equal(httpFail.ok, false)
    assert.match(httpFail.error, /HTTP 404/)
    const netFail = await fetchStockImage(candidate, { root, query: 'x', fetchImpl: async () => { throw new Error('timeout') } })
    assert.equal(netFail.ok, false)
    assert.match(netFail.error, /图片下载失败：timeout/)
    const notImage = await fetchStockImage(candidate, {
      root, query: 'x',
      fetchImpl: async () => imageResp(Buffer.from('<html>no</html>'), 'text/html'),
    })
    assert.equal(notImage.ok, false)
    assert.match(notImage.error, /不是图片/)
    assert.equal(existsSync(join(root, 'public/materials')), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('credit 写不进时撤掉已下载图片，不留半截', async () => {
  const root = tempRoot()
  try {
    mkdirSync(join(root, 'public/materials/credits.jsonl'), { recursive: true })
    const r = await fetchStockImage({ photoId: '7', urls: { large: 'https://cdn.example/7.jpg' } }, {
      root, query: 'x', fetchImpl: async () => imageResp(),
    })
    assert.equal(r.ok, false)
    assert.match(r.error, /credit 记录写入失败/)
    const dir = join(root, 'public/materials')
    assert.deepEqual(readdirSync(dir), ['credits.jsonl'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
