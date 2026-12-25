import { ref } from 'vue'
import { gotoStudio, holdSelfWrite, isGuest, isRemote } from '../data/store'
import { errLine } from '../utils/failText'
import { useToast } from './useToast'

export interface ClonePlan {
  source: { title: string; platform: string }
  structure: {
    hook: string
    audience: string
    pain: string
    turn: string
    evidence: string
    cta: string
    beats: { role: string; move: string; why: string }[]
  }
  mapping: {
    angle: string
    avoid: string
    beats: { role: string; mine: string }[]
  }
  versions: {
    image: {
      title: string
      coverText: string
      shortCopy: string
      body: string[]
      tags: string[]
      firstComment: string
      cta: string
    } | null
    video: {
      title: string
      shots: { sec: number; visual: string; voice: string; subtitle: string }[]
      voiceover: string
      outro: string
    } | null
  }
  gates: { unverifiedClaims: string[]; needFacts: string[] }
  errors?: string[]
}

export interface CloneFailHint {
  note: string
  action: string
  code: string
}

export interface CloneRecreateTarget {
  topicRel: string
  draftRels: string[]
}

export interface CloneVersionItem {
  id: string
  createdAt: number
  title: string
  sourceTitle: string
  sourceFile: string
  recreate: CloneRecreateTarget | null
  applied: boolean
  appliedAt: number | null
  plan: ClonePlan
}

export interface CloneJobState {
  id: string
  mode: 'clone' | 'recreate'
  sourceTitle: string
  recreateTopicKey: string
  payload: Record<string, unknown> | null
  status: 'running' | 'ready' | 'failed'
  progress: string
  logs: string[]
  expanded: boolean
  startedAt: number
  finishedAt: number | null
  plan: ClonePlan | null
  failHint: CloneFailHint | null
  reviewOpen: boolean
  saving: boolean
  /** 标记当前打开的是历史版本预览，不显示右下角运行胶囊 */
  isHistoryPreview?: boolean
  historyVersionId?: string
  historyRecreate?: CloneRecreateTarget | null
  historySourceFile?: string
  historyCreatedAt?: number
}

export const cloneJob = ref<CloneJobState | null>(null)
export const cloneElapsed = ref(0)
export const cloneVersionsByTopic = ref<Record<string, CloneVersionItem[]>>({})

let pollTimer: ReturnType<typeof setInterval> | null = null
let tickTimer: ReturnType<typeof setInterval> | null = null

function clearTimers() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null }
}

function toFailHint(o: { hint?: CloneFailHint | null; error?: string } | null, fallback = '生成失败，请重试'): CloneFailHint {
  const h = o?.hint
  if (h?.note) return { note: errLine(h.note, fallback), action: h.action || '', code: h.code || '' }
  return { note: errLine(o?.error, fallback), action: '', code: '' }
}

export async function fetchCloneVersions(topicKey: string): Promise<CloneVersionItem[]> {
  if (!topicKey || isRemote.value || isGuest.value) return []
  try {
    const r = await fetch(`/__clone?versions=${encodeURIComponent(topicKey)}`)
    const o = await r.json()
    const list: CloneVersionItem[] = Array.isArray(o?.versions) ? o.versions : []
    cloneVersionsByTopic.value = { ...cloneVersionsByTopic.value, [topicKey]: list }
    return list
  } catch {
    return []
  }
}

export async function deleteCloneVersion(topicKey: string, versionId: string) {
  if (!topicKey || !versionId) return
  try {
    const r = await fetch('/__clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deleteVersion: versionId, topicKey }),
    })
    const o = await r.json()
    if (o?.ok) {
      const list: CloneVersionItem[] = Array.isArray(o.versions) ? o.versions : []
      cloneVersionsByTopic.value = { ...cloneVersionsByTopic.value, [topicKey]: list }
      if (cloneJob.value?.isHistoryPreview && cloneJob.value.historyVersionId === versionId) {
        cloneJob.value = null
      }
      const { toast } = useToast()
      toast('已删除该历史版本', 'info')
    }
  } catch {
    // 静默忽略网络异常
  }
}

