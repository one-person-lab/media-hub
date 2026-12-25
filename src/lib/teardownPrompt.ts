

export type TeardownPromptInput = {
  
  script: string
  title?: string
  likes?: string | null
  collects?: string | null
  comments?: string | null
  
  notePath?: string | null
}

export function buildTeardownPrompt(input: TeardownPromptInput): string {
  const script = String(input.script || '').trim()
  const title = String(input.title || '').trim()
  const path = input.notePath
    ? (String(input.notePath).startsWith('content/') ? String(input.notePath) : `content/${input.notePath}`)
    : ''
  const stat = [
    input.likes != null && input.likes !== '' ? `赞 ${input.likes}` : '',
    input.collects != null && input.collects !== '' ? `藏 ${input.collects}` : '',
    input.comments != null && input.comments !== '' ? `评 ${input.comments}` : '',
  ].filter(Boolean).join(' · ')

  const lines = [
    '任务：拆解下面这条爆款，只出五层结论。',
    '',
    ...(title ? [`【标题】${title}`, ''] : []),
    ...(stat ? [`【互动】${stat}`, ''] : []),
    '【原文】',
    script || '（还没有原文，请先补齐后再拆）',
    '',
    '【怎么拆】',
    '- 主题写给谁、解决什么。钩子引用第一屏或第一句原话，说清它承诺什么。结构按原文推进顺序写，指出哪一段兑现了承诺。',
    '- 情绪引用最具体的一句，说明读者可能有什么反应。机制指出哪一段值得收藏、转发或讨论。每项用一两句，缺少依据就留空。',
    '- 主题只写原文角度，禁止「可换成我们…」。',
    '- 点赞、收藏和评论只用于对照猜测。看到评论原文时可以引用。仅凭总数无法知道读者为什么互动。',
    '- 不要另写「为什么火」，不要写「内容不错」「有共鸣」。',
    '',
    '【交回格式】（键名勿改）',
    '```yaml',
    'analysis:',
    '  subject: …',
    '  hook: …',
    '  structure: …',
    '  emotion: …',
    '  mechanism: …',
    'analyzedAt: YYYY-MM-DD',
    '```',
    '',
    path
      ? `有这份笔记的仓库权限时：把上面整段写进笔记文件开头（路径：${path}），拆解日期写今天。没有权限时：直接把这段 YAML 回给我。`
      : '直接把上面这段 YAML 回给我。',
  ]
  return lines.join('\n')
}
