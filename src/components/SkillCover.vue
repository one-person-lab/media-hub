<script setup lang="ts">
/**
 * 技能封面：一张设计过的海报卡，不摆原文截图、也不摆草稿纸稿（2026-11-07 改）。
 * 每条技能按自己做的事配一幅几何插画，底色按所属环节取一套色；新增技能按环节自动有封面，
 * 不用先攒素材。封面自带配色，跟主题皮肤无关——它是一张图，不是界面。
 */
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  label: string
  /** 所属环节，决定色系 */
  stage?: string
  /** 技能标识（能力清单的 ref 或 home），决定画哪幅插画 */
  skillKey?: string
  /** 详情里那块：字与插画跟着放大 */
  large?: boolean
}>(), { stage: '', skillKey: '', large: false })

type Palette = { bg: string; deep: string; glow: string; main: string; paper: string; line: string }
/** 四个环节四套皮：深底一束光 + 一支亮色，浅色主题下也当一张海报看 */
const PALETTES: Record<string, Palette> = {
  采集: { bg: '#3c2d17', deep: '#211809', glow: '#c9923f', main: '#f5c86e', paper: '#fbf2df', line: '#1b1408' },
  拆解: { bg: '#282654', deep: '#161431', glow: '#8880e4', main: '#b8b0ff', paper: '#f3f0ff', line: '#120f28' },
  创作: { bg: '#163b35', deep: '#0b2722', glow: '#4cae8d', main: '#8ce3bd', paper: '#eefbf4', line: '#081f1b' },
  模型: { bg: '#3f2138', deep: '#281324', glow: '#d176a8', main: '#f3acd9', paper: '#fff0f8', line: '#200d1c' },
}
const hash = (s: string) => {
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return h
}
const palette = computed<Palette>(() => {
  if (PALETTES[props.stage]) return PALETTES[props.stage]
  const all = Object.values(PALETTES)
  return all[hash(props.label || props.stage) % all.length]
})
const cssVars = computed(() => {
  const p = palette.value
  return {
    '--cv-bg': p.bg,
    '--cv-deep': p.deep,
    '--cv-glow': p.glow,
    '--cv-main': p.main,
    '--cv-paper': p.paper,
    '--cv-line': p.line,
    background: `radial-gradient(78% 82% at 82% 8%, ${p.glow}66, transparent 62%), radial-gradient(72% 76% at 4% 100%, ${p.deep}cc, transparent 72%), linear-gradient(158deg, ${p.bg}, ${p.deep})`,
  }
})

type Motif = 'scan' | 'layers' | 'write' | 'copy' | 'edit' | 'nodes' | 'shapes'
const motif = computed<Motif>(() => {
  const k = `${props.skillKey} ${props.label}`
  if (/capture-script|文字和语音|提取文字/.test(k)) return 'scan'
  if (/viral-teardown|内容拆解/.test(k)) return 'layers'
  if (/reverse-copy|文案写作/.test(k)) return 'write'
  if (/clone-viral-core|一键同款/.test(k)) return 'copy'
  if (/refine-core|改写选中/.test(k)) return 'edit'
  if (/llm-core|模型设置/.test(k)) return 'nodes'
  const byStage: Record<string, Motif> = { 采集: 'scan', 拆解: 'layers', 创作: 'write', 模型: 'nodes' }
  return byStage[props.stage] || 'shapes'
})
</script>

