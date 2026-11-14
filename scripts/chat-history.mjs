/** 对话的上一轮要跟着进这一轮的提示词：本机 Agent 每次都是新进程，不带上它就不知道「这个」「接着」指什么。 */
const TURN_LIMIT = 3000
const HISTORY_LIMIT = 12000

const clip = (s) => {
  const t = String(s || '').trim()
  if (t.length <= TURN_LIMIT) return t
  const half = Math.floor(TURN_LIMIT / 2)
  return `${t.slice(0, half)}\n…（中间省略）…\n${t.slice(-half)}`
}

const line = (m) => `${m.role === 'user' ? '用户' : m.ok === false ? '助手（没跑完）' : '助手'}：${clip(m.text)}`

export function chatTurnPrompt(history, prompt) {
  const kept = []
  let size = 0
  for (const m of [...(history || [])].reverse()) {
    const l = line(m)
    if (size + l.length > HISTORY_LIMIT) break
    kept.unshift(l)
    size += l.length
  }
  if (!kept.length) return prompt
  return `【之前的对话】只作背景；和这一次冲突时以这一次为准。\n${kept.join('\n\n')}\n\n【这一次的要求】\n${prompt}`
}