export function openCloneVersionPreview(
  version: CloneVersionItem,
  ctx: { topicKey: string; recreate?: CloneRecreateTarget | null; sourceFile?: string },
) {
  if (cloneJob.value && cloneJob.value.status === 'running') {
    const { toast } = useToast()
    toast('当前有正在进行的生成任务，请稍后再查看历史版本', 'info')
    return
  }
  cloneJob.value = {
    id: version.id,
    mode: 'recreate',
    sourceTitle: version.sourceTitle || version.title,
    recreateTopicKey: ctx.topicKey,
    payload: null,
    status: 'ready',
    progress: '',
    logs: [],
    expanded: false,
    startedAt: version.createdAt,
    finishedAt: version.createdAt,
    plan: version.plan,
    failHint: null,
    reviewOpen: true,
    saving: false,
    isHistoryPreview: true,
    historyVersionId: version.id,
    historyRecreate: ctx.recreate || version.recreate,
    historySourceFile: ctx.sourceFile || version.sourceFile,
    historyCreatedAt: version.createdAt,
  }
}

function startPolling(jobId: string) {
  clearTimers()
  const startedAt = cloneJob.value?.startedAt || Date.now()
  cloneElapsed.value = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  tickTimer = setInterval(() => {
    const cur = cloneJob.value
    if (!cur || cur.status !== 'running') {
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null }
      return
    }
    cloneElapsed.value = Math.max(0, Math.floor((Date.now() - cur.startedAt) / 1000))
  }, 1000)

  pollTimer = setInterval(async () => {
    const cur = cloneJob.value
    if (!cur || cur.id !== jobId) {
      clearTimers()
      return
    }
    try {
      const s = await (await fetch('/__clone')).json()
      const job = s.job
      if (!job || job.id !== jobId) {
        clearTimers()
        cur.status = 'failed'
        cur.finishedAt = Date.now()
        cur.failHint = toFailHint(null, '这次生成已结束，请重新生成')
        return
      }
      if (Array.isArray(job.log) && job.log.length) {
        cur.logs = job.log.map((line: unknown) => String(line || '').trim()).filter(Boolean)
      }
      if (job.running) {
        cur.progress = job.progress || '生成中…'
        return
      }
      clearTimers()
      cur.finishedAt = Date.now()
      cloneElapsed.value = Math.max(1, Math.floor((cur.finishedAt - cur.startedAt) / 1000))
      if (job.stopped) {
        cloneJob.value = null
        return
      }
      if (!job.ok) {
        cur.status = 'failed'
        cur.expanded = false
        cur.failHint = toFailHint(job)
        return
      }
      cur.plan = job.plan as ClonePlan
      cur.status = 'ready'
      cur.expanded = false
      cur.progress = ''
      if (cur.mode === 'recreate' && cur.recreateTopicKey) {
        fetchCloneVersions(cur.recreateTopicKey)
      }
      const { toast } = useToast()
      toast(cur.mode === 'recreate' ? '重新创作已完成，可在右下角预览或应用' : '同款生成已完成，可在右下角预览或写入创作台', 'ok')
    } catch {
      // 网络短暂波动时保留轮询
    }
  }, 2000)
}

export async function startCloneJob(opts: {
  payload: Record<string, unknown>
  mode: 'clone' | 'recreate'
  sourceTitle: string
  recreateTopicKey?: string
}): Promise<{ ok: true } | { ok: false; hint: CloneFailHint }> {
  clearTimers()
  const o = await fetch('/__clone', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...opts.payload, sourceTitle: opts.sourceTitle }),
  }).then((r) => r.json()).catch(() => ({ ok: false, error: '生成启动失败，请稍后重试' }))

  if (!o.ok) {
    return { ok: false, hint: toFailHint(o, '生成启动失败') }
  }

  cloneJob.value = {
    id: String(o.id),
    mode: opts.mode,
    sourceTitle: opts.sourceTitle,
    recreateTopicKey: opts.recreateTopicKey || '',
    payload: opts.payload,
    status: 'running',
    progress: '排队中…',
    logs: [],
    expanded: false,
    startedAt: Date.now(),
    finishedAt: null,
    plan: null,
    failHint: null,
    reviewOpen: false,
    saving: false,
  }
  startPolling(String(o.id))
  return { ok: true }
}

