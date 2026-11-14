<script setup lang="ts">
/** 视频编辑器：稿子 → 配音 → 画面 → 小样 → 成片，五步在这一屏点完。
 *  界面只发指令与读状态，文件与渲染都在服务端那一头（scripts/film-project.mjs）。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  AudioLines as IconAudioLines,
  Clapperboard as IconClapperboard,
  Download as IconDownload,
  Images as IconImages,
  LayoutTemplate as IconLayout,
  LoaderCircle as IconLoaderCircle,
  Save as IconSave,
  Square as IconSquare,
  SquareArrowOutUpRight as IconStudio,
} from 'lucide-vue-next'
import FilmPlayer from './FilmPlayer.vue'
import { stopRunningJob } from '../data/store'
import { filmCall, seedToLines, toScript, type FilmJob, type FilmState } from '../lib/filmProject'
import { useToast } from '../lib/useToast'

const props = defineProps<{ slug: string; topic?: string; title?: string; seed?: string }>()
const { toast } = useToast()

const st = ref<FilmState | null>(null)
const job = ref<FilmJob | null>(null)
const text = ref('')
const saved = ref('')
const shots = ref<Record<number, { clip: string; inSec: number; note: string }>>({})
const busy = ref('')
const error = ref('')

const lines = computed(() => String(text.value || '').split('\n').map((s) => s.trim()).filter(Boolean))
const dirty = computed(() => text.value !== saved.value)
/** 时间轴是配音量出来的：稿子改了却没重配，画面还是按旧的一句句排 */
const stale = computed(() => !!st.value?.stale)
const running = computed(() => !!job.value?.running)
const pct = computed(() => (job.value && job.value.total ? `${Math.min(100, Math.round((job.value.now / job.value.total) * 100))}%` : '0%'))

const plain = (s: string) => String(s || '').replace(/\*/g, '')
const pad = (n: number) => String(n).padStart(2, '0')
/** 全片秒数与每一镜的画面种类：时间轴那一行只读这两个数 */
const total = computed(() => {
  const c = st.value?.cues || []
  return c.length ? c[c.length - 1].t1 : 0
})
const kindOf = (no: number) => st.value?.script.find((r) => r.no === no)?.kind || 'card'
/** 服务端给的是仓内路径（public/…），界面要的是站点根下的地址 */
const url = (f: string) => `/${String(f || '').replace(/^public\//, '')}`

function fill(next: FilmState | null) {
  if (!next) return
  st.value = next
  const rows = next.script.map((r) => r.text)
  const joined = rows.join('\n')
  if (text.value === saved.value || !next.script.length) {
    text.value = joined
    saved.value = joined
  }
  const map: Record<number, { clip: string; inSec: number; note: string }> = {}
  next.script.forEach((r) => { map[r.no] = { clip: r.clip || '', inSec: r.inSec || 0, note: r.note || '' } })
  shots.value = map
}

let timer: ReturnType<typeof setInterval> | undefined
function poll() {
  if (timer) clearInterval(timer)
  timer = setInterval(async () => {
    try {
      const r = await filmCall('state', { slug: props.slug })
      fill(r.state)
      job.value = r.job
      if (!r.job?.running) {
        clearInterval(timer)
        timer = undefined
        busy.value = ''
        if (r.job?.error) error.value = r.job.error
        else if (r.job?.kind === 'render') toast('成片已出', 'ok')
        else if (r.job?.kind === 'voice') toast('配音已好', 'ok')
      }
    } catch (e) {
      clearInterval(timer)
      timer = undefined
      busy.value = ''
      error.value = (e as Error).message
    }
  }, 1200)
}

async function act(kind: string, body: Record<string, unknown> = {}) {
  busy.value = kind
  error.value = ''
  try {
    const r = await filmCall(kind, { slug: props.slug, ...body })
    fill(r.state)
    job.value = r.job
    if (r.started) {
      poll()
      return
    }
    busy.value = ''
    if (kind === 'script') saved.value = text.value
  } catch (e) {
    busy.value = ''
    error.value = (e as Error).message
  }
}

async function boot() {
  busy.value = 'state'
  error.value = ''
  try {
    const r = await filmCall('state', { slug: props.slug })
    const fresh = !r.state.exists
    let seeded = ''
    if (fresh) {
      const init = await filmCall('init', { slug: props.slug, topic: props.topic, title: props.title })
      fill(init.state)
      job.value = init.job
      seeded = String((init.result as { seeded?: string })?.seeded || '')
    } else {
      fill(r.state)
      job.value = r.job
    }
    // 克隆那条爆款的口播已经在主稿里，init 会直接读它；只有它没读出来才退回这条作品的正文
    if (fresh && !seeded && props.seed) {
      const seedLines = seedToLines(props.seed)
      text.value = seedLines
      await act('script', { script: toScript(seedLines, {}) })
    }
    if (job.value?.running) poll()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    if (!running.value) busy.value = ''
  }
}

