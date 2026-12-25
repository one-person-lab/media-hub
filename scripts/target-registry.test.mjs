import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { listWeappUrls, pickWeappForMp, targetForDraft, targetForProduct, weappForProduct } from './target-registry.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))


const LOCAL_TARGETS = existsSync(join(ROOT, 'config/targets/xingxing.mjs'))
const TARGET_SKIP = LOCAL_TARGETS ? {} : { skip: '需要本机推广对象详情与真稿，开源副本不带' }

test('品牌详情写了小程序地址，贴图就挂这一条，不拿推广对象档案里的旧口令', TARGET_SKIP, () => {
  assert.equal(weappForProduct('醒醒老己小程序', { root: ROOT }), '#小程序://醒醒老己/YTTo9GlnfuAJjnD')
})

test('没写小程序地址的品牌，贴图回落到它自己的推广对象档案', TARGET_SKIP, () => {
  assert.match(weappForProduct('今晚整花活小程序', { root: ROOT }), /^#小程序:\/\/今晚整花活\//)
  assert.equal(weappForProduct('BuildHub', { root: ROOT }), '')
  assert.equal(weappForProduct('醒醒 App', { root: ROOT }), targetForProduct('醒醒 App', { root: ROOT }).landing.byPlatform['公众号'].url)
})

test('稿上写谁就挂谁的落地链接：醒醒的稿不会沾上别家的口令', TARGET_SKIP, () => {
  const { target, product } = targetForDraft('- 品牌：醒醒老己小程序\n', { root: ROOT })
  assert.equal(product, '醒醒老己小程序')
  assert.equal(target.brandName, '醒醒老己')
  assert.match(target.landing.byPlatform['公众号'].url, /^#小程序:\/\/醒醒老己\//)
})

test('换 BuildHub 的稿就是另一套：它没有小程序口令，公众号那一栏就是空', TARGET_SKIP, () => {
  const { target } = targetForDraft('- 品牌：BuildHub\n', { root: ROOT })
  assert.equal(target.brandName, 'BuildHub 软件构建资产平台')
  assert.equal(target.landing.byPlatform['公众号'].url, '')
})

test('公众号必挂：微信小程序池里正好两个口令', TARGET_SKIP, () => {
  const pool = listWeappUrls({ root: ROOT })
  assert.equal(pool.length, 2)
  assert.ok(pool.includes('#小程序://醒醒老己/YTTo9GlnfuAJjnD'))
  assert.ok(pool.includes('#小程序://今晚整花活/Zznu7P5xuNfXcYf'))
})

test('公众号必挂：品牌有口令用品牌的；空品牌/网站从池里按稿路径稳定挑', TARGET_SKIP, () => {
  assert.equal(
    pickWeappForMp({ product: '醒醒老己小程序', seed: 'a.md', root: ROOT }),
    '#小程序://醒醒老己/YTTo9GlnfuAJjnD',
  )
  assert.equal(
    pickWeappForMp({ product: '今晚整花活小程序', seed: 'a.md', root: ROOT }),
    '#小程序://今晚整花活/Zznu7P5xuNfXcYf',
  )
  const emptyA = pickWeappForMp({ product: '', seed: 'draft-a.md', root: ROOT })
  const emptyB = pickWeappForMp({ product: '', seed: 'draft-a.md', root: ROOT })
  const buildhub = pickWeappForMp({ product: 'BuildHub', seed: 'draft-a.md', root: ROOT })
  assert.equal(emptyA, emptyB, '同一篇稿两次挑的结果要一致')
  assert.equal(emptyA, buildhub, '空品牌与网站品牌走同一条池子')
  assert.ok(listWeappUrls({ root: ROOT }).includes(emptyA))
})

test('一稿一品牌：品牌写了两个就拦住，不替人挑一个挂上', () => {
  assert.throws(
    () => targetForDraft('- 品牌：醒醒老己小程序 / 醒醒 App\n', { root: ROOT }),
    /一稿一品牌/,
  )
  assert.throws(() => targetForDraft('- 品牌：未配置的产品\n', { root: ROOT }), /与品牌详情不一致/)
})

test('老稿没写品牌才回落到全局切换点', () => {
  const { target, product } = targetForDraft('# 一篇没标产品的旧稿\n', { root: ROOT })
  assert.equal(product, '')
  assert.ok(target?.brandName, '兜底要拿得到当前 active-target')
})

test('「品牌：无」就是不挂品牌：照人格内容放行，不拦推送', () => {
  for (const line of ['- 品牌：无\n', '- 品牌：  无  \n', '- 品牌：人格内容\n', '- 品牌：—\n']) {
    const { target, product } = targetForDraft(`# 一篇人格内容的稿\n\n${line}`, { root: ROOT })
    assert.equal(product, '', `${line.trim()} 应该被当成不挂产品`)
    assert.ok(target?.brandName, '兜底要拿得到当前 active-target')
  }
})

test('那篇生命力测试稿现在挂的是醒醒自己的口令', {
  ...TARGET_SKIP,
  ...(existsSync(join(ROOT, 'content/Projects/发布排期/公众号/待发布/你现在的生命力，是哪一种？.md'))
    ? {}
    : { skip: '稿已挪走或不在本机' }),
}, () => {
  const md = readFileSync(join(ROOT, 'content/Projects/发布排期/公众号/待发布/你现在的生命力，是哪一种？.md'), 'utf8')
  const { target } = targetForDraft(md, { root: ROOT })
  assert.match(target.landing.byPlatform['公众号'].url, /^#小程序:\/\/醒醒老己\//)
})

test('按产品名直接取：没添加 target 的产品返回 null，不抛', () => {
  assert.equal(targetForProduct('创作者增长平台', { root: ROOT }), null)
  assert.equal(targetForProduct('不存在的产品', { root: ROOT }), null)
})
