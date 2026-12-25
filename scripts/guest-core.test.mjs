import test from 'node:test'
import assert from 'node:assert/strict'
import { guestStaticOk } from './guest-core.mjs'

test('未登录时可加载登录界面的资源', () => {
  for (const path of ['/index.html', '/favicon.svg', '/icons.svg', '/assets/index.js']) {
    assert.equal(guestStaticOk(path), true, path)
  }
})

test('未登录时工作区数据、作品和模板预览需要登录', () => {
  for (const path of [
    '/generated.json',
    '/cards/a1/01.png',
    '/cards/_templates/t-active.png',
    '/shots/home.png',
    '/videos/preview.mp4',
    '/inspiration/n/page-01.png',
    '/viral/n/01.png',
    '/accounts/a/avatar.png',
    '/benchmarks/b/01.png',
    '/materials/photo.png',
    '/chat-uploads/photo.png',
  ]) {
    assert.equal(guestStaticOk(path), false, path)
  }
})
