import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync, truncateSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { mergeLlmConfig, materialFileName, resolveRepoImage, routesView, applyGateFields, runTeardown, runReviewDraft, chatCompletion, writeModelKey, pickAgentImage, sweepAgentImageDir } from './llm-core.mjs'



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
  assert.equal(resolveRepoImage('', root).error, '未提供图片路径')
})



test('写回作品：覆盖「选题自检」「参考经验」两行，不留旧字段名', () => {
  const md = '# 某个作品\n\n- 状态：创作中\n- 选题自检：旧的一句\n- 参考经验：旧的一条\n'
  const out = applyGateFields(md, { judge: '1. 带产品；2. 认这个痛点。', basis: 'A · 教会了我们什么：封面给清单收藏更高' })
  assert.match(out, /^- 选题自检：1\. 带产品；2\. 认这个痛点。$/m)
  assert.match(out, /^- 参考经验：A · 教会了我们什么：封面给清单收藏更高$/m)
  assert.equal(out.includes('判据自评'), false)
  assert.equal(out.includes('依据经验'), false)
})

test('旧稿还是旧行名（选题自检／参考经验）时认旧行，写回换成新行名', () => {
  const out = applyGateFields('# 某个作品\n\n- 选题自检：①挂得上\n- 参考经验：旧结论\n', { judge: '1. 纯流量', basis: '' })
  assert.match(out, /^- 选题自检：1\. 纯流量$/m)
  assert.match(out, /^- 参考经验：$/m)
  assert.equal(out.includes('判据自评'), false)
  assert.equal(out.includes('依据经验'), false)
})

test('上面只有「选题自检」时把「参考经验」补在它下面一行', () => {
  const out = applyGateFields('# 某个作品\n\n- 选题自检：旧值\n- 品牌：\n', { judge: '新值', basis: '某篇 · 教会了我们什么：一句话' })
  assert.match(out, /^- 选题自检：新值\n- 参考经验：某篇 · 教会了我们什么：一句话$/m)
})

test('上面没有「选题自检」那一行就返回空，不硬塞字段', () => {
  assert.equal(applyGateFields('# 某个作品\n\n- 状态：创作中\n', { judge: 'x', basis: 'y' }), null)
})



function 拆解仓库() {
  const root = mkdtempSync(join(tmpdir(), 'teardown-'))
  mkdirSync(join(root, 'content/Inbox/爆款采集/xiaohongshu'), { recursive: true })
  writeFileSync(join(root, 'content/Inbox/爆款采集/xiaohongshu/abc.md'), [
    '---', 'title: "生活无聊怎么办？？？"', 'likes: 12000', 'collects: 9000', 'comments: 300', '---', '',
    '# 生活无聊怎么办？？？', '', '## 脚本（拆解与创作的唯一材料）', '', '第一句：把手机放到看不见的地方。',
  ].join('\n'))
  return root
}
const 拆解输出 = (patch = {}) => JSON.stringify({
  subject: '清单',
  hook: '「把手机放到看不见的地方」',
  structure: '封面＋4 页清单＋收尾动作',
  emotion: '侥幸，触发句是「今天先做一条」',
  mechanism: '藏远高于赞，是收藏型',
  ...patch,
})

test('拆解只要五层：禁止另写为什么火，并把赞藏评一起给它', async () => {
  const root = 拆解仓库()
  const calls = []
  const chat = async (p) => { calls.push(p); return 拆解输出() }
  const r = await runTeardown('content/Inbox/爆款采集/xiaohongshu/abc.md', () => {}, null, { root, chat })
  assert.equal(r.ok, true, r.error)
  assert.match(calls[0].system, /只拆五层/)
  assert.doesNotMatch(calls[0].system, /爆款核心原因/)
  assert.doesNotMatch(calls[0].system, /"why"/)
  assert.match(calls[0].user, /likes=12000 · collects=9000 · comments=300/)
  assert.equal(calls.length, 1)
  assert.doesNotMatch(readFileSync(join(root, 'content/Inbox/爆款采集/xiaohongshu/abc.md'), 'utf8'), /^ {2}why:/m)
})

