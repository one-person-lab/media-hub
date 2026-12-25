import test from 'node:test'
import assert from 'node:assert/strict'
import { draftReplacementControl } from './douyin-video-draft.mjs'

function makeNode({ tag = 'DIV', text = '', role = '', disabled = false, children = [], rect = 1 } = {}) {
  const attrs = new Map()
  if (role) attrs.set('role', role)
  const node = {
    tagName: tag,
    children,
    parentElement: null,
    disabled,
    get textContent() {
      return text || children.map((c) => c.textContent).join('')
    },
    get innerText() {
      return this.textContent
    },
    getAttribute(name) {
      return attrs.get(name) ?? null
    },
    setAttribute(name, value) {
      attrs.set(name, String(value))
    },
    getClientRects() {
      return rect ? [{ width: 40, height: 20 }] : []
    },
    matches(selector) {
      return selector.split(',').some((part) => {
        const s = part.trim()
        if (s === ':disabled') return !!this.disabled
        if (s === '[aria-disabled="true"]') return attrs.get('aria-disabled') === 'true'
        const roleMatch = s.match(/^\[role="([^"]+)"\]$/)
        if (roleMatch) return attrs.get('role') === roleMatch[1]
        return s.toUpperCase() === this.tagName
      })
    },
    contains(other) {
      if (other === this) return true
      return children.some((c) => c.contains(other))
    },
    querySelectorAll(selector) {
      const out = []
      const walk = (n) => {
        for (const c of n.children) {
          if (c.matches(selector)) out.push(c)
          walk(c)
        }
      }
      walk(this)
      return out
    },
  }
  for (const child of children) child.parentElement = node
  return node
}

function withDom(body, fn) {
  const prev = globalThis.document
  globalThis.document = {
    body,
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  }
  try {
    return fn()
  } finally {
    globalThis.document = prev
  }
}

test('行内草稿提示里的 span 按钮也能命中放弃', () => {
  const promptIcon = makeNode({ tag: 'SVG' })
  const prompt = makeNode({ tag: 'DIV', text: '你还有上次未发布的视频，是否继续编辑？', children: [promptIcon] })
  const keepBtn = makeNode({ tag: 'SPAN', text: '继续编辑' })
  const discardBtn = makeNode({ tag: 'SPAN', text: '放弃' })
  const banner = makeNode({ tag: 'DIV', children: [prompt, keepBtn, discardBtn] })
  const body = makeNode({ tag: 'BODY', children: [banner] })

  const hit = withDom(body, () => draftReplacementControl('discard'))
  assert.equal(hit, 'button')
  assert.equal(discardBtn.getAttribute('data-loop-draft-replacement'), 'discard')
  assert.equal(keepBtn.getAttribute('data-loop-draft-replacement'), null)
})

test('button 包着 span 时只标外层 button，不重复命中', () => {
  const prompt = makeNode({ tag: 'P', text: '继续编辑上次未发布的视频' })
  const keepBtn = makeNode({ tag: 'BUTTON', children: [makeNode({ tag: 'SPAN', text: '继续编辑' })] })
  const discardInner = makeNode({ tag: 'SPAN', text: '放弃' })
  const discardBtn = makeNode({ tag: 'BUTTON', children: [discardInner] })
  const banner = makeNode({ tag: 'DIV', children: [prompt, keepBtn, discardBtn] })
  const body = makeNode({ tag: 'BODY', children: [banner] })

  const hit = withDom(body, () => draftReplacementControl('discard'))
  assert.equal(hit, 'button')
  assert.equal(discardBtn.getAttribute('data-loop-draft-replacement'), 'discard')
  assert.equal(discardInner.getAttribute('data-loop-draft-replacement'), null)
})

test('确认替换弹窗命中确认按钮', () => {
  const confirmBtn = makeNode({ tag: 'BUTTON', text: '确定' })
  const cancelBtn = makeNode({ tag: 'BUTTON', text: '取消' })
  const dialog = makeNode({
    tag: 'DIV',
    role: 'dialog',
    children: [makeNode({ tag: 'P', text: '确定放弃上次草稿吗？' }), cancelBtn, confirmBtn],
  })
  const body = makeNode({ tag: 'BODY', children: [dialog] })

  const hit = withDom(body, () => draftReplacementControl('confirm'))
  assert.equal(hit, 'button')
  assert.equal(confirmBtn.getAttribute('data-loop-draft-replacement'), 'confirm')
})
