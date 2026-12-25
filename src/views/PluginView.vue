<script setup lang="ts">

import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { capItems, readings, articles, topics, isRemote, downloadOpen, downloads, workByTopic, STATUS_TEXT } from '../data/store'
import { useToast } from '../lib/useToast'
import { copyToClipboard } from '../utils/clipboard'
import { useReducedMotion } from '../lib/useReducedMotion'
import { Check as IconCheck, CircleCheck as IconCircleCheck, Copy as IconCopy, Download as IconDownload, ExternalLink as IconExternalLink, FolderOpen as IconFolderOpen, Layers as IconLayers, MoreHorizontal as IconMoreHorizontal, Puzzle as IconPuzzle, SquareTerminal as IconSquareTerminal, Target as IconTarget, Type as IconType } from 'lucide-vue-next'

const emit = defineEmits<{ (e: 'go', id: string): void }>()
const { t } = useI18n()
const { toast } = useToast()
const reduce = useReducedMotion()

const REPO = 'https://github.com/one-person-lab/media-hub'
const LOCAL = 'http://127.0.0.1:5173'


const agents = [
  { id: 'qoder', name: 'Qoder', logo: '/agents/qoder.svg', bleed: true, dir: '~/.qoder/skills/' },
  { id: 'claude-code', name: 'Claude Code', logo: '/agents/claude.svg', bleed: false, dir: '~/.claude/skills/' },
  { id: 'chatgpt', name: 'ChatGPT', logo: '/agents/chatgpt.svg', bleed: false, dir: '~/.codex/skills/' },
  { id: 'workbuddy', name: 'WorkBuddy', logo: '/agents/workbuddy.svg', bleed: true, dir: '~/.workbuddy/skills/' },
  { id: 'any', name: '', logo: '', bleed: false, dir: './.agents/skills/' },
]
const agent = ref(agents[0])
const displayName = (a: (typeof agents)[number]) => a.name || t('plugin.agentOther')
const agentName = computed(() => displayName(agent.value))

const heroAgents = agents.filter((a) => a.logo)
const mode = ref<'plugin' | 'cli'>('plugin')

const skillNames = 'viral-teardown、reverse-copy'

const skillLabel = (id: string) => capItems.value.find((i) => i.ref === id)?.label || id

const modes = [
  { id: 'plugin', label: 'Plugin', icon: IconPuzzle },
  { id: 'cli', label: 'CLI', icon: IconSquareTerminal },
] as const

const promptText = computed(() =>
  [
    t('plugin.prompt.intro'),
    '',
    t('plugin.prompt.clone', { repo: REPO }),
    t('plugin.prompt.skills', { skills: skillNames, dir: agent.value.dir }),
    t('plugin.prompt.dev', { local: LOCAL }),
    t('plugin.prompt.use'),
    '',
    t('plugin.prompt.done'),
  ].join('\n'))

const cliText = computed(() =>
  [
    `git clone ${REPO}.git`,
    'cd media-hub && npm install',
    `mkdir -p ${agent.value.dir} && cp -R .agents/skills/* ${agent.value.dir}`,
    `npm run dev   ${t('plugin.cliComment', { local: LOCAL })}`,
  ].join('\n'))


const torn = computed(() => readings.filter((r) => r.analysis))
const scripted = computed(() => readings.filter((r) => r.script))
const carded = computed(() => articles.filter((a) => (a.card?.urls.length ?? 0) > 0))
const readouts = computed(() => [
  { label: t('plugin.readoutCollected'), value: readings.length, unit: t('plugin.unitItem') },
  { label: t('plugin.readoutTorn'), value: torn.value.length, unit: t('plugin.unitItem') },
  { label: t('plugin.readoutScripted'), value: scripted.value.length, unit: t('plugin.unitItem') },
  { label: t('plugin.readoutCarded'), value: carded.value.length, unit: t('plugin.unitPost') },
])

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
async function copy(text: string) {
  try {
    await copyToClipboard(text)
    copied.value = true
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => (copied.value = false), 1800)
  } catch {
    toast(t('plugin.clipboardFail'), 'fail')
  }
}



const layerText = (raw: string, label: string) =>
  raw.replace(new RegExp(`^[①-⑤]?\\s*${label}\\s*[：:]\\s*`), '')

