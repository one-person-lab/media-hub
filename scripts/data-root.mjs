
import { homedir } from 'node:os'
import { join } from 'node:path'


export function safeUserId(userId) {
  return String(userId || '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'anon'
}


export function userWorkspaceRoot(userId) {
  return join(dataRoot(), 'users', safeUserId(userId))
}


export function storeDir() {
  if (process.env.MEDIA_HUB_STORE_DIR) return process.env.MEDIA_HUB_STORE_DIR
  const root = process.env.MEDIA_HUB_DATA_ROOT
  if (root) return join(root, 'store')
  return join(homedir(), '.config', 'media-hub')
}


export function dataRoot() {
  if (process.env.MEDIA_HUB_DATA_ROOT) return process.env.MEDIA_HUB_DATA_ROOT
  return storeDir()
}

export function contentDir() {
  return join(dataRoot(), 'content')
}


export function resolveContentRoot(repoRoot) {
  if (process.env.MEDIA_HUB_DATA_ROOT) return contentDir()
  return join(repoRoot, 'content')
}

export function metricsDir() {
  return join(dataRoot(), 'metrics')
}


export function pgConfigured(env = process.env) {
  return Boolean(String(env.DATABASE_URL || '').trim())
}


export function cosConfigured(env = process.env) {
  return Boolean(
    String(env.COS_SECRET_ID || '').trim()
    && String(env.COS_SECRET_KEY || '').trim()
    && String(env.COS_BUCKET || '').trim()
    && String(env.COS_REGION || '').trim(),
  )
}

