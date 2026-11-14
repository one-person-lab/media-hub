<script setup lang="ts">
/**
 * 客户端下载：网页版上唯一的分发获取方式。一个平台一张卡，一张卡一颗主按钮。
 * 清单与安装包都在服务端（config/downloads.json + release/），界面不写死任何下载地址或版本。
 * 没有可下载的包就只留一个兜底出口，不摆点了没反应的按钮。
 */
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { Download as IconDownload, MonitorDown as IconMonitorDown, X as IconX } from 'lucide-vue-next'
import { clientDownloadUrl, downloads } from '../data/store'
import { vDialog } from '../lib/useDialog'

const emit = defineEmits<{ close: [] }>()
const items = computed(() => downloads.value.filter((i) => i.available && i.url))
/** 一个平台一张卡：两个并排、三个一行，宽度跟着平台数走，不留半截空栏 */
const gridClass = computed(() =>
  items.value.length > 2 ? '!max-w-[1040px] sm:grid-cols-3'
    : items.value.length > 1 ? '!max-w-[720px] sm:grid-cols-2' : '',
)

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-dialog="'客户端下载'" class="modal modal--center z-[2110]" @click.self="emit('close')">
    <div class="card modal-card relative z-10 max-w-[1100px] !rounded-[20px]">
      <div class="relative flex h-14 shrink-0 items-center justify-center px-5">
        <span class="text-[15px] font-medium text-ink">客户端下载</span>
        <button
          class="btn-ghost absolute right-3 !h-9 !w-9 !rounded-[10px] !px-0 !py-0"
          aria-label="关闭" title="关闭" @click="emit('close')"
        >
          <IconX :size="18" />
        </button>
      </div>

      <div class="modal-body bg-surface-2/40 p-6">
        <div v-if="items.length" class="mx-auto grid max-w-[340px] gap-4" :class="gridClass">
          <div
            v-for="it in items" :key="it.id"
            class="flex flex-col items-center rounded-[16px] border border-line bg-surface px-6 py-8"
          >
            <div class="grid h-[88px] w-[88px] place-items-center rounded-[22px] border border-line bg-surface-2">
              <img src="/favicon.svg" alt="" class="h-14 w-14" />
            </div>
            <div class="mt-5 text-[15px] font-medium text-ink">Loop 创作者增长平台</div>
            <div class="mt-1.5 text-sm text-ink-2">{{ [it.minOS || it.os, it.arch].filter(Boolean).join(' · ') }}</div>
            <div class="mt-0.5 text-sm text-ink-3">
              {{ ['v' + it.version, it.sizeText].filter(Boolean).join(' · ') }}
            </div>
            <a
              :href="it.url" download
              class="btn btn-primary mt-6 flex h-11 w-full items-center justify-center gap-2 !rounded-full"
            >
              <IconDownload :size="15" />
              立即下载
            </a>
          </div>
        </div>

        <div v-else class="flex flex-col items-center py-12">
          <IconMonitorDown :size="28" class="text-ink-3" />
          <div class="mt-4 text-[15px] text-ink-2">安装包还没准备好</div>
          <a
            v-if="clientDownloadUrl" :href="clientDownloadUrl" target="_blank" rel="noopener"
            class="btn-ghost mt-3 !px-3 !py-1.5 text-sm"
          >
            去项目仓库
          </a>
        </div>
      </div>
    </div>
  </div>
</template>