test('五层缺字段会带着要求问第二次，第二次合格才写回', async () => {
  const root = 拆解仓库()
  const calls = []
  const chat = async (p) => {
    calls.push(p)
    return calls.length === 1
      ? JSON.stringify({ subject: '清单', hook: '「把手机放到看不见的地方」' })
      : 拆解输出()
  }
  const r = await runTeardown('content/Inbox/爆款采集/xiaohongshu/abc.md', () => {}, null, { root, chat })
  assert.equal(r.ok, true, r.error)
  assert.equal(calls.length, 2)
  assert.match(calls[1].system, /缺字段/)
  const md = readFileSync(join(root, 'content/Inbox/爆款采集/xiaohongshu/abc.md'), 'utf8')
  assert.doesNotMatch(md, /^ {2}why:/m)
  assert.match(md, /^ {2}subject: /m)
  assert.match(md, /把手机放到看不见的地方/)
})

test('两次都缺层：不写回，上面不出现假的拆解', async () => {
  const root = 拆解仓库()
  let n = 0
  const chat = async () => { n++; return JSON.stringify({ subject: '清单' }) }
  const r = await runTeardown('content/Inbox/爆款采集/xiaohongshu/abc.md', () => {}, null, { root, chat })
  assert.equal(r.ok, false)
  assert.match(r.error, /五层/)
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
  const chat = async () => 拆解输出()
  const r = await runTeardown('content/Inbox/爆款采集/xiaohongshu/abc.md', () => {}, null, { root, chat })
  assert.equal(r.ok, true, r.error)
  const md = readFileSync(abs, 'utf8')
  assert.equal((md.match(/^analysis:$/gm) || []).length, 1)
  assert.doesNotMatch(md, /旧结论/)
  assert.doesNotMatch(md, /^ {2}why:/m)
  assert.match(md, /^researchScore: 86$/m)
})

test('输出被截断导致 JSON 不完整时，压字数重问一次', async () => {
  const calls = []
  const chat = async (p) => {
    calls.push(p)
    return calls.length === 1 ? '{"subject":"第一眼撞见的是被戳穿的循环：数着第1个到第19个明天' : 拆解输出()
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
  const r = await runReviewDraft({ rel: `content/${a.file}`, commit: false }, () => {}, { chat, data: { articles: [a], topics: [], lessons: [] }, writeFiles: false })
  assert.equal(r.ok, true, r.error)
  assert.match(calls[0].user, /有没有安卓端？/)
  assert.match(calls[0].system, /评论证据/)
  assert.match(calls[0].system, /站队|没人评论/)
})

test('确认没人评论（评 0 且采到）与还没有数据分开摆：预答拿到的不是同一个信号', async () => {
  const seen = []
  const chat = async (p) => { seen.push(p.user); return 复盘答 }
  const empty = 复盘稿({ metrics: { views: 12000, likes: 300, comments: 0 }, commentEvidence: { status: 'empty', collectedAt: '2026-11-01T10:00:00Z', total: 0, items: [] } })
  const gone = 复盘稿({ metrics: { views: 12000, likes: 300, comments: 0 }, commentEvidence: { status: 'unavailable', items: [], lastAttemptAt: '2026-11-02T10:00:00Z' } })
  await runReviewDraft({ rel: `content/${empty.file}`, commit: false }, () => {}, { chat, data: { articles: [empty], topics: [], lessons: [] }, writeFiles: false })
  await runReviewDraft({ rel: `content/${gone.file}`, commit: false }, () => {}, { chat, data: { articles: [gone], topics: [], lessons: [] }, writeFiles: false })
  assert.match(seen[0], /确实没人评论/)
  assert.match(seen[1], /还没有评论数据|没有数据/)
  assert.doesNotMatch(seen[1], /确实没人评论/)
})

test('chat 可临时指定模型与端点：评测换模型不动用户配置', async () => {
  const home = mkdtempSync(join(tmpdir(), 'media-hub-model-'))
  const realHome = process.env.HOME
  const realFetch = globalThis.fetch
  let captured
  globalThis.fetch = async (url, opts) => {
    captured = { url, body: JSON.parse(opts.body) }
    return { ok: true, json: async () => ({ choices: [{ message: { content: '好' }, finish_reason: 'stop' }] }) }
  }
  try {
    process.env.HOME = home
    writeModelKey('https://eval.example/v1', 'test-key')
    const out = await chatCompletion({ system: 's', user: 'u', model: 'eval-model-x', baseUrl: 'https://eval.example/v1' })
    assert.equal(out, '好')
    assert.equal(captured.url, 'https://eval.example/v1/chat/completions')
    assert.equal(captured.body.model, 'eval-model-x')
  } finally {
    globalThis.fetch = realFetch
    if (realHome === undefined) delete process.env.HOME
    else process.env.HOME = realHome
    rmSync(home, { recursive: true, force: true })
  }
})

test('复盘核验当前稿的发布前预测，其余账号的稿保持各自记录', async (t) => {
  const { contentHashOf, upsertPotential } = await import('./work-score-core.mjs')
  const root = mkdtempSync(join(tmpdir(), 'media-hub-review-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const account = '小红书'
  const a = 复盘稿({
    detected: { [account]: { publishedAt: '2020-10-20T08:00:00+08:00' } },
    metrics: { views: 100, collects: 5 },
  })
  const other = 复盘稿({ account: '视频号', file: a.file.replace(account, '视频号') })
  const earlier = Array.from({ length: 5 }, (_, index) => 复盘稿({
    file: `history-${index}.md`,
    detected: { [account]: { publishedAt: `2020-10-1${index}T08:00:00+08:00` } },
    metrics: { views: 100, collects: 2 },
  }))
  const original = '# 测试稿\n'
  const potential = upsertPotential(original, {
    score: 70, scoredAt: '2020-10-19T01:00:00Z', contentHash: await contentHashOf(a),
    quality: { forecast: { metric: 'collect', direction: 'above', evidence: '正文片段' } },
  }).md
  const paths = [a, other].map((item) => join(root, 'content', item.file))
  for (const [index, path] of paths.entries()) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, index === 0 ? potential : original)
  }
  const result = await runReviewDraft({ rel: a.file }, () => {}, {
    root, data: { articles: [a, other, ...earlier], topics: [], lessons: [] },
    chat: async ({ user }) => {
      assert.match(user, /收藏率高于本账号历史中位数.*方向一致/)
      return 复盘答
    },
  })
  assert.equal(result.written, 1)
  assert.match(readFileSync(paths[0], 'utf8'), /- 预测对照：.*5\.000%.*2\.000%/)
  assert.equal(readFileSync(paths[1], 'utf8'), original)
})



const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])

