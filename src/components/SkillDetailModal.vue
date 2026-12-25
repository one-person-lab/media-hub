<script setup lang="ts">

import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ChevronLeft as IconLeft, ChevronRight as IconRight,
  Check as IconCheck, CircleAlert as IconWarn, Copy as IconCopy, X as IconX,
} from 'lucide-vue-next'
import SkillCover from './SkillCover.vue'
import { vDialog } from '../lib/useDialog'
import { useToast } from '../lib/useToast'
import { copyToClipboard } from '../utils/clipboard'

interface SkillItem {
  label: string
  desc: string
  stage: string
  model?: string
  ref?: string
  home?: string
  status?: string
}
const props = defineProps<{ items: SkillItem[]; current: string }>()
const emit = defineEmits<{
  close: []
  select: [label: string]
  filter: [stage: string]
  go: [id: string]
}>()
const { t } = useI18n()
const { toast } = useToast()

const idx = computed(() => props.items.findIndex((i) => i.label === props.current))
const skill = computed<SkillItem>(() => props.items[idx.value] || props.items[0])
const at = (d: number) => props.items[(idx.value + d + props.items.length) % props.items.length]
const prev = computed(() => at(-1))
const next = computed(() => at(1))
const dots = computed(() => props.items.slice(0, 9))
const stages = computed(() => [...new Set(props.items.map((i) => i.stage))].slice(0, 4))

const brief = ref('')
watch(() => props.current, () => (brief.value = ''))

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

const promptCopied = ref(false)
let promptCopiedTimer: ReturnType<typeof setTimeout> | undefined

async function copyPrompt(goChat: boolean) {
  const s = skill.value
  const cmd = `用「${s.label}」这份技能：${s.desc}${brief.value.trim() ? `\n这次要做：${brief.value.trim()}` : ''}\n先把 .agents/skills/${s.ref || ''}/SKILL.md 读一遍再动手，结果写进原来的文件。`
  try {
    await copyToClipboard(cmd)
    if (goChat) {
      
      toast(t('skillDetail.toastCopied'))
      emit('go', 'chat')
      return
    }
    promptCopied.value = true
    clearTimeout(promptCopiedTimer)
    promptCopiedTimer = setTimeout(() => (promptCopied.value = false), 1800)
  } catch {
    toast(t('skillDetail.toastCopyFail'), 'fail')
  }
}

</script>

