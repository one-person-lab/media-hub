<script setup lang="ts">
/**
 * 后台：侧栏里没有这一站，地址栏 #/admin 才到（2026-11-06）。
 * 两段：用户（登过这台机器的人，底账是 auth-core 那份 users.json）
 *      自动化（排班表上每一趟，底账是 config/auto-run.json 加 metrics 留痕）。
 * 两份底账都只在本机，远程那份这两个端点一律 409，所以整屏直接说明「桌面客户端里才有」。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  capabilitiesReady, capExternal, capItems, capUnregistered, isRemote, platformLabel,
  setHoldAutoRefresh, stopRunningJob, SYNC_TASK_LABEL,
} from '../data/store'
import { useToast } from '../lib/useToast'
import { useConfirm } from '../lib/useConfirm'
import StationTabs from '../components/StationTabs.vue'
import SearchField from '../components/SearchField.vue'
import {
  CircleAlert as IconWarn, Play as IconPlay, RefreshCw as IconRefresh, Square as IconStop, Trash2 as IconTrash,
} from 'lucide-vue-next'

const { toast } = useToast()
const { confirm } = useConfirm()

/* ==================== 页签落在地址栏第二段：#/admin/users · #/admin/jobs ==================== */
const tabs = [
  { id: 'users', label: '用户' },
  { id: 'jobs', label: '自动化' },
]
const tab = ref<'users' | 'jobs'>('users')
const readTab = () => {
  const seg = location.hash.replace(/^#\/?/, '').split('/')[1] || ''
  tab.value = seg === 'jobs' ? 'jobs' : 'users'
}
function pick(id: string) {
  if (id === tab.value) return
  location.hash = `/admin/${id}`
  readTab()
}
readTab()
window.addEventListener('hashchange', readTab)
onBeforeUnmount(() => window.removeEventListener('hashchange', readTab))

/* ==================== 两份底账，现问现取 ==================== */
interface AdminUser { id: string; name: string; email: string; createdAt: string; via: string }
interface Job { name: string; task: string; at: string; jitterMin?: number; graceMin?: number; enabled: boolean }
interface Run { at: number; ok: boolean; stopped: boolean; reason: string; counts: Record<string, number> | null }

const users = ref<AdminUser[]>([])
const usersError = ref('')
const jobs = ref<Job[]>([])
const runs = ref<Record<string, Run[]>>({})
/** 今天该跑却没排进去的那几趟（浏览器被人占着）：留痕里没有，只在排班日记里 */
const skippedToday = ref<Record<string, string>>({})
const cooldownMin = ref(0)
const autoError = ref('')
const loading = ref(true)

async function loadUsers() {
  const o = await (await fetch('/__users')).json().catch(() => null)
  if (!o?.ok) {
    usersError.value = o?.error || '用户记录读不出来'
    return
  }
  users.value = o.users
  usersError.value = ''
}

async function loadAuto() {
  const o = await (await fetch('/__auto-run')).json().catch(() => null)
  if (!o?.ok) {
    autoError.value = o?.error || '这台机器上没有定时任务配置'
    return
  }
  jobs.value = o.jobs
  runs.value = o.runs || {}
  skippedToday.value = o.today || {}
  cooldownMin.value = Number(o.cooldownMin) || 0
  autoError.value = ''
}

onMounted(async () => {
  await capabilitiesReady
  if (isRemote.value) {
    loading.value = false
    return
  }
  await Promise.all([loadUsers(), loadAuto()])
  loading.value = false
})

/* ==================== 用户 ==================== */
const uq = ref('')
const shownUsers = computed(() => {
  const kw = uq.value.trim().toLowerCase()
  return !kw ? users.value : users.value.filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(kw))
})
const dayText = (iso: string) => (iso ? iso.slice(0, 10) : '')

async function removeUser(u: AdminUser) {
  const who = u.email || u.name || u.id
  const ok = await confirm({
    title: '移除这个用户',
    message: `${who} 的登录记录会从这台机器上删掉，他手里那枚登录态当场失效，下次要用得重新登。`,
    confirmText: '移除',
  })
  if (!ok) return
  const r = await (
    await fetch('/__users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: u.id }),
    })
  ).json().catch(() => null)
  if (!r?.ok) {
    toast(r?.error || '没删掉', 'fail')
    return
  }
  users.value = r.users
  toast(`${who} 已移除`)
}

/* ==================== 自动化：账上的名 + 排班表上的这一趟 ==================== */
const autoItems = computed(() => capItems.value.filter((i) => i.actor === 'auto'))
const itemOf = (task: string) => autoItems.value.find((i) => i.run === task)
/** 定时那一张以排班表为准：表上有的每一趟都能开关、都能立即运行，账上没添加的也不藏 */
const scheduled = computed(() => jobs.value.map((job) => ({ job, item: itemOf(job.task) })))
const manual = computed(() => autoItems.value.filter((i) => i.run && !jobs.value.some((j) => j.task === i.run)))