/** 刷新页面后自动恢复后台仍在运行或已完成待确认的生成任务 */
export async function syncCloneJob() {
  if (isRemote.value || isGuest.value || cloneJob.value) return
  try {
    const s = await (await fetch('/__clone')).json()
    const job = s?.job
    if (!job || !job.id) return
    if (job.running) {
      cloneJob.value = {
        id: String(job.id),
        mode: job.mode === 'recreate' ? 'recreate' : 'clone',
        sourceTitle: String(job.sourceTitle || job.detail || ''),
        recreateTopicKey: String(job.recreateTopicKey || ''),
        payload: null,
        status: 'running',
        progress: job.progress || '生成中…',
        logs: Array.isArray(job.log) ? job.log.map((line: unknown) => String(line || '').trim()).filter(Boolean) : [],
        expanded: false,
        startedAt: Number(job.startedAt) || Date.now(),
        finishedAt: null,
        plan: null,
        failHint: null,
        reviewOpen: false,
        saving: false,
      }
      startPolling(String(job.id))
    } else if (job.ok && job.plan && !job.applied && !job.dismissed) {
      const started = Number(job.startedAt) || Date.now()
      const finished = Number(job.finishedAt) || Date.now()
      cloneElapsed.value = Math.max(1, Math.floor((finished - started) / 1000))
      cloneJob.value = {
        id: String(job.id),
        mode: job.mode === 'recreate' ? 'recreate' : 'clone',
        sourceTitle: String(job.sourceTitle || job.detail || ''),
        recreateTopicKey: String(job.recreateTopicKey || ''),
        payload: null,
        status: 'ready',
        progress: '',
        logs: Array.isArray(job.log) ? job.log.map((line: unknown) => String(line || '').trim()).filter(Boolean) : [],
        expanded: false,
        startedAt: started,
        finishedAt: finished,
        plan: job.plan as ClonePlan,
        failHint: null,
        reviewOpen: false,
        saving: false,
      }
    }
  } catch {
    // 静默忽略初始化探测异常
  }
}

export async function stopCloneJob() {
  const cur = cloneJob.value
  if (!cur) return
  clearTimers()
  const id = cur.id
  cloneJob.value = null
  await fetch('/__clone', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stop: true, id }),
  }).catch(() => {})
  const { toast } = useToast()
  toast('已停止生成', 'info')
}

export async function retryCloneJob() {
  const cur = cloneJob.value
  if (!cur?.payload) return
  const res = await startCloneJob({
    payload: cur.payload,
    mode: cur.mode,
    sourceTitle: cur.sourceTitle,
    recreateTopicKey: cur.recreateTopicKey,
  })
  if (!res.ok && cloneJob.value) {
    cloneJob.value.status = 'failed'
    cloneJob.value.failHint = res.hint
  }
}

export async function applyCloneJob() {
  const cur = cloneJob.value
  if (!cur || !cur.plan || cur.saving) return
  cur.saving = true
  holdSelfWrite()
  try {
    const body = cur.isHistoryPreview
      ? {
          applyVersion: cur.historyVersionId,
          topicKey: cur.recreateTopicKey,
          recreate: cur.historyRecreate,
          sourceFile: cur.historySourceFile,
        }
      : { write: true, id: cur.id }

    const o = await fetch('/__clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => r.json()).catch(() => ({ ok: false, error: '保存到创作台失败，请重试' }))

    if (!o.ok) {
      cur.saving = false
      const { toast } = useToast()
      toast(toFailHint(o, '保存到创作台失败').note, 'fail')
      return
    }

    const topicKey = String(o.topicRel || '').split('/').pop()?.replace(/\.md$/, '') || cur.recreateTopicKey || ''
    cloneJob.value = null
    if (topicKey) gotoStudio(topicKey)
    location.reload()
  } catch {
    cur.saving = false
  }
}

export function dismissCloneJob() {
  const cur = cloneJob.value
  if (!cur || cur.status === 'running') return
  const wasHistory = !!cur.isHistoryPreview
  const id = cur.id
  clearTimers()
  cloneJob.value = null
  if (!wasHistory) {
    fetch('/__clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dismiss: true, id }),
    }).catch(() => {})
  }
}

export function formatCloneElapsed(sec: number) {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
