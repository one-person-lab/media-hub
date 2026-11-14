import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, truncateSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mergeLlmConfig, materialFileName, resolveRepoImage, routesView, applyGateFields, runTeardown, runReviewDraft, chatCompletion } from './llm-core.mjs'

/* 只测纯函数：mergeLlmConfig 不写进文件、materialFileName 不碰盘、resolveRepoImage 指向自建临时目录，
   都不碰 config/llm.json 和 ~/.config/media-hub 里的真 Key。 */

const 当前 = {
  baseUrl: 'https://bailian.example/compatible-mode/v1',
  model: 'qwen3.8-flash',
  agent: { baseUrl: 'https://bailian.example/apps/anthropic', model: 'qwen3.8-flash', command: 'claude', args: ['-p'] },
  vision: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.6v-flash' },
  image: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'cogview-3-flash' },
}

test('界面上留空那格是不改，不是改成空', () => {
  const out = mergeLlmConfig(当前, { baseUrl: '  ', visionModel: '' })
  assert.equal(out.baseUrl, 当前.baseUrl)
  assert.equal(out.vision.model, 当前.vision.model)
})

test('四路通道各改各的，互不顶掉', () => {
  const out = mergeLlmConfig(当前, {
    model: 'new-chat', agentCommand: 'codex', visionBaseUrl: 'https://other.example/v4', imageModel: 'glm-image',
  })
  assert.equal(out.model, 'new-chat')
  assert.equal(out.agent.command, 'codex')
  assert.equal(out.vision.baseUrl, 'https://other.example/v4')
  assert.equal(out.image.model, 'glm-image')
  // 没改的那几项原样留着
  assert.equal(out.baseUrl, 当前.baseUrl)
  assert.equal(out.agent.baseUrl, 当前.agent.baseUrl)
  assert.equal(out.vision.model, 当前.vision.model)
  assert.equal(out.image.baseUrl, 当前.image.baseUrl)
  assert.deepEqual(out.agent.args, ['-p'])
})

test('素材图文件名：中文留、标点折横、同题两次不撞车', () => {
  const 时刻 = (1700000000000).toString(36)
  assert.equal(materialFileName('一张书桌上的笔记本电脑，暖色调', { seed: 'aaa111', now: 1700000000000 }), `一张书桌上的笔记本电脑-暖色调-${时刻}-aaa111.png`)
  assert.equal(materialFileName('', { name: 'Loop Motif', seed: 'bbb222', now: 1700000000000 }), `loop-motif-${时刻}-bbb222.png`)
  assert.equal(materialFileName('！！！', { seed: 'c', now: 1700000000000 }), `material-${时刻}-c.png`)
  assert.notEqual(
    materialFileName('同一个提示词', { seed: 'x1', now: 1700000000001 }),
    materialFileName('同一个提示词', { seed: 'x2', now: 1700000000001 }),
  )
})

test('Agent 命令参数：给空数组是「不改」', () => {
  assert.deepEqual(mergeLlmConfig(当前, { agentArgs: [] }).agent.args, ['-p'])
  assert.deepEqual(mergeLlmConfig(当前, { agentArgs: ['-p', '--verbose'] }).agent.args, ['-p', '--verbose'])
})

test('一行配多个模型：加名字不动在用的那个', () => {
  const out = mergeLlmConfig(当前, { agentModels: ['qwen3.8-flash', 'glm-4.6'] })
  assert.deepEqual(out.agent.models, ['qwen3.8-flash', 'glm-4.6'])
  assert.equal(out.agent.model, 'qwen3.8-flash')
})

test('在用的那个跟着界面上点的走，名单里删掉它时顶上第一个', () => {
  assert.equal(mergeLlmConfig(当前, { agentModels: ['qwen3.8-flash', 'glm-4.6'], agentModel: 'glm-4.6' }).agent.model, 'glm-4.6')
  const 删掉在用 = mergeLlmConfig(当前, { agentModels: ['glm-4.6'], agentModel: 'glm-4.6' })
  assert.deepEqual(删掉在用.agent.models, ['glm-4.6'])
  assert.equal(删掉在用.agent.model, 'glm-4.6')
})

test('名单全删空是「这一路不要了」，不是退回旧名字', () => {
  const out = mergeLlmConfig(当前, { visionModels: [], visionModel: '' })
  assert.deepEqual(out.vision.models, [])
  assert.equal(out.vision.model, '')
  assert.deepEqual(routesView(out).map((r) => r.id), ['agent', 'image'])
})

