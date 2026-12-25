import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readProducts, writeProduct, planProduct, listShotImages, normalizeProduct } from './products-core.mjs'


function fixture(products) {
  const root = join(tmpdir(), `products-${Math.random().toString(36).slice(2)}`)
  const w = (rel, text) => {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  w('config/products.json', JSON.stringify({ _说明: '规矩别丢', products: products ?? [] }, null, 2))
  w('public/shots/a.png', 'png')
  w('public/shots/huohua/b.jpg', 'jpg')
  return root
}

test('新建品牌：追加到清单末尾，_说明 原样留着', () => {
  const root = fixture([{ name: 'BuildHub' }])
  const saved = writeProduct({ name: '醒醒老己小程序', entry: '微信搜「醒醒老己」', facts: ['24 道题', ' 24 道题 ', '约 5 分钟'] }, { root })
  assert.equal(saved.name, '醒醒老己小程序')
  assert.deepEqual(saved.facts, ['24 道题', '约 5 分钟'])
  const j = JSON.parse(readFileSync(join(root, 'config/products.json'), 'utf8'))
  assert.equal(j._说明, '规矩别丢')
  assert.deepEqual(j.products.map((p) => p.name), ['BuildHub', '醒醒老己小程序'])
})

test('改名走 originalName：位置不变，重名拦住', () => {
  const root = fixture([{ name: '醒醒老己' }, { name: 'BuildHub' }])
  const saved = writeProduct({ name: '醒醒老己小程序' }, { originalName: '醒醒老己', root })
  assert.equal(saved.name, '醒醒老己小程序')
  assert.deepEqual(readProducts(root).products.map((p) => p.name), ['醒醒老己小程序', 'BuildHub'])
  assert.throws(() => planProduct({ name: 'BuildHub' }, { originalName: '醒醒老己小程序', root }), /已经有叫/)
})

test('品牌名空就拦住；获取方式与规则留空允许（没添加的品牌该在向导里被拦住）', () => {
  const root = fixture([])
  assert.throws(() => planProduct({ name: '   ' }, { root }), /品牌名不能空/)
  const { product } = planProduct({ name: '地球 Online' }, { root })
  assert.equal(product.entry, '')
  assert.deepEqual(product.facts, [])
  assert.deepEqual(product.screens, [])
})

test('截图只收 public/ 下真存在的文件，路径与标签都去掉首尾空白', () => {
  const root = fixture([])
  const { product } = planProduct(
    { name: 'X', screens: [{ path: ' public/shots/a.png ', label: ' 答题页 ' }, { path: '' }] },
    { root },
  )
  assert.deepEqual(product.screens, [{ path: 'public/shots/a.png', label: '答题页' }])
  
  assert.throws(() => planProduct({ name: 'X', screens: [{ path: 'public/shots/没了.png' }] }, { root }), /截图文件不存在/)
  assert.throws(() => planProduct({ name: 'X', screens: [{ path: 'outside/a.png' }] }, { root }), /要在 public\/ 下/)
})

test('可选截图清单只列真图片，含子目录，路径以 public/ 开头', () => {
  assert.deepEqual(listShotImages(fixture([])), ['public/shots/a.png', 'public/shots/huohua/b.jpg'])
})

test('品牌套件：Logo 跟截图一条规矩，颜色只认八项且必须是十六进制，字体只认清单里的 key', () => {
  const root = fixture([])
  mkdirSync(join(root, 'public/brand'), { recursive: true })
  writeFileSync(join(root, 'public/brand/logo.png'), 'png')
  writeFileSync(join(root, 'config/card-themes.json'), JSON.stringify({ fonts: [{ key: 'serif', label: '宋体', stack: 'Georgia, serif' }] }))

  const { product } = planProduct({
    name: 'X',
    logo: ' public/brand/logo.png ',
    colors: { '--accent': ' #FF0000 ', '--page': '' },
    font: ' serif ',
  }, { root })
  assert.equal(product.logo, 'public/brand/logo.png')
  assert.deepEqual(product.colors, { '--accent': '#FF0000' })
  assert.equal(product.font, 'serif')

  assert.throws(() => planProduct({ name: 'X', logo: 'brand/logo.png' }, { root }), /Logo 路径要在 public\/ 下/)
  assert.throws(() => planProduct({ name: 'X', logo: 'public/brand/没了.png' }, { root }), /Logo 文件不存在/)
  assert.throws(() => planProduct({ name: 'X', colors: { '--nope': '#fff' } }, { root }), /没有这个颜色项/)
  assert.throws(() => planProduct({ name: 'X', colors: { '--ink': 'red' } }, { root }), /颜色要写成 #rrggbb/)
  assert.throws(() => planProduct({ name: 'X', font: 'comic' }, { root }), /没有这种字体/)

  
  const bare = planProduct({ name: 'Y' }, { root }).product
  assert.equal(bare.logo, '')
  assert.deepEqual(bare.colors, {})
  assert.equal(bare.font, '')
})

test('上面「品牌」的空值写法统一归一成空串，真品牌名原样留着', () => {
  for (const raw of ['无', ' 无 ', '没有', '人格内容', 'none', 'NULL', '-', '—', '', undefined, null]) {
    assert.equal(normalizeProduct(raw), '', `${String(raw)} 应该归一成空`)
  }
  assert.equal(normalizeProduct(' 地球 Online '), '地球 Online')
  assert.equal(normalizeProduct('醒醒老己小程序'), '醒醒老己小程序')
  
  assert.equal(normalizeProduct('地球online'), '地球online')
  
  assert.equal(normalizeProduct('- 发布账号：'), '')
})

test('小程序地址留空允许，写了必须是 #小程序:// 口令', () => {
  const root = fixture([])
  assert.equal(planProduct({ name: 'X' }, { root }).product.weapp, '')
  const saved = writeProduct({ name: '醒醒老己小程序', weapp: ' #小程序://醒醒老己/YTTo9GlnfuAJjnD ' }, { root })
  assert.equal(saved.weapp, '#小程序://醒醒老己/YTTo9GlnfuAJjnD')
  assert.throws(() => planProduct({ name: 'X', weapp: 'https://smzsapp.com' }, { root }), /小程序地址要写成/)
})

test('类型留空按应用归一，写了不认识的类型当场拦住', () => {
  const root = fixture([])
  assert.equal(planProduct({ name: '地球 Online' }, { root }).product.type, 'app')
  assert.equal(planProduct({ name: '甲·工作室', type: ' store ' }, { root }).product.type, 'store')
  assert.throws(() => planProduct({ name: 'X', type: '餐饮' }, { root }), /没有这种类型/)
})

test('类型存进去能读回来，_说明 与其余字段不丢', () => {
  const root = fixture([{ name: '老己整装服务', type: 'service', entry: '加微信「laoji-home」' }])
  const saved = writeProduct({ name: '老己整装服务', type: 'service', facts: ['先出报价单再签合同'] }, { root })
  assert.equal(saved.type, 'service')
  assert.equal(saved.entry, '加微信「laoji-home」')
  assert.deepEqual(readProducts(root).products[0].facts, ['先出报价单再签合同'])
})

test('磁盘上没有 type 的老记录：planProduct 从磁盘带出缺键后归一成 app', () => {
  const root = fixture([{ name: '老己记账', entry: '微信搜「老己记账」' }])
  const { product } = planProduct({ name: '老己记账' }, { root })
  assert.equal(product.type, 'app')
  assert.equal(product.entry, '微信搜「老己记账」')
})

test('类型只认注册表自有的键：原型链上的键（constructor / toString）不算类型，当场拦住', () => {
  const root = fixture([])
  
  
  assert.throws(() => planProduct({ name: 'X', type: 'constructor' }, { root }), /没有这种类型/)
  assert.throws(() => planProduct({ name: 'X', type: 'toString' }, { root }), /没有这种类型/)
})
