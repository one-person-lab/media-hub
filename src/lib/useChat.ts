/**
 * 对话获取方式：一句话交给本机 Agent，回答逐字吐回界面，问答落 metrics/chats/<id>.json。
 * 模块级单例——跑着的时候切去别的视图再回来，进度还在。
 * 与创作台共用服务端的同一个任务位：本机同时只跑一个 Agent。
 * 收尾就地换（会话从盘上取、其他列表 resync），不整页刷：答案早在屏幕上了，
 * 刷一次只会丢滚动位置和输入框里还没发的话；会话在盘上、地址栏带 #/chat/<id>，刷新也能回到原话原答案。
 */
import { ref, computed } from 'vue'
import { absorbBroadcasts, holdSelfWrite, onSseMessage, resync, setHoldAutoRefresh, stopRunningJob } from '../data/store'
import { activePicks } from './useEngine'

export interface ChatMsg { role: 'user' | 'assistant'; text: string; at: string; ok?: boolean; refs?: ChatRef[]; images?: string[] }
/** 一句话带上的引用：技能（.agents/skills/…）或仓库里的素材卡，路径给 Agent 读，界面只露名字 */
export interface ChatRef { label: string; file: string }
/** 随话贴上来的图：盘上那一份的路径（public/chat-uploads/…），界面按它出缩略图，Agent 按它走 /__vision 看 */
export interface ChatImage { label: string; file: string }
export interface ChatConv { id: string; title: string; at: string; sessionId?: string; messages: ChatMsg[] }
export interface ChatBrief { id: string; title: string; at: string; turns: number }

/** 贴上来的图怎么读回：走 /__chat-image 自己那一路，不走静态。
 *  静态那一路在 vite 开发态要等 watcher 添加新文件才认，刚贴完就请求会拿到 index.html（200，但不是图）。 */
export const chatImageUrl = (file: string) => `/__chat-image?f=${encodeURIComponent(file)}`

const conversation = ref<ChatConv | null>(null)
const briefs = ref<ChatBrief[]>([])
/** 服务端逐字增量攒到现在的整段话：答案边跑边长出来用这个，跑完换成会话里那条正文 */
const streaming = ref('')
const running = ref(false)
/** 按过停止、服务端那条 Agent 还在收尾 */
const stopping = ref(false)
const error = ref('')
const startedAt = ref(0)
const now = ref(Date.now())
let tick: ReturnType<typeof setInterval> | null = null
let poll: ReturnType<typeof setInterval> | null = null

const elapsed = computed(() =>
  startedAt.value ? Math.max(0, Math.round((now.value - startedAt.value) / 1000)) : 0,
)

