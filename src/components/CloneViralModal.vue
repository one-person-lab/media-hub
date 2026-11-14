<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { products, productByName, selectableCardTemplates, holdSelfWrite, setHoldAutoRefresh, gotoStudio, settingsPanel } from '../data/store'
import { useToast } from '../lib/useToast'
import { errLine } from '../utils/failText'
import PlatformLogo from './PlatformLogo.vue'
import {
  Check as IconCheck,
  ChevronDown as IconChevronDown,
  ChevronLeft as IconChevronLeft,
  ChevronRight as IconChevronRight,
  CircleAlert as IconCircleAlert,
  Copy as IconCopy,
  ImageOff as IconImageOff,
  LoaderCircle as IconLoaderCircle,
  PenLine as IconPenLine,
  RotateCw as IconRotateCw,
  Settings2 as IconSettings2,
  WandSparkles as IconWandSparkles,
  X as IconX,
} from 'lucide-vue-next'

/** 一键同款：把选中的这一条拆成结构，换成我们自己的说法，出一版稿直接进创作台。
 *  左边看这条原本长什么样，右边是会影响产出的设定；发到哪个账号不在这里定（创作台新建那一版）。
 *  品牌是可选项：勾「不关联品牌」就是纯内容稿——不取品牌详情的事实、不写获取方式、结尾不给落地链接。 */
type Form = 'image' | 'video'

const props = defineProps<{
  source: {
    file: string
    title: string
    platform: string
    /** 采集卡的内容形态：video=视频笔记，image=图文。决定「出什么」默认选中哪一档 */
    format?: string
    author?: string
    likes?: string | null
    coverImage?: string
    images?: string[]
    /** 源片（public 下的 URL）：有它左边直接放片，不再翻页 */
    video?: string
  }
}>()
const emit = defineEmits<{ (e: 'close'): void }>()

type Step = 'config' | 'running' | 'ready' | 'failed'
type FailHint = { note: string; action: string; code: string }
const step = ref<Step>('config')
const progress = ref('')
const failHint = ref<FailHint>({ note: '', action: '', code: '' })
/** 模型没额度这类失败重试一百次也不会通，主按钮直接把人送到能改的那一屏 */
const isQuotaIssue = computed(() => failHint.value.code === 'llm_balance')
const saving = ref(false)

/** 失败文案只认服务端归好类的那一句：摘要 + 该做的下一步，服务商的原始异常留在日志里。
 *  没归上类的中文原话照旧显示，纯英文异常兜底成一句人话。 */
function setFail(o: { hint?: FailHint | null; error?: string } | null, fallback = '生成失败，请重试') {
  const h = o?.hint
  failHint.value = h?.note
    ? { note: errLine(h.note, fallback), action: h.action || '', code: h.code || '' }
    : { note: errLine(o?.error, fallback), action: '', code: '' }
  step.value = 'failed'
}

function openModelSettings() {
  settingsPanel.value = 'engine'
  emit('close')
}

interface Plan {
  source: { title: string; platform: string }
  structure: { hook: string; audience: string; pain: string; turn: string; evidence: string; cta: string; beats: { role: string; move: string; why: string }[] }
  mapping: { angle: string; avoid: string; beats: { role: string; mine: string }[] }
  versions: {
    image: { title: string; coverText: string; shortCopy: string; body: string[]; tags: string[]; firstComment: string; cta: string } | null
    video: { title: string; shots: { sec: number; visual: string; voice: string; subtitle: string }[]; voiceover: string; outro: string } | null
  }
  gates: { unverifiedClaims: string[]; needFacts: string[] }
  errors?: string[]
}
const plan = ref<Plan | null>(null)

const pick = ref({
  product: '',
  /** true=这一稿不关联品牌；product 为空且为 false 时交给后端按平台匹配默认品牌 */
  noBrand: false,
  form: (props.source.format === 'video' ? 'video' : 'image') as Form,
  goal: 'lead' as 'lead' | 'sale' | 'trust',
  fidelity: 'align' as 'align' | 'loose',
  /** 图卡模板 key；空 = 自动匹配（不出图卡的视频稿用不上） */
  template: '',
})

const FORMS: [Form, string][] = [['image', '图文'], ['video', '视频']]
const GOALS = [['lead', '引流'], ['sale', '变现'], ['trust', '涨粉']] as const
const FIDELITY = [
  ['align', '高度复刻', '段落顺序照它，案例换成我的'],
  ['loose', '轻度借鉴', '只学它为什么有效，段落自己重排'],
] as const