<template>
  <Teleport to="body">
    <div v-dialog="t('skillDetail.dialogLabel')" class="dk-overlay" @click.self="emit('close')">
      <div v-if="skill" class="dk-modal">
        
        <div class="dk-left">
          <div class="dk-stage">
            <button
              type="button" class="dk-card dk-card-prev" :aria-label="t('skillDetail.prevOf', { name: prev.label })" :title="prev.label"
              @click="emit('select', prev.label)"
            >
              <SkillCover :label="prev.label" :stage="prev.stage" :skill-key="prev.ref || prev.home || ''" />
            </button>
            <div class="dk-card dk-card-main">
              <SkillCover :label="skill.label" :stage="skill.stage" :skill-key="skill.ref || skill.home || ''" />
            </div>
            <button
              type="button" class="dk-card dk-card-next" :aria-label="t('skillDetail.nextOf', { name: next.label })" :title="next.label"
              @click="emit('select', next.label)"
            >
              <SkillCover :label="next.label" :stage="next.stage" :skill-key="next.ref || next.home || ''" />
            </button>
          </div>

          <div class="dk-pager">
            <button type="button" class="dk-nav" :aria-label="t('skillDetail.prev')" :title="t('skillDetail.prev')" @click="emit('select', prev.label)">
              <IconLeft :size="15" />
            </button>
            <span class="dk-dots">
              <button
                v-for="d in dots" :key="d.label" type="button"
                class="dk-dot" :class="d.label === skill.label && 'dk-on'"
                :aria-label="t('skillDetail.viewOf', { name: d.label })" :title="d.label"
                @click="emit('select', d.label)"
              />
            </span>
            <button type="button" class="dk-nav" :aria-label="t('skillDetail.next')" :title="t('skillDetail.next')" @click="emit('select', next.label)">
              <IconRight :size="15" />
            </button>
          </div>
        </div>

        
        <div class="dk-right">
          <div class="dk-head">
            <button type="button" class="dk-back" :aria-label="t('skillDetail.back')" :title="t('skillDetail.back')" @click="emit('close')">
              <IconLeft :size="18" />
            </button>
            <h2>{{ skill.label }}</h2>
          </div>
          <button type="button" class="dk-close" :aria-label="t('skillDetail.close')" :title="t('skillDetail.closeEsc')" @click="emit('close')">
            <IconX :size="18" />
          </button>

          <div class="dk-fields">
            <div class="dk-field">
              <div class="dk-label">{{ t('skillDetail.stageLabel') }}</div>
              <div class="dk-chips">
                <button
                  v-for="s in stages" :key="s" type="button"
                  class="dk-chip" :class="s === skill.stage && 'dk-on'"
                  :aria-pressed="s === skill.stage"
                  @click="s === skill.stage || emit('filter', s)"
                >{{ s }}</button>
              </div>
            </div>

            <div class="dk-field">
              <div class="dk-label">{{ t('skillDetail.descLabel') }}</div>
              <div class="dk-box">{{ skill.desc }}</div>
            </div>

            <div class="dk-field">
              <div class="dk-label">{{ t('skillDetail.modelLabel') }}</div>
              <div class="dk-box">{{ skill.model || t('skillDetail.modelDefault') }}</div>
            </div>

            <div class="dk-field">
              <div class="dk-label">{{ t('skillDetail.briefLabel') }} <span class="dk-optional">{{ t('skillDetail.briefOptional') }}</span></div>
              <input v-model="brief" class="dk-input" maxlength="60" :placeholder="t('skillDetail.briefPlaceholder')" />
            </div>

            <p v-if="skill.status !== 'ok'" class="dk-warn">
              <IconWarn :size="15" />{{ t('skillDetail.missingWarn') }}
            </p>
          </div>

          <div class="dk-actions">
            <button type="button" class="dk-btn dk-btn-secondary" @click="copyPrompt(false)">
              <IconCheck v-if="promptCopied" :size="15" class="text-success" /><IconCopy v-else :size="15" />{{ promptCopied ? t('skillDetail.copied') : t('skillDetail.copyPrompt') }}
            </button>
            <button type="button" class="dk-btn dk-btn-primary" @click="copyPrompt(true)">
              {{ t('skillDetail.useSkill') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.dk-overlay {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(244, 246, 249, 0.74);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}
.dk-modal {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: minmax(0, 1fr);
  width: min(948px, 94vw);
  height: min(537px, 88vh);
  overflow: hidden;
  border-radius: 24px;
  background: #f6f7fa;
  box-shadow: 0 0 2px rgba(0, 0, 0, 0.08), 0 24px 64px rgba(17, 24, 39, 0.14);
  color: #1c1d1e;
  font-size: 14px;
}
/* grid 行不许被内容撑开：撑开会把两栏底部的按钮与轮播条一起顶出圆角外 */
.dk-left, .dk-right { min-height: 0; }

/* 左：封面的三卡叠放与胶囊轮播条 */
.dk-left {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  padding: 48px 24px 28px;
  background: #f6f7fa;
}
.dk-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 357px;
}
.dk-card {
  position: absolute;
  width: 214px;
  height: 285px;
  overflow: hidden;
  padding: 0;
  border: 0;
  border-radius: 16px;
  background: #f3f3f3;
  box-shadow: 0 0 1px rgba(0, 0, 0, 0.25), 0 12px 28px rgba(0, 0, 0, 0.1);
  text-align: left;
}
.dk-card-prev, .dk-card-next { cursor: pointer; opacity: 0.92; z-index: 1; }
.dk-card-prev { transform: translateX(-152px) scale(0.88); }
.dk-card-next { transform: translateX(152px) scale(0.88); }
.dk-card-prev:hover, .dk-card-next:hover { opacity: 1; }
.dk-card-main { z-index: 2; box-shadow: 0 0 1px rgba(0, 0, 0, 0.25), 0 18px 36px rgba(0, 0, 0, 0.16); }
.dk-pager {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  margin-top: auto;
  padding: 4px;
  border-radius: 99px;
  background: rgba(0, 31, 92, 0.06);
}
.dk-nav {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 0;
  border-radius: 99px;
  background: transparent;
  color: #5c6068;
  cursor: pointer;
}
.dk-nav:hover { background: rgba(255, 255, 255, 0.85); }
.dk-dots { display: flex; align-items: center; gap: 5px; padding: 0 6px; }
.dk-dot {
  width: 5px;
  height: 5px;
  padding: 0;
  border: 0;
  border-radius: 99px;
  background: #c9ced8;
  cursor: pointer;
  transition: all 0.15s ease;
}
.dk-dot.dk-on { width: 7px; height: 7px; background: #1c1d1e; }

/* 右：字段与动作。间距压到刚好装进 537px，不靠滚动把最后一个输入框切成半截 */
.dk-right {
  position: relative;
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 24px 30px 20px 32px;
  background: #fff;
}
.dk-head {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 28px;
  margin-bottom: 18px;
}
/* 站内深色主题的 h2 是浅字，压在白底上会消失：这里把颜色钉死 */
.dk-head h2 { font-size: 16px; font-weight: 600; color: #1c1d1e; }
.dk-back {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 0;
  background: transparent;
  color: #1c1d1e;
  cursor: pointer;
}
.dk-close {
  position: absolute;
  top: 16px;
  right: 20px;
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  border: 0;
  border-radius: 99px;
  background: #f3f5f7;
  color: #1c1d1e;
  cursor: pointer;
}
.dk-close:hover { background: #e9ecf1; }
.dk-fields { flex: 1; min-height: 0; overflow-y: auto; padding-right: 2px; }
.dk-field { margin-bottom: 12px; }
.dk-label {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 600;
}
.dk-optional { font-size: 12px; font-weight: 400; color: #aaadb2; }
.dk-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.dk-chip {
  height: 40px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: #f3f5f7;
  color: #1c1d1e;
  font-size: 14px;
  cursor: pointer;
}
.dk-chip.dk-on { background: #f1f8ff; border-color: rgba(50, 135, 255, 0.3); }
.dk-box, .dk-input {
  width: 100%;
  min-height: 44px;
  padding: 11px 14px;
  border: 0;
  border-radius: 12px;
  background: #f6f7f9;
  color: #4a4d52;
  font-size: 14px;
  line-height: 1.6;
}
.dk-input::placeholder { color: #aaadb2; }
.dk-input:focus { outline: none; box-shadow: 0 0 0 2px rgba(50, 135, 255, 0.25); }
.dk-warn { display: flex; align-items: center; gap: 6px; font-size: 13px; color: #d0302b; }
.dk-actions { display: flex; gap: 10px; padding-top: 8px; }
.dk-btn {
  display: inline-flex;
  height: 44px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 0;
  border-radius: 12px;
  font-size: 14px;
  cursor: pointer;
}
.dk-btn-secondary { width: 128px; background: #f3f5f7; color: #6b6f76; }
.dk-btn-secondary:hover { background: #e9ecf1; }
.dk-btn-primary { flex: 1; background: #1c1d1f; color: #fff; }
.dk-btn-primary:hover { background: #33363a; }

@media (max-width: 760px) {
  .dk-modal { grid-template-columns: 1fr; height: auto; max-height: 92vh; }
  .dk-left { height: 230px; padding: 16px; }
  .dk-stage { height: 180px; }
  .dk-card { width: 132px; height: 176px; }
  .dk-card-prev { transform: translateX(-96px) scale(0.86); }
  .dk-card-next { transform: translateX(96px) scale(0.86); }
  .dk-right { min-height: 420px; padding: 24px 20px 18px; }
}
</style>
