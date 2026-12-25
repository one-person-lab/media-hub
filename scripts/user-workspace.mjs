
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveContentRoot, userWorkspaceRoot } from './data-root.mjs'

const store = new AsyncLocalStorage()

export { userWorkspaceRoot, safeUserId } from './data-root.mjs'


export function resolveWorkspace({ remote, userId, repoRoot }) {
  if (!userId) {
    return {
      remote: Boolean(remote),
      isolated: false,
      userId: null,
      repoRoot,
      workspaceRoot: repoRoot,
      content: resolveContentRoot(repoRoot),
      metrics: join(repoRoot, 'metrics'),
      configRoot: repoRoot,
      generatedPath: join(repoRoot, 'src/data/generated.json'),
    }
  }
  const workspaceRoot = userWorkspaceRoot(userId)
  return {
    remote: Boolean(remote),
    isolated: true,
    userId,
    repoRoot,
    workspaceRoot,
    content: join(workspaceRoot, 'content'),
    metrics: join(workspaceRoot, 'metrics'),
    configRoot: workspaceRoot,
    generatedPath: join(workspaceRoot, 'generated.json'),
  }
}


export function emptyGenerated(at = new Date().toISOString()) {
  return {
    generatedAt: at,
    viewer: 'user',
    target: { brandName: '', positioning: '', landing: '' },
    articles: [],
    accounts: [],
    accountGroups: [],
    snapshots: [],
    goals: [],
    revenue: { months: [] },
    capabilities: {},
    topics: [],
    viral: [],
    quotes: [],
    readings: [],
    benchmarks: [],
    knowledge: [],
    lessons: [],
    reviewDue: [],
  }
}


export function ensureUserWorkspace(userId) {
  const root = userWorkspaceRoot(userId)
  mkdirSync(join(root, 'content'), { recursive: true })
  mkdirSync(join(root, 'metrics'), { recursive: true })
  mkdirSync(join(root, 'config'), { recursive: true })
  mkdirSync(join(root, 'public'), { recursive: true })
  const accounts = join(root, 'config/accounts.json')
  if (!existsSync(accounts)) writeFileSync(accounts, '[]\n', { mode: 0o600 })
  const groups = join(root, 'config/account-groups.json')
  if (!existsSync(groups)) {
    writeFileSync(groups, `${JSON.stringify([{ id: 'default', name: '默认分组' }], null, 2)}\n`, { mode: 0o600 })
  }
  const generated = join(root, 'generated.json')
  if (!existsSync(generated)) {
    writeFileSync(generated, `${JSON.stringify(emptyGenerated(), null, 2)}\n`, { mode: 0o600 })
  }
  return root
}

export function withWorkspace(workspace, fn) {
  return store.run(workspace, fn)
}

export function activeWorkspace() {
  return store.getStore() || null
}


export function activeContent(fallback) {
  return activeWorkspace()?.content ?? fallback
}

export function activeConfigRoot(fallback) {
  return activeWorkspace()?.configRoot ?? fallback
}

export function activeGeneratedPath(fallback) {
  return activeWorkspace()?.generatedPath ?? fallback
}

export function activeWorkspaceRoot(fallback) {
  const ws = activeWorkspace()
  return ws?.isolated && ws.workspaceRoot ? ws.workspaceRoot : fallback
}

export function activeMetrics(fallback) {
  return activeWorkspace()?.metrics ?? fallback
}