/** 挂素材、改起点、写角标都算改稿：存下去顺手重排一次画面，选完就能看到片子会怎么切 */
async function saveShots() {
  await act('script', { script: toScript(text.value, shots.value) })
  await act('build')
}

async function stop() {
  const r = await stopRunningJob('film')
  if (!r.ok) error.value = r.error || '没停下来'
}

/** 出这一版：稿子有改动先写进文件，再让服务端连着跑配音、画面、小样、成片，中间不用回来按第二回 */
async function make() {
  if (dirty.value) await act('script', { script: toScript(text.value, shots.value) })
  await act('make')
}

/** 交给 OpenFilm 编辑器手工调：服务端把这一支递过去，回一条带 key 的地址，开成新窗口就是那一支的编辑页 */
async function openStudio() {
  busy.value = 'studio'
  error.value = ''
  try {
    const r = await filmCall('studio', { slug: props.slug })
    const url = String((r.result as { url?: string })?.url || '')
    if (!url) throw new Error('OpenFilm 编辑器没回地址')
    window.open(url, '_blank', 'noopener')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = ''
  }
}

watch(() => props.slug, boot)
boot()
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <section class="card flex min-w-0 flex-col overflow-hidden !p-0">
    <header class="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
      <h2 class="text-sm font-semibold">视频编辑器</h2>
      <span v-if="st?.seconds" class="text-sm tabular-nums text-ink-3">{{ st.seconds }} 秒 · {{ lines.length }} 句</span>
      <span v-if="stale || dirty" class="chip">稿子改过</span>

      <div class="ml-auto flex shrink-0 items-center gap-1">
        <button class="btn-ghost !px-2 !py-1.5" :disabled="running || !!busy || !lines.length"
          aria-label="重新配音" title="重新配音" @click="act('voice')">
          <IconLoaderCircle v-if="busy === 'voice'" :size="15" class="animate-spin" />
          <IconAudioLines v-else :size="15" class="shrink-0" />
        </button>
        <button class="btn-ghost !px-2 !py-1.5" :disabled="running || !!busy || !st?.built || stale"
          aria-label="抽预览图" :title="stale ? '稿子改过了，先重新配音' : '抽预览图'" @click="act('stills')">
          <IconLoaderCircle v-if="busy === 'stills'" :size="15" class="animate-spin" />
          <IconImages v-else :size="15" class="shrink-0" />
        </button>
        <button class="btn-ghost !px-2 !py-1.5" :disabled="running || !!busy || !st?.built"
          :aria-label="st?.built ? '在 OpenFilm 编辑器里改' : '先排画面'" :title="st?.built ? '在 OpenFilm 编辑器里改' : '先排画面'"
          @click="openStudio">
          <IconLoaderCircle v-if="busy === 'studio'" :size="15" class="animate-spin" />
          <IconStudio v-else :size="15" class="shrink-0" />
        </button>
        <button class="btn btn-primary !px-3 !py-1.5 !text-[13px]" :disabled="running || !!busy || !lines.length"
          @click="make">
          <IconLoaderCircle v-if="busy === 'make'" :size="15" class="animate-spin" />
          <IconClapperboard v-else :size="15" class="shrink-0" />
          出这一版
        </button>
        <button v-if="running" class="btn !px-2 !py-1.5" :class="job?.kind && 'cursor-not-allowed opacity-50'"
          :aria-label="`停止${job?.label}`" :title="`停止${job?.label}`" @click="stop">
          <IconSquare :size="15" />
        </button>
      </div>
    </header>

    <div v-if="running" class="h-0.5 w-full bg-line" aria-hidden="true">
      <div class="h-0.5 bg-accent transition-[width] duration-300" :style="{ width: pct }" />
    </div>

    <div class="flex min-w-0 flex-col divide-y divide-line">
      <!-- 稿子：一行一句，念出来的顺序就是画面的顺序 -->
      <div class="p-4">
        <div class="mb-1.5 flex items-baseline justify-between gap-3">
          <h3 class="text-sm font-medium">稿子</h3>
          <button class="btn-ghost !px-2 !py-1" :disabled="!dirty || running || !!busy"
            aria-label="存稿并重排画面" title="存稿并重排画面" @click="act('script', { script: toScript(text, shots) })">
            <IconLoaderCircle v-if="busy === 'script'" :size="15" class="animate-spin" />
            <IconSave v-else :size="15" class="shrink-0" />
          </button>
        </div>
        <textarea v-model="text" rows="8" class="input w-full resize-y !px-3 !py-2.5 text-[15px] leading-7"
          placeholder="一行一句写下要念出来的话" />
      </div>

      <!-- 画面：每一镜挂哪段录屏、从第几秒起 -->
      <div v-if="st?.cues.length" class="min-w-0 p-4">
        <div class="mb-1.5 flex items-baseline justify-between gap-3">
          <h3 class="text-sm font-medium">画面</h3>
          <button class="btn-ghost !px-2 !py-1" :disabled="running || !!busy"
            aria-label="重排画面" title="重排画面" @click="act('build')">
            <IconLoaderCircle v-if="busy === 'build'" :size="15" class="animate-spin" />
            <IconLayout v-else :size="15" class="shrink-0" />
          </button>
        </div>
        <!-- 时间轴：一镜一段，宽度就是它在片子里占的秒数；挂了录屏的那几段涂紫 -->
        <div class="mb-2 flex h-6 w-full overflow-hidden rounded-md border border-line">
          <span v-for="c in st.cues" :key="c.no"
            :style="{ width: `${total ? ((c.t1 - c.t0) / total) * 100 : 0}%` }"
            class="flex min-w-0 items-center justify-center truncate border-r border-line/60 bg-surface-2 px-1 text-[11px] tabular-nums text-ink-3 last:border-r-0"
            :class="kindOf(c.no) === 'pip' && '!bg-accent-soft !text-accent'"
            :title="`${pad(c.no)} ${c.t0.toFixed(1)}–${c.t1.toFixed(1)}s`">{{ pad(c.no) }}</span>
        </div>
        <ul class="flex flex-col gap-1.5">
          <li v-for="c in st.cues" :key="c.no" class="flex min-w-0 items-center gap-2 text-sm">
            <span class="w-5 shrink-0 tabular-nums text-ink-3">{{ pad(c.no) }}</span>
            <span class="w-[5.5rem] shrink-0 tabular-nums text-ink-3">{{ c.t0.toFixed(1) }}–{{ c.t1.toFixed(1) }}s</span>
            <span class="min-w-0 flex-1 truncate text-ink-2" :title="plain(c.text)">{{ plain(c.text) }}</span>
            <select v-if="shots[c.no]" v-model="shots[c.no].clip" class="input w-40 shrink-0 !px-2 !py-1 text-sm"
              :disabled="running || !!busy" aria-label="挂哪段录屏" @change="saveShots">
              <option value="">不挂素材</option>
              <option v-for="k in st.clips" :key="k.id" :value="k.id">{{ k.id }} · {{ k.seconds }}s</option>
            </select>
            <input v-if="shots[c.no]" v-model.number="shots[c.no].inSec" type="number" step="0.1" min="0"
              class="input w-20 shrink-0 !px-2 !py-1 text-sm tabular-nums" :disabled="!shots[c.no].clip || running || !!busy"
              aria-label="从第几秒起" title="从第几秒起" @change="saveShots" />
            <input v-if="shots[c.no]" v-model="shots[c.no].note" class="input w-28 shrink-0 !px-2 !py-1 text-sm"
              :disabled="running || !!busy" placeholder="角标" aria-label="角标" @change="saveShots" />
          </li>
        </ul>
        <p v-if="!st?.clips.length" class="mt-2 text-sm leading-6 text-ink-3">录屏素材池是空的。</p>
      </div>

      <!-- 小样：一句一帧，对着稿子看画面有没有说错 -->
      <div class="p-4">
        <h3 class="mb-1.5 text-sm font-medium">逐句预览</h3>
        <div v-if="st?.stills.length" class="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2">
          <a v-for="s in st.stills" :key="s.no" :href="url(s.file)" target="_blank" rel="noopener"
            class="block overflow-hidden rounded-lg border border-line bg-surface-2 transition hover:border-line-strong">
            <img :src="url(s.file)" :alt="`第 ${pad(s.no)} 句预览`" loading="lazy" class="block aspect-[16/9] w-full object-cover" />
          </a>
        </div>
        <p v-else class="py-6 text-center text-sm text-ink-3">还没有预览图。</p>
      </div>

      <!-- 成片：出完就在这儿看，拖、逐帧都在播放器里 -->
      <div class="p-4">
        <div class="mb-1.5 flex items-baseline justify-between gap-3">
          <h3 class="text-sm font-medium">成片</h3>
          <span v-if="st?.film" class="text-sm tabular-nums text-ink-3">{{ st.film.seconds }} 秒</span>
          <a v-if="st?.film" :href="url(st.film.file)" download class="btn-ghost !px-2 !py-1"
            aria-label="下载成片" title="下载成片">
            <IconDownload :size="15" class="shrink-0" />
          </a>
        </div>
        <FilmPlayer v-if="st?.film" :src="url(st.film!.file)" />
        <p v-else class="py-6 text-center text-sm text-ink-3">还没有成片。</p>
        <p v-if="error || job?.error" class="mt-2 text-sm font-medium leading-5 text-red-700">{{ error || job?.error }}</p>
      </div>
    </div>
  </section>
</template>
