<script setup lang="ts">

import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  capabilitiesReady, capExternal, capItems, capUnregistered, isRemote, bucketLabel,
  setHoldAutoRefresh, stopRunningJob, SYNC_TASK_LABEL,
} from '../data/store'
import { useToast } from '../lib/useToast'
import { useConfirm } from '../lib/useConfirm'
import StationTabs from '../components/StationTabs.vue'
import SearchField from '../components/SearchField.vue'
import {
  CircleAlert as IconWarn, Play as IconPlay, RefreshCw as IconRefresh, Square as IconStop, Trash2 as IconTrash,
} from 'lucide-vue-next'

const { t } = useI18n()
const { toast } = useToast()
const { confirm } = useConfirm()


const tabs = computed(() => [
  { id: 'users', label: t('admin.tabUsers') },
  { id: 'jobs', label: t('admin.tabJobs') },
])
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


interface AdminUser { id: string; name: string; email: string; createdAt: string; via: string }
interface Job { name: string; task: string; at: string; jitterMin?: number; graceMin?: number; enabled: boolean }
interface Run { at: number; ok: boolean; stopped: boolean; reason: string; counts: Record<string, number> | null }

const users = ref<AdminUser[]>([])
const usersError = ref('')
const jobs = ref<Job[]>([])
const runs = ref<Record<string, Run[]>>({})

const skippedToday = ref<Record<string, string>>({})
const cooldownMin = ref(0)
const autoError = ref('')
const loading = ref(true)

async function loadUsers() {
  const o = await (await fetch('/__users')).json().catch(() => null)
  if (!o?.ok) {
    usersError.value = o?.error || t('admin.usersLoadFail')
    return
  }
  users.value = o.users
  usersError.value = ''
}

async function loadAuto() {
  const o = await (await fetch('/__auto-run')).json().catch(() => null)
  if (!o?.ok) {
    autoError.value = o?.error || t('admin.autoLoadFail')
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


const uq = ref('')
const shownUsers = computed(() => {
  const kw = uq.value.trim().toLowerCase()
  return !kw ? users.value : users.value.filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(kw))
})
const dayText = (iso: string) => (iso ? iso.slice(0, 10) : '')

async function removeUser(u: AdminUser) {
  const who = u.email || u.name || u.id
  const ok = await confirm({
    title: t('admin.removeTitle'),
    message: t('admin.removeMsg', { who }),
    confirmText: t('admin.remove'),
    cancelText: t('common.cancel'),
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
    toast(r?.error || t('admin.deleteFail'), 'fail')
    return
  }
  users.value = r.users
  toast(t('admin.removedToast', { who }))
}


const autoItems = computed(() => capItems.value.filter((i) => i.actor === 'auto'))
const itemOf = (task: string) => autoItems.value.find((i) => i.run === task)

const scheduled = computed(() => jobs.value.map((job) => ({ job, item: itemOf(job.task) })))
const manual = computed(() => autoItems.value.filter((i) => i.run && !jobs.value.some((j) => j.task === i.run)))

const DAY = 86_400_000
const dayKey = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const last7 = computed(() => Array.from({ length: 7 }, (_, i) => dayKey(Date.now() - (6 - i) * DAY)))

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
  return c && c.length ? c.map(([k, n]) => `${bucketLabel(k)} ${n}`).join(' · ') : ''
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
    toast(o?.error || t('admin.saveFail'), 'fail')
    return
  }
  jobs.value = o.jobs
  toast(on ? t('admin.toggledOn', { name: jobName(job) }) : t('admin.toggledOff', { name: jobName(job) }))
}

const toggling = ref('')
const jobName = (j: Job) => itemOf(j.task)?.label || j.name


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
    jobMsg.value = o?.error || t('admin.startFail')
    return
  }
  running.value = task
  startedAt = Date.now()
  elapsed.value = 0
  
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
      j.exitCode === 0 && !j.stopped ? t('admin.runDone')
        : j.stopped ? t('admin.runStoppedMsg')
        : t('admin.runFailMsg', { error: j.error || t('admin.exitCode', { code: j.exitCode }) })
  }, 2000)
}

async function stopRun() {
  const r = await stopRunningJob('sync', running.value || undefined)
  if (!r.ok) jobMsg.value = r.error || t('admin.stopFail')
}

onBeforeUnmount(() => {
  stopPoll()
  if (running.value) setHoldAutoRefresh(false)
})