const teardownCard = computed(() => torn.value.find((r) => r.script) || torn.value[0] || null)
const cardSet = computed(() => carded.value.find((a) => (a.card?.urls.length ?? 0) >= 2) || null)
const cardUrls = computed(() => cardSet.value?.card?.urls ?? [])
const pickedTopic = computed(() => topics.find((t) => t.basis && t.analysis) || topics.find((t) => t.basis) || null)

const workRows = computed(workByTopic)

type Scenario = {
  id: string
  label: string
  icon: typeof IconLayers
  skill: string
  ask: string
  steps: string[]
  
  did: string
  
  chips: string[]
  result: { kind: 'layers' | 'images' | 'topic'; title: string }
};

const scenarios = computed<Scenario[]>(() => {
  const out: Scenario[] = [];
  const tc = teardownCard.value;
  if (tc?.analysis) {
    out.push({
      id: 'teardown',
      label: t('plugin.scenarios.teardown.label'),
      icon: IconLayers,
      skill: 'viral-teardown',
      ask: t('plugin.scenarios.teardown.ask', { title: tc.title }),
      steps: [
        t('plugin.scenarios.teardown.step1', { source: tc.source }),
        t('plugin.scenarios.teardown.step2'),
        t('plugin.scenarios.teardown.step3'),
      ],
      did: tc.analysis.subject ? layerText(tc.analysis.subject, t('plugin.scenarios.teardown.layers.subject')) : tc.excerpt,
      chips: [
        tc.platform,
        tc.likes ? t('plugin.scenarios.teardown.likes', { n: tc.likes }) : '—',
        tc.collects ? t('plugin.scenarios.teardown.collects', { n: tc.collects }) : '—',
        tc.script ? t('plugin.scenarios.teardown.scriptLines', { n: tc.script.split('\n').filter(Boolean).length }) : t('plugin.scenarios.teardown.scriptMissing'),
      ],
      result: { kind: 'layers', title: t('plugin.scenarios.teardown.resultTitle') },
    });
  }
  const c = cardSet.value;
  if (c?.card) {
    out.push({
      id: 'rewrite',
      label: t('plugin.scenarios.rewrite.label'),
      icon: IconType,
      skill: 'reverse-copy',
      ask: t('plugin.scenarios.rewrite.ask', { title: c.title }),
      steps: [
        t('plugin.scenarios.rewrite.step1'),
        t('plugin.scenarios.rewrite.step2'),
        t('plugin.scenarios.rewrite.step3', { n: c.card.pageCount }),
      ],
      did: c.copy || c.body.split('\n').find(Boolean) || '',
      chips: [c.account || t('plugin.scenarios.rewrite.noAccount'), STATUS_TEXT[c.status] ?? c.status, t('plugin.scenarios.rewrite.pagesReady', { n: c.card.urls.length })],
      result: { kind: 'images', title: t('plugin.scenarios.rewrite.resultTitle') },
    });
  }
  const p = pickedTopic.value;
  if (p) {
    const wr = workRows.value.get(p.id)
    out.push({
      id: 'favorites',
      label: t('plugin.scenarios.favorites.label'),
      icon: IconTarget,
      skill: t('plugin.scenarios.favorites.skill'),
      ask: t('plugin.scenarios.favorites.ask'),
      steps: [
        t('plugin.scenarios.favorites.step1', { total: readings.length, torn: torn.value.length }),
        t('plugin.scenarios.favorites.step2'),
        t('plugin.scenarios.favorites.step3'),
      ],
      did: p.judge || p.basis,
      chips: [wr?.stage ? STATUS_TEXT[wr.stage] : t('common.statusDraft'), p.platforms?.length ? p.platforms.join(' / ') : t('plugin.scenarios.favorites.noPlatform'), p.likes ? t('plugin.scenarios.favorites.likes', { n: p.likes }) : t('plugin.scenarios.favorites.noSourceData')],
      result: { kind: 'topic', title: t('plugin.scenarios.favorites.resultTitle') },
    });
  }
  return out;
})


const PANEL_H = 520;
const active = ref(0);
const wrap = ref<HTMLElement | null>(null);
let scroller: HTMLElement | null = null;


