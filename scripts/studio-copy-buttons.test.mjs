import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/views/StudioView.vue', import.meta.url), 'utf8')

test('创作页：标题、正文、脚本都有复制按钮并走带兜底的剪贴板', () => {
  assert.match(src, /import \{ copyToClipboard \} from '..\/utils\/clipboard'/)
  assert.match(src, /b\.key === 'title' \|\| b\.key === 'body'/)
  assert.match(src, /t\('studio\.ui\.copyVideoScript'\) : t\('studio\.ui\.copyImageScript'\)/)
  assert.match(src, /copiedKey === 'script'/)
  assert.doesNotMatch(src, /navigator\.clipboard\.writeText/)
})
