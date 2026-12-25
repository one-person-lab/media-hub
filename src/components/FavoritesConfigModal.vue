<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { errLine } from '../utils/failText'
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { PLATFORM_META, holdSelfWrite } from '../data/store'
import { CircleAlert as IconCircleAlert, CircleCheck as IconCircleCheck, LoaderCircle as IconLoaderCircle, Plus as IconPlus, X as IconX } from 'lucide-vue-next'
import PlatformLogo from './PlatformLogo.vue'


const { t } = useI18n()
const emit = defineEmits<{ (e: 'close'): void }>()

const loading = ref(true)
const saving = ref(false)
const msg = ref('')
const msgOk = ref(true)
const supported = ref<string[]>([])
const form = ref<{ albums: string[]; platforms: string[] }>({ albums: [], platforms: [] })
const saved = ref('')
const nameInput = ref('')

onMounted(async () => {
  try {
    const o = await (await fetch('/__favorites-config')).json()
    if (!o.ok) throw new Error(o.error || t('favoritesConfig.errReadShort'))
    supported.value = o.supportedPlatforms || []
    form.value = { albums: o.config.albums || [], platforms: o.config.platforms || [] }
    saved.value = JSON.stringify(form.value)
  } catch (e) {
    msg.value = errLine(e, t('favoritesConfig.errRead'))
    msgOk.value = false
  } finally {
    loading.value = false
  }
})

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

const platLabel = (p: string) => PLATFORM_META[p]?.label ?? p


function togglePlatform(p: string) {
  form.value.platforms = form.value.platforms.includes(p)
    ? form.value.platforms.filter((x) => x !== p)
    : [...form.value.platforms, p]
}


function addAlbum() {
  const t = nameInput.value.trim()
  if (!t) return
  if (!form.value.albums.includes(t)) form.value.albums.push(t)
  nameInput.value = ''
}
function removeAlbum(name: string) {
  form.value.albums = form.value.albums.filter((a) => a !== name)
}

const canSave = computed(() => !saving.value && !loading.value && form.value.albums.length > 0 && form.value.platforms.length > 0)

async function save() {
  saving.value = true
  msg.value = ''
  try {
    const o = await (await fetch('/__favorites-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ albums: form.value.albums, platforms: form.value.platforms }),
    })).json()
    if (!o.ok) throw new Error(o.error || t('favoritesConfig.errSaveShort'))
    saved.value = JSON.stringify(form.value)
    msg.value = t('favoritesConfig.saved')
    msgOk.value = true
    
    holdSelfWrite()
  } catch (e) {
    msg.value = errLine(e, t('favoritesConfig.errSave'))
    msgOk.value = false
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-dialog="t('favoritesConfig.dialogLabel')" class="modal">
    <div class="absolute inset-0 bg-black/35" @click="emit('close')" />
    <div class="card modal-card relative z-10 max-w-xl">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 class="text-[17px] font-semibold text-ink">{{ t('favoritesConfig.title') }}</h2>
        <button class="btn shrink-0 !px-2.5 !py-1" :title="t('favoritesConfig.closeEsc')" :aria-label="t('favoritesConfig.close')" @click="emit('close')">
          <IconX :size="15" />
        </button>
      </div>

      <div class="modal-body flex flex-col gap-6 px-5 py-5">
        <p v-if="loading" class="text-sm text-ink-2">{{ t('favoritesConfig.loading') }}</p>

        <template v-else>
          
          <section class="flex flex-col gap-2.5">
            <h3 class="text-section text-ink">{{ t('favoritesConfig.platforms') }}</h3>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="p in supported"
                :key="p"
                class="seg"
                :class="form.platforms.includes(p) && 'is-selected'"
                @click="togglePlatform(p)"
              >
                <PlatformLogo :platform="platLabel(p)" :size="14" />
                {{ platLabel(p) }}
              </button>
            </div>
          </section>

          
          <section class="flex flex-col gap-2.5">
            <div class="flex items-baseline gap-2">
              <h3 class="text-section text-ink">{{ t('favoritesConfig.albums') }}</h3>
              <span class="ml-auto font-metric text-aux tabular-nums text-ink-3">{{ form.albums.length }}</span>
            </div>
            <div class="rounded-inset border border-line bg-surface-2/50 p-3">
              <div class="flex flex-wrap gap-1.5">
                <span v-for="a in form.albums" :key="a" class="chip !pr-1.5">
                  {{ a }}
                  <button class="ml-0.5 font-medium text-ink-3 hover:text-red-600" :title="t('favoritesConfig.removeAlbum')" @click="removeAlbum(a)">×</button>
                </span>
                <span v-if="!form.albums.length" class="text-sm text-ink-3">{{ t('favoritesConfig.noAlbums') }}</span>
              </div>
              <div class="mt-3 flex gap-2">
                <input
                  v-model="nameInput"
                  class="input min-w-0 flex-1 !px-3 !py-1.5"
                  :placeholder="t('favoritesConfig.namePlaceholder')"
                  @keyup.enter="addAlbum"
                />
                <button class="btn btn-ghost shrink-0 !px-2.5" :disabled="!nameInput.trim()" @click="addAlbum">
                  <IconPlus :size="13" />
                  {{ t('favoritesConfig.add') }}
                </button>
              </div>
            </div>
          </section>
        </template>
      </div>

      <div v-if="!loading" class="flex shrink-0 flex-wrap items-center gap-3 border-t border-line px-5 py-3">
        <span v-if="msg" class="flex min-w-0 items-center gap-1.5 text-aux font-medium" :class="msgOk ? 'text-success' : 'text-red-600'">
          <component :is="msgOk ? IconCircleCheck : IconCircleAlert" :size="13" class="shrink-0" />
          <span class="min-w-0 truncate">{{ msg }}</span>
        </span>
        <button class="btn btn-primary ml-auto shrink-0 !px-3.5 !py-1.5" :disabled="!canSave" @click="save">
          <IconLoaderCircle v-if="saving" :size="13" class="animate-spin" />
          {{ saving ? t('favoritesConfig.saving') : t('favoritesConfig.save') }}
        </button>
      </div>
    </div>
  </div>
</template>
