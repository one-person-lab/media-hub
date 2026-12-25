// 只对子进程启用 Node 模式，避免启动第二个客户端或要求用户另装 Node.js。
export const nodeExecutable = process.execPath

export function nodeEnv(env = process.env) {
  const child = { ...env }
  if (process.versions.electron) child.ELECTRON_RUN_AS_NODE = '1'
  return child
}