const splitLine = () => {
  const r = scroller?.getBoundingClientRect();
  return r ? r.top + r.height * 0.55 : window.innerHeight * 0.55;
};
const syncActive = () => {
  const el = wrap.value;
  if (!el || !pinned.value || !scenarios.value.length) return;
  const passed = splitLine() - el.getBoundingClientRect().top;
  const i = Math.min(scenarios.value.length - 1, Math.max(0, Math.floor(passed / PANEL_H)));
  if (i !== active.value) active.value = i;
};

onMounted(() => {
  scroller = wrap.value?.closest('main') ?? null;
  scroller?.addEventListener('scroll', syncActive, { passive: true });
  window.addEventListener('resize', syncActive);
  syncActive();
});
onBeforeUnmount(() => {
  scroller?.removeEventListener('scroll', syncActive);
  window.removeEventListener('resize', syncActive);
});

function jumpTo(i: number) {
  active.value = i;
  const el = wrap.value;
  if (!pinned.value || !scroller || !el) return;
  const top = scroller.scrollTop + el.getBoundingClientRect().top - splitLine() + (i + 0.5) * PANEL_H;
  scroller.scrollTo({ top, behavior: reduce.value ? 'auto' : 'smooth' });
}


const wide = ref(typeof window === 'undefined' ? true : window.innerWidth >= 1024);
const mq = typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)') : null;
const onWide = () => (wide.value = !!mq?.matches);
mq?.addEventListener('change', onWide);
onBeforeUnmount(() => mq?.removeEventListener('change', onWide));
const pinned = computed(() => wide.value);

const shown = computed(() => scenarios.value[active.value] ?? scenarios.value[0] ?? null);
const shownLayers = computed(() => {
  const a = teardownCard.value?.analysis;
  if (!a) return [];
  const keys = ['subject', 'hook', 'structure', 'emotion', 'mechanism'] as const;
  return keys
    .map((k) => ({ label: t(`plugin.scenarios.teardown.layers.${k}`), raw: a[k] }))
    .filter((l): l is { label: string; raw: string } => !!l.raw)
    .map(({ label, raw }) => ({ label, text: layerText(raw, label) }));
});
</script>