const DAY = 86_400_000
const dayKey = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const last7 = computed(() => Array.from({ length: 7 }, (_, i) => dayKey(Date.now() - (6 - i) * DAY)))
/** 一天一格：这一天最后一次跑的结果（跑完又补跑一次的，以补跑那次为准） */
function cells(task: string) {
  const byDay = new Map<string, Run>()
  for (const r of runs.value[task] || []) {
    const d = dayKey(r.at)
    if (!byDay.has(d)) byDay.set(d, r)
  }
  return last7.value.map((day) => ({ day, run: byDay.get(day) || null }))
}
const moment = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const latest = (task: string) => (runs.value[task] || [])[0] || null
const outputText = (r: Run) => {
  const c = r.counts && Object.entries(r.counts).filter(([, n]) => Number(n) > 0)
  return c && c.length ? c.map(([k, n]) => `${platformLabel(k)} ${n}`).join(' · ') : ''
}

async function toggleJob(job: Job, on: boolean) {
  toggling.value = job.task
  const o = await (
    await fetch('/__auto-run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: job.task, enabled: on }),
    })
  ).json().catch(() => null)
  toggling.value = ''
  if (!o?.ok) {
    toast(o?.error || '开关没写进去', 'fail')
    return
  }
  jobs.value = o.jobs
  toast(`${jobName(job)}已${on ? '打开' : '关掉'}`)
}

const toggling = ref('')
const jobName = (j: Job) => itemOf(j.task)?.label || j.name

/* ==================== 立即运行（走单飞队列，与人点的别的活儿共用那一格） ==================== */
const running = ref('')
const elapsed = ref(0)
const jobMsg = ref('')
let poll: number | null = null
let startedAt = 0

const stopPoll = () => {
  if (poll) window.clearInterval(poll)
  poll = null
}

async function runNow(task: string) {
  if (running.value || isRemote.value) return
  jobMsg.value = ''
  const o = await (
    await fetch('/__run-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task }),
    })
  ).json().catch(() => null)
  if (!o?.ok) {
    jobMsg.value = o?.error || '启动失败'
    return
  }
  running.value = task
  startedAt = Date.now()
  elapsed.value = 0
  // 跑一趟是分钟级的事，中间到来的重建广播不许把这屏刷掉（跑完放行时补一次）
  setHoldAutoRefresh(true)
  stopPoll()
  poll = window.setInterval(async () => {
    elapsed.value = Math.round((Date.now() - startedAt) / 1000)
    const j = (await (await fetch(`/__run-script?startedAt=${startedAt}`)).json().catch(() => null))?.job
    if (j?.running) return
    stopPoll()
    running.value = ''
    setHoldAutoRefresh(false)
    if (!j) return
    await loadAuto()
    jobMsg.value =
      j.exitCode === 0 && !j.stopped ? '这次运行完成，结果已记录' : j.stopped ? '已停止，这次没跑完' : `运行失败：${j.error || `退出码 ${j.exitCode}`}`
  }, 2000)
}

async function stopRun() {
  const r = await stopRunningJob('sync', running.value || undefined)
  if (!r.ok) jobMsg.value = r.error || '停止请求没送到本地服务'
}

onBeforeUnmount(() => {
  stopPoll()
  if (running.value) setHoldAutoRefresh(false)
})

/* ==================== 自检：账与盘子对不上的地方 ==================== */
const brokenItems = computed(() => capItems.value.filter((i) => i.status !== 'ok'))
const unregistered = computed(() => [
  ...capUnregistered.skill.map((s) => `技能 ${s}`),
  ...capUnregistered.task.map((t) => SYNC_TASK_LABEL[t] || t),
])
</script>