<template>
  <div class="cv" :class="large && 'cv-large'" :style="cssVars">
    <div class="cv-dots" />

    <div class="cv-top">
      <span class="cv-stage">{{ stage || '技能' }}</span>
      <span class="cv-mark"><i /><i /><i /></span>
    </div>

    <div class="cv-art">
      <svg viewBox="0 0 300 168" fill="none" role="img" :aria-label="label">
        <!-- 共用的底衬：光晕、虚线环、四角小十字 -->
        <circle cx="150" cy="82" r="66" class="f-aura" />
        <circle cx="150" cy="82" r="66" class="s-aura" />
        <path d="M26 30h10m-5-5v10M268 132h10m-5-5v10" class="s-spark" />

        <!-- 采集：把页面上的字与声音读出来 -->
        <g v-if="motif === 'scan'">
          <g transform="rotate(-7 122 84)">
            <rect x="63" y="27" width="124" height="116" rx="7" class="f-shadow" />
            <rect x="57" y="21" width="124" height="116" rx="7" class="f-paper s-line" />
            <rect x="73" y="42" width="70" height="7" rx="3.5" class="f-line" />
            <rect x="73" y="58" width="92" height="7" rx="3.5" class="f-line o-soft" />
            <rect x="73" y="74" width="82" height="7" rx="3.5" class="f-line o-soft" />
            <rect x="73" y="96" width="92" height="12" rx="3" class="f-main" />
            <rect x="73" y="116" width="54" height="6" rx="3" class="f-line o-soft" />
          </g>
          <path d="M188 34v-12h12M188 34h12M264 118v12h-12M264 118h-12" class="s-main" />
          <g class="f-main">
            <rect x="206" y="66" width="8" height="36" rx="4" />
            <rect x="220" y="52" width="8" height="64" rx="4" />
            <rect x="234" y="60" width="8" height="48" rx="4" />
            <rect x="248" y="72" width="8" height="24" rx="4" />
          </g>
          <path d="M198 132h76" class="s-dash" />
        </g>

        <!-- 拆解：一层层抽开看 -->
        <g v-else-if="motif === 'layers'">
          <rect x="58" y="27" width="112" height="92" rx="7" class="f-aura s-line" />
          <rect x="72" y="39" width="112" height="92" rx="7" class="f-shadow" />
          <rect x="86" y="33" width="112" height="92" rx="7" class="f-main s-line" />
          <rect x="104" y="55" width="112" height="92" rx="7" class="f-shadow" />
          <rect x="98" y="49" width="112" height="92" rx="7" class="f-paper s-line" />
          <rect x="114" y="66" width="62" height="7" rx="3.5" class="f-line" />
          <rect x="114" y="82" width="80" height="6" rx="3" class="f-line o-soft" />
          <rect x="114" y="96" width="70" height="6" rx="3" class="f-line o-soft" />
          <rect x="114" y="116" width="44" height="9" rx="4" class="f-main" />
          <circle cx="235" cy="96" r="26" class="f-deep s-main" />
          <path d="M254 115l18 18" class="s-main wide" />
          <path d="M225 96h20m-10-10v20" class="s-paper" />
          <path d="M216 44c14-10 30-12 44-6" class="s-dash" />
        </g>

        <!-- 写作：一张纸上落笔 -->
        <g v-else-if="motif === 'write'">
          <rect x="86" y="21" width="126" height="130" rx="8" class="f-shadow" />
          <rect x="80" y="15" width="126" height="130" rx="8" class="f-paper s-line" />
          <rect x="98" y="36" width="78" height="9" rx="4" class="f-line" />
          <rect x="98" y="56" width="90" height="6" rx="3" class="f-line o-soft" />
          <rect x="98" y="70" width="70" height="6" rx="3" class="f-line o-soft" />
          <rect x="98" y="90" width="90" height="14" rx="3" class="f-main" />
          <rect x="98" y="115" width="58" height="6" rx="3" class="f-line o-soft" />
          <g transform="rotate(38 224 108)">
            <rect x="214" y="42" width="20" height="98" rx="5" class="f-shadow" />
            <rect x="210" y="38" width="20" height="98" rx="5" class="f-main s-line" />
            <path d="M210 136h20l-10 18z" class="f-line" />
            <path d="M210 56h20" class="s-line thin" />
          </g>
          <path d="M44 44h10m-5-5v10M44 92h10m-5-5v10" class="s-spark" />
        </g>

        <!-- 一键同款：一份变两份 -->
        <g v-else-if="motif === 'copy'">
          <rect x="62" y="26" width="112" height="106" rx="8" class="f-shadow" />
          <rect x="56" y="20" width="112" height="106" rx="8" class="f-main s-line o-half" />
          <rect x="76" y="40" width="70" height="8" rx="4" class="f-deep o-half" />
          <rect x="76" y="58" width="56" height="6" rx="3" class="f-deep o-half" />
          <rect x="130" y="48" width="112" height="106" rx="8" class="f-shadow" />
          <rect x="124" y="42" width="112" height="106" rx="8" class="f-paper s-line" />
          <rect x="140" y="62" width="70" height="8" rx="4" class="f-line" />
          <rect x="140" y="80" width="80" height="6" rx="3" class="f-line o-soft" />
          <rect x="140" y="94" width="60" height="6" rx="3" class="f-line o-soft" />
          <rect x="140" y="116" width="52" height="10" rx="4" class="f-main" />
          <path d="M246 20v12m-6-6h12M258 140v10m-5-5h10" class="s-main" />
        </g>

        <!-- 改写：只动选中的那一段 -->
        <g v-else-if="motif === 'edit'">
          <rect x="64" y="24" width="172" height="120" rx="8" class="f-shadow" />
          <rect x="58" y="18" width="172" height="120" rx="8" class="f-paper s-line" />
          <rect x="76" y="38" width="92" height="8" rx="4" class="f-line" />
          <rect x="76" y="58" width="132" height="7" rx="3.5" class="f-line o-soft" />
          <rect x="70" y="74" width="148" height="22" rx="4" class="f-main o-half" />
          <rect x="76" y="81" width="112" height="7" rx="3.5" class="f-line" />
          <rect x="76" y="106" width="120" height="7" rx="3.5" class="f-line o-soft" />
          <rect x="76" y="122" width="64" height="6" rx="3" class="f-line o-soft" />
          <path d="M224 70v40" class="s-main wide" />
          <path d="M218 70h12M218 110h12" class="s-main" />
          <circle cx="248" cy="130" r="15" class="f-main s-line" />
          <path d="M242 130h12m-6-6v12" class="s-line thin" />
        </g>

        <!-- 模型：中心与四周连起来 -->
        <g v-else-if="motif === 'nodes'">
          <path d="M150 82L78 40M150 82l72-42M150 82l-64 52M150 82l64 52M150 82v-58" class="s-main thin" />
          <circle cx="150" cy="82" r="38" class="f-shadow" />
          <circle cx="146" cy="78" r="38" class="f-main s-line" />
          <circle cx="146" cy="78" r="14" class="f-deep" />
          <circle cx="146" cy="78" r="5" class="f-paper" />
          <g class="f-paper s-line">
            <circle cx="76" cy="38" r="12" />
            <circle cx="224" cy="38" r="12" />
            <circle cx="84" cy="136" r="12" />
            <circle cx="216" cy="136" r="12" />
            <circle cx="150" cy="22" r="10" />
          </g>
          <circle cx="264" cy="86" r="5" class="f-main" />
          <circle cx="36" cy="86" r="5" class="f-main" />
        </g>

        <!-- 兜底：纯几何构成，新增技能也不会空着 -->
        <g v-else>
          <rect x="78" y="40" width="96" height="96" rx="10" class="f-shadow" />
          <rect x="72" y="34" width="96" height="96" rx="10" class="f-main s-line" />
          <circle cx="192" cy="82" r="48" class="f-paper s-line" />
          <path d="M192 34a48 48 0 0 1 0 96z" class="f-deep" />
          <path d="M44 140h212" class="s-dash" />
          <path d="M252 22l8 8-8 8-8-8z" class="f-paper" />
        </g>
      </svg>
    </div>

    <div class="cv-bottom">
      <span class="cv-rule" />
      <p class="cv-title">{{ label }}</p>
    </div>
  </div>
