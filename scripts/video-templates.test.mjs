import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const j = JSON.parse(readFileSync(join(ROOT, 'config/video-templates.json'), 'utf8'))


const LOCAL_FILMS = existsSync(join(ROOT, 'videos'))
const FILM_SKIP = LOCAL_FILMS ? {} : { skip: '需要本机 videos/ 渲染工程，开源副本不带' }


const isRhythm = (t) => !t.composition

test('视频模板每条都指着真存在的 Remotion composition', FILM_SKIP, () => {
  assert.ok(Array.isArray(j.templates) && j.templates.length, '视频模板目录不能是空的')
  assert.ok(j.templates.some((t) => t.key === j.default), 'default 指向的模板不在目录里')
  const seen = new Set()
  for (const t of j.templates.filter((x) => x.status !== 'candidate' && !isRhythm(x))) {
    assert.ok(!seen.has(t.key), `key 重复：${t.key}`)
    seen.add(t.key)
    const root = join(ROOT, t.project, 'src/Root.tsx')
    assert.ok(existsSync(root), `${t.key} 的项目 ${t.project} 里没有 src/Root.tsx`)
    assert.ok(
      readFileSync(root, 'utf8').includes(`id="${t.composition}"`),
      `${t.key} 的 composition「${t.composition}」没在 ${t.project}/src/Root.tsx 里注册`,
    )
    
    const m = String(t.render || '').match(/npm run ([\w:-]+)/)
    if (m) {
      const pkg = JSON.parse(readFileSync(join(ROOT, t.project, 'package.json'), 'utf8'))
      assert.ok(pkg.scripts?.[m[1]], `${t.key} 的渲染命令指着 npm run ${m[1]}，项目里没这条 script`)
      assert.ok(
        String(pkg.scripts[m[1]]).includes(t.composition),
        `${t.key} 的 npm run ${m[1]} 渲的是别的 composition，不是 ${t.composition}`,
      )
    } else {
      assert.ok(String(t.render || '').includes(t.composition), `${t.key} 的渲染命令点的不是它自己那个 composition`)
    }
    assert.ok(Array.isArray(t.slots) && t.slots.length, `${t.key} 没添加任何可改的位置`)
    for (const s of t.slots) assert.ok(s.at && s.what, `${t.key} 有位置只写了名字没写改什么`)
    assert.ok(String(t.pick || '').length > 8, `${t.key} 缺 pick：为什么算被验证过不能空`)
  }
})


test('标 ready 的视频模板必须真有成片和预览图文件', FILM_SKIP, (t) => {
  for (const item of j.templates.filter((x) => x.status === 'ready')) {
    if (item.film && !existsSync(join(ROOT, item.film))) {
      t.diagnostic(`${item.key} 的成片 ${item.film} 本机还没渲出来（渲染产物不入库），跳过 ${item.key} 的文件检查`)
      continue
    }
    for (const rel of [item.poster, item.preview, item.film]) {
      const p = join(ROOT, rel.startsWith('/') ? `public${rel}` : rel)
      assert.ok(existsSync(p) && readFileSync(p).length > 1000, `${item.key} 标了 ready，但 ${rel} 不在或小得可疑`)
    }
  }
  
  for (const item of j.templates.filter((x) => x.status !== 'ready')) {
    assert.ok(!item.film, `${item.key} 还没成片，不该挂着成片地址`)
    for (const rel of [item.poster, item.preview].filter(Boolean)) {
      const p = join(ROOT, rel.startsWith('/') ? `public${rel}` : rel)
      assert.ok(existsSync(p) && readFileSync(p).length > 1000, `${item.key} 挂了预览地址，但 ${rel} 不在或小得可疑`)
    }
  }
})


test('视频模板 key 不重复', () => {
  const seen = new Set()
  for (const t of j.templates) {
    assert.ok(!seen.has(t.key), `key 重复：${t.key}`)
    seen.add(t.key)
  }
})


test('加进来的节奏规格带来源与节奏读数，且没有渲染获取方式', () => {
  for (const t of j.templates.filter(isRhythm)) {
    assert.ok(t.source?.noteId, `${t.key} 的候选没记来源笔记号`)
    assert.ok(t.source?.platform, `${t.key} 的候选没记来源平台`)
    assert.ok(Number(t.source?.heat) > 0 || t.source?.likes, `${t.key} 的候选没带热度读数`)
    const st = t.structure
    assert.ok(st && st.durationSec > 0 && st.beats >= 3, `${t.key} 的候选没量出节奏（要 ≥3 拍）`)
    assert.ok(st.charsPerSec > 0 && st.beatSec > 0, `${t.key} 的候选缺语速或拍长`)
    assert.ok(!t.composition && !t.project && !t.render, `${t.key} 是加进来的结构规格，不该有渲染获取方式`)
    assert.ok(!t.film, `${t.key} 加进来的候选不该挂成片`)
    for (const rel of [t.poster, t.preview].filter(Boolean)) {
      const p = join(ROOT, rel.startsWith('/') ? `public${rel}` : rel)
      assert.ok(existsSync(p) && readFileSync(p).length > 1000, `${t.key} 挂了预览地址，但 ${rel} 不在或小得可疑`)
    }
    assert.ok(String(t.pick || '').length > 8, `${t.key} 缺 pick：凭什么算被验证过不能空`)
  }
})