const brokenItems = computed(() => capItems.value.filter((i) => i.status !== 'ok'))
const unregistered = computed(() => [
  ...capUnregistered.skill.map((s) => `${t('admin.skillPrefix')}${s}`),
  ...capUnregistered.task.map((t) => SYNC_TASK_LABEL[t] || t),
])
</script>

<template>
  <div class="flex flex-col gap-4 pb-10">
    <StationTabs :items="tabs" :current="tab" @select="pick" />

    <div v-if="isRemote" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
      <IconWarn :size="28" class="mx-auto text-ink-3" />
      <p class="mt-3 text-sm text-ink-2">{{ t('admin.remoteOnly') }}</p>
    </div>

    <template v-else>
      
      <template v-if="tab === 'users'">
        <div class="station-toolbar">
          <div class="flex flex-wrap items-center gap-2.5">
            <SearchField v-model="uq" :placeholder="t('admin.searchPlaceholder')" :label="t('admin.searchLabel')" />
          </div>
        </div>

        <p v-if="usersError" class="text-sm text-red-600">{{ usersError }}</p>

        <div v-else-if="!loading && !users.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
          <p class="text-sm text-ink-2">{{ t('admin.usersEmpty') }}</p>
        </div>

        <div v-else-if="!shownUsers.length" class="rounded-bento border border-line bg-surface px-6 py-10 text-center">
          <p class="text-sm text-ink-2">{{ t('admin.usersNoMatch') }}</p>
        </div>

        <div v-else class="overflow-x-auto rounded-bento border border-line bg-surface">
          <table class="w-full text-left text-sm">
            <thead>
              <tr class="bg-surface-2">
                <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colUser') }}</th>
                <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colVia') }}</th>
                <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colJoined') }}</th>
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
                  <button class="btn-ghost !px-2 !py-1" :title="t('admin.remove')" :aria-label="t('admin.remove')" @click="removeUser(u)">
                    <IconTrash :size="13" />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      
      <template v-else>
        <div class="station-toolbar">
          <div class="flex flex-wrap items-center gap-2.5">
            <span v-if="cooldownMin" class="chip !h-auto !px-2.5 !py-1 text-aux text-ink-2">{{ t('admin.cooldown', { n: cooldownMin }) }}</span>
            <button class="btn-ghost ml-auto !px-2.5 !py-1" :title="t('admin.reloadTitle')" :aria-label="t('admin.reload')" @click="loadAuto">
              <IconRefresh :size="13" />
            </button>
          </div>
        </div>

        <p v-if="jobMsg" class="chip !h-auto !whitespace-normal !px-3 !py-2 text-sm leading-5">{{ jobMsg }}</p>
        <p v-if="autoError" class="text-sm text-red-600">{{ autoError }}</p>

        <section v-if="scheduled.length" class="flex flex-col gap-2">
          <p class="text-aux text-ink-3">{{ t('admin.scheduledTitle') }}</p>
          <div class="overflow-x-auto rounded-bento border border-line bg-surface">
            <table class="w-full text-left text-sm">
              <thead>
                <tr class="bg-surface-2">
                  <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colTask') }}</th>
                  <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colPlan') }}</th>
                  <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colLastRun') }}</th>
                  <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colLast7') }}</th>
                  <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colSwitch') }}</th>
                  <th class="w-16 px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in scheduled" :key="row.job.task" class="border-b border-line last:border-0">
                  <td class="px-4 py-3">
                    <span class="block font-medium text-ink">{{ jobName(row.job) }}</span>
                    <span v-if="row.item?.desc" class="mt-0.5 block max-w-[46ch] text-aux leading-5 text-ink-3">{{ row.item.desc }}</span>
                  </td>
                  <td class="whitespace-nowrap px-4 py-3 tabular-nums text-ink-2">{{ t('admin.everyDayAt', { at: row.job.at }) }}</td>
                  <td class="px-4 py-3">
                    <template v-if="latest(row.job.task)">
                      <span class="block tabular-nums" :class="latest(row.job.task)!.ok ? 'text-ink-2' : 'text-red-600'">
                        {{ moment(latest(row.job.task)!.at) }} · {{ latest(row.job.task)!.ok ? t('admin.runOk') : latest(row.job.task)!.stopped ? t('admin.runStopped') : t('admin.runFailed') }}
                      </span>
                      <span v-if="latest(row.job.task)!.ok && outputText(latest(row.job.task)!)" class="block text-aux text-ink-3">
                        {{ outputText(latest(row.job.task)!) }}
                      </span>
                      <span v-else-if="!latest(row.job.task)!.ok" class="block text-aux text-red-600">{{ latest(row.job.task)!.reason }}</span>
                    </template>
                    <span v-else class="text-ink-3">{{ t('admin.neverRan') }}</span>
                    <span v-if="skippedToday[row.job.task]" class="block text-aux text-amber-700">{{ skippedToday[row.job.task] }}</span>
                  </td>
                  <td class="px-4 py-3">
                    <div class="flex items-center gap-1">
                      <span
                        v-for="c in cells(row.job.task)"
                        :key="c.day"
                        class="h-2.5 w-2.5 rounded-full"
                        :class="!c.run ? 'bg-line' : c.run.ok ? 'bg-green-500' : c.run.stopped ? 'bg-amber-400' : 'bg-red-500'"
                        :title="`${c.day} ${c.run ? (c.run.ok ? t('admin.runOk') : c.run.stopped ? t('admin.runStopped') : t('admin.runFailed')) : t('admin.runNever')}`"
                      />
                    </div>
                  </td>
                  <td class="px-4 py-3">
                    <label class="switch" :title="row.job.enabled ? t('admin.switchOffTitle') : t('admin.switchOnTitle')">
                      <input
                        type="checkbox"
                        :checked="row.job.enabled"
                        :disabled="toggling === row.job.task"
                        :aria-label="t('admin.switchAria', { name: jobName(row.job) })"
                        @change="toggleJob(row.job, ($event.target as HTMLInputElement).checked)"
                      />
                      <span class="track" />
                    </label>
                  </td>
                  <td class="px-4 py-3 text-right">
                    <button
                      class="btn-ghost !px-2 !py-1"
                      :disabled="!!running && running !== row.job.task"
                      :title="running === row.job.task ? t('admin.runningSeconds', { n: elapsed }) : t('admin.runNow')"
                      :aria-label="running === row.job.task ? t('admin.stop') : t('admin.runNow')"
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
          <p class="text-aux text-ink-3">{{ t('admin.manualTitle') }}</p>
          <div class="overflow-x-auto rounded-bento border border-line bg-surface">
            <table class="w-full text-left text-sm">
              <thead>
                <tr class="bg-surface-2">
                  <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colTask') }}</th>
                  <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colLastRun') }}</th>
                  <th class="px-4 py-3 font-medium text-ink-2">{{ t('admin.colLast7') }}</th>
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
                        {{ moment(latest(it.run!)!.at) }} · {{ latest(it.run!)!.ok ? t('admin.runOk') : latest(it.run!)!.stopped ? t('admin.runStopped') : t('admin.runFailed') }}
                      </span>
                      <span v-if="!latest(it.run!)!.ok" class="block text-aux text-red-600">{{ latest(it.run!)!.reason }}</span>
                    </template>
                    <span v-else class="text-ink-3">{{ t('admin.neverRan') }}</span>
                  </td>
                  <td class="px-4 py-3">
                    <div class="flex items-center gap-1">
                      <span
                        v-for="c in cells(it.run!)"
                        :key="c.day"
                        class="h-2.5 w-2.5 rounded-full"
                        :class="!c.run ? 'bg-line' : c.run.ok ? 'bg-green-500' : c.run.stopped ? 'bg-amber-400' : 'bg-red-500'"
                        :title="`${c.day} ${c.run ? (c.run.ok ? t('admin.runOk') : c.run.stopped ? t('admin.runStopped') : t('admin.runFailed')) : t('admin.runNever')}`"
                      />
                    </div>
                  </td>
                  <td class="px-4 py-3 text-right">
                    <button
                      class="btn-ghost !px-2 !py-1"
                      :disabled="!!running && running !== it.run"
                      :title="running === it.run ? t('admin.runningSeconds', { n: elapsed }) : t('admin.runNow')"
                      :aria-label="running === it.run ? t('admin.stop') : t('admin.runNow')"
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
          <p class="text-sm font-medium text-ink">{{ t('admin.selfCheck') }}</p>
          <ul class="mt-2 flex flex-col gap-1.5 text-aux leading-5 text-ink-3">
            <li v-if="unregistered.length">{{ t('admin.unregistered', { n: unregistered.length, list: unregistered.join(' · ') }) }}</li>
            <li v-for="it in brokenItems" :key="it.label">{{ it.label }}：{{ it.broken.join('；') }}</li>
            <li v-for="x in capExternal" :key="x.name">{{ x.name }} · {{ x.status }}：{{ x.desc }}</li>
          </ul>
        </section>
      </template>
    </template>
  </div>
</template>