<template>
  <div class="pb-10">
    <div class="mx-auto flex max-w-[1150px] flex-col gap-12">
      
      <section class="flex flex-col items-center gap-4 pt-10 text-center">
        <div class="group flex h-[72px] items-center justify-center">
          <button
            v-for="(a, i) in heroAgents"
            :key="a.id"
            type="button"
            class="group/tile relative grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-line bg-surface shadow-neo transition-all duration-300 hover:z-20"
            :class="[
              i > 0 ? '-ml-3.5 group-hover:ml-1' : '',
              agent.id === a.id ? 'z-10 !border-ink ring-2 ring-ink/15' : '',
            ]"
            :style="{ transform: `rotate(${(i - 1.5) * 2.5}deg)` }"
            :aria-label="displayName(a)"
            @click="agent = a"
          >
            <img
              :src="a.logo"
              :alt="a.name"
              width="44"
              height="44"
              class="h-11 w-11 rounded-xl"
              :class="a.bleed ? 'object-cover' : 'object-contain p-2'"
            />
            <span class="pointer-events-none absolute left-1/2 top-[calc(100%+10px)] -translate-x-1/2 whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-2 opacity-0 shadow-neo transition-opacity duration-150 group-hover/tile:opacity-100">
              {{ displayName(a) }}
            </span>
          </button>
        </div>
        <div class="flex flex-col items-center gap-2.5">
          <h1 class="text-[28px] font-bold leading-tight text-ink">
            {{ t('plugin.heroTitle') }}
          </h1>
          <p class="max-w-[560px] text-sm leading-[22px] text-ink-3">
            {{ t('plugin.heroDesc1') }}
            <a :href="REPO" target="_blank" rel="noopener" class="text-accent underline-offset-2 hover:underline">{{ t('plugin.heroDescLink') }}</a>
          </p>
        </div>
      </section>

      
      <section class="rounded-bento border border-line bg-surface-2/70 p-1.5 shadow-neo">
        <div class="flex flex-wrap items-center justify-between gap-3 px-2.5 py-2">
          <div class="flex items-center gap-1.5">
            <button
              v-for="a in agents"
              :key="a.id"
              type="button"
              class="group/tile relative grid h-9 w-9 place-items-center rounded-xl border transition-colors hover:z-20"
              :class="agent.id === a.id ? 'border-ink bg-surface' : 'border-line bg-surface/60'"
              :aria-label="displayName(a)"
              @click="agent = a"
            >
              <img
                v-if="a.logo"
                :src="a.logo"
                :alt="a.name"
                width="28"
                height="28"
                class="h-7 w-7 rounded-lg"
                :class="a.bleed ? 'object-cover' : 'object-contain p-1'"
              />
              <IconMoreHorizontal v-else :size="18" class="text-ink-3" />
              <span class="pointer-events-none absolute left-1/2 top-[calc(100%+8px)] z-30 -translate-x-1/2 whitespace-nowrap rounded-lg border border-line bg-surface px-2 py-0.5 text-xs font-medium text-ink-2 opacity-0 shadow-neo transition-opacity duration-150 group-hover/tile:opacity-100">
                {{ displayName(a) }}
              </span>
            </button>
            <span class="ml-1.5 text-sm text-ink-2">{{ agentName }}</span>
          </div>
          <div class="flex items-center gap-1 rounded-xl bg-surface p-1">
            <button
              v-for="m in modes"
              :key="m.id"
              class="flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors"
              :class="mode === m.id ? 'bg-surface-2 text-ink' : 'text-ink-3 hover:text-ink'"
              @click="mode = m.id"
            >
              <component :is="m.icon" :size="15" />
              {{ m.label }}
            </button>
          </div>
        </div>

        <div class="rounded-inset bg-surface p-5 shadow-neo">
          <div class="grid gap-6 lg:grid-cols-[1fr_300px]">
            
            <div class="min-w-0">
              <div class="flex items-start gap-3">
                <span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink text-xs font-semibold text-white">1</span>
                <div class="min-w-0">
                  <h2 class="text-[15px] font-semibold text-ink">
                    {{ mode === 'plugin' ? t('plugin.step1Plugin', { agent: agentName }) : t('plugin.step1Cli') }}
                  </h2>
                  <p class="mt-0.5 text-sm leading-[21px] text-ink-3">
                    {{ mode === 'plugin' ? t('plugin.step1PluginDesc') : t('plugin.step1CliDesc') }}
                  </p>
                </div>
              </div>
              <div class="relative mt-3.5 rounded-xl border border-line bg-surface-2/60 p-4 pr-11">
                <button
                  class="absolute right-2.5 top-2.5 grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface text-ink-3 transition-colors hover:text-ink"
                  :title="mode === 'plugin' ? t('plugin.copyPromptTitle') : t('plugin.copyCliTitle')"
                  @click="copy(mode === 'plugin' ? promptText : cliText)"
                >
                  <IconCheck v-if="copied" :size="15" class="text-success" />
                  <IconCopy v-else :size="15" />
                </button>
                <pre class="m-0 overflow-x-auto whitespace-pre font-metric text-[12.5px] leading-[21px] text-ink-2">{{ mode === 'plugin' ? promptText : cliText }}</pre>
              </div>
            </div>

            
            <div class="min-w-0 lg:border-l lg:border-line lg:pl-6">
              <div class="flex items-start gap-3">
                <span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink text-xs font-semibold text-white">2</span>
                <div>
                  <h2 class="text-[15px] font-semibold text-ink">{{ t('plugin.step2Title') }}</h2>
                  <p class="mt-0.5 text-sm leading-[21px] text-ink-3">
                    {{ t('plugin.step2Desc') }}
                  </p>
                </div>
              </div>
              <dl class="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
                <div v-for="r in readouts" :key="r.label">
                  <dt class="text-aux text-ink-3">{{ r.label }}</dt>
                  <dd class="font-metric text-[19px] font-semibold leading-6 text-ink">{{ r.value }}<span class="ml-0.5 text-aux font-normal text-ink-3">{{ r.unit }}</span></dd>
                </div>
              </dl>
              <div class="mt-4 flex flex-col gap-2">
                <a
                  v-if="!isRemote" :href="LOCAL" target="_blank" rel="noopener"
                  class="btn-primary flex h-9 items-center justify-center gap-1.5 text-sm"
                >
                  <IconExternalLink :size="15" />
                  {{ t('plugin.openLocal') }}
                </a>
                <button
                  v-else-if="downloads.length" class="btn-primary flex h-9 items-center justify-center gap-1.5 text-sm"
                  @click="downloadOpen = true"
                >
                  <IconDownload :size="15" />
                  {{ t('plugin.downloadDesktop') }}
                </button>
                <p v-else class="text-aux leading-[20px] text-ink-3">{{ t('plugin.needDesktop') }}</p>
                <button class="btn-ghost flex h-9 items-center justify-center gap-1.5 text-sm" @click="emit('go', 'collect-guide')">
                  <IconFolderOpen :size="15" />
                  {{ t('plugin.collectPlugin') }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      
      <section v-if="scenarios.length" class="flex flex-col gap-9">
        <h2 class="text-center text-2xl font-medium text-ink">{{ t('plugin.scenariosTitle') }}</h2>

        <div ref="wrap" class="relative" :style="pinned ? { height: `${scenarios.length * PANEL_H}px` } : undefined">
          <div
            class="flex flex-col gap-9"
            :class="pinned ? 'sticky top-[calc(var(--station-tabs-h,0px)+16px)]' : ''"
          >
            <nav class="flex flex-wrap items-center justify-center gap-1.5 pr-[76px]">
              <button
                v-for="(s, i) in scenarios"
                :key="s.id"
                class="relative isolate flex h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-[15px] transition-colors"
                :class="i === active ? 'font-semibold text-ink' : 'text-ink-3 hover:text-ink-2'"
                @click="jumpTo(i)"
              >
                <span
                  v-if="i === active"
                  class="bg-surface-2 absolute inset-0 -z-10 rounded-full border border-line shadow-neo transition-all"
                />
                <component :is="s.icon" :size="18" class="shrink-0" />
                {{ s.label }}
              </button>
            </nav>

            <div
              v-if="shown"
              class="grid gap-1.5 lg:grid-cols-5"
              :class="pinned ? 'min-h-[460px] lg:h-[calc(100vh-var(--station-tabs-h,0px)-120px)]' : ''"
            >
              
              <div class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-bento border border-line bg-surface p-5 shadow-neo lg:col-span-3">
                <div class="flex shrink-0 items-center gap-2.5">
                  <img src="/favicon.svg" alt="" width="28" height="28" class="h-7 w-7 shrink-0" />
                  <span class="text-[15px] font-semibold text-ink">{{ t('nav.brand') }}</span>
                  <span class="chip !py-0.5 !text-aux">
                    <IconCircleCheck :size="13" class="text-green-700" />
                    {{ t('plugin.execVia', { skill: skillLabel(shown.skill) }) }}
                  </span>
                </div>

                <p class="mt-4 rounded-2xl bg-surface-2 px-4 py-3 text-sm leading-[22px] text-ink-2">
                  {{ shown.ask }}
                </p>

                <ol class="mt-4 flex flex-col gap-2.5">
                  <li
                    v-for="(s, i) in shown.steps"
                    :key="i"
                    class="reveal flex items-start gap-2 text-sm leading-[22px] text-ink-2"
                    :style="{ animationDelay: `${reduce ? 0 : 120 + i * 160}ms` }"
                  >
                    <IconCircleCheck :size="15" class="mt-[3px] shrink-0 text-accent" />
                    {{ s }}
                  </li>
                </ol>

                <div
                  class="reveal mt-4 rounded-xl border border-line bg-surface-2/60 p-4"
                  :style="{ animationDelay: `${reduce ? 0 : 120 + shown.steps.length * 160}ms` }"
                >
                  <p class="line-clamp-3 text-sm leading-[22px] text-ink-2">{{ shown.did }}</p>
                  <div class="mt-3 flex flex-wrap gap-1.5">
                    <span v-for="c in shown.chips" :key="c" class="chip !py-0.5 !text-aux">{{ c }}</span>
                  </div>
                </div>
              </div>

              
              <div class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-bento border border-line bg-surface-2/50 p-5 shadow-neo lg:col-span-2">
                <p class="flex shrink-0 items-center justify-center gap-1.5 text-sm font-medium text-ink-2">
                  <IconCircleCheck :size="15" class="text-green-700" />
                  {{ shown.result.title }}
                </p>

                
                <div v-if="shown.result.kind === 'layers'" class="mt-5 flex min-h-0 flex-col gap-3 overflow-hidden">
                  <div v-for="(l, i) in shownLayers" :key="l.label" class="reveal flex gap-2.5" :style="{ animationDelay: `${reduce ? 0 : 200 + i * 140}ms` }">
                    <span class="w-[52px] shrink-0 pt-[3px] text-aux font-medium text-ink-3">{{ l.label }}</span>
                    <p class="line-clamp-3 text-aux leading-[21px] text-ink-2">{{ l.text }}</p>
                  </div>
                  <p v-if="!shownLayers.length" class="mt-8 text-center text-sm text-ink-3">{{ t('plugin.noTornYet') }}</p>
                </div>

                
                <div v-else-if="shown.result.kind === 'images'" class="mt-5 flex min-h-0 flex-1 flex-col items-center gap-2.5 overflow-hidden">
                  <img
                    v-if="cardUrls[0]"
                    :src="cardUrls[0]"
                     :alt="t('plugin.misc.coverAlt')"
                    class="reveal h-[min(50vh,470px)] max-w-full shrink-0 rounded-lg border border-line object-contain shadow-neo"
                  />
                  <div class="reveal flex shrink-0 items-center gap-2" :style="{ animationDelay: `${reduce ? 0 : 260}ms` }">
                    <img
                      v-for="(u, i) in cardUrls.slice(1, 4)"
                      :key="u"
                      :src="u"
                      :alt="t('plugin.misc.pageAlt', { n: i + 2 })"
                      class="h-[68px] w-auto shrink-0 rounded border border-line object-cover"
                    />
                    <span v-if="cardUrls.length > 4" class="chip !py-0.5 !text-aux">{{ t('plugin.misc.totalPages', { n: cardUrls.length }) }}</span>
                  </div>
                  <p v-if="!cardUrls.length" class="mt-8 text-center text-sm text-ink-3">{{ t('plugin.noCardsYet') }}</p>
                </div>

                
                <div v-else class="mt-5 flex min-h-0 flex-col gap-3 overflow-hidden">
                  <div class="reveal rounded-xl border border-line bg-surface p-4">
                    <p class="line-clamp-2 text-sm font-medium leading-5 text-ink">{{ pickedTopic?.title }}</p>
                    <p class="mt-2 text-aux leading-[21px] text-ink-2">{{ t('plugin.whyPick') }}</p>
                    <p class="line-clamp-5 text-aux leading-[21px] text-ink-2">{{ pickedTopic?.basis }}</p>
                  </div>
                  <div class="reveal" :style="{ animationDelay: `${reduce ? 0 : 260}ms` }">
                    <button class="btn-ghost flex h-8 items-center gap-1.5 text-sm" @click="emit('go', 'favorites')">
                      <IconTarget :size="15" />
                      {{ t('plugin.goFavorites') }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
      <section v-else class="flex flex-col items-center gap-3 rounded-bento border border-dashed border-line-strong bg-surface-2/40 px-6 py-12 text-center">
        <h2 class="text-2xl font-medium text-ink">{{ t('plugin.emptyTitle') }}</h2>
        <button class="btn mt-1" @click="emit('go', 'inspiration')">{{ t('plugin.emptyGo') }}</button>
      </section>

      
      <section class="dots relative flex flex-col items-center gap-5 overflow-hidden pb-24 pt-20 text-center">
        <h2 class="text-2xl font-semibold leading-snug text-ink">{{ t('plugin.ctaTitle') }}</h2>
        <a
          :href="REPO" target="_blank" rel="noopener"
          class="flex h-12 items-center gap-1.5 rounded-full bg-ink px-6 text-base font-medium text-white transition-opacity hover:opacity-85"
        >
          {{ t('plugin.ctaRepo') }}
          <IconExternalLink :size="18" />
        </a>
      </section>
    </div>
  </div>
</template>

<style scoped>
/* 演示面板按滚动进度逐条露出来；关掉动效时直接全显（全局 reduce 规则会把时长压掉） */
.reveal {
  animation: rise 0.5s ease both;
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}

/* 收尾那段点阵：CSS 画的，不引第三方粒子库 */
.dots::before {
  content: '';
  position: absolute;
  inset: -20% -10%;
  background-image: radial-gradient(currentColor 1px, transparent 1.4px);
  background-size: 22px 22px;
  color: var(--app-line-strong);
  opacity: 0.5;
  animation: drift 26s linear infinite;
}
@keyframes drift {
  to {
    transform: translate3d(22px, 22px, 0);
  }
}
</style>
