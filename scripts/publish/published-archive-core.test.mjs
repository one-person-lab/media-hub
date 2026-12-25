import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildArchive, writeArchive, readArchive, recordRelPath,
  staleScheduled, safeName, renderRecord,
  planMoves, applyMoves, moveTargetRel, publishedMonthOf, SOURCE_SUBDIR,
} from './published-archive-core.mjs'

function fixture() {
  return {
    accounts: [{ id: '小红书' }, { id: '视频号' }],
    articles: [
      {
        title: '一篇已发的稿',
        file: 'Projects/发布排期/小红书/已排期/2026-11/2026-11-04-一篇已发的稿.md',
        date: '2026-11-04',
        account: '小红书',
        detected: {
          小红书: { postId: 'abc', publishedAt: '2026-11-04 18:33', url: 'https://xhs.example/p/abc' },
          视频号: { postId: '', publishedAt: '2026-11-04 18:40', url: '' },
        },
      },
      {
        title: '还没发的稿',
        file: 'Projects/发布排期/小红书/已排期/2026-11/2026-11-05-还没发的稿.md',
        date: '2026-11-05',
        account: '小红书',
        detected: {},
      },
      {
        title: '排期日到了但没发',
        file: 'Projects/发布排期/小红书/已排期/2026-10/2026-10-01-排期日到了但没发.md',
        date: '2026-10-01',
        account: '小红书',
        detected: { 小红书: { postId: '', publishedAt: '', url: '' } },
      },
    ],
  }
}

test('只归档真正有 publishedAt 的条目，空 publishedAt 不算发布', () => {
  const recs = buildArchive(fixture())
  assert.equal(recs.length, 2)
  assert.deepEqual(recs.map((r) => r.account).sort(), ['小红书', '视频号'])
})

test('记录五个字段齐全，视频号无链接时留空不编', () => {
  const recs = buildArchive(fixture())
  const xhs = recs.find((r) => r.account === '小红书')
  const sph = recs.find((r) => r.account === '视频号')
  assert.equal(xhs.title, '一篇已发的稿')
  assert.equal(xhs.publishedAt, '2026-11-04 18:33')
  assert.equal(xhs.url, 'https://xhs.example/p/abc')
  assert.match(xhs.source, /一篇已发的稿\.md$/)
  assert.equal(sph.url, '')
  for (const r of recs) {
    for (const key of ['title', 'platform', 'published_at', 'url', 'source']) {
      assert.match(r.content, new RegExp(`^${key}: `, 'm'), `${key} 应在 frontmatter 中`)
    }
  }
})

test('路径按平台/已发布/月份组织，文件名安全化', () => {
  const p = recordRelPath('小红书', '2026-11-04 18:33', '标题/带斜杠')
  assert.equal(p, join('Projects/发布排期', '小红书', '已发布', '2026-11', '2026-11-04-标题 带斜杠.md'))
  assert.equal(safeName('  a   b  '), 'a b')
})

test('重复跑幂等：内容相同不重写，链接更新才覆盖', () => {
  const root = mkdtempSync(join(tmpdir(), 'published-archive-'))
  const recs = buildArchive(fixture())
  const first = writeArchive(root, recs)
  assert.equal(first.created, 2)
  const second = writeArchive(root, recs)
  assert.equal(second.unchanged, 2)
  assert.equal(second.created, 0)
  assert.equal(second.updated, 0)

  const changed = buildArchive({
    accounts: [{ id: '小红书' }],
    articles: [{
      title: '一篇已发的稿',
      file: recs[0].source,
      detected: { 小红书: { publishedAt: '2026-11-04 18:33', url: 'https://xhs.example/new' } },
    }],
  })
  const third = writeArchive(root, changed)
  assert.equal(third.updated, 1)
  const back = readArchive(root).find((r) => r.account === '小红书')
  assert.equal(back.url, 'https://xhs.example/new')
})

test('同一天同一标题同一平台的重复条目只留一条', () => {
  const dup = fixture()
  dup.articles.push({ ...dup.articles[0] })
  const recs = buildArchive(dup)
  assert.equal(recs.length, 2)
})