</template>

<style scoped>
.cv {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  padding: 7% 8% 8%;
  color: var(--cv-paper);
  isolation: isolate;
}
.cv-dots {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(rgba(255, 255, 255, 0.16) 0.8px, transparent 1px);
  background-size: 13px 13px;
  opacity: 0.5;
  -webkit-mask-image: linear-gradient(130deg, #000, transparent 78%);
  mask-image: linear-gradient(130deg, #000, transparent 78%);
  pointer-events: none;
}
.cv-top,
.cv-art,
.cv-bottom { position: relative; z-index: 1; }

.cv-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: none;
}
.cv-stage {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.18em;
  opacity: 0.82;
}
.cv-mark { display: flex; align-items: center; gap: 4px; opacity: 0.75; }
.cv-mark i { width: 3px; height: 3px; border-radius: 50%; background: var(--cv-paper); }
.cv-mark i:last-child { width: 18px; height: 1px; border-radius: 0; background: var(--cv-main); }

.cv-art {
  display: flex;
  flex: 1;
  min-height: 0;
  align-items: center;
  justify-content: center;
  padding: 2% 0;
}
.cv-art svg {
  width: 100%;
  height: 100%;
  overflow: visible;
  transition: transform 0.5s cubic-bezier(0.22, 1, 0.36, 1);
}
.group:hover .cv-art svg { transform: scale(1.045) translateY(-2px); }

.cv-bottom { flex: none; }
.cv-rule { display: block; width: 26px; height: 2px; margin-bottom: 7px; background: var(--cv-main); }
.cv-title {
  max-width: 92%;
  font-size: 20px;
  font-weight: 650;
  line-height: 1.28;
  letter-spacing: -0.01em;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

/* 详情里那块 16:9，字与留白跟着放大 */
.cv-large { padding: 5% 6% 6%; }
.cv-large .cv-stage { font-size: 12px; }
.cv-large .cv-rule { width: 38px; height: 3px; margin-bottom: 10px; }
.cv-large .cv-title { font-size: 32px; }

/* SVG 的皮：颜色全部走封面的自定义属性，不随界面主题变 */
.f-paper { fill: var(--cv-paper); }
.f-main { fill: var(--cv-main); }
.f-line { fill: var(--cv-line); }
.f-deep { fill: var(--cv-deep); }
.f-shadow { fill: var(--cv-deep); opacity: 0.55; }
.f-aura { fill: var(--cv-main); opacity: 0.10; }
.o-soft { opacity: 0.34; }
.o-half { opacity: 0.55; }
.s-line { stroke: var(--cv-line); stroke-width: 2.4; stroke-linejoin: round; }
.s-main { stroke: var(--cv-main); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
.s-paper { stroke: var(--cv-paper); stroke-width: 2.6; stroke-linecap: round; }
.s-dash { stroke: var(--cv-main); stroke-width: 2; stroke-dasharray: 5 6; stroke-linecap: round; opacity: 0.75; }
.s-spark { stroke: var(--cv-main); stroke-width: 2; stroke-linecap: round; opacity: 0.7; }
.s-aura { stroke: var(--cv-main); stroke-width: 1; stroke-dasharray: 2 8; opacity: 0.28; }
.s-line.thin, .s-main.thin { stroke-width: 1.8; }
.s-main.wide { stroke-width: 4; }
</style>