/* ==================== 品牌：下拉单选，自动匹配置顶、不关联品牌置底 ==================== */
const brandOpen = ref(false)
const brandOptions = computed(() => products.map((name) => ({ name, logo: productByName(name)?.logo || '' })))
const brandLabel = computed(() => (pick.value.noBrand ? '不关联品牌' : pick.value.product || '自动匹配'))
const brandLogo = computed(() => (pick.value.noBrand ? '' : productByName(pick.value.product)?.logo || ''))
const logoSrc = (path: string) => `/__chat-image?f=${encodeURIComponent(path)}`
function selectBrand(product: string, noBrand: boolean) {
  pick.value.product = product
  pick.value.noBrand = noBrand
  brandOpen.value = false
}

/* ==================== 图卡模板：常驻小画廊，选了就跟着这一稿走 ==================== */
const templateOptions = computed(() => selectableCardTemplates())
const templateLabel = computed(() =>
  templateOptions.value.find((t) => t.key === pick.value.template)?.label || '自动匹配',
)

/* ==================== 左栏：这条爆款本体 ==================== */
const clip = computed(() => props.source.video || '')
const pages = computed(() => {
  const list = (props.source.images || []).filter(Boolean)
  if (list.length) return list
  return props.source.coverImage ? [props.source.coverImage] : []
})
const page = ref(0)
const shownPage = computed(() => pages.value[Math.min(page.value, pages.value.length - 1)] || '')
const flip = (d: number) => { page.value = Math.max(0, Math.min(pages.value.length - 1, page.value + d)) }

/* ==================== 复制提示词：把这套设定交给本机 Agent 自己跑 ==================== */
const { toast } = useToast()

