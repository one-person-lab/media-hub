/** 失败提示只有一个规则：后端已经写成人话的原样显示，纯英文异常（Failed to fetch、TypeError…）
 *  不许拼到界面上——连接类换成一句「本机服务没响应」，其余退到调用点给的兜底句。
 *  errLine：错误单独显示时用，句子本身要说清是哪件事没成。
 *  errText：模板已经写了「读取失败：」这类前缀时用，避免同一件事说两遍。 */

const NETWORK = /fetch|network|econn|etimedout|timeout|abort|err_|socket|dns|premature close|load fail/i

export function errLine(e: unknown, fallback = '操作失败，请重试'): string {
  const raw = String(e instanceof Error ? e.message : e ?? '').trim()
  if (!raw) return fallback
  if (/[一-龥]/.test(raw)) return raw
  return NETWORK.test(raw) ? '服务无响应，请重启应用后重试' : fallback
}

export function errText(e: unknown, label: string): string {
  const line = errLine(e, `${label}，请重试`)
  return line.startsWith(label) ? line : `${label}：${line}`
}
