import { ref } from 'vue'
import { isDesktopClient } from './useAuth'

export interface UpdateAsset {
  id: string
  os: string
  arch: string
  fileName: string
  sizeText?: string
}

export interface UpdateInfo {
  currentVersion: string
  latestVersion: string
  hasUpdate: boolean
  downloadUrl: string
  asset: UpdateAsset | null
  checkedAt: string
}

export const updateInfo = ref<UpdateInfo | null>(null)
export const checkingUpdate = ref(false)
export const updateError = ref('')

let initialChecked = false

export async function checkForUpdates(force = false) {
  if (!isDesktopClient.value) return null
  if (checkingUpdate.value) return updateInfo.value
  if (!force && initialChecked && updateInfo.value) return updateInfo.value
  checkingUpdate.value = true
  updateError.value = ''
  try {
    const resp = await fetch('/__check-update', { cache: 'no-store' })
    const data = await resp.json().catch(() => null)
    if (!resp.ok || !data?.ok) {
      updateError.value = data?.error || '检查更新失败，请稍后重试'
      return null
    }
    initialChecked = true
    updateInfo.value = {
      currentVersion: String(data.currentVersion || ''),
      latestVersion: String(data.latestVersion || ''),
      hasUpdate: !!data.hasUpdate,
      downloadUrl: String(data.downloadUrl || ''),
      asset: data.asset || null,
      checkedAt: String(data.checkedAt || ''),
    }
    return updateInfo.value
  } catch {
    updateError.value = '网络连接失败，请检查网络后重试'
    return null
  } finally {
    checkingUpdate.value = false
  }
}

export function scheduleSilentUpdateCheck() {
  if (!isDesktopClient.value || initialChecked) return
  setTimeout(() => {
    void checkForUpdates(false)
  }, 4000)
}