/** 复制出去的创作要求：给外部 Agent 看，一律用主流说法；每个发布账号各一版同名稿。 */
function clonePrompt(): string {
  const goalText = GOALS.find(([v]) => v === pick.value.goal)?.[1] || ''
  const fid = FIDELITY.find(([v]) => v === pick.value.fidelity) || FIDELITY[0]
  const isVideo = pick.value.form === 'video'
  const noBrand = pick.value.noBrand
  const brand = noBrand ? '' : pick.value.product.trim()
  const tplKey = !isVideo ? pick.value.template : ''
  const factCheck = noBrand
    ? '每版文案里没有品牌名、没有获取方式、没有一个带数字的效果说法'
    : '带数字的效果说法都在产品事实里找得到出处（系列编号、页数这类客观数字不算效果说法）'
  const head = [
    '你是这个自媒体仓库的创作助手。当前工作目录 = media-hub 仓库根。',
    '',
    `任务：照着下面这条爆款，给我写${isVideo ? '一条视频' : '一篇图文'}。先读原文，拆清楚它是怎么写的，再换成我们自己的说法，最后出能直接发的成品。`,
    '',
    `- 参考的采集卡：${props.source.file}（${props.source.platform}｜${props.source.title}）`,
    `- 做成：${isVideo ? '视频' : '图文'}`,
    ...(tplKey ? [`- 图卡模板：${tplKey}`] : []),
    `- 这一稿的目的：${goalText}`,
    `- 照着原文写到什么程度：${fid[1]}（${fid[2]}）`,
    `- 品牌：${noBrand ? '不关联品牌（纯内容：不出现品牌名，不写获取方式，结尾不给链接）' : brand || '自动匹配（按这一条爆款所在平台的默认品牌）'}`,
    '- 发布账号：config/accounts.json 里添加的全部账号，每个账号一份同名稿',
    '',
    '动笔前先读三份规则：content/Knowledge/创作规范.md 全文（卡面与文案的唯一规范）、content/Knowledge/00-定位.md、content/Knowledge/语气样本.md。本提示词与规范冲突时，以规范为准。',
    '',
    '步骤：',
    '1. 读采集卡：文件开头的 format / platform / analysis，和 ## 脚本 整段（视频是全程口播逐字稿，图文是每一页图上的文字按页序）。没有 ## 脚本 就先回原帖补取原文并写回卡里；后面拆和写都只认这份脚本，不要凭标题猜内容。',
    '2. 拆这条内容是怎么写的：卡上已有 analysis 拆解就以它为底、缺什么补什么，没有才从头拆。开头靠什么把人留住、说给谁听、戳哪个痛点、在哪里转折、拿什么当证据、结尾怎么引导，再按原文顺序逐段写「做什么 / 讲什么 / 为什么有效」。只写这条爆款自己做了什么，不要掺我的观点。',
    noBrand
      ? '3. 定主体与事实：这一稿不关联品牌＝本体，主体仍是来源对象；不出现任何品牌名与推广说法，不写获取方式，带数字的效果说法一个都不写，确实需要数据支撑的列成「要补的事实」并在内容里避开。视角与人群以 00-定位.md 为准。'
      : `3. 定主体与事实：品牌填了具体产品＝产品贴图，产品当主角，复刻的是原帖的结构与节奏，不是原帖的对象；读 config/products.json 里${brand ? `「${brand}」` : '自动匹配到的品牌'}的产品事实，只能用事实里给到的，没有的客户数、收入、效果、时间一律不许编，缺的列成「要补的事实」。视角与人群以 00-定位.md 为准。`,
  ]
  const titleRule = '标题沿用来源爆款标题，只去 #话题 与冒号式栏目冠名（如「外刊精读：」；系列名＋编号＋对象是标题本体，留着）；产品当主角或原标题撑不住正文时，从正文另起一条。各版标题保持一致，不要每版另起一句；标题 ≤20 字且不带 #话题。'
  const writeFiles = `作品卡写进 content/Projects/作品/，字段照同目录已有稿：- 状态：创作中、- 来源：这条爆款的标题、- 来源文件：${props.source.file}、- 选题自检、- 参考经验、- 品牌：${noBrand ? '留空' : brand || '自动匹配到的品牌名'}、- 内容形式：${isVideo ? '视频' : '图文'}、- 发布账号：全部账号 id，空格隔开（照 config/accounts.json 的 id，如「小红书 抖音 公众号」，不用顿号）。选题自检直接写四句话：这条内容和账号定位是什么关系；定位圈的人群认不认这个痛点；看完能带走一个什么具体动作或结论；和账号相信的东西冲不冲突。再给 config/accounts.json 里每个账号各写一份同名稿，分别放进 content/Projects/发布排期/<账号>/待发布/。各版文件名完全一致，工作台才认作同一条作品；只改内容，不要改文件名。字段和段落格式照同目录已有稿写，不要自己加字段。`
  const platformCopy = '小红书写完整稿：## 备忘录正文 放全部正文（结尾引导在正文末尾），## 话题标签、## 首评引导 各一段。其余各版各写自己发布页要发的那一段，正文段留空：抖音写 ## 抖音文案（≤3 行，钩子＋互动位），快手写 ## 快手文案，视频号写 ## 视频号文案（首行当标题，≤22 字符），公众号写 ## 贴图描述（不带话题）。各版按自己平台的说法重写，不是把一份稿复制几遍；标题字数、配乐、话题按 scripts/collect-note-core.mjs 里各平台的设置来。'
  const cardLine = tplKey
    ? `顶层 template 写「- 图卡模板：」那行的值（${tplKey}），按 config/card-templates.json 里这一条的 theme 和 layouts 给卡片写 theme、给每页写 layout；`
    : '顶层 template 留空，创作台会提示手选；'
  const writeBack = '8. 收尾写回：给采集卡 frontmatter 加 savedAt 与 convertedToTopic 两行（值写当天日期），灵感库才认这条已处理；文件与源图保留。'
  const body = isVideo
    ? [
        '4. 写视频稿：' + titleRule + '5–9 个分镜，每镜一行写成「秒数｜画面｜口播」，例：`1. 3s｜手机竖屏录屏，列表滚到第三条｜一个人做号，最怕的不是没内容，是不知道哪条值得做`；各镜口播连起来另起一段「### 口播全文」；最后一句单独作为结尾引导，落价值型落点，不写点赞/关注/收藏求互动。全片念下来 25–45 秒。',
        '5. 写进文件：' + writeFiles + '「### 分镜」和「### 口播全文」两段的格式必须照第 4 步——生成视频时只认这两段。' + platformCopy,
        '6. 视频交给 OpenFilm 生成（脚本是 scripts/film-project.mjs，两条命令跑完就有成片）：',
        '   node scripts/film-project.mjs init --slug <视频名> --topic <稿的相对路径>',
        '   node scripts/film-project.mjs make --slug <视频名>',
        '   视频名 = 作品卡文件名去掉 .md（中文留着）。init 把稿里的分镜画面与口播拆成一句一行；make 逐句配音、按真实时长排画面、生成成片到 public/videos/<视频名>.mp4，并把「视频素材：public/videos/<视频名>.mp4」写进稿里那一行（同行、全角冒号，格式别动）。',
        '7. 需要人接着调画面就跑 node scripts/film-project.mjs studio --slug <视频名>，它回一条带 key 的 OpenFilm 编辑器地址；不需要就跳过。',
        writeBack,
        '9. 交回前自查：标题 ≤20 字且不带 #话题；每镜口播一句念得完；每个账号目录下同名稿都在；' + factCheck + '；public/videos/<视频名>.mp4 真的存在。',
      ]
    : [
        '4. 写图文稿：' + titleRule + '小红书配文正文 3–6 段、≤1000 字（超了发布环节直接拦）；结尾引导写在正文末尾，落价值型落点（读者带走什么、今天能做什么），原帖结尾若是点赞/收藏/关注这类求互动，不照搬。话题、首评引导各一份。',
        '5. 写进文件：' + writeFiles + (tplKey ? `每版稿的「## 创作信息」里都加一行「- 图卡模板：${tplKey}」。` : '') + platformCopy,
        `6. 图片：写一份多页卡片 json 到 content/Projects/卡片/<作品名>.json，字段照该目录既有 json：{slug, product, brand, title, pages[]}——product 写品牌名（不关联品牌留空），brand 写统一署名「@醒醒老己 · 地球Online」。高度复刻先做视觉复刻：逐页看采集卡 sourceImages 的原帖图，每页 layout 按原帖那一页的角色选（封面 cover、清单 items、观点 points、步骤 steps、对照 split、金句 quote、收尾 closing），原帖几页就写几页，原帖封面配色搬进 theme.colors；封面构图照原帖，封面大字放第一页。卡面与正文不出现博主名、平台名、赞数，原脚本每页带的作者水印不抄。${cardLine}作品名就是作品卡文件名（不含 .md）。各版稿的最后一行都写：卡片数据：<作品名>.json（冒号用全角，文件名同一行）。`,
        '7. 生成图片：node scripts/run-ego.mjs scripts/render-cards.mjs --args --card content/Projects/卡片/<作品名>.json → public/cards/<作品名>/NN.png。渲染器自带机械核查（每页条数、出处、互动引导、AI 套话、本体禁产品词），报错就改完重跑；图片没生成出来不算完成。',
        writeBack,
        '9. 交回前自查：标题 ≤20 字且不带 #话题；每个账号目录下同名稿都在；' + factCheck + '；public/cards/<作品名>/ 下每一页 png 都在，渲染核查无报错。',
      ]
  return [
    ...head,
    ...body,
    '',
    '关于案例：客观事实、类比、机制、链条照着原文写；原作者的个人经历／个人案例一律不许搬，换成我们自己的或虚拟的案例（不写可被核对的硬数字、不冒充亲历）。',
    '关于语气：动笔前读 content/Knowledge/语气样本.md，照里面已发布稿子的说法校准——短句口语，不堆 emoji 和钩子词，不用书面套话；复刻时原帖的钩子原话、口语和节奏能留则留。',
  ].join('\n')
}

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(clonePrompt())
    toast('提示词已复制', 'ok')
  } catch {
    toast('复制没成功：浏览器没给剪贴板权限', 'fail')
  }
}

