import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'



const ROOT = new URL('..', import.meta.url).pathname

function* walk(dir, exts) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === 'node_modules' || name.startsWith('.')) continue
      yield* walk(p, exts)
    } else if (exts.some((e) => name.endsWith(e))) yield p
  }
}


const COLLOQUIAL =
  /没办成|没跑出来|没保存上|没存进去|没删掉|没删成|没采集成功|没搜成|没渲出来|没改动成|没建成|没写上|没传上去|没写进去|没启动|没拿到|没读到|没读出来|没认出|读不出来|打不开|存不下|删不掉|改不了|加不上|选不了|搜不到|拿不到|加载不出|渲染不出|生成不出|出不来|进不去|过不去|拦了|回不去|弄不|搞不|跑不|认不出|对不上|串了|坏了|丢了|挂了|卡住|没法|没说话|没给|没空|没库|没就位|没扫成|没下载下来|没挂上|没重渲|没落回来|没回链接|没传齐|没核实|没就绪|没选中|没能|没接上|没造出来|没跑完|没结束|没配上|没定出|没在 [^，。]{1,12} 添加|没添加|没找到|没搜到|没采到|没同步到|没检测到|没下载到|没发生|没了|不行了|不行，|太慢了|卡死|白屏|闪退/


const COINED =
  /备选池|待出洞察|出洞察|洞察已清|真人露脸|采集线|对标线|搬运线|创作线|认出那一格|思考程度|本地服务|小红书·小红书/

const CJK = /[一-龥]/

const STRING_RE = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g

function stringsOf(src) {
  const out = []
  for (const m of src.matchAll(STRING_RE)) {
    const text = m[1] ?? m[2] ?? m[3] ?? ''
    if (CJK.test(text)) out.push(text)
  }
  return out
}

function lineOf(src, index) {
  return src.slice(0, index).split('\n').length
}

test('src/ 界面字符串不许出现口语半截话与自造词', () => {
  const bad = []
  const check = (text, where) => {
    if (!CJK.test(text)) return
    const hit = text.match(COLLOQUIAL)?.[0] || text.match(COINED)?.[0]
    if (hit) bad.push(`${where} 「${text.slice(0, 60)}」← ${hit}`)
  }
  for (const dir of [join(ROOT, 'src'), join(ROOT, 'extension')]) {
    for (const f of walk(dir, dir.endsWith('extension') ? ['.js'] : ['.vue', '.ts'])) {
      const src = readFileSync(f, 'utf8')
      const rel = f.replace(ROOT, '')
      
      
      const code = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\*)/.test(l))
        .join('\n')
      for (const m of code.matchAll(new RegExp(`.{0,30}(?:${COLLOQUIAL.source}|${COINED.source}).{0,30}`, 'g'))) {
        bad.push(`${rel}:${lineOf(code, m.index)} 「${m[0].replace(/\s+/g, ' ').trim()}」`)
      }
    }
  }
  assert.deepEqual(bad, [], `界面文案问题：\n${bad.join('\n')}`)
})

test('scripts/ 出错位置不许出现口语半截话与自造词', () => {
  const bad = []
  
  const ERR_RE = /throw new Error\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1|\berror:\s*(['"`])((?:\\.|(?!\3)[^\\])*)\3/g
  for (const f of walk(join(ROOT, 'scripts'), ['.mjs'])) {
    if (f.endsWith('.test.mjs')) continue
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(ERR_RE)) {
      const text = m[2] ?? m[4] ?? ''
      if (!CJK.test(text)) continue
      const hit = text.match(COLLOQUIAL)?.[0] || text.match(COINED)?.[0]
      if (hit) bad.push(`${f.replace(ROOT, '')}:${lineOf(src, m.index)} 「${text.slice(0, 60)}」← ${hit}`)
    }
  }
  assert.deepEqual(bad, [], `服务端出错文案问题：\n${bad.join('\n')}`)
})
