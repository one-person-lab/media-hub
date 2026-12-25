


export const BACKUP_PREFIXES = ['content/', 'config/', 'public/']


export const MAX_NEW_FILE_BYTES = 8 * 1024 * 1024


export const PUSH_REMOTES = ['origin']


export const FORBIDDEN_REMOTES = ['oss-public', 'cloud']

export const isBackupPath = (path) => {
  const p = String(path || '').replace(/\\/g, '/')
  return BACKUP_PREFIXES.some((prefix) => p.startsWith(prefix))
}


export function planBackup({ tracked = [], untracked = [] } = {}) {
  const stage = []
  const skip = []
  const code = []
  for (const f of tracked) {
    if (isBackupPath(f.path)) stage.push(f.path)
    else code.push(f.path)
  }
  for (const f of untracked) {
    if (!isBackupPath(f.path)) continue
    if (Number(f.bytes) > MAX_NEW_FILE_BYTES) { skip.push(f.path); continue }
    stage.push(f.path)
  }
  return { stage, skip, code, changed: stage.length > 0 }
}


export const commitTitle = ({ day, clock, files }) =>
  `chore(backup): ${day} ${clock} 内容数据（${files} 个文件·自动）`


export function pickRemotes(requested, available) {
  const want = (requested || []).filter((r) => String(r || '').trim())
  if (!want.length) return { ok: false, error: `未确定要推送的远端：可推送的远端为 ${PUSH_REMOTES.join('、')}，本机均未配置` }
  const bad = want.filter((r) => FORBIDDEN_REMOTES.includes(r) || !PUSH_REMOTES.includes(r))
  if (bad.length) return { ok: false, error: `这些远端不在自动备份的名单里：${bad.join('、')}（可推的只有 ${PUSH_REMOTES.join('、')}）` }
  const missing = want.filter((r) => !available.includes(r))
  if (missing.length) return { ok: false, error: `本机缺少这些远端：${missing.join('、')}——请先按脚本头部说明添加` }
  return { ok: true, remotes: want }
}