let timer: ReturnType<typeof setInterval> | null = null
function stop() { if (timer) clearInterval(timer); timer = null }
/** 这条管线要跑几分钟，中途别人写一条笔记就广播重建：不挂住整页刷新，弹层会在半道上被刷掉 */
setHoldAutoRefresh(true)
onBeforeUnmount(() => {
  stop()
  setHoldAutoRefresh(false)
})

async function start() {
  stop()
  failHint.value = { note: '', action: '', code: '' }
  plan.value = null
  const o = await fetch('/__clone', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: props.source.file, ...pick.value }),
  }).then((r) => r.json()).catch(() => ({ ok: false, error: '生成失败，请稍后重试' }))
  if (!o.ok) { setFail(o, '没能开始生成'); return }
  step.value = 'running'
  progress.value = '排队中…'
  timer = setInterval(async () => {
    try {
      const s = await (await fetch('/__clone')).json()
      const job = s.job
      if (!job) return
      if (job.running) { progress.value = job.progress || '生成中…'; return }
      stop()
      if (!job.ok) { setFail(job); return }
      plan.value = job.plan as Plan
      step.value = 'ready'
    } catch { /* 服务瞬断下一轮再问 */ }
  }, 3000)
}

async function save() {
  if (!plan.value || saving.value) return
  saving.value = true
  holdSelfWrite()
  const o = await fetch('/__clone', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ write: true }),
  }).then((r) => r.json()).catch(() => ({ ok: false, error: '生成失败，请稍后重试' }))
  saving.value = false
  if (!o.ok) { setFail(o, '没能存进创作台'); return }
  // 稿组和作品卡是这次刚写进文件的，客户端手上还是刷新前的数据；整页重载才认得到这条的短码。
  // 不动详情抽屉的 openId：它会改写 hash，把刚指过去的创作台深链顶掉。
  const topicKey = String(o.topicRel || '').split('/').pop()?.replace(/\.md$/, '') || ''
  if (topicKey) gotoStudio(topicKey)
  location.reload()
}