test('只改「模型名」那一格：新名字并进名单并顶成在用的', () => {
  const 已配 = { ...当前, vision: { ...当前.vision, models: ['glm-4.6v-flash'] } }
  const out = mergeLlmConfig(已配, { visionModel: 'glm-5v-turbo' })
  assert.deepEqual(out.vision.models, ['glm-5v-turbo', 'glm-4.6v-flash'])
  assert.equal(out.vision.model, 'glm-5v-turbo')
})

test('下拉名单每一行给这一行配着的模型名，在用的标出来', () => {
  const rows = routesView(mergeLlmConfig(当前, { agentModels: ['qwen3.8-flash', 'glm-4.6'] }))
  assert.deepEqual(rows.map((r) => r.id), ['agent', 'vision', 'image'])
  assert.deepEqual(rows[0].models, ['qwen3.8-flash', 'glm-4.6'])
  assert.equal(rows[0].using, 'qwen3.8-flash')
  assert.equal(rows[0].label, '文案创作')
})

/** 1x1 PNG 的真实字节，够让 resolveRepoImage 认出类型 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function 临时仓库() {
  const root = join(tmpdir(), `llm-img-${Math.random().toString(36).slice(2)}`)
  mkdirSync(join(root, 'public/chat-uploads'), { recursive: true })
  writeFileSync(join(root, 'public/chat-uploads/a.png'), PNG)
  writeFileSync(join(root, 'package.json'), '{}')
  writeFileSync(join(root, 'public/chat-uploads/big.png'), PNG)
  truncateSync(join(root, 'public/chat-uploads/big.png'), 9 * 1024 * 1024)
  return root
}

test('仓库内的图：认出 mime', () => {
  const root = 临时仓库()
  assert.deepEqual(resolveRepoImage('public/chat-uploads/a.png', root), { abs: join(root, 'public/chat-uploads/a.png'), mime: 'image/png' })
  // 前面带不带斜杠都认（界面给的就是这种相对路径）
  assert.equal(resolveRepoImage('/public/chat-uploads/a.png', root).mime, 'image/png')
})

test('跳出仓库、非图片、不存在、空文件、超限一律拒', () => {
  const root = 临时仓库()
  assert.match(resolveRepoImage('../../../.ssh/id_rsa', root).error, /路径不在仓库内/)
  assert.match(resolveRepoImage('package.json', root).error, /不是图片类型/)
  assert.match(resolveRepoImage('public/chat-uploads/none.png', root).error, /图片不存在/)
  assert.match(resolveRepoImage('public/chat-uploads/big.png', root).error, /图片太大/)
  writeFileSync(join(root, 'public/chat-uploads/empty.png'), '')
  assert.match(resolveRepoImage('public/chat-uploads/empty.png', root).error, /空文件/)
  assert.equal(resolveRepoImage('', root).error, '没给图片路径')
})

/* 预审结论写回作品卡：只认「选题自检」「参考经验」两个字段名，旧行名兼容读、按新名写回。 */

test('写回作品卡：覆盖「选题自检」「参考经验」两行，不留旧字段名', () => {
  const md = '# 某个作品\n\n- 状态：创作中\n- 选题自检：旧的一句\n- 参考经验：旧的一条\n'
  const out = applyGateFields(md, { judge: '1. 带产品；2. 认这个痛点。', basis: 'A · 教会了我们什么：封面给清单收藏更高' })
  assert.match(out, /^- 选题自检：1\. 带产品；2\. 认这个痛点。$/m)
  assert.match(out, /^- 参考经验：A · 教会了我们什么：封面给清单收藏更高$/m)
  assert.equal(out.includes('判据自评'), false)
  assert.equal(out.includes('依据经验'), false)
})

test('存量卡还是旧行名（选题自检／参考经验）时认旧行，写回换成新行名', () => {
  const out = applyGateFields('# 某个作品\n\n- 选题自检：①挂得上\n- 参考经验：旧结论\n', { judge: '1. 纯流量', basis: '' })
  assert.match(out, /^- 选题自检：1\. 纯流量$/m)
  assert.match(out, /^- 参考经验：$/m)
  assert.equal(out.includes('判据自评'), false)
  assert.equal(out.includes('依据经验'), false)
})

