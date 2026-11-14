import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { addSkill, insertCapabilityLine, listImportable, readSkillHead, slugFor } from './skills-core.mjs'

/* 人手写的账本每条压在一行，测试的样本就得长那样：插行要是把整本重排了，diff 会盖住真正的那一行 */
const CAP = `{
  "_说明": "能力账",
  "stages": [
    {
      "stage": "拆解",
      "items": [
        { "kind": "skill", "actor": "ai", "ref": "viral-teardown", "label": "爆款五层拆解", "desc": "拆五层。" }
      ]
    },
    {
      "stage": "创作",
      "items": []
    }
  ]
}
`

function fixture(cap = CAP) {
  const root = join(tmpdir(), `skills-core-${Math.random().toString(36).slice(2)}`)
  mkdirSync(join(root, 'config'), { recursive: true })
  mkdirSync(join(root, '.agents/skills/viral-teardown'), { recursive: true })
  writeFileSync(join(root, 'config/capabilities.json'), cap)
  writeFileSync(join(root, '.agents/skills/viral-teardown/SKILL.md'), '# 爆款拆解与选题调研（viral-teardown）\n\n选题不是拍脑袋，是两步走。\n\n## 一、调研\n')
  mkdirSync(join(root, '.agents/skills/loose-note'), { recursive: true })
  writeFileSync(join(root, '.agents/skills/loose-note/SKILL.md'), '# loose-note：随手记改写\n\n把一条评论扩写成一段可发的文字。\n')
  return root
}

const readCap = (root) => JSON.parse(readFileSync(join(root, 'config/capabilities.json'), 'utf8'))
const stageItems = (root, stage) => readCap(root).stages.find((s) => s.stage === stage).items

test('新建一份：SKILL.md 与账上那一行一起写进文件，其余排版不动', () => {
  const root = fixture()
  const added = addSkill(root, { mode: 'create', stage: '创作', label: '评论区选题', desc: '从高赞评论里挑下一题。', prompt: '1. 抓前排评论\n2. 按反呛排序' })
  assert.equal(added.ref, 'new-skill')
  const md = readFileSync(join(root, '.agents/skills/new-skill/SKILL.md'), 'utf8')
  assert.match(md, /^# 评论区选题/)
  assert.match(md, /按反呛排序/)
  const items = stageItems(root, '创作')
  assert.deepEqual(items, [
    {
      kind: 'skill',
      actor: 'ai',
      ref: 'new-skill',
      label: '评论区选题',
      desc: '从高赞评论里挑下一题。',
      model: '本机 AI 助手按这份技能执行',
      go: 'chat',
    },
  ])
  // 原来那一行与「_说明」都还在原位：整本重排等于把这次改动埋进噪音里
  const text = readFileSync(join(root, 'config/capabilities.json'), 'utf8')
  assert.match(text, /"stage": "拆解",\n      "items": \[\n        \{ "kind": "skill", "actor": "ai", "ref": "viral-teardown"/)
  assert.match(text, /"desc": "拆五层。" \}\n      \]/)
})

test('空的那一栏也插得进去，且仍是合法 JSON', () => {
  const root = fixture()
  addSkill(root, { mode: 'create', stage: '创作', label: '甲', desc: '一句话。', prompt: '正文' })
  addSkill(root, { mode: 'create', stage: '创作', label: '乙', desc: '另一句话。', prompt: '正文' })
  assert.deepEqual(stageItems(root, '创作').map((i) => i.ref), ['new-skill', 'new-skill-2'])
})

test('导入：文件本来就在盘上，只补账；重复收就拒', () => {
  const root = fixture()
  const added = addSkill(root, { mode: 'import', ref: 'loose-note', stage: '创作', label: '随手记改写', desc: '把评论扩写成一段文字。' })
  assert.equal(added.ref, 'loose-note')
  assert.equal(stageItems(root, '创作').length, 1)
  assert.equal(existsSync(join(root, '.agents/skills/loose-note', 'new')), false)
  assert.throws(() => addSkill(root, { mode: 'import', ref: 'loose-note', stage: '创作', label: '再来一次', desc: '一句话。' }), /已经添加过了/)
  assert.throws(() => addSkill(root, { mode: 'import', ref: '没有这份', stage: '创作', label: '甲', desc: '一句话。' }), /本机找不到这份技能文件/)
})

test('缺字段与不存在的栏一律拒，账本一个字节都不动', () => {
  const root = fixture()
  const before = readFileSync(join(root, 'config/capabilities.json'), 'utf8')
  for (const body of [
    { mode: 'create', stage: '创作', label: '', desc: '一句话。', prompt: '正文' },
    { mode: 'create', stage: '创作', label: '甲', desc: '', prompt: '正文' },
    { mode: 'create', stage: '创作', label: '甲', desc: '一句话。', prompt: '' },
    { mode: 'create', stage: '没有这一栏', label: '甲', desc: '一句话。', prompt: '正文' },
    { mode: '别的', stage: '创作', label: '甲', desc: '一句话。' },
  ]) {
    assert.throws(() => addSkill(root, body))
  }
  assert.equal(readFileSync(join(root, 'config/capabilities.json'), 'utf8'), before)
  assert.equal(existsSync(join(root, '.agents/skills/new-skill')), false)
})

test('导入候选只报盘上有、账上没有的那份，名字取一级标题的后半', () => {
  const root = fixture()
  const list = listImportable(root)
  assert.deepEqual(list.map((c) => c.ref), ['loose-note'])
  assert.equal(list[0].label, '随手记改写')
  assert.equal(list[0].desc, '把一条评论扩写成一段可发的文字。')
})

test('readSkillHead：没有标题的文件也能取到第一段话', () => {
  assert.deepEqual(readSkillHead('随便一段话。\n'), { label: '', desc: '随便一段话。' })
  assert.equal(readSkillHead('# 爆款拆解与选题调研（viral-teardown）\n\n选题不是拍脑袋。\n').desc, '选题不是拍脑袋。')
})

test('插行认引号：说明里出现方括号不会把闭合位置认错', () => {
  const cap = `{
  "stages": [
    { "stage": "创作", "items": [ { "label": "甲", "desc": "含 [方括号] 的一句话" } ] }
  ]
}
`
  const out = insertCapabilityLine(cap, '创作', '{ "label": "乙" }')
  assert.match(out, /"desc": "含 \[方括号\] 的一句话" \},/)
  assert.deepEqual(JSON.parse(out).stages[0].items.map((i) => i.label), ['甲', '乙'])
})

test('代号排在已占用之后', () => {
  assert.equal(slugFor(new Set(['new-skill'])), 'new-skill-2')
  assert.equal(slugFor(new Set()), 'new-skill')
})