test('智能体出图产物：认魔数、取最大、脏文件一律不收', () => {
  const dir = mkdtempSync(join(tmpdir(), 'img-agent-'))
  try {
    writeFileSync(join(dir, 'out.png'), PNG)
    writeFileSync(join(dir, '伪装.png'), Buffer.from('这不是图'))
    writeFileSync(join(dir, 'notes.txt'), PNG) 
    mkdirSync(join(dir, '子目录'))
    writeFileSync(join(dir, '子目录', 'deep.png'), JPEG)
    const got = pickAgentImage(dir)
    assert.equal(got.abs, join(dir, 'notes.txt'))
    assert.equal(got.mime, 'image/png')
    assert.equal(got.bytes, PNG.length)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('智能体出图产物：没有合法图片、空目录、目录不存在都返回 null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'img-agent-'))
  try {
    assert.equal(pickAgentImage(dir), null)
    writeFileSync(join(dir, 'empty.png'), '')
    writeFileSync(join(dir, 'fake.png'), Buffer.from('not an image at all'))
    assert.equal(pickAgentImage(dir), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  assert.equal(pickAgentImage(join(dir, '不存在')), null)
})

test('出图配置：旧 llm.json 没有 agentModel 时补默认 hy4std，显式传入不丢', () => {
  const out = mergeLlmConfig(当前, {})
  assert.equal(out.image.agentModel, 'hy4std')
  const 改过 = mergeLlmConfig(当前, { imageAgentModel: 'hy4flash' })
  assert.equal(改过.image.agentModel, 'hy4flash')
})

test('智能体出图目录清扫：只删超过时限的残留，新目录与散文件不动', () => {
  const dir = mkdtempSync(join(tmpdir(), 'img-agent-sweep-'))
  try {
    const old = join(dir, 'oldjob'); mkdirSync(old); writeFileSync(join(old, 'out.png'), PNG)
    const fresh = join(dir, 'newjob'); mkdirSync(fresh)
    writeFileSync(join(dir, 'stray.txt'), 'x')
    const now = Date.now()
    const oldTime = new Date(now - 2 * 60 * 60_000)
    utimesSync(old, oldTime, oldTime)
    assert.equal(sweepAgentImageDir(60 * 60_000, now, dir), 1)
    assert.equal(existsSync(old), false)
    assert.equal(existsSync(fresh), true)
    assert.equal(existsSync(join(dir, 'stray.txt')), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