test('卡上只有「选题自检」时把「参考经验」补在它下面一行', () => {
  const out = applyGateFields('# 某个作品\n\n- 选题自检：旧值\n- 品牌：\n', { judge: '新值', basis: '某篇 · 教会了我们什么：一句话' })
  assert.match(out, /^- 选题自检：新值\n- 参考经验：某篇 · 教会了我们什么：一句话$/m)
})

test('卡上没有「选题自检」那一行就返回空，不硬塞字段', () => {
  assert.equal(applyGateFields('# 某个作品\n\n- 状态：创作中\n', { judge: 'x', basis: 'y' }), null)
})

/* 拆解的核心是 why：它要说清这条爆款为什么火、引一句原帖原话、再写我们能超越它的着力点。
   只给一句空话的 why 等于没拆，必须问第二次；第二次还不行就不写，卡上保持「未拆解」。 */

function 拆解仓库() {
  const root = mkdtempSync(join(tmpdir(), 'teardown-'))
  mkdirSync(join(root, 'content/Inbox/爆款采集/xiaohongshu'), { recursive: true })
  writeFileSync(join(root, 'content/Inbox/爆款采集/xiaohongshu/abc.md'), [
    '---', 'title: "生活无聊怎么办？？？"', 'likes: 12000', 'collects: 9000', 'comments: 300', '---', '',
    '# 生活无聊怎么办？？？', '', '## 脚本（拆解与创作的唯一材料）', '', '第一句：把手机放到看不见的地方。',
  ].join('\n'))
  return root
}
const 长Why = '读者停下来是因为「把手机放到看不见的地方」这一句把处境说破了；愿意存是因为清单能照着做；我们能超越它的着力点是用自己 24 道题的实测把这句坐实，并补上失败的那一次。'
const 拆解输出 = (why) => JSON.stringify({ why, subject: '清单', hook: '「把手机放到看不见的地方」', structure: '封面＋4 页清单＋收尾动作', emotion: '侥幸，触发句是「今天先做一条」', mechanism: '藏远高于赞，是收藏型' })

test('拆解问模型要核心原因：带原话、带着力点，并把赞藏评一起给它', async () => {
  const calls = []
  const chat = async (p) => { calls.push(p); return 拆解输出(长Why) }
  const r = await runTeardown('content/Inbox/爆款采集/xiaohongshu/abc.md', () => {}, null, { root: 拆解仓库(), chat })
  assert.equal(r.ok, true, r.error)
  assert.match(calls[0].system, /80–160 字/)
  assert.match(calls[0].system, /引擎原话/)
  assert.match(calls[0].system, /着力点/)
  assert.match(calls[0].user, /likes=12000 · collects=9000 · comments=300/)
  assert.equal(calls.length, 1)
})

