/**
 * 视频封面模板库的守门测试：这一屏摆的是「照着它复刻」的参考图，
 * 图丢了、题材号写错、比例混进别的，界面就会摆一堆点开是空白的卡。
 * 与图文/视频模板不同，它没有版式也没有槽位，所以这里只守三件事：
 * 图在不在、题材号对不对、十类里哪几类有货。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIDEO_GENRES } from './video-genres.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = async (rel) => JSON.parse(await readFile(join(ROOT, rel), 'utf8'))
const exists = async (rel) => {
  try {
    return (await stat(join(ROOT, rel))).size > 0
  } catch {
    return false
  }
}

const load = async () => await readJson('config/video-cover-templates.json')

test('封面库按视频那同一根题材轴分类，编号必须落在 01-10 里', async () => {
  const j = await load()
  const codes = new Set(VIDEO_GENRES.map((g) => g.code))
  assert.ok(Array.isArray(j.covers) && j.covers.length > 0, '封面库是空的')
  for (const c of j.covers) {
    assert.ok(codes.has(c.genre), `${c.key} 的题材号 ${c.genre} 不在十类里`)
  }
})

test('每条都有一张真图，路径与 key 对得上', async () => {
  const j = await load()
  for (const c of j.covers) {
    assert.equal(c.cover, `covers/_canva/${c.key}.jpg`, `${c.key} 的 cover 路径与 key 不一致`)
    assert.ok(await exists(join('public', c.cover)), `${c.key} 的封面图不存在：${c.cover}`)
    assert.ok(c.source?.url?.startsWith('https://www.canva.cn/'), `${c.key} 缺原页地址，详情里就没法回查`)
    assert.ok(c.source?.id && c.source.url.includes(c.source.id), `${c.key} 的原页与原模板 id 对不上`)
  }
})

test('只收 3:4 竖版——五个平台的封面位都是竖版', async () => {
  const j = await load()
  assert.equal(j.ratio, '3:4')
  for (const c of j.covers) assert.equal(c.ratio, '3:4', `${c.key} 混进了别的比例`)
  const keys = new Set(j.platforms.map((p) => p.key))
  assert.deepEqual([...keys], ['xiaohongshu', 'douyin', 'sph', 'kuaishou'])
  for (const c of j.covers) {
    assert.ok(c.platforms.length > 0, `${c.key} 没写能用在哪`)
    for (const p of c.platforms) assert.ok(keys.has(p), `${c.key} 的平台 ${p} 不在顶层平台表里`)
  }
})

test('名称、key 与排序都不重复，且每类至少有一条', async () => {
  const j = await load()
  const keys = new Set()
  const labels = new Set()
  for (const c of j.covers) {
    assert.ok(!keys.has(c.key), `key 重复：${c.key}`)
    assert.ok(!labels.has(c.label), `名称重复：${c.label}`)
    keys.add(c.key)
    labels.add(c.label)
    assert.ok(c.label.length <= 14, `${c.key} 的名称太长，卡片上会被截断：${c.label}`)
    assert.ok(c.pick, `${c.key} 没写「这条参考怎么用」，详情里会空一块`)
  }
  const covered = new Set(j.covers.map((c) => c.genre))
  const missing = VIDEO_GENRES.filter((g) => !covered.has(g.code)).map((g) => g.label)
  assert.deepEqual(missing, [], `这几类一条封面都没有：${missing.join('、')}`)
  const orders = j.covers.map((c) => c.order)
  assert.deepEqual(orders, [...orders].sort((a, b) => a - b), 'order 必须是升序，界面按它摆')
})