test('超期判定：排期早于今天-N天、且未进归档、且无手填链接', () => {
  const data = fixture()
  const records = buildArchive(data)
  const today = '2026-11-21'
  const stale = staleScheduled(data, records, 7, today)
  assert.equal(stale.length, 2)
  assert.deepEqual(stale.map((a) => a.title), ['排期日到了但没发', '还没发的稿'])
  
  assert.ok(!stale.some((a) => a.title === '一篇已发的稿'))
})

test('手填了发布链接的稿不算超期（与 build-data 口径一致）', () => {
  const data = fixture()
  data.articles[2].publishLinks = { 小红书: 'https://xhs.example/manual' }
  const stale = staleScheduled(data, [], 7, '2026-11-21')
  assert.ok(!stale.some((a) => a.title === '排期日到了但没发'))
})

test('readArchive 读回落盘的字段', () => {
  const root = mkdtempSync(join(tmpdir(), 'published-read-'))
  const recs = buildArchive(fixture())
  writeArchive(root, recs)
  const back = readArchive(root)
  assert.equal(back.length, 2)
  assert.ok(back.every((r) => r.publishedAt && r.account && r.file))
})

test('renderRecord 用 JSON 转义，标题里有引号和换行不破坏 frontmatter', () => {
  const text = renderRecord({ title: '带"引号"的\n标题', account: '小红书', publishedAt: '2026-11-04 18:33', url: '', source: 'a.md' })
  assert.match(text, /^title: "带\\"引号\\"的\\n标题"$/m)
})



function moveFixture() {
  return {
    articles: [
      {
        title: '已发的稿', status: 'published', account: '小红书', date: '2026-11-04',
        file: 'Projects/发布排期/小红书/已排期/2026-11/2026-11-04-已发的稿.md',
        detected: { 小红书: { postId: 'a', publishedAt: '2026-11-04 18:33', url: '' } },
      },
      {
        title: '没发的稿', status: 'ready', account: '小红书', date: '2026-11-05',
        file: 'Projects/发布排期/小红书/已排期/2026-11/2026-11-05-没发的稿.md',
        detected: {},
      },
      {
        title: '已归档的稿', status: 'published', account: '小红书', date: '2026-10-01',
        file: 'Projects/发布排期/小红书/已发布/2026-10/稿件/2026-10-01-已归档的稿.md',
        detected: {},
      },
      {
        title: '排期外的稿', status: 'published', account: '小红书', date: '2026-11-06',
        file: 'Projects/其他地方/2026-11-06-排期外的稿.md',
        detected: {},
      },
    ],
  }
}

test('planMoves 只挑排期目录里已判已发布的稿，已在稿件/下与排期外的不动', () => {
  const moves = planMoves(moveFixture())
  assert.equal(moves.length, 1)
  assert.equal(moves[0].file, 'Projects/发布排期/小红书/已排期/2026-11/2026-11-04-已发的稿.md')
})

test('落点按实测发布时间的月份，进 已发布/<账号>/<月>/稿件/ 且文件名不动', () => {
  const a = moveFixture().articles[0]
  assert.equal(publishedMonthOf(a), '2026-11')
  assert.equal(
    moveTargetRel(a),
    join('Projects/发布排期', '小红书', '已发布', '2026-11', SOURCE_SUBDIR, '2026-11-04-已发的稿.md'),
  )
  
  const noDet = { ...a, detected: {}, date: '2026-10-20' }
  assert.equal(publishedMonthOf(noDet), '2026-10')
})

test('applyMoves 移动、幂等收尾、撞名不覆盖', () => {
  const root = mkdtempSync(join(tmpdir(), 'archive-move-'))
  const src = join(root, 'Projects/发布排期/小红书/已排期/2026-11/2026-11-04-已发的稿.md')
  mkdirSync(join(src, '..'), { recursive: true })
  writeFileSync(src, '# 稿\n')
  const moves = planMoves(moveFixture())

  const first = applyMoves(root, moves)
  assert.equal(first[0].action, 'moved')
  assert.ok(!existsSync(src))
  const dst = join(root, moves[0].to)
  assert.ok(existsSync(dst))
  assert.equal(readFileSync(dst, 'utf8'), '# 稿\n')

  
  const again = applyMoves(root, planMoves(moveFixture()))
  assert.equal(again[0].action, 'missing')

  
  writeFileSync(src, '# 稿\n')
  const dedup = applyMoves(root, moves)
  assert.equal(dedup[0].action, 'dedup')
  assert.ok(!existsSync(src))

  
  writeFileSync(src, '# 另一稿\n')
  const conflict = applyMoves(root, moves)
  assert.equal(conflict[0].action, 'conflict')
  assert.ok(existsSync(src) && existsSync(dst))
})