test('核心原因太短会带着要求问第二次，第二次合格才写回', async () => {
  const root = 拆解仓库()
  const calls = []
  const chat = async (p) => { calls.push(p); return 拆解输出(calls.length === 1 ? '这条内容不错，有共鸣' : 长Why) }
  const r = await runTeardown('content/Inbox/爆款采集/xiaohongshu/abc.md', () => {}, null, { root, chat })
  assert.equal(r.ok, true, r.error)
  assert.equal(calls.length, 2)
  assert.match(calls[1].system, /太短/)
  const md = readFileSync(join(root, 'content/Inbox/爆款采集/xiaohongshu/abc.md'), 'utf8')
  assert.match(md, /^ {2}why: "/m)
  assert.match(md, /把手机放到看不见的地方/)
})

test('两次都是空话：不写回，卡上不出现假的拆解', async () => {
  const root = 拆解仓库()
  let n = 0
  const chat = async () => { n++; return 拆解输出('内容不错，有共鸣') }
  const r = await runTeardown('content/Inbox/爆款采集/xiaohongshu/abc.md', () => {}, null, { root, chat })
  assert.equal(r.ok, false)
  assert.match(r.error, /核心原因/)
  assert.equal(n, 2)
  assert.doesNotMatch(readFileSync(join(root, 'content/Inbox/爆款采集/xiaohongshu/abc.md'), 'utf8'), /^analysis:/m)
})

test('旧拆解块夹着 researchScore 也能整块换掉，不留第二份', async () => {
  const root = 拆解仓库()
  const abs = join(root, 'content/Inbox/爆款采集/xiaohongshu/abc.md')
  writeFileSync(abs, [
    '---', 'title: "生活无聊怎么办？？？"', 'analysis:', '  subject: 旧结论', '  hook: 旧钩子',
    'researchScore: 86', 'analyzedAt: 2026-09-27', '---', '',
    '## 脚本（拆解与创作的唯一材料）', '', '第一句：把手机放到看不见的地方。',
  ].join('\n'))
  const chat = async () => 拆解输出(长Why)
  const r = await runTeardown('content/Inbox/爆款采集/xiaohongshu/abc.md', () => {}, null, { root, chat })
  assert.equal(r.ok, true, r.error)
  const md = readFileSync(abs, 'utf8')
  assert.equal((md.match(/^analysis:$/gm) || []).length, 1)
  assert.doesNotMatch(md, /旧结论/)
  assert.match(md, /^researchScore: 86$/m)
  assert.match(md, /^ {2}why: "/m)
})

test('输出被截断导致 JSON 不完整时，压字数重问一次', async () => {
  const calls = []
  const chat = async (p) => {
    calls.push(p)
    return calls.length === 1 ? '{"why":"第一眼撞见的是被戳穿的循环：数着第1个到第19个明天' : 拆解输出(长Why)
  }
  const r = await runTeardown('content/Inbox/爆款采集/xiaohongshu/abc.md', () => {}, null, { root: 拆解仓库(), chat })
  assert.equal(r.ok, true, r.error)
  assert.equal(calls.length, 2)
  assert.match(calls[1].system, /截断/)
})

const 复盘稿 = (over = {}) => ({
  file: 'Projects/发布排期/小红书/已排期/2026-10/2026-10-20-测试稿.md',
  title: '测试稿', account: '小红书', date: '2026-10-20', status: 'published',
  metrics: { views: 12000, likes: 300, collects: 210, comments: 2 }, copy: '正文片段', lesson: '', ...over,
})
const 复盘答 = '- 一句话：读者在问安卓端\n- 证据：评 2，原文「有没有安卓端？」\n- 下次：结尾抛一个能站队的问题'

test('复盘预答把评论原文摆给模型，并要求按读者提问给下次的讨论动作', async () => {
  const calls = []
  const chat = async (p) => { calls.push(p); return 复盘答 }
  const a = 复盘稿({ commentEvidence: { status: 'collected', collectedAt: '2026-11-01T10:00:00Z', total: 2, items: [{ id: 'c1', text: '有没有安卓端？' }] } })
  const r = await runReviewDraft({ rel: `content/${a.file}` }, () => {}, { chat, data: { articles: [a], topics: [], lessons: [] } })
  assert.equal(r.ok, true, r.error)
  assert.match(calls[0].user, /有没有安卓端？/)
  assert.match(calls[0].system, /评论证据/)
  assert.match(calls[0].system, /站队|没人评论/)
})

test('确认没人评论（评 0 且采到）与没采到分开摆：预答拿到的不是同一个信号', async () => {
  const seen = []
  const chat = async (p) => { seen.push(p.user); return 复盘答 }
  const empty = 复盘稿({ metrics: { views: 12000, likes: 300, comments: 0 }, commentEvidence: { status: 'empty', collectedAt: '2026-11-01T10:00:00Z', total: 0, items: [] } })
  const gone = 复盘稿({ metrics: { views: 12000, likes: 300, comments: 0 }, commentEvidence: { status: 'unavailable', items: [], lastAttemptAt: '2026-11-02T10:00:00Z' } })
  await runReviewDraft({ rel: `content/${empty.file}` }, () => {}, { chat, data: { articles: [empty], topics: [], lessons: [] } })
  await runReviewDraft({ rel: `content/${gone.file}` }, () => {}, { chat, data: { articles: [gone], topics: [], lessons: [] } })
  assert.match(seen[0], /确实没人评论/)
  assert.match(seen[1], /没采到/)
  assert.doesNotMatch(seen[1], /确实没人评论/)
})

test('chat 可临时指定模型与端点：评测换模型不动用户配置', async () => {
  const realFetch = globalThis.fetch
  let captured
  globalThis.fetch = async (url, opts) => {
    captured = { url, body: JSON.parse(opts.body) }
    return { ok: true, json: async () => ({ choices: [{ message: { content: '好' }, finish_reason: 'stop' }] }) }
  }
  try {
    const out = await chatCompletion({ system: 's', user: 'u', model: 'eval-model-x', baseUrl: 'https://eval.example/v1' })
    assert.equal(out, '好')
    assert.equal(captured.url, 'https://eval.example/v1/chat/completions')
    assert.equal(captured.body.model, 'eval-model-x')
  } finally {
    globalThis.fetch = realFetch
  }
})