async function api(url: string, body?: unknown) {
  const r = await fetch(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return r.json()
}

function stop() {
  if (poll) clearInterval(poll)
  poll = null
  if (tick) clearInterval(tick)
  tick = null
  setHoldAutoRefresh(false)
  running.value = false
}

function startTick() {
  if (tick) return
  tick = setInterval(() => (now.value = Date.now()), 1000)
}

/** 跑着的时候把重建广播吸成就地换表：Agent 每写一个文件就触发一次重建，
 *  不吸的话收尾那条广播会把正在看的对话整页刷掉。 */
let releaseAbsorb: (() => void) | null = null
function absorbRun() {
  if (!releaseAbsorb) releaseAbsorb = absorbBroadcasts()
}
function releaseRun() {
  releaseAbsorb?.()
  releaseAbsorb = null
  /* 收尾那批重建要晚几秒才广播（防抖 1.2 秒 + 构建），放行时留个窗口兜住，
     不然刚落地又被迟到的那条刷一次 */
  holdSelfWrite()
}

/** 拉服务端：会话 + 任务。任务从「在跑」翻到「结束」的那一轮负责收尾 */
async function sync() {
  const q = conversation.value?.id ? `?id=${encodeURIComponent(conversation.value.id)}` : ''
  const o = await api(`/__chat${q}`).catch(() => null)
  if (!o) return
  if (Array.isArray(o.conversations)) briefs.value = o.conversations
  if (o.conversation) conversation.value = o.conversation
  const j = o.job
  if (j?.running) {
    running.value = true
    absorbRun()
    streaming.value = typeof j.answer === 'string' ? j.answer : ''
    startedAt.value = j.startedAt || Date.now()
    error.value = ''
    startTick()
    setHoldAutoRefresh(true)
    /* 逐字增量走 /__events 那一条（服务端 60ms 一推），轮询只管任务从「在跑」翻成「结束」
       那一格，3 秒一问就够；会话与名单也是这一趟顺带更新。 */
    if (!poll) poll = setInterval(sync, 3000)
  } else if (running.value) {
    /* 收尾就地换：这一趟拉回来的会话已经带着盘上那条答话，别再整页刷——
       刷一次丢滚动位置、丢输入框里还没发的话，答案本身早就在屏幕上了。
       Agent 顺手落的稿子由 resync 换进这几张表，跟界面上自己写完一笔是同一套做法。 */
    stop()
    releaseRun()
    stopping.value = false
    streaming.value = ''
    if (j && j.ok === false) {
      error.value = j.error || '没跑出来'
    } else {
      void resync()
    }
  }
}

/** 界面上按停：服务端掐那条 Agent 子进程，收尾的话（「人在界面上按了停止」）由 sync 那一轮报出来。
 *  返回给调用方决定要不要 toast 那句失败原因——停止没送到本机服务不能变成静默失败。 */
async function requestStop(): Promise<{ ok: boolean; error?: string }> {
  const r = await stopRunningJob('gen')
  if (r.ok) stopping.value = true
  return r
}

/** 发一句（可带引用与贴图）；返回 ''=已启动，否则为立即可知的错误（忙/缺配置）。
 *  图已经在点上图那一刻落进 public/chat-uploads/ 了，这里只送路径——几十 MB 的 base64 不该再抄一遍。 */
async function send(text: string, refs: ChatRef[] = [], images: ChatImage[] = []): Promise<string> {
  const prompt = text.trim()
  if (!prompt) return '没说话呢'
  if (running.value) return '上一条还在跑，一次只能做一件'
  error.value = ''
  stopping.value = false
  const files = images.map((i) => i.file).filter(Boolean)
  const o = await api('/__chat', { prompt, id: conversation.value?.id, refs, images: files, picks: activePicks.value })
    .catch(() => ({ ok: false, error: '生成失败，请稍后重试' }))
  if (!o.ok) return o.error || '启动失败'
  const msg = { role: 'user' as const, text: prompt, at: '', refs, images: files }
  if (conversation.value?.id !== o.id) {
    conversation.value = { id: o.id, title: prompt.slice(0, 24), at: '', messages: [msg] }
    location.hash = `#/chat/${encodeURIComponent(o.id)}`
  } else {
    conversation.value!.messages.push(msg)
  }
  streaming.value = ''
  running.value = true
  absorbRun()
  startedAt.value = now.value = Date.now()
  startTick()
  setHoldAutoRefresh(true)
  if (!poll) poll = setInterval(sync, 3000)
  return ''
}

function open(id: string) {
  if (!id) return reset()
  conversation.value = { id, title: '', at: '', messages: [] }
  location.hash = `#/chat/${encodeURIComponent(id)}`
  sync()
}

function reset() {
  conversation.value = null
  streaming.value = ''
  error.value = ''
  location.hash = '#/chat'
}

/** 逐字增量跟着 /__events 那条连接下来（type=chat-text，60ms 一推），不另开一条：
 *  HTTP/1.1 同一个域名只给 6 条连接，多开几个页签就互相堵。
 *  连不上（静态托管等无 SSE 场景）就退回 sync 那一趟把整段话捞回来。 */
onSseMessage((m) => {
  if (m.type !== 'chat-text' || !m.id || conversation.value?.id !== m.id) return
  if (!running.value) {
    running.value = true
    absorbRun()
    startedAt.value = now.value = Date.now()
    startTick()
    setHoldAutoRefresh(true)
  }
  streaming.value = String(m.answer || '')
})

// 深链或整页刷新回来：先认地址栏里的会话号，再接上可能还在跑的任务
const deep = location.hash.match(/^#\/chat\/([^/]+)/)
if (deep) conversation.value = { id: decodeURIComponent(deep[1]), title: '', at: '', messages: [] }
sync()

export function useChat() {
  return { conversation, briefs, streaming, running, stopping, error, elapsed, send, requestStop, open, reset, sync }
}