test('手填链接可以归档，排期日期不能冒充发布时间，平台回采后更新同一条记录', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'archive-link-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const a = fixture().articles[0]
  a.status = 'published'
  a.detected = {}
  a.publishLinks = { 小红书: 'https://xhs.example/manual' }
  a.metrics = { link: a.publishLinks.小红书 }
  const data = { articles: [a] }
  const records = buildArchive(data)
  assert.equal(records.length, 1)
  assert.equal(records[0].source, a.file)
  assert.equal(records[0].url, a.publishLinks.小红书)
  assert.equal(records[0].publishedAt, '')
  assert.equal(writeArchive(root, records).created, 1)
  assert.equal(writeArchive(root, records).unchanged, 1)
  a.detected = { 小红书: { postId: 'xhs-1', publishedAt: '2026-11-05 01:22', url: '' } }
  const updated = buildArchive(data)
  assert.equal(updated[0].url, a.publishLinks.小红书)
  assert.equal(writeArchive(root, updated).updated, 1)
  const back = readArchive(root)
  assert.equal(back.length, 1)
  assert.equal(back[0].publishedAt, a.detected.小红书.publishedAt)
  assert.equal(writeArchive(root, updated).unchanged, 1)
})

test('单独的发布链接归属稿件账号，另一个账号的链接不会算给它', () => {
  const a = fixture().articles[1]
  a.status = 'published'
  a.metrics = { link: 'https://example.test/post' }
  const data = { ...fixture(), articles: [a] }
  assert.deepEqual(buildArchive(data).map((r) => r.account), ['小红书'])
  assert.equal(staleScheduled(data, [], 7, '2026-11-21').length, 0)
  a.publishLinks = { 视频号: a.metrics.link, '未授权账号': 'https://example.test/other' }
  assert.deepEqual(buildArchive(data).map((r) => r.account), ['视频号'])
  a.publishLinks = { 视频号: '', 小红书: '   ' }
  a.metrics = { link: '' }
  a.status = 'ready'
  assert.equal(buildArchive(data).length, 0)
  assert.equal(staleScheduled(data, [], 7, '2026-11-21').length, 1)
})

test('同账号同标题但发布证据不同的作品均可追溯', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'archive-collision-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const a = fixture().articles[0]
  const b = { ...a, file: a.file.replace('.md', '-另一版.md'), detected: {
    小红书: { publishedAt: '2026-11-04 19:39', url: 'https://xhs.example/p/b' },
  } }
  const data = { articles: [b, a] }
  const records = buildArchive(data)
  assert.equal(records.length, 3)
  assert.equal(new Set(records.map((r) => r.rel)).size, 3)
  assert.equal(writeArchive(root, records).created, 3)
  assert.equal(writeArchive(root, buildArchive({ articles: [a, b] })).unchanged, 3)
  assert.deepEqual(readArchive(root).map((r) => r.source), [a.file, a.file, b.file])
})

test('归档不接受虚假的链接、越界的账号目录和无效日期', () => {
  const a = fixture().articles[1]
  a.status = 'published'
  a.metrics = { link: '  ' }
  a.publishLinks = { 小红书: '未发布', '../other': 'https://example.test/x' }
  a.detected = { 快手: { publishedAt: '../other' } }
  assert.equal(buildArchive({ articles: [a] }).length, 0)
  assert.throws(() => recordRelPath('../outside', '2026-01-01', '测试'))
})

test('归档移动不跟随目录链接，也不接受被修改的跨账号或越界路径', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'archive-path-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const [move] = planMoves(moveFixture())
  assert.throws(() => applyMoves(root, [{ ...move, file: '../other.md' }]))
  assert.throws(() => applyMoves(root, [{ ...move, to: move.to.replace('小红书', '视频号') }]))
  const otherDir = join(root, 'other')
  mkdirSync(otherDir)
  symlinkSync(otherDir, join(root, 'Projects'), 'junction')
  assert.throws(() => applyMoves(root, [move]), /符号链接/)
  assert.throws(() => writeArchive(root, buildArchive(fixture())), /符号链接/)
  assert.equal(existsSync(join(otherDir, '发布排期')), false)
})
