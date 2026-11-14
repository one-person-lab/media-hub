import { test } from 'node:test'
import assert from 'node:assert/strict'
import { judgeFaces, FACE_MIN_WIDTH } from './face-core.mjs'

test('没检出脸就放行', () => {
  assert.deepEqual(judgeFaces([{ file: 'a.jpg', faces: 0 }]), { hit: false, width: 0, file: '' })
  assert.equal(judgeFaces([]).hit, false)
})

test('脸宽到阈值就算露脸，取最大的那一张', () => {
  const rows = [
    { file: 'cover.jpg', faces: 1, w: 0.32 },
    { file: 'f-03.jpg', faces: 1, w: 0.65 },
  ]
  const r = judgeFaces(rows)
  assert.equal(r.hit, true)
  assert.equal(r.file, 'f-03.jpg')
  assert.equal(r.width, 0.65)
})

test('小脸不算：角落里的小头像不该把清单类图文判成真人出镜', () => {
  assert.equal(judgeFaces([{ file: 'x.jpg', faces: 2, w: 0.05 }]).hit, false)
})

test('刚好到阈值算命中，差一点点不算', () => {
  assert.equal(judgeFaces([{ file: 'a.jpg', faces: 1, w: FACE_MIN_WIDTH }]).hit, true)
  assert.equal(judgeFaces([{ file: 'a.jpg', faces: 1, w: FACE_MIN_WIDTH - 0.001 }]).hit, false)
})

test('读崩的那张不参与判定', () => {
  const r = judgeFaces([{ file: 'bad.jpg', error: '读不到图片' }, { file: 'ok.jpg', faces: 1, w: 0.2 }])
  assert.equal(r.file, 'ok.jpg')
})