<template>
  <div class="flex flex-col gap-4 pb-10">
    <StationTabs :items="tabs" :current="tab" @select="pick" />

    <div v-if="isRemote" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
      <IconWarn :size="28" class="mx-auto text-ink-3" />
      <p class="mt-3 text-sm text-ink-2">这个页面只在桌面客户端里</p>
    </div>

    <template v-else>
      <!-- ==================== 用户 ==================== -->
      <template v-if="tab === 'users'">
        <div class="station-toolbar">
          <div class="flex flex-wrap items-center gap-2.5">
            <SearchField v-model="uq" placeholder="搜用户" label="搜索用户" />
          </div>
        </div>

        <p v-if="usersError" class="text-sm text-red-600">{{ usersError }}</p>

        <div v-else-if="!loading && !users.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
          <p class="text-sm text-ink-2">还没有人登过这台机器</p>
        </div>

        <div v-else-if="!shownUsers.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
          <p class="text-sm text-ink-2">没有对得上的用户</p>
        </div>

        <div v-else class="overflow-x-auto rounded-bento border border-line bg-surface">
          <table class="w-full text-left text-sm">
            <thead>
              <tr class="bg-surface-2">
                <th class="px-4 py-3 font-medium text-ink-2">用户</th>
                <th class="px-4 py-3 font-medium text-ink-2">登录方式</th>
                <th class="px-4 py-3 font-medium text-ink-2">加入时间</th>
                <th class="w-12 px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              <tr v-for="u in shownUsers" :key="u.id" class="border-b border-line last:border-0">
                <td class="px-4 py-3">
                  <span class="block truncate font-medium text-ink">{{ u.name || u.email || u.id }}</span>
                  <span v-if="u.name && u.email" class="block truncate text-aux text-ink-3">{{ u.email }}</span>
                </td>
                <td class="px-4 py-3 text-ink-2">{{ u.via }}</td>
                <td class="px-4 py-3 tabular-nums text-ink-2">{{ dayText(u.createdAt) }}</td>
                <td class="px-4 py-3 text-right">
                  <button class="btn-ghost !px-2 !py-1" title="移除" aria-label="移除" @click="removeUser(u)">
                    <IconTrash :size="13" />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <!-- ==================== 自动化 ==================== -->
      <template v-else>
        <div class="station-toolbar">
          <div class="flex flex-wrap items-center gap-2.5">
            <span v-if="cooldownMin" class="chip !h-auto !px-2.5 !py-1 text-aux text-ink-2">两次运行之间至少间隔 {{ cooldownMin }} 分钟</span>
            <button class="btn-ghost ml-auto !px-2.5 !py-1" title="重新读取任务与运行记录" aria-label="重新读取" @click="loadAuto">
              <IconRefresh :size="13" />
            </button>
          </div>
        </div>

        <p v-if="jobMsg" class="chip !h-auto !whitespace-normal !px-3 !py-2 text-sm leading-5">{{ jobMsg }}</p>
        <p v-if="autoError" class="text-sm text-red-600">{{ autoError }}</p>

        <section v-if="scheduled.length" class="flex flex-col gap-2">
          <p class="text-aux text-ink-3">定时任务</p>
          <div class="overflow-x-auto rounded-bento border border-line bg-surface">
            <table class="w-full text-left text-sm">
              <thead>
                <tr class="bg-surface-2">
                  <th class="px-4 py-3 font-medium text-ink-2">任务</th>
                  <th class="px-4 py-3 font-medium text-ink-2">计划</th>
                  <th class="px-4 py-3 font-medium text-ink-2">上次运行</th>
                  <th class="px-4 py-3 font-medium text-ink-2">近 7 天</th>
                  <th class="px-4 py-3 font-medium text-ink-2">开关</th>
                  <th class="w-16 px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in scheduled" :key="row.job.task" class="border-b border-line last:border-0">
                  <td class="px-4 py-3">
                    <span class="block font-medium text-ink">{{ jobName(row.job) }}</span>
                    <span v-if="row.item?.desc" class="mt-0.5 block max-w-[46ch] text-aux leading-5 text-ink-3">{{ row.item.desc }}</span>
                  </td>
                  <td class="whitespace-nowrap px-4 py-3 tabular-nums text-ink-2">每天 {{ row.job.at }}</td>
                  <td class="px-4 py-3">
                    <template v-if="latest(row.job.task)">
                      <span class="block tabular-nums" :class="latest(row.job.task)!.ok ? 'text-ink-2' : 'text-red-600'">
                        {{ moment(latest(row.job.task)!.at) }} · {{ latest(row.job.task)!.ok ? '成功' : latest(row.job.task)!.stopped ? '已停止' : '失败' }}
                      </span>
                      <span v-if="latest(row.job.task)!.ok && outputText(latest(row.job.task)!)" class="block text-aux text-ink-3">
                        {{ outputText(latest(row.job.task)!) }}
                      </span>
                      <span v-else-if="!latest(row.job.task)!.ok" class="block text-aux text-red-600">{{ latest(row.job.task)!.reason }}</span>
                    </template>
                    <span v-else class="text-ink-3">没跑过</span>
                    <span v-if="skippedToday[row.job.task]" class="block text-aux text-amber-700">{{ skippedToday[row.job.task] }}</span>
                  </td>
                  <td class="px-4 py-3">
                    <div class="flex items-center gap-1">
                      <span
                        v-for="c in cells(row.job.task)"
                        :key="c.day"
                        class="h-2.5 w-2.5 rounded-full"
                        :class="!c.run ? 'bg-line' : c.run.ok ? 'bg-green-500' : c.run.stopped ? 'bg-amber-400' : 'bg-red-500'"
                        :title="`${c.day} ${c.run ? (c.run.ok ? '成功' : c.run.stopped ? '已停止' : '失败') : '未运行'}`"
                      />
                    </div>
                  </td>
                  <td class="px-4 py-3">
                    <label class="switch" :title="row.job.enabled ? '关闭这个任务' : '开启这个任务'">
                      <input
                        type="checkbox"
                        :checked="row.job.enabled"
                        :disabled="toggling === row.job.task"
                        :aria-label="`${jobName(row.job)} 定时`"
                        @change="toggleJob(row.job, ($event.target as HTMLInputElement).checked)"
                      />
                      <span class="track" />
                    </label>
                  </td>
                  <td class="px-4 py-3 text-right">
                    <button
                      class="btn-ghost !px-2 !py-1"
                      :disabled="!!running && running !== row.job.task"
                      :title="running === row.job.task ? `正在跑 ${elapsed} 秒` : '立即运行'"
                      :aria-label="running === row.job.task ? '停止' : '立即运行'"
                      @click="running === row.job.task ? stopRun() : runNow(row.job.task)"
                    >
                      <IconStop v-if="running === row.job.task" :size="13" class="animate-pulse" />
                      <IconPlay v-else :size="13" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-if="manual.length" class="flex flex-col gap-2">
          <p class="text-aux text-ink-3">手动任务</p>
          <div class="overflow-x-auto rounded-bento border border-line bg-surface">
            <table class="w-full text-left text-sm">
              <thead>
                <tr class="bg-surface-2">
                  <th class="px-4 py-3 font-medium text-ink-2">任务</th>
                  <th class="px-4 py-3 font-medium text-ink-2">上次运行</th>
                  <th class="px-4 py-3 font-medium text-ink-2">近 7 天</th>
                  <th class="w-16 px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                <tr v-for="it in manual" :key="it.run" class="border-b border-line last:border-0">
                  <td class="px-4 py-3">
                    <span class="block font-medium text-ink">{{ it.label }}</span>
                    <span class="mt-0.5 block max-w-[46ch] text-aux leading-5 text-ink-3">{{ it.desc }}</span>
                  </td>
                  <td class="px-4 py-3">
                    <template v-if="latest(it.run!)">
                      <span class="block tabular-nums" :class="latest(it.run!)!.ok ? 'text-ink-2' : 'text-red-600'">
                        {{ moment(latest(it.run!)!.at) }} · {{ latest(it.run!)!.ok ? '成功' : latest(it.run!)!.stopped ? '已停止' : '失败' }}
                      </span>
                      <span v-if="!latest(it.run!)!.ok" class="block text-aux text-red-600">{{ latest(it.run!)!.reason }}</span>
                    </template>
                    <span v-else class="text-ink-3">没跑过</span>
                  </td>
                  <td class="px-4 py-3">
                    <div class="flex items-center gap-1">
                      <span
                        v-for="c in cells(it.run!)"
                        :key="c.day"
                        class="h-2.5 w-2.5 rounded-full"
                        :class="!c.run ? 'bg-line' : c.run.ok ? 'bg-green-500' : c.run.stopped ? 'bg-amber-400' : 'bg-red-500'"
                        :title="`${c.day} ${c.run ? (c.run.ok ? '成功' : c.run.stopped ? '已停止' : '失败') : '未运行'}`"
                      />
                    </div>
                  </td>
                  <td class="px-4 py-3 text-right">
                    <button
                      class="btn-ghost !px-2 !py-1"
                      :disabled="!!running && running !== it.run"
                      :title="running === it.run ? `正在跑 ${elapsed} 秒` : '立即运行'"
                      :aria-label="running === it.run ? '停止' : '立即运行'"
                      @click="running === it.run ? stopRun() : runNow(it.run!)"
                    >
                      <IconStop v-if="running === it.run" :size="13" class="animate-pulse" />
                      <IconPlay v-else :size="13" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-if="unregistered.length || brokenItems.length || capExternal.length" class="rounded-bento border border-line bg-surface px-4 py-3">
          <p class="text-sm font-medium text-ink">能力清单自检</p>
          <ul class="mt-2 flex flex-col gap-1.5 text-aux leading-5 text-ink-3">
            <li v-if="unregistered.length">清单里没记 {{ unregistered.length }} 项：{{ unregistered.join(' · ') }}</li>
            <li v-for="it in brokenItems" :key="it.label">{{ it.label }}：{{ it.broken.join('；') }}</li>
            <li v-for="x in capExternal" :key="x.name">{{ x.name }} · {{ x.status }}：{{ x.desc }}</li>
          </ul>
        </section>
      </template>
    </template>
  </div>
</template>