const image = computed(() => plan.value?.versions.image || null)
const film = computed(() => plan.value?.versions.video || null)
const draftTitle = computed(() => image.value?.title || film.value?.title || props.source.title)
</script>

<template>
  <Teleport to="body">
    <div v-dialog="'一键同款'" class="modal">
      <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
      <div class="card modal-card relative z-10" :class="step === 'failed' ? 'max-w-lg' : 'max-w-5xl'">
        <div class="flex shrink-0 items-center justify-between gap-3 px-6 pt-4 pb-2">
          <div class="flex min-w-0 items-center gap-2 text-sm font-medium">
            <IconWandSparkles :size="15" />
            一键同款
          </div>
          <button class="btn shrink-0 !px-2.5 !py-1" title="关闭（Esc）" aria-label="关闭" @click="emit('close')">
            <IconX :size="15" />
          </button>
        </div>

        <div class="modal-body px-6 pb-5">
          <!-- ① 设定：左看原片，右定产出 -->
          <div v-if="step === 'config'" class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
            <section class="flex min-w-0 flex-col gap-3">
              <div class="grid min-h-[380px] flex-1 place-items-center">
                <video
                  v-if="clip"
                  :src="clip"
                  controls
                  playsinline
                  preload="metadata"
                  class="max-h-[58vh] w-auto max-w-full rounded-xl bg-[#101014]"
                />
                <img v-else-if="shownPage" :src="shownPage" :alt="`第 ${page + 1} 页`" class="max-h-[58vh] w-auto max-w-full rounded-xl object-contain" />
                <div v-else class="flex flex-col items-center gap-2 text-ink-3">
                  <IconImageOff :size="28" />
                  <span class="text-sm">这条没存下原图</span>
                </div>
              </div>

              <div v-if="!clip && pages.length > 1" class="flex items-center justify-center gap-2">
                <button class="btn shrink-0 !px-2 !py-1" :disabled="page === 0" title="上一页" aria-label="上一页" @click="flip(-1)">
                  <IconChevronLeft :size="15" />
                </button>
                <button
                  v-for="(u, i) in pages"
                  :key="u"
                  class="size-1.5 shrink-0 rounded-full transition-colors"
                  :class="i === page ? 'bg-accent' : 'bg-line-strong hover:bg-ink-3'"
                  :title="`第 ${i + 1} 页`"
                  :aria-label="`看第 ${i + 1} 页`"
                  @click="page = i"
                />
                <button class="btn shrink-0 !px-2 !py-1" :disabled="page >= pages.length - 1" title="下一页" aria-label="下一页" @click="flip(1)">
                  <IconChevronRight :size="15" />
                </button>
              </div>

              <div class="mt-1">
                <p class="line-clamp-2 text-sm font-medium leading-6 text-ink">{{ source.title }}</p>
                <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-3">
                  <span class="flex items-center gap-1.5"><PlatformLogo :platform="source.platform" :size="14" />{{ source.platform }}</span>
                  <span v-if="source.author">{{ source.author }}</span>
                  <span v-if="source.likes" class="tabular-nums">{{ source.likes }} 赞</span>
                </div>
              </div>
            </section>

            <section class="flex min-w-0 flex-col gap-6">
              <div>
                <div class="mb-2 text-sm text-ink-3">内容形式</div>
                <div class="flex flex-wrap gap-2">
                  <button
                    v-for="[v, t] in FORMS"
                    :key="v"
                    class="opt"
                    :class="pick.form === v && 'is-selected'"
                    :aria-pressed="pick.form === v"
                    @click="pick.form = v"
                  >{{ t }}</button>
                </div>
              </div>

              <div v-if="pick.form === 'image'">
                <div class="mb-2 flex items-baseline justify-between gap-2">
                  <span class="text-sm text-ink-3">图卡模板</span>
                  <span class="truncate text-sm text-ink-3">{{ templateLabel }}</span>
                </div>
                <div class="hscroll flex gap-2 overflow-x-auto pb-2">
                  <button
                    class="tpl-tile shrink-0"
                    :class="!pick.template && 'is-selected'"
                    title="自动匹配"
                    aria-label="自动匹配图卡模板"
                    :aria-pressed="!pick.template"
                    @click="pick.template = ''"
                  >
                    <IconWandSparkles :size="18" class="text-ink-3" />
                    <span class="text-sm text-ink-3">自动</span>
                  </button>
                  <button
                    v-for="t in templateOptions"
                    :key="t.key"
                    class="tpl-tile shrink-0"
                    :class="pick.template === t.key && 'is-selected'"
                    :title="t.label"
                    :aria-label="`图卡模板：${t.label}`"
                    :aria-pressed="pick.template === t.key"
                    @click="pick.template = t.key"
                  >
                    <img
                      v-if="t.coverThumb || t.thumb?.url"
                      :src="t.coverThumb || t.thumb?.url"
                      :alt="t.label"
                      class="size-full object-cover object-top"
                      loading="lazy"
                    />
                    <IconImageOff v-else :size="18" class="text-ink-3" />
                    <span v-if="pick.template === t.key" class="tpl-check"><IconCheck :size="13" /></span>
                  </button>
                </div>
              </div>

              <div>
                <div class="mb-2 text-sm text-ink-3">内容目标</div>
                <div class="flex flex-wrap gap-2">
                  <button
                    v-for="[v, t] in GOALS"
                    :key="v"
                    class="opt"
                    :class="pick.goal === v && 'is-selected'"
                    :aria-pressed="pick.goal === v"
                    @click="pick.goal = v"
                  >{{ t }}</button>
                </div>
              </div>

              <div>
                <div class="mb-2 text-sm text-ink-3">复刻程度</div>
                <div class="flex flex-wrap gap-2">
                  <button
                    v-for="[v, t] in FIDELITY"
                    :key="v"
                    class="opt"
                    :class="pick.fidelity === v && 'is-selected'"
                    :aria-pressed="pick.fidelity === v"
                    @click="pick.fidelity = v"
                  >{{ t }}</button>
                </div>
              </div>

              <div>
                <div class="mb-2 text-sm text-ink-3">品牌</div>
                <div class="relative" @keydown.esc.stop.prevent="brandOpen = false">
                  <button
                    class="brand-trigger"
                    :class="brandOpen && 'is-open'"
                    aria-haspopup="listbox"
                    :aria-expanded="brandOpen"
                    @click="brandOpen = !brandOpen"
                  >
                    <img v-if="brandLogo" :src="logoSrc(brandLogo)" :alt="brandLabel" class="size-4 shrink-0 rounded object-contain" />
                    <IconWandSparkles v-else-if="!pick.noBrand && !pick.product" :size="15" class="shrink-0 text-ink-3" />
                    <span class="truncate">{{ brandLabel }}</span>
                    <IconChevronDown :size="13" class="ml-auto shrink-0 text-ink-3 transition-transform" :class="brandOpen && 'rotate-180'" />
                  </button>
                  <template v-if="brandOpen">
                    <div class="fixed inset-0 z-20" @click="brandOpen = false" />
                    <div
                      class="brand-menu absolute bottom-full left-0 right-0 z-30 mb-1 flex flex-col gap-0.5 rounded-lg border border-line bg-surface p-1.5 shadow-neo-lg"
                      role="listbox"
                      aria-label="品牌"
                    >
                      <button
                        class="seg w-full !justify-start !gap-2 !px-2.5 !py-1.5 text-sm"
                        :class="!pick.product && !pick.noBrand && 'is-selected'"
                        role="option"
                        :aria-selected="!pick.product && !pick.noBrand"
                        @click="selectBrand('', false)"
                      >
                        <IconWandSparkles :size="15" class="shrink-0 text-ink-3" />
                        <span class="truncate">自动匹配</span>
                        <IconCheck v-if="!pick.product && !pick.noBrand" :size="13" class="ml-auto shrink-0" />
                      </button>
                      <div class="brand-sep" />
                      <button
                        v-for="b in brandOptions"
                        :key="b.name"
                        class="seg w-full !justify-start !gap-2 !px-2.5 !py-1.5 text-sm"
                        :class="!pick.noBrand && pick.product === b.name && 'is-selected'"
                        role="option"
                        :aria-selected="!pick.noBrand && pick.product === b.name"
                        @click="selectBrand(b.name, false)"
                      >
                        <img v-if="b.logo" :src="logoSrc(b.logo)" :alt="b.name" class="size-4 shrink-0 rounded object-contain" />
                        <span class="truncate">{{ b.name }}</span>
                        <IconCheck v-if="!pick.noBrand && pick.product === b.name" :size="13" class="ml-auto shrink-0" />
                      </button>
                      <div class="brand-sep" />
                      <button
                        class="seg w-full !justify-start !gap-2 !px-2.5 !py-1.5 text-sm"
                        :class="pick.noBrand && 'is-selected'"
                        role="option"
                        :aria-selected="pick.noBrand"
                        @click="selectBrand('', true)"
                      >
                        <span class="truncate">不关联品牌</span>
                        <IconCheck v-if="pick.noBrand" :size="13" class="ml-auto shrink-0" />
                      </button>
                    </div>
                  </template>
                </div>
              </div>
            </section>
          </div>

          <!-- ② 生成中 -->
          <div v-else-if="step === 'running'" class="space-y-3 py-16 text-center">
            <IconLoaderCircle :size="28" class="mx-auto animate-spin text-ink-3" />
            <div class="text-sm font-medium text-ink-2">{{ progress }}</div>
          </div>

          <!-- ③ 失败：一句人话 + 该做的下一步，服务商原始异常只留在服务端日志 -->
          <div v-else-if="step === 'failed'" class="flex min-h-[260px] flex-col items-center justify-center gap-3 px-4 py-10 text-center">
            <div class="grid size-12 place-items-center rounded-full bg-red-50 text-red-700">
              <IconCircleAlert :size="22" />
            </div>
            <div class="text-[15px] font-medium text-ink">{{ failHint.note }}</div>
            <p v-if="failHint.action" class="max-w-sm text-sm leading-6 text-ink-2">{{ failHint.action }}</p>
          </div>

          <!-- ④ 预览：左边这条爆款的结构，右边我的版本 -->
          <template v-else-if="plan">
            <div class="grid gap-5 lg:grid-cols-[1fr_1.35fr]">
              <section class="space-y-3">
                <h3 class="text-sm font-medium text-ink">爆款结构</h3>
                <dl class="grid grid-cols-[3.5rem_1fr] gap-x-3 gap-y-2 text-sm">
                  <dt class="text-ink-2">留人</dt><dd class="leading-6">{{ plan.structure.hook || '—' }}</dd>
                  <dt class="text-ink-2">说给谁</dt><dd class="leading-6">{{ plan.structure.audience || '—' }}</dd>
                  <dt class="text-ink-2">痛点</dt><dd class="leading-6">{{ plan.structure.pain || '—' }}</dd>
                  <dt class="text-ink-2">结尾引导</dt><dd class="leading-6">{{ plan.structure.cta || '—' }}</dd>
                </dl>
                <ol class="space-y-2 text-sm">
                  <li v-for="(b, i) in plan.structure.beats" :key="i" class="rounded-lg bg-surface-2 p-3 leading-6">
                    <span class="font-medium text-ink">{{ i + 1 }}. {{ b.role }}</span>
                    <div class="text-ink-2">{{ b.move }}</div>
                    <div class="text-ink-3">{{ b.why }}</div>
                  </li>
                </ol>
                <p v-if="plan.mapping.avoid" class="rounded-lg border border-line p-3 text-sm leading-6 text-ink-3">
                  不搬：{{ plan.mapping.avoid }}
                </p>
              </section>

              <section class="space-y-3">
                <h3 class="text-sm font-medium text-ink">我的版本</h3>
                <p class="text-sm text-ink-3">切入：{{ plan.mapping.angle }}</p>
                <div class="rounded-lg border border-line p-4">
                  <div class="text-base font-medium text-ink">{{ draftTitle }}</div>
                  <div v-if="image?.coverText" class="mt-1 whitespace-pre-line text-sm leading-6 text-ink-2">{{ image.coverText }}</div>
                </div>
                <div v-if="image" class="space-y-2">
                  <p v-for="(para, i) in image.body" :key="i" class="whitespace-pre-wrap text-sm leading-7 text-ink-2">{{ para }}</p>
                  <p v-if="image.cta" class="rounded-lg bg-surface-2 p-3 text-sm leading-6 text-ink-2">{{ image.cta }}</p>
                  <p v-if="image.tags?.length" class="text-sm text-ink-3">{{ image.tags.join(' ') }}</p>
                </div>
                <ol v-if="film" class="space-y-1.5">
                  <li v-for="(s, i) in film.shots" :key="i" class="flex gap-2 text-sm leading-6">
                    <span class="w-10 shrink-0 tabular-nums text-ink-3">{{ s.sec }}s</span>
                    <span class="min-w-0 text-ink-2">{{ s.voice || s.visual }}</span>
                  </li>
                </ol>
                <p v-if="film?.outro" class="rounded-lg bg-surface-2 p-3 text-sm leading-6 text-ink-2">{{ film.outro }}</p>

                <p v-if="plan.gates.needFacts.length" class="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-800">
                  <IconCircleAlert :size="15" class="mt-0.5 shrink-0" />
                  <span class="min-w-0">要补的事实：{{ plan.gates.needFacts.join('；') }}</span>
                </p>
              </section>
            </div>
          </template>
        </div>

        <!-- 动作条：次要动作在左，复制提示词与主按钮永远在右 -->
        <div class="flex shrink-0 items-center gap-2 border-t border-line px-6 py-3">
          <button v-if="step === 'failed'" class="btn !px-3 !py-1.5" @click="step = 'config'">
            <IconRotateCw :size="15" />
            返回修改
          </button>
          <button v-else-if="plan" class="btn !px-3 !py-1.5" :disabled="saving" @click="start">
            <IconRotateCw :size="15" />
            换一版
          </button>
          <span class="flex-1" />
          <button class="btn shrink-0 !px-2.5 !py-1.5" title="复制提示词" aria-label="复制提示词" @click="copyPrompt">
            <IconCopy :size="15" />
          </button>
          <button v-if="step === 'failed' && isQuotaIssue" class="btn shrink-0 !px-2.5 !py-1.5" title="重新生成" aria-label="重新生成" @click="start">
            <IconRotateCw :size="15" />
          </button>

          <button v-if="step === 'config'" class="btn btn-primary !px-4 !py-1.5" @click="start">
            <IconWandSparkles :size="15" />
            开始生成
          </button>
          <button v-else-if="step === 'running'" class="btn btn-primary !px-4 !py-1.5" disabled>
            <IconLoaderCircle :size="15" class="animate-spin" />
            生成中…
          </button>
          <button v-else-if="step === 'failed' && isQuotaIssue" class="btn btn-primary !px-4 !py-1.5" @click="openModelSettings">
            <IconSettings2 :size="15" />
            打开模型设置
          </button>
          <button v-else-if="step === 'failed'" class="btn btn-primary !px-4 !py-1.5" @click="start">
            <IconRotateCw :size="15" />
            重新生成
          </button>
          <button v-else-if="plan" class="btn btn-primary !px-4 !py-1.5" :disabled="saving" @click="save">
            <IconPenLine :size="15" />
            {{ saving ? '进创作台…' : '进创作台' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* 选项只有一套语言：细边圆角 pill，选中交给全站统一的 .is-selected。
   模板小卡与它同宽同高同圆角，混排时不出现第二种控件形状。 */
.opt {
  border: var(--app-border-w) solid var(--app-line);
  border-radius: 9999px;
  padding: 0.375rem 0.875rem;
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
  color: var(--app-ink-2);
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.12s ease, border-color 0.12s ease;
}
.opt:hover {
  color: var(--app-ink);
  border-color: var(--app-line-strong);
}

/* 品牌下拉：触发器是一条带边框的字段行，菜单往上开（品牌是右栏最后一项，往下会被弹层底裁掉） */
.brand-trigger {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 0.5rem;
  border: var(--app-border-w) solid var(--app-line);
  border-radius: var(--app-radius-md);
  padding: 0.375rem 0.75rem;
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
  color: var(--app-ink-2);
  cursor: pointer;
  transition: color 0.12s ease, border-color 0.12s ease;
}
.brand-trigger:hover,
.brand-trigger.is-open {
  color: var(--app-ink);
  border-color: var(--app-line-strong);
}
.brand-menu {
  max-height: 320px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--app-line-strong) transparent;
}
.brand-menu::-webkit-scrollbar {
  width: 4px;
}
.brand-menu::-webkit-scrollbar-thumb {
  border-radius: 9999px;
  background: var(--app-line-strong);
}
.brand-menu::-webkit-scrollbar-track {
  background: transparent;
}
.brand-sep {
  height: var(--app-border-w);
  margin: 0.25rem 0.375rem;
  background: var(--app-line);
}

.tpl-tile {
  position: relative;
  display: flex;
  width: 4rem;
  height: 5rem;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  overflow: hidden;
  border: var(--app-border-w) solid var(--app-line);
  border-radius: var(--app-radius-md);
  background: var(--app-surface-2);
  cursor: pointer;
}
.tpl-tile:hover {
  border-color: var(--app-line-strong);
}

/* 模板条能横着滑，给一条常驻细轨，别让人以为只有眼前这四张 */
.hscroll {
  scrollbar-width: thin;
  scrollbar-color: var(--app-line-strong) transparent;
}
.hscroll::-webkit-scrollbar {
  height: 4px;
}
.hscroll::-webkit-scrollbar-thumb {
  border-radius: 9999px;
  background: var(--app-line-strong);
}
.hscroll::-webkit-scrollbar-track {
  background: transparent;
}
.tpl-check {
  position: absolute;
  right: 0.25rem;
  top: 0.25rem;
  display: grid;
  width: 1.125rem;
  height: 1.125rem;
  place-items: center;
  border-radius: 9999px;
  background: var(--app-accent);
  color: var(--app-surface);
}
</style>
