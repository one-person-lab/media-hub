#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const DEFAULT_TZ = 'Asia/Shanghai'
const dbPool = new Map()
const mirroredHash = new Map()

function sha256(str) {
  return createHash('sha256').update(String(str || '')).digest('hex')
}

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function writeJsonAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`)
  renameSync(tmp, path)
}


export function zonedParts(ms = Date.now(), timeZone = DEFAULT_TZ) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  })
  const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]))
  const wdMap = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }
  const hour = Number(parts.hour === '24' ? '0' : parts.hour)
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour,
    minute: Number(parts.minute),
    second: Number(parts.second),
    dow: wdMap[parts.weekday] || 1,
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    hhmm: `${String(hour).padStart(2, '0')}:${parts.minute}`,
  }
}


export function zonedTimeToUtcMs(dateKey, hhmm, timeZone = DEFAULT_TZ) {
  const [y, m, d] = dateKey.split('-').map(Number)
  const [hh, mm] = String(hhmm || '08:40').split(':').map(Number)
  
  let guess = Date.UTC(y, m - 1, d, hh, mm, 0, 0)
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(guess, timeZone)
    const gotUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0)
    const wantUtc = Date.UTC(y, m - 1, d, hh, mm, 0, 0)
    const diff = wantUtc - gotUtc
    if (diff === 0) break
    guess += diff
  }
  return guess
}


export function computeNextRunAt(delegation, { now = Date.now(), includeCurrentMinute = false } = {}) {
  if (!delegation) return null
  // executionMode === 'once' 不排周期下次执行时间
  if (delegation.executionMode === 'once' || delegation.frequency?.type === 'once') return null
  const status = delegation.status || (delegation.enabled === false ? 'paused' : 'enabled')
  if (status !== 'enabled') return null
  const freq = delegation.frequency || {}
  const tz = delegation.timezone || freq.timezone || DEFAULT_TZ
  const atList = [...new Set((Array.isArray(freq.at) ? freq.at : Array.isArray(delegation.at) ? delegation.at : ['08:40']).filter(Boolean))].sort()
  if (!atList.length) return null
  const days = Array.isArray(freq.days) ? freq.days : Array.isArray(delegation.days) ? delegation.days : [1, 2, 3, 4, 5, 6, 7]
  if (!days.length) return null

  const intervalDays = freq.type === 'interval' ? Math.max(1, Number(freq.intervalDays) || 1) : 1
  const threshold = includeCurrentMinute ? now - 59_000 : now

  for (let offset = 0; offset <= 30; offset++) {
    if (intervalDays > 1 && offset % intervalDays !== 0) continue
    const probeMs = now + offset * 86_400_000
    const p = zonedParts(probeMs, tz)
    if (intervalDays === 1 && !days.includes(p.dow)) continue
    for (const hhmm of atList) {
      const candidate = zonedTimeToUtcMs(p.dateKey, hhmm, tz)
      if (candidate >= threshold) return candidate
    }
  }
  return null
}


export function weekStartMs(now = Date.now(), timeZone = DEFAULT_TZ) {
  const p = zonedParts(now, timeZone)
  const mondayDateMs = zonedTimeToUtcMs(p.dateKey, '00:00', timeZone) - (p.dow - 1) * 86_400_000
  return mondayDateMs
}

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS delegations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'clapperboard',
  status TEXT NOT NULL DEFAULT 'enabled',
  execution_mode TEXT NOT NULL DEFAULT 'recurring',
  brand TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT 'image',
  goal TEXT NOT NULL DEFAULT '',
  frequency_json TEXT NOT NULL,
  template_json TEXT NOT NULL,
  accounts_json TEXT NOT NULL,
  delivery_mode TEXT NOT NULL DEFAULT 'studio',
  auto_publish_authorized INTEGER NOT NULL DEFAULT 0,
  executor_json TEXT NOT NULL,
  topic_mode TEXT NOT NULL DEFAULT 'auto',
  topic_policy_json TEXT NOT NULL,
  creation_config_json TEXT NOT NULL DEFAULT '{}',
  advanced_json TEXT NOT NULL,
  trial_passed INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  last_suggestion TEXT NOT NULL DEFAULT '',
  next_run_at INTEGER,
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_queue (
  id TEXT PRIMARY KEY,
  delegation_id TEXT NOT NULL,
  run_id TEXT NOT NULL DEFAULT '',
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  dedup_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'waiting',
  dry_run INTEGER NOT NULL DEFAULT 0,
  resume_from_run_id TEXT NOT NULL DEFAULT '',
  resume_stage TEXT NOT NULL DEFAULT '',
  scheduled_at INTEGER NOT NULL,
  available_at INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  lease_owner TEXT NOT NULL DEFAULT '',
  lease_expires_at INTEGER NOT NULL DEFAULT 0,
  heartbeat_at INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL DEFAULT '{}',
  error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_task_queue_status ON task_queue(status, available_at);
CREATE INDEX IF NOT EXISTS idx_task_queue_dlg ON task_queue(delegation_id, status);

CREATE TABLE IF NOT EXISTS delegation_runs (
  id TEXT PRIMARY KEY,
  delegation_id TEXT NOT NULL,
  delegation_name TEXT NOT NULL,
  episode_no INTEGER NOT NULL,
  task_id TEXT NOT NULL DEFAULT '',
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  dry_run INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  current_stage TEXT NOT NULL DEFAULT '',
  topic_title TEXT NOT NULL DEFAULT '',
  topic_rel TEXT NOT NULL DEFAULT '',
  topic_source TEXT NOT NULL DEFAULT '',
  stages_json TEXT NOT NULL DEFAULT '{}',
  artifacts_json TEXT NOT NULL DEFAULT '{}',
  error_code TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  error_suggestion TEXT NOT NULL DEFAULT '',
  error_recoverable INTEGER NOT NULL DEFAULT 0,
  logs_text TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  duration_sec INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_runs_dlg ON delegation_runs(delegation_id, started_at DESC);

CREATE TABLE IF NOT EXISTS delegation_works (
  id TEXT PRIMARY KEY,
  delegation_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  work_key TEXT NOT NULL,
  topic_rel TEXT NOT NULL,
  title TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT 'image',
  cover_url TEXT NOT NULL DEFAULT '',
  video_url TEXT NOT NULL DEFAULT '',
  platforms_json TEXT NOT NULL DEFAULT '[]',
  draft_rels_json TEXT NOT NULL DEFAULT '[]',
  quality_json TEXT NOT NULL DEFAULT '{}',
  review_status TEXT NOT NULL DEFAULT 'pending_review',
  publish_status TEXT NOT NULL DEFAULT 'unpublished',
  publish_idempotency_json TEXT NOT NULL DEFAULT '{}',
  platform_versions_json TEXT NOT NULL DEFAULT '[]',
  is_trial INTEGER NOT NULL DEFAULT 0,
  reviewer_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_works_dlg ON delegation_works(delegation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS topic_history (
  id TEXT PRIMARY KEY,
  delegation_id TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  topic_rel TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'used',
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_topic_history_norm ON topic_history(delegation_id, title_norm);

CREATE TABLE IF NOT EXISTS delegation_topic_queue (
  id TEXT PRIMARY KEY,
  delegation_id TEXT NOT NULL,
  title TEXT NOT NULL,
  topic_rel TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  excluded INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'user',
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_topic_queue_dlg ON delegation_topic_queue(delegation_id, excluded, sort_order);
`

const DEFAULT_CREATION_RESOURCES = {
  spec: true,
  tone: true,
  accountPositioning: true,
  kb: true,
  assets: true,
}

function normalizeCreationConfig(raw = {}) {
  const method = ['original', 'reference', 'adapt'].includes(raw?.creationMethod)
    ? raw.creationMethod
    : 'original'
  const allowedTypes = ['观点共鸣', '知识科普', '实用教程', '清单合集', '场景故事', '产品种草']
  const contentType = allowedTypes.includes(raw?.contentType) ? raw.contentType : '知识科普'
  const placement = ['none', 'natural', 'focused'].includes(raw?.productPlacement)
    ? raw.productPlacement
    : 'none'
  const res = raw?.resources && typeof raw.resources === 'object' ? raw.resources : {}
  return {
    creationMethod: method,
    contentType,
    productPlacement: placement,
    productPromoDetails: String(raw?.productPromoDetails || '').trim(),
    referenceSource: raw?.referenceSource && typeof raw.referenceSource === 'object' ? raw.referenceSource : null,
    adaptSource: raw?.adaptSource && typeof raw.adaptSource === 'object' ? raw.adaptSource : null,
    contentTemplateKey: String(raw?.contentTemplateKey || contentType).trim() || contentType,
    resources: {
      spec: res.spec !== undefined ? !!res.spec : DEFAULT_CREATION_RESOURCES.spec,
      tone: res.tone !== undefined ? !!res.tone : DEFAULT_CREATION_RESOURCES.tone,
      accountPositioning: res.accountPositioning !== undefined ? !!res.accountPositioning : DEFAULT_CREATION_RESOURCES.accountPositioning,
      kb: res.kb !== undefined ? !!res.kb : DEFAULT_CREATION_RESOURCES.kb,
      assets: res.assets !== undefined ? !!res.assets : DEFAULT_CREATION_RESOURCES.assets,
    },
    perAccountAdapt: !!raw?.perAccountAdapt,
    singleTopic: String(raw?.singleTopic || '').trim(),
  }
}

export function rowToDelegation(row) {
  if (!row) return null
  const freq = safeJsonParse(row.frequency_json, { type: 'daily', at: ['08:40'], days: [1, 2, 3, 4, 5, 6, 7], timezone: row.timezone || DEFAULT_TZ })
  const tpl = safeJsonParse(row.template_json, { mode: 'auto', key: '', packKey: '', layout: '', theme: '', pages: 5, includeClosing: true, videoTemplateKey: '' })
  const accts = safeJsonParse(row.accounts_json, { accounts: [], accountGroups: [] })
  const exec = safeJsonParse(row.executor_json, { agent: 'auto', model: '', effort: '' })
  const topicPolicy = safeJsonParse(row.topic_policy_json, {
    sources: ['user', 'brand_kb', 'high_perf', 'benchmark', 'hot', 'original'],
    allowOriginal: true,
    requireExternal: false,
    keywords: [],
    minLeft: 2,
    fillCount: 3,
  })
  const adv = safeJsonParse(row.advanced_json, { limitMinutes: 40, maxRetries: 2, maxConsecutiveFailures: 3, catchupPolicy: 'merge' })
  const executionMode = row.execution_mode === 'once' ? 'once' : 'recurring'
  const topicMode = ['single_topic', 'queue', 'auto'].includes(row.topic_mode) ? row.topic_mode : 'auto'
  const creationConfig = normalizeCreationConfig(safeJsonParse(row.creation_config_json, {}))
  const validDelivery = ['studio', 'platform_draft', 'draft', 'review', 'auto_publish']
  const deliveryMode = validDelivery.includes(row.delivery_mode) ? row.delivery_mode : 'studio'
  return {
    id: row.id,
    name: row.name,
    icon: row.icon || 'clapperboard',
    status: row.status || 'enabled',
    enabled: row.status === 'enabled',
    executionMode,
    brand: row.brand || '',
    form: row.form === 'video' ? 'video' : 'image',
    goal: row.goal || '',
    brief: row.goal || '',
    timezone: row.timezone || freq.timezone || DEFAULT_TZ,
    frequency: {
      type: executionMode === 'once' ? 'once' : (freq.type || ((freq.days || []).length === 7 ? 'daily' : 'weekly')),
      at: Array.isArray(freq.at) ? freq.at : ['08:40'],
      days: Array.isArray(freq.days) ? freq.days : [1, 2, 3, 4, 5, 6, 7],
      intervalDays: Number(freq.intervalDays) || 1,
      timezone: row.timezone || freq.timezone || DEFAULT_TZ,
    },
    at: Array.isArray(freq.at) ? freq.at : ['08:40'],
    days: Array.isArray(freq.days) ? freq.days : [1, 2, 3, 4, 5, 6, 7],
    template: {
      mode: tpl.mode || (tpl.key || tpl.layout || tpl.videoTemplateKey ? 'manual' : 'auto'),
      key: tpl.key || '',
      packKey: tpl.packKey || '',
      layout: tpl.layout || '',
      theme: tpl.theme || '',
      pages: Number(tpl.pages) || 5,
      includeClosing: tpl.includeClosing !== false,
      videoTemplateKey: tpl.videoTemplateKey || '',
    },
    card: {
      layout: tpl.layout || '',
      theme: tpl.theme || '',
      pages: Number(tpl.pages) || 5,
    },
    accounts: Array.isArray(accts.accounts) ? accts.accounts : [],
    accountGroups: Array.isArray(accts.accountGroups) ? accts.accountGroups : [],
    creationGroupId: String(accts.creationGroupId || ''),
    deliveryMode,
    autoPublishAuthorized: !!row.auto_publish_authorized,
    executor: {
      agent: exec.agent || 'auto',
      model: exec.model || '',
      effort: exec.effort || '',
    },
    topicMode,
    topicPolicy: {
      sources: Array.isArray(topicPolicy.sources) && topicPolicy.sources.length
        ? topicPolicy.sources
        : ['user', 'brand_kb', 'high_perf', 'benchmark', 'hot', 'original'],
      allowOriginal: topicPolicy.allowOriginal !== false,
      requireExternal: !!topicPolicy.requireExternal,
      keywords: Array.isArray(topicPolicy.keywords) ? topicPolicy.keywords : [],
      minLeft: Number.isFinite(Number(topicPolicy.minLeft)) ? Number(topicPolicy.minLeft) : 2,
      fillCount: Number.isFinite(Number(topicPolicy.fillCount)) ? Number(topicPolicy.fillCount) : 3,
      fillEnabled: !!topicPolicy.fillEnabled,
    },
    creationConfig,
    queue: {
      minLeft: Number.isFinite(Number(topicPolicy.minLeft)) ? Number(topicPolicy.minLeft) : 2,
      keywords: Array.isArray(topicPolicy.keywords) ? topicPolicy.keywords : [],
      fillCount: Number.isFinite(Number(topicPolicy.fillCount)) ? Number(topicPolicy.fillCount) : 3,
    },
    advanced: {
      limitMinutes: adv.limitMinutes == null ? null : (Number(adv.limitMinutes) || 40),
      maxRetries: Number.isFinite(Number(adv.maxRetries)) ? Number(adv.maxRetries) : 2,
      maxConsecutiveFailures: Number(adv.maxConsecutiveFailures) || 3,
      catchupPolicy: adv.catchupPolicy === 'skip' ? 'skip' : 'merge',
    },
    ...(adv.limitMinutes == null ? {} : { limitMinutes: Number(adv.limitMinutes) || 40 }),
    trialPassed: !!row.trial_passed,
    consecutiveFailures: Number(row.consecutive_failures) || 0,
    lastErrorCode: row.last_error_code || '',
    lastError: row.last_error || '',
    lastSuggestion: row.last_suggestion || '',
    nextRunAt: row.next_run_at != null ? Number(row.next_run_at) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function normalizeDelegationToRecord(d, { now = Date.now(), preserveNextRunAt = false } = {}) {
  const tz = d.timezone || d.frequency?.timezone || DEFAULT_TZ
  const executionMode = d.executionMode === 'once' || d.frequency?.type === 'once' ? 'once' : 'recurring'
  const at = executionMode === 'once' ? [] : (Array.isArray(d.frequency?.at) ? d.frequency.at : Array.isArray(d.at) ? d.at : ['08:40'])
  const days = executionMode === 'once' ? [] : (Array.isArray(d.frequency?.days) ? d.frequency.days : Array.isArray(d.days) ? d.days : [1, 2, 3, 4, 5, 6, 7])
  const status = ['enabled', 'paused', 'error'].includes(d.status)
    ? d.status
    : d.enabled === false ? 'paused' : 'enabled'
  const freqType = executionMode === 'once' ? 'once' : (d.frequency?.type || (days.length === 7 ? 'daily' : 'weekly'))
  const frequency = { type: freqType, at, days, intervalDays: Number(d.frequency?.intervalDays) || 1, timezone: tz }
  const template = {
    mode: d.template?.mode || ((d.template?.key || d.template?.packKey || d.card?.layout || d.template?.videoTemplateKey) ? 'manual' : 'auto'),
    key: d.template?.key || '',
    packKey: d.template?.packKey || '',
    layout: d.template?.layout ?? d.card?.layout ?? '',
    theme: d.template?.theme ?? d.card?.theme ?? '',
    pages: Number(d.template?.pages ?? d.card?.pages ?? 5) || 5,
    includeClosing: d.template?.includeClosing !== false,
    videoTemplateKey: d.template?.videoTemplateKey || '',
  }
  const accounts = {
    accounts: Array.isArray(d.accounts) ? d.accounts : [],
    accountGroups: Array.isArray(d.accountGroups) ? d.accountGroups : [],
    creationGroupId: String(d.creationGroupId || ''),
  }
  const executor = {
    agent: d.executor?.agent || 'auto',
    model: d.executor?.model || '',
    effort: d.executor?.effort || '',
  }
  const topicMode = ['single_topic', 'queue', 'auto'].includes(d.topicMode) ? d.topicMode : 'auto'
  const topicPolicy = {
    sources: Array.isArray(d.topicPolicy?.sources) && d.topicPolicy.sources.length
      ? d.topicPolicy.sources
      : ['user', 'brand_kb', 'high_perf', 'benchmark', 'hot', 'original'],
    allowOriginal: d.topicPolicy?.allowOriginal !== false,
    requireExternal: !!d.topicPolicy?.requireExternal,
    keywords: Array.isArray(d.topicPolicy?.keywords) ? d.topicPolicy.keywords : (Array.isArray(d.queue?.keywords) ? d.queue.keywords : []),
    minLeft: Number.isFinite(Number(d.topicPolicy?.minLeft))
      ? Number(d.topicPolicy.minLeft)
      : (Number.isFinite(Number(d.queue?.minLeft)) ? Number(d.queue.minLeft) : 2),
    fillCount: Number.isFinite(Number(d.topicPolicy?.fillCount))
      ? Number(d.topicPolicy.fillCount)
      : (Number.isFinite(Number(d.queue?.fillCount)) ? Number(d.queue.fillCount) : 3),
    fillEnabled: d.topicPolicy?.fillEnabled !== undefined ? !!d.topicPolicy.fillEnabled : !!d.queue?.fillEnabled,
  }
  const creationConfig = normalizeCreationConfig(d.creationConfig || {})
  const rawLim = d.advanced?.limitMinutes !== undefined ? d.advanced.limitMinutes : d.limitMinutes
  const advanced = {
    limitMinutes: rawLim == null ? null : (Number(rawLim) || 40),
    maxRetries: Number.isFinite(Number(d.advanced?.maxRetries)) ? Number(d.advanced.maxRetries) : 2,
    maxConsecutiveFailures: Number(d.advanced?.maxConsecutiveFailures) || 3,
    catchupPolicy: d.advanced?.catchupPolicy === 'skip' ? 'skip' : 'merge',
  }
  const validDelivery = ['studio', 'platform_draft', 'draft', 'review', 'auto_publish']
  const deliveryMode = validDelivery.includes(d.deliveryMode) ? d.deliveryMode : 'studio'
  const autoPublishAuthorized = (deliveryMode === 'auto_publish' || deliveryMode === 'platform_draft') && !!d.autoPublishAuthorized
  const trialPassed = d.trialPassed !== undefined ? !!d.trialPassed : false
  const nextRunAt = executionMode === 'recurring' && status === 'enabled'
    ? (preserveNextRunAt && Number.isFinite(Number(d.nextRunAt))
        ? Number(d.nextRunAt)
        : computeNextRunAt({ executionMode, status, frequency, timezone: tz }, { now }))
    : null
  const isoNow = new Date(now).toISOString()

  return {
    id: d.id,
    name: d.name,
    icon: d.icon || 'clapperboard',
    status,
    execution_mode: executionMode,
    brand: d.brand || '',
    form: d.form === 'video' ? 'video' : 'image',
    goal: String(d.goal ?? d.brief ?? '').trim(),
    frequency_json: JSON.stringify(frequency),
    template_json: JSON.stringify(template),
    accounts_json: JSON.stringify(accounts),
    delivery_mode: deliveryMode,
    auto_publish_authorized: autoPublishAuthorized ? 1 : 0,
    executor_json: JSON.stringify(executor),
    topic_mode: topicMode,
    topic_policy_json: JSON.stringify(topicPolicy),
    creation_config_json: JSON.stringify(creationConfig),
    advanced_json: JSON.stringify(advanced),
    trial_passed: trialPassed ? 1 : 0,
    consecutive_failures: Number(d.consecutiveFailures) || 0,
    last_error_code: String(d.lastErrorCode || ''),
    last_error: String(d.lastError || ''),
    last_suggestion: String(d.lastSuggestion || ''),
    next_run_at: nextRunAt,
    timezone: tz,
    created_at: d.createdAt || isoNow,
    updated_at: d.updatedAt || isoNow,
  }
}

function legacyStatusFromRun(r) {
  if (r.outcome === 'running') return 'failed'
  if (r.outcome === 'stopped') return 'cancelled'
  if (r.outcome === 'failed') return 'failed'
  return 'completed'
}

function migrateLegacyFiles(db, root) {
  const dlgCount = db.prepare('select count(*) as n from delegations').get().n
  if (dlgCount === 0) {
    const legacyCfg = readJsonFile(join(root, 'config/delegations.json'))
    const items = Array.isArray(legacyCfg?.delegations) ? legacyCfg.delegations : Array.isArray(legacyCfg) ? legacyCfg : []
    if (items.length) {
      const ins = db.prepare(`
        INSERT OR IGNORE INTO delegations (
          id, name, icon, status, brand, form, goal,
          frequency_json, template_json, accounts_json,
          delivery_mode, auto_publish_authorized, executor_json,
          topic_policy_json, advanced_json, trial_passed,
          consecutive_failures, last_error_code, last_error, last_suggestion,
          next_run_at, timezone, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?
        )
      `)
      db.exec('BEGIN')
      try {
        for (const item of items) {
          if (!item?.id) continue
          
          const rec = normalizeDelegationToRecord({ ...item, trialPassed: item.trialPassed ?? (item.enabled !== false) })
          ins.run(
            rec.id, rec.name, rec.icon, rec.status, rec.brand, rec.form, rec.goal,
            rec.frequency_json, rec.template_json, rec.accounts_json,
            rec.delivery_mode, rec.auto_publish_authorized, rec.executor_json,
            rec.topic_policy_json, rec.advanced_json, rec.trial_passed,
            rec.consecutive_failures, rec.last_error_code, rec.last_error, rec.last_suggestion,
            rec.next_run_at, rec.timezone, rec.created_at, rec.updated_at,
          )
        }
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    }
  }

  const runCount = db.prepare('select count(*) as n from delegation_runs').get().n
  if (runCount === 0) {
    const legacyRuns = readJsonFile(join(root, 'metrics/delegate-runs.json'))
    const runs = Array.isArray(legacyRuns?.runs) ? legacyRuns.runs : Array.isArray(legacyRuns) ? legacyRuns : []
    if (runs.length) {
      const insRun = db.prepare(`
        INSERT OR IGNORE INTO delegation_runs (
          id, delegation_id, delegation_name, episode_no, task_id,
          trigger_type, dry_run, status, current_stage, topic_title,
          topic_rel, topic_source, stages_json, artifacts_json,
          error_code, error_message, error_suggestion, error_recoverable,
          logs_text, started_at, finished_at, duration_sec
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      db.exec('BEGIN')
      try {
        for (const r of runs) {
          if (!r?.id) continue
          const runId = r.runId || `legacy-${r.id}-${r.no || r.startedAt}`
          const status = legacyStatusFromRun(r)
          const title = String(r.topicRel || '').split('/').pop().replace(/\.md$/, '')
          const startedAt = Number(r.startedAt) || Date.now()
          const finishedAt = r.finishedAt ? Number(r.finishedAt) : startedAt
          const durationSec = Math.max(0, Math.round((finishedAt - startedAt) / 1000))
          const errMsg = r.outcome === 'running' ? '进程中断：历史未完成任务（迁移时已回收）' : String(r.error || '')
          insRun.run(
            runId,
            r.id,
            r.name || r.id,
            Number(r.no) || 1,
            '',
            r.dryRun ? 'trial' : 'schedule',
            r.dryRun ? 1 : 0,
            status,
            '',
            title,
            String(r.topicRel || ''),
            'legacy',
            JSON.stringify(r.stages || {}),
            JSON.stringify({
              drafts: r.drafts || [],
              cardRel: r.cardRel || '',
              pngCount: r.pngCount || 0,
              pushSteps: r.pushSteps || [],
              waiting: r.waiting || [],
            }),
            '',
            errMsg,
            '',
            0,
            '',
            startedAt,
            finishedAt,
            durationSec,
          )
        }
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    }
  }
}

function ensureSchemaMigrations(db) {
  const addCol = (table, col, ddl) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)
    if (!cols.includes(col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`)
    }
  }
  addCol('delegations', 'execution_mode', "execution_mode TEXT NOT NULL DEFAULT 'recurring'")
  addCol('delegations', 'creation_config_json', "creation_config_json TEXT NOT NULL DEFAULT '{}'")
  addCol('delegations', 'topic_mode', "topic_mode TEXT NOT NULL DEFAULT 'auto'")
  addCol('delegation_works', 'is_trial', 'is_trial INTEGER NOT NULL DEFAULT 0')
  addCol('delegation_works', 'platform_versions_json', "platform_versions_json TEXT NOT NULL DEFAULT '[]'")
}

export function openDelegationDb(root = process.env.MEDIA_HUB_ROOT || process.cwd()) {
  if (dbPool.has(root)) return dbPool.get(root)
  const dbPath = join(root, 'metrics', 'delegations.sqlite')
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(SCHEMA_SQL)
  ensureSchemaMigrations(db)
  migrateLegacyFiles(db, root)
  dbPool.set(root, db)
  return db
}

export function closeDelegationDb(root) {
  if (root) {
    const db = dbPool.get(root)
    if (db) {
      try { db.close() } catch {}
      dbPool.delete(root)
    }
    mirroredHash.delete(root)
    return
  }
  for (const [k, db] of dbPool) {
    try { db.close() } catch {}
    dbPool.delete(k)
  }
  mirroredHash.clear()
}

function mirrorDelegationsJson(db, root) {
  const rows = db.prepare('SELECT * FROM delegations ORDER BY created_at ASC').all()
  const list = rows.map(rowToDelegation)
  const content = `${JSON.stringify({ delegations: list }, null, 2)}\n`
  const file = join(root, 'config', 'delegations.json')
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, content)
  renameSync(tmp, file)
  mirroredHash.set(root, sha256(content))
  return list
}

function syncExternalDelegationsJsonIfChanged(db, root) {
  const file = join(root, 'config', 'delegations.json')
  if (!existsSync(file)) return
  let raw = ''
  try { raw = readFileSync(file, 'utf8') } catch { return }
  const h = sha256(raw)
  if (mirroredHash.get(root) === h) return
  let parsed = null
  try { parsed = JSON.parse(raw) } catch { return }
  const items = Array.isArray(parsed?.delegations) ? parsed.delegations : Array.isArray(parsed) ? parsed : null
  if (!items) return
  // 外部手动修改或测试重置了 config/delegations.json：同步入库（保留运行统计字段）
  const existingMap = new Map(
    db.prepare('SELECT * FROM delegations').all().map((r) => [r.id, rowToDelegation(r)]),
  )
  const ins = db.prepare(`
    INSERT INTO delegations (
      id, name, icon, status, execution_mode, brand, form, goal,
      frequency_json, template_json, accounts_json,
      delivery_mode, auto_publish_authorized, executor_json,
      topic_mode, topic_policy_json, creation_config_json, advanced_json, trial_passed,
      consecutive_failures, last_error_code, last_error, last_suggestion,
      next_run_at, timezone, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('DELETE FROM delegations').run()
    for (const item of items) {
      if (!item?.id) continue
      const prev = existingMap.get(item.id)
      const merged = prev
        ? {
            ...prev,
            ...item,
            trialPassed: item.trialPassed !== undefined ? item.trialPassed : prev.trialPassed,
          }
        : { ...item, trialPassed: item.trialPassed ?? (item.enabled !== false) }
      const rec = normalizeDelegationToRecord(merged)
      ins.run(
        rec.id, rec.name, rec.icon, rec.status, rec.execution_mode, rec.brand, rec.form, rec.goal,
        rec.frequency_json, rec.template_json, rec.accounts_json,
        rec.delivery_mode, rec.auto_publish_authorized, rec.executor_json,
        rec.topic_mode, rec.topic_policy_json, rec.creation_config_json, rec.advanced_json, rec.trial_passed,
        rec.consecutive_failures, rec.last_error_code, rec.last_error, rec.last_suggestion,
        rec.next_run_at, rec.timezone, rec.created_at, rec.updated_at,
      )
    }
    db.exec('COMMIT')
    mirroredHash.set(root, h)
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

export function listDelegations(root) {
  const db = openDelegationDb(root)
  syncExternalDelegationsJsonIfChanged(db, root)
  return db.prepare('SELECT * FROM delegations ORDER BY created_at ASC').all().map(rowToDelegation)
}

export function getDelegation(id, root) {
  const db = openDelegationDb(root)
  syncExternalDelegationsJsonIfChanged(db, root)
  const row = db.prepare('SELECT * FROM delegations WHERE id = ?').get(String(id || ''))
  return rowToDelegation(row)
}

export function saveDelegation(delegation, root, { now = Date.now(), preserveNextRunAt = false } = {}) {
  const db = openDelegationDb(root)
  syncExternalDelegationsJsonIfChanged(db, root)
  const existing = getDelegation(delegation.id, root)
  const sameArr = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || [])
  const freqChanged = !!existing && (
    (delegation.executionMode !== undefined && delegation.executionMode !== existing.executionMode) ||
    (delegation.timezone !== undefined && delegation.timezone !== existing.timezone) ||
    (delegation.frequency !== undefined && JSON.stringify(delegation.frequency) !== JSON.stringify(existing.frequency)) ||
    (delegation.at !== undefined && !sameArr(delegation.at, existing.at)) ||
    (delegation.days !== undefined && !sameArr(delegation.days, existing.days))
  )
  const merged = existing
    ? {
        ...existing,
        ...delegation,
        createdAt: existing.createdAt,
        updatedAt: new Date(now).toISOString(),
        trialPassed: delegation.trialPassed !== undefined ? delegation.trialPassed : existing.trialPassed,
        consecutiveFailures: delegation.consecutiveFailures !== undefined ? delegation.consecutiveFailures : existing.consecutiveFailures,
        // 兼容调用方直接改写顶层简写字段（at / days / brief / card / queue / limitMinutes / enabled）
        ...(delegation.at && !sameArr(delegation.at, existing.at) && sameArr(delegation.frequency?.at, existing.frequency?.at)
          ? { frequency: { ...(delegation.frequency || existing.frequency), at: delegation.at } } : {}),
        ...(delegation.days && !sameArr(delegation.days, existing.days) && sameArr(delegation.frequency?.days, existing.frequency?.days)
          ? { frequency: { ...(delegation.frequency || existing.frequency), days: delegation.days } } : {}),
        ...(delegation.brief !== undefined && delegation.brief !== existing.brief && delegation.goal === existing.goal
          ? { goal: delegation.brief } : {}),
        ...(delegation.enabled !== undefined && delegation.enabled !== existing.enabled && delegation.status === existing.status
          ? { status: delegation.enabled ? 'enabled' : 'paused' } : {}),
      }
    : {
        ...delegation,
        createdAt: delegation.createdAt || new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
      }
  const rec = normalizeDelegationToRecord(merged, { now, preserveNextRunAt: preserveNextRunAt && !freqChanged })
  db.prepare(`
    INSERT INTO delegations (
      id, name, icon, status, execution_mode, brand, form, goal,
      frequency_json, template_json, accounts_json,
      delivery_mode, auto_publish_authorized, executor_json,
      topic_mode, topic_policy_json, creation_config_json, advanced_json, trial_passed,
      consecutive_failures, last_error_code, last_error, last_suggestion,
      next_run_at, timezone, created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      icon = excluded.icon,
      status = excluded.status,
      execution_mode = excluded.execution_mode,
      brand = excluded.brand,
      form = excluded.form,
      goal = excluded.goal,
      frequency_json = excluded.frequency_json,
      template_json = excluded.template_json,
      accounts_json = excluded.accounts_json,
      delivery_mode = excluded.delivery_mode,
      auto_publish_authorized = excluded.auto_publish_authorized,
      executor_json = excluded.executor_json,
      topic_mode = excluded.topic_mode,
      topic_policy_json = excluded.topic_policy_json,
      creation_config_json = excluded.creation_config_json,
      advanced_json = excluded.advanced_json,
      trial_passed = excluded.trial_passed,
      consecutive_failures = excluded.consecutive_failures,
      last_error_code = excluded.last_error_code,
      last_error = excluded.last_error,
      last_suggestion = excluded.last_suggestion,
      next_run_at = excluded.next_run_at,
      timezone = excluded.timezone,
      updated_at = excluded.updated_at
  `).run(
    rec.id, rec.name, rec.icon, rec.status, rec.execution_mode, rec.brand, rec.form, rec.goal,
    rec.frequency_json, rec.template_json, rec.accounts_json,
    rec.delivery_mode, rec.auto_publish_authorized, rec.executor_json,
    rec.topic_mode, rec.topic_policy_json, rec.creation_config_json, rec.advanced_json, rec.trial_passed,
    rec.consecutive_failures, rec.last_error_code, rec.last_error, rec.last_suggestion,
    rec.next_run_at, rec.timezone, rec.created_at, rec.updated_at,
  )
  return mirrorDelegationsJson(db, root)
}

export function setDelegationStatus(id, status, patch = {}, root, { now = Date.now(), preserveNextRunAt = false } = {}) {
  const cur = getDelegation(id, root)
  if (!cur) return null
  const next = {
    ...cur,
    ...patch,
    status,
    enabled: status === 'enabled',
    updatedAt: new Date(now).toISOString(),
  }
  return saveDelegation(next, root, { now, preserveNextRunAt }).find((d) => d.id === id) || null
}

export function deleteDelegationById(id, root) {
  const db = openDelegationDb(root)
  syncExternalDelegationsJsonIfChanged(db, root)
  db.prepare('DELETE FROM task_queue WHERE delegation_id = ?').run(String(id || ''))
  db.prepare('DELETE FROM delegation_topic_queue WHERE delegation_id = ?').run(String(id || ''))
  db.prepare('DELETE FROM delegations WHERE id = ?').run(String(id || ''))
  return mirrorDelegationsJson(db, root)
}



function rowToTask(row) {
  if (!row) return null
  return {
    id: row.id,
    delegationId: row.delegation_id,
    runId: row.run_id || '',
    triggerType: row.trigger_type,
    dedupKey: row.dedup_key,
    status: row.status,
    dryRun: !!row.dry_run,
    resumeFromRunId: row.resume_from_run_id || '',
    resumeStage: row.resume_stage || '',
    scheduledAt: Number(row.scheduled_at),
    availableAt: Number(row.available_at),
    attempt: Number(row.attempt),
    maxAttempts: Number(row.max_attempts),
    leaseOwner: row.lease_owner || '',
    leaseExpiresAt: Number(row.lease_expires_at) || 0,
    heartbeatAt: Number(row.heartbeat_at) || 0,
    payload: safeJsonParse(row.payload_json, {}),
    error: row.error || '',
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

export function enqueueTask({
  id,
  delegationId,
  runId = '',
  triggerType = 'manual',
  dedupKey,
  dryRun = false,
  resumeFromRunId = '',
  resumeStage = '',
  scheduledAt = Date.now(),
  availableAt = Date.now(),
  maxAttempts = 3,
  payload = {},
}, root, { now = Date.now() } = {}) {
  const db = openDelegationDb(root)
  const taskId = id || `task-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  const key = dedupKey || `${delegationId}:${triggerType}:${scheduledAt}`

  db.exec('BEGIN IMMEDIATE')
  try {
    
    const existingDedup = db.prepare('SELECT * FROM task_queue WHERE dedup_key = ?').get(key)
    if (existingDedup) {
      db.exec('COMMIT')
      return { enqueued: false, reason: 'duplicate', task: rowToTask(existingDedup) }
    }
    
    const active = db.prepare(`
      SELECT * FROM task_queue
      WHERE delegation_id = ? AND status IN ('waiting', 'claimed', 'running')
      LIMIT 1
    `).get(delegationId)
    if (active) {
      db.exec('COMMIT')
      return { enqueued: false, reason: 'already_active', task: rowToTask(active) }
    }
    db.prepare(`
      INSERT INTO task_queue (
        id, delegation_id, run_id, trigger_type, dedup_key, status, dry_run,
        resume_from_run_id, resume_stage, scheduled_at, available_at,
        attempt, max_attempts, payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `).run(
      taskId, delegationId, runId, triggerType, key, dryRun ? 1 : 0,
      resumeFromRunId, resumeStage, scheduledAt, availableAt,
      maxAttempts, JSON.stringify(payload || {}), now, now,
    )
    const created = db.prepare('SELECT * FROM task_queue WHERE id = ?').get(taskId)
    db.exec('COMMIT')
    return { enqueued: true, reason: '', task: rowToTask(created) }
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}


export function claimNextTask({ owner, now = Date.now(), leaseMs = 120_000, canRun } = {}, root) {
  const db = openDelegationDb(root)
  db.exec('BEGIN IMMEDIATE')
  try {
    const waiting = db.prepare(`
      SELECT * FROM task_queue
      WHERE status = 'waiting' AND available_at <= ?
      ORDER BY scheduled_at ASC, created_at ASC
    `).all(now)
    for (const row of waiting) {
      const task = rowToTask(row)
      if (canRun && !canRun(task)) continue
      db.prepare(`
        UPDATE task_queue
        SET status = 'claimed',
            attempt = attempt + 1,
            lease_owner = ?,
            lease_expires_at = ?,
            heartbeat_at = ?,
            updated_at = ?
        WHERE id = ? AND status = 'waiting'
      `).run(owner, now + leaseMs, now, now, task.id)
      const updated = db.prepare('SELECT * FROM task_queue WHERE id = ?').get(task.id)
      db.exec('COMMIT')
      return rowToTask(updated)
    }
    db.exec('COMMIT')
    return null
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

export function markTaskRunning(taskId, runId, owner, root, { now = Date.now(), leaseMs = 120_000 } = {}) {
  const db = openDelegationDb(root)
  db.prepare(`
    UPDATE task_queue
    SET status = 'running', run_id = ?, lease_expires_at = ?, heartbeat_at = ?, updated_at = ?
    WHERE id = ? AND lease_owner = ?
  `).run(runId, now + leaseMs, now, now, taskId, owner)
}

export function heartbeatTask(taskId, owner, root, { now = Date.now(), leaseMs = 120_000 } = {}) {
  const db = openDelegationDb(root)
  const info = db.prepare(`
    UPDATE task_queue
    SET lease_expires_at = ?, heartbeat_at = ?, updated_at = ?
    WHERE id = ? AND lease_owner = ? AND status IN ('claimed', 'running')
  `).run(now + leaseMs, now, now, taskId, owner)
  return info.changes > 0
}

export function finishTask(taskId, status, { error = '', availableAt = null, now = Date.now() } = {}, root) {
  const db = openDelegationDb(root)
  db.prepare(`
    UPDATE task_queue
    SET status = ?, error = ?, lease_expires_at = 0,
        available_at = COALESCE(?, available_at), updated_at = ?
    WHERE id = ?
  `).run(status, String(error || ''), availableAt, now, taskId)
}

export function cancelTasksForDelegation(delegationId, root, { now = Date.now() } = {}) {
  const db = openDelegationDb(root)
  const info = db.prepare(`
    UPDATE task_queue
    SET status = 'cancelled', error = '任务已取消', updated_at = ?
    WHERE delegation_id = ? AND status IN ('waiting', 'claimed', 'running')
  `).run(now, delegationId)
  return info.changes
}

export function listTasks({ delegationId = '', status = '', limit = 50 } = {}, root) {
  const db = openDelegationDb(root)
  const where = []
  const params = []
  if (delegationId) { where.push('delegation_id = ?'); params.push(delegationId) }
  if (status) { where.push('status = ?'); params.push(status) }
  const sql = `SELECT * FROM task_queue ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`
  params.push(limit)
  return db.prepare(sql).all(...params).map(rowToTask)
}


export function recoverExpiredTasks({ now = Date.now(), liveTaskIds = [], startup = false } = {}, root) {
  const db = openDelegationDb(root)
  const liveSet = new Set(liveTaskIds)
  const rows = db.prepare(`
    SELECT * FROM task_queue WHERE status IN ('claimed', 'running')
  `).all()
  const recovered = []
  const failed = []

  for (const row of rows) {
    const task = rowToTask(row)
    if (liveSet.has(task.id)) continue
    const expired = startup || !task.leaseExpiresAt || task.leaseExpiresAt <= now
    if (!expired) continue

    const linkedRun = task.runId ? getRun(task.runId, root) : null
    if (task.attempt < task.maxAttempts) {
      
      const resumeStage = linkedRun?.currentStage || task.resumeStage || ''
      db.prepare(`
        UPDATE task_queue
        SET status = 'waiting',
            lease_owner = '',
            lease_expires_at = 0,
            available_at = ?,
            resume_from_run_id = COALESCE(NULLIF(?, ''), resume_from_run_id),
            resume_stage = ?,
            error = '进程重启或租约超时，已自动排队恢复',
            updated_at = ?
        WHERE id = ?
      `).run(now, task.runId || '', resumeStage, now, task.id)
      recovered.push({ taskId: task.id, delegationId: task.delegationId, runId: task.runId, resumeStage })
    } else {
      db.prepare(`
        UPDATE task_queue
        SET status = 'failed', lease_expires_at = 0, error = '超过最大恢复次数，已停止自动恢复', updated_at = ?
        WHERE id = ?
      `).run(now, task.id)
      if (linkedRun && linkedRun.status === 'running') {
        updateRun(linkedRun.id, {
          status: 'failed',
          errorCode: 'process_interrupted',
          errorMessage: '任务执行中断，且已达最大恢复次数',
          errorSuggestion: '在执行记录中查看断点阶段并手动重试',
          finishedAt: now,
          durationSec: Math.max(1, Math.round((now - linkedRun.startedAt) / 1000)),
        }, root)
      }
      failed.push({ taskId: task.id, delegationId: task.delegationId, runId: task.runId })
    }
  }

  
  const orphanRuns = db.prepare(`SELECT * FROM delegation_runs WHERE status = 'running'`).all().map(rowToRun)
  for (const r of orphanRuns) {
    if (r.taskId && liveSet.has(r.taskId)) continue
    const hasWaitingTask = db.prepare(`SELECT 1 FROM task_queue WHERE run_id = ? AND status IN ('waiting','claimed','running')`).get(r.id)
    if (hasWaitingTask) continue
    if (startup || now - r.startedAt > 15 * 60_000) {
      updateRun(r.id, {
        status: 'failed',
        errorCode: 'process_interrupted',
        errorMessage: '应用重启时检测到上次任务未完成，已安全终止并保留已完成阶段产物',
        errorSuggestion: '点击「从失败阶段重试」可从断点继续',
        finishedAt: now,
        durationSec: Math.max(1, Math.round((now - r.startedAt) / 1000)),
      }, root)
    }
  }

  return { recovered, failed }
}



export function rowToRun(row) {
  if (!row) return null
  return {
    id: row.id,
    delegationId: row.delegation_id,
    delegationName: row.delegation_name,
    episodeNo: Number(row.episode_no) || 1,
    taskId: row.task_id || '',
    triggerType: row.trigger_type || 'manual',
    dryRun: !!row.dry_run,
    status: row.status,
    currentStage: row.current_stage || '',
    topicTitle: row.topic_title || '',
    topicRel: row.topic_rel || '',
    topicSource: row.topic_source || '',
    stages: safeJsonParse(row.stages_json, {}),
    artifacts: safeJsonParse(row.artifacts_json, {}),
    errorCode: row.error_code || '',
    errorMessage: row.error_message || '',
    errorSuggestion: row.error_suggestion || '',
    errorRecoverable: !!row.error_recoverable,
    logsText: row.logs_text || '',
    startedAt: Number(row.started_at),
    finishedAt: row.finished_at != null ? Number(row.finished_at) : null,
    durationSec: Number(row.duration_sec) || 0,
  }
}

export function nextRunNo(delegationId, root) {
  const db = openDelegationDb(root)
  const row = db.prepare('SELECT COALESCE(MAX(episode_no), 0) as m FROM delegation_runs WHERE delegation_id = ?').get(delegationId)
  return (Number(row?.m) || 0) + 1
}

export function createRun(run, root) {
  const db = openDelegationDb(root)
  const id = run.id || `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const no = run.episodeNo || nextRunNo(run.delegationId, root)
  const startedAt = Number(run.startedAt) || Date.now()
  db.prepare(`
    INSERT INTO delegation_runs (
      id, delegation_id, delegation_name, episode_no, task_id,
      trigger_type, dry_run, status, current_stage,
      topic_title, topic_rel, topic_source,
      stages_json, artifacts_json,
      error_code, error_message, error_suggestion, error_recoverable,
      logs_text, started_at, finished_at, duration_sec
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, run.delegationId, run.delegationName || run.delegationId, no, run.taskId || '',
    run.triggerType || 'manual', run.dryRun ? 1 : 0, run.status || 'running', run.currentStage || '',
    run.topicTitle || '', run.topicRel || '', run.topicSource || '',
    JSON.stringify(run.stages || {}), JSON.stringify(run.artifacts || {}),
    run.errorCode || '', run.errorMessage || '', run.errorSuggestion || '', run.errorRecoverable ? 1 : 0,
    run.logsText || '', startedAt, run.finishedAt ?? null, Number(run.durationSec) || 0,
  )
  return getRun(id, root)
}

export function getRun(runId, root) {
  const db = openDelegationDb(root)
  return rowToRun(db.prepare('SELECT * FROM delegation_runs WHERE id = ?').get(String(runId || '')))
}

export function updateRun(runId, patch, root) {
  const cur = getRun(runId, root)
  if (!cur) return null
  const merged = {
    ...cur,
    ...patch,
    stages: patch.stages !== undefined ? patch.stages : cur.stages,
    artifacts: patch.artifacts !== undefined ? patch.artifacts : cur.artifacts,
  }
  const db = openDelegationDb(root)
  db.prepare(`
    UPDATE delegation_runs
    SET status = ?,
        current_stage = ?,
        topic_title = ?,
        topic_rel = ?,
        topic_source = ?,
        stages_json = ?,
        artifacts_json = ?,
        error_code = ?,
        error_message = ?,
        error_suggestion = ?,
        error_recoverable = ?,
        logs_text = ?,
        finished_at = ?,
        duration_sec = ?
    WHERE id = ?
  `).run(
    merged.status,
    merged.currentStage || '',
    merged.topicTitle || '',
    merged.topicRel || '',
    merged.topicSource || '',
    JSON.stringify(merged.stages || {}),
    JSON.stringify(merged.artifacts || {}),
    merged.errorCode || '',
    merged.errorMessage || '',
    merged.errorSuggestion || '',
    merged.errorRecoverable ? 1 : 0,
    String(merged.logsText || '').slice(-16000),
    merged.finishedAt ?? null,
    Number(merged.durationSec) || 0,
    runId,
  )
  return getRun(runId, root)
}

export function listRuns({ delegationId = '', limit = 60 } = {}, root) {
  const db = openDelegationDb(root)
  const sql = delegationId
    ? 'SELECT * FROM delegation_runs WHERE delegation_id = ? ORDER BY started_at DESC LIMIT ?'
    : 'SELECT * FROM delegation_runs ORDER BY started_at DESC LIMIT ?'
  const rows = delegationId
    ? db.prepare(sql).all(delegationId, limit)
    : db.prepare(sql).all(limit)
  return rows.map(rowToRun)
}



function rowToWork(row) {
  if (!row) return null
  return {
    id: row.id,
    delegationId: row.delegation_id,
    runId: row.run_id,
    workKey: row.work_key,
    topicRel: row.topic_rel,
    title: row.title,
    brand: row.brand || '',
    form: row.form === 'video' ? 'video' : 'image',
    coverUrl: row.cover_url || '',
    videoUrl: row.video_url || '',
    platforms: safeJsonParse(row.platforms_json, []),
    draftRels: safeJsonParse(row.draft_rels_json, []),
    quality: safeJsonParse(row.quality_json, {}),
    reviewStatus: row.review_status || 'pending_review',
    publishStatus: row.publish_status || 'unpublished',
    publishIdempotency: safeJsonParse(row.publish_idempotency_json, {}),
    platformVersions: safeJsonParse(row.platform_versions_json, []),
    isTrial: !!row.is_trial,
    reviewerNote: row.reviewer_note || '',
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

export function upsertWork(work, root, { now = Date.now() } = {}) {
  const db = openDelegationDb(root)
  const existing = work.id ? getWork(work.id, root) : null
  const id = work.id || `work-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const merged = existing ? { ...existing, ...work, id } : { ...work, id, createdAt: work.createdAt || now }
  db.prepare(`
    INSERT INTO delegation_works (
      id, delegation_id, run_id, work_key, topic_rel, title, brand, form,
      cover_url, video_url, platforms_json, draft_rels_json, quality_json,
      review_status, publish_status, publish_idempotency_json, platform_versions_json, is_trial, reviewer_note,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      work_key = excluded.work_key,
      topic_rel = excluded.topic_rel,
      title = excluded.title,
      cover_url = excluded.cover_url,
      video_url = excluded.video_url,
      platforms_json = excluded.platforms_json,
      draft_rels_json = excluded.draft_rels_json,
      quality_json = excluded.quality_json,
      review_status = excluded.review_status,
      publish_status = excluded.publish_status,
      publish_idempotency_json = excluded.publish_idempotency_json,
      platform_versions_json = excluded.platform_versions_json,
      is_trial = excluded.is_trial,
      reviewer_note = excluded.reviewer_note,
      updated_at = excluded.updated_at
  `).run(
    id,
    merged.delegationId,
    merged.runId,
    merged.workKey || merged.title,
    merged.topicRel,
    merged.title,
    merged.brand || '',
    merged.form === 'video' ? 'video' : 'image',
    merged.coverUrl || '',
    merged.videoUrl || '',
    JSON.stringify(merged.platforms || []),
    JSON.stringify(merged.draftRels || []),
    JSON.stringify(merged.quality || {}),
    merged.reviewStatus || 'pending_review',
    merged.publishStatus || 'unpublished',
    JSON.stringify(merged.publishIdempotency || {}),
    JSON.stringify(merged.platformVersions || []),
    merged.isTrial ? 1 : 0,
    merged.reviewerNote || '',
    Number(merged.createdAt) || now,
    now,
  )
  return getWork(id, root)
}

export function promoteTrialWork(workId, root, { now = Date.now() } = {}) {
  const cur = getWork(workId, root)
  if (!cur) return null
  return upsertWork({
    ...cur,
    isTrial: false,
    createdAt: cur.isTrial ? now : cur.createdAt,
  }, root, { now })
}

export function getWork(workId, root) {
  const db = openDelegationDb(root)
  return rowToWork(db.prepare('SELECT * FROM delegation_works WHERE id = ?').get(String(workId || '')))
}

export function listWorks({ delegationId = '', limit = 100 } = {}, root) {
  const db = openDelegationDb(root)
  const sql = delegationId
    ? 'SELECT * FROM delegation_works WHERE delegation_id = ? ORDER BY created_at DESC LIMIT ?'
    : 'SELECT * FROM delegation_works ORDER BY created_at DESC LIMIT ?'
  const rows = delegationId
    ? db.prepare(sql).all(delegationId, limit)
    : db.prepare(sql).all(limit)
  return rows.map(rowToWork)
}

export function updateWorkReview(workId, { reviewStatus, reviewerNote = '' }, root, { now = Date.now() } = {}) {
  const cur = getWork(workId, root)
  if (!cur) return null
  return upsertWork({ ...cur, reviewStatus, reviewerNote }, root, { now })
}

export function recordWorkPublishIdempotency(workId, accountId, record, root, { now = Date.now() } = {}) {
  const cur = getWork(workId, root)
  if (!cur) return null
  const nextIdem = { ...(cur.publishIdempotency || {}), [accountId]: { ...record, at: now } }
  const vals = Object.values(nextIdem)
  const publishStatus = vals.some((v) => v.status === 'published')
    ? 'published'
    : vals.some((v) => v.status === 'draft_saved')
      ? 'draft_saved'
      : vals.some((v) => v.status === 'failed')
        ? 'failed'
        : cur.publishStatus
  return upsertWork({
    ...cur,
    publishIdempotency: nextIdem,
    publishStatus,
    reviewStatus: publishStatus === 'published' ? 'published' : cur.reviewStatus,
  }, root, { now })
}



export function recordTopicHistory({ delegationId, titleNorm, topicRel = '', sourceUrl = '', status = 'used', reason = '' }, root, { now = Date.now() } = {}) {
  const db = openDelegationDb(root)
  const id = `th-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  db.prepare(`
    INSERT INTO topic_history (id, delegation_id, title_norm, topic_rel, source_url, status, reason, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, delegationId, titleNorm, topicRel, sourceUrl, status, reason, now)
}

export function isTopicBlocked(delegationId, titleNorm, root, { windowDays = 7 } = {}) {
  if (!titleNorm) return false
  const db = openDelegationDb(root)
  const cutoff = Date.now() - windowDays * 86_400_000
  const hit = db.prepare(`
    SELECT 1 FROM topic_history
    WHERE title_norm = ? AND (delegation_id = ? OR (status = 'used' AND created_at >= ?))
    LIMIT 1
  `).get(titleNorm, delegationId, cutoff)
  return !!hit
}

export function listTopicHistoryRecent({ days = 7, limit = 300 } = {}, root) {
  const db = openDelegationDb(root)
  const cutoff = Date.now() - days * 86_400_000
  return db.prepare(`
    SELECT * FROM topic_history WHERE status = 'used' AND created_at >= ? ORDER BY created_at DESC LIMIT ?
  `).all(cutoff, limit).map((r) => ({
    id: r.id,
    delegationId: r.delegation_id,
    titleNorm: r.title_norm,
    topicRel: r.topic_rel,
    sourceUrl: r.source_url,
    status: r.status,
    reason: r.reason,
    createdAt: Number(r.created_at),
  }))
}

export function listQueueOverrides(delegationId, root) {
  const db = openDelegationDb(root)
  return db.prepare(`
    SELECT * FROM delegation_topic_queue
    WHERE delegation_id = ?
    ORDER BY excluded ASC, sort_order ASC, created_at ASC
  `).all(String(delegationId || '')).map((r) => ({
    id: r.id,
    delegationId: r.delegation_id,
    title: r.title,
    topicRel: r.topic_rel || '',
    sortOrder: Number(r.sort_order) || 0,
    excluded: !!r.excluded,
    source: r.source || 'user',
    notes: r.notes || '',
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }))
}

export function upsertQueueItem({ id = '', delegationId, title, topicRel = '', sortOrder = 0, excluded = false, source = 'user', notes = '' }, root, { now = Date.now() } = {}) {
  const db = openDelegationDb(root)
  const itemId = id || `tq-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  db.prepare(`
    INSERT INTO delegation_topic_queue (id, delegation_id, title, topic_rel, sort_order, excluded, source, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      topic_rel = excluded.topic_rel,
      sort_order = excluded.sort_order,
      excluded = excluded.excluded,
      notes = excluded.notes,
      updated_at = excluded.updated_at
  `).run(itemId, delegationId, title, topicRel, Number(sortOrder) || 0, excluded ? 1 : 0, source, notes, now, now)
  return itemId
}

export function saveQueueOrder(delegationId, orderedItems = [], root, { now = Date.now() } = {}) {
  const db = openDelegationDb(root)
  db.exec('BEGIN IMMEDIATE')
  try {
    orderedItems.forEach((item, idx) => {
      if (item?.id) {
        db.prepare(`
          UPDATE delegation_topic_queue SET sort_order = ?, updated_at = ?
          WHERE id = ? AND delegation_id = ?
        `).run(idx, now, item.id, delegationId)
      } else if (item?.title) {
        const existing = db.prepare(`
          SELECT id FROM delegation_topic_queue WHERE delegation_id = ? AND title = ? LIMIT 1
        `).get(delegationId, item.title)
        if (existing) {
          db.prepare('UPDATE delegation_topic_queue SET sort_order = ?, excluded = 0, updated_at = ? WHERE id = ?')
            .run(idx, now, existing.id)
        } else {
          upsertQueueItem({
            delegationId,
            title: item.title,
            topicRel: item.rel || item.topicRel || '',
            sortOrder: idx,
            excluded: false,
            source: item.source || 'user',
          }, root, { now })
        }
      }
    })
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  return listQueueOverrides(delegationId, root)
}

export function excludeQueueItem(delegationId, { id = '', title = '', topicRel = '' }, root, { now = Date.now() } = {}) {
  const db = openDelegationDb(root)
  if (id) {
    db.prepare('UPDATE delegation_topic_queue SET excluded = 1, updated_at = ? WHERE id = ? AND delegation_id = ?').run(now, id, delegationId)
    return listQueueOverrides(delegationId, root)
  }
  const existing = db.prepare("SELECT id FROM delegation_topic_queue WHERE delegation_id = ? AND (title = ? OR (topic_rel != '' AND topic_rel = ?)) LIMIT 1")
    .get(delegationId, title, topicRel)
  if (existing) {
    db.prepare('UPDATE delegation_topic_queue SET excluded = 1, updated_at = ? WHERE id = ?').run(now, existing.id)
  } else if (title) {
    upsertQueueItem({ delegationId, title, topicRel, sortOrder: 9999, excluded: true }, root, { now })
  }
  return listQueueOverrides(delegationId, root)
}

export function listTopicHistory(delegationId, root, { limit = 100 } = {}) {
  const db = openDelegationDb(root)
  return db.prepare(`
    SELECT * FROM topic_history WHERE delegation_id = ? ORDER BY created_at DESC LIMIT ?
  `).all(delegationId, limit).map((r) => ({
    id: r.id,
    delegationId: r.delegation_id,
    titleNorm: r.title_norm,
    topicRel: r.topic_rel,
    sourceUrl: r.source_url,
    status: r.status,
    reason: r.reason,
    createdAt: Number(r.created_at),
  }))
}



export function getDelegationSummary(root, { now = Date.now(), timeZone = DEFAULT_TZ } = {}) {
  const delegations = listDelegations(root)
  const works = listWorks({ limit: 500 }, root)
  const ws = weekStartMs(now, timeZone)

  const deliveredThisWeekByDlg = {}
  let deliveredThisWeek = 0
  let pendingReviewCount = 0
  let trialWorksCount = 0

  for (const w of works) {
    if (w.isTrial) {
      trialWorksCount++
      continue
    }
    if (w.createdAt >= ws) {
      deliveredThisWeek++
      deliveredThisWeekByDlg[w.delegationId] = (deliveredThisWeekByDlg[w.delegationId] || 0) + 1
    }
    if (w.reviewStatus === 'pending_review') {
      pendingReviewCount++
    }
  }

  const activeCount = delegations.filter((d) => d.status === 'enabled').length
  const attentionCount = delegations.filter((d) => d.status === 'error' || d.consecutiveFailures > 0).length

  return {
    activeCount,
    deliveredThisWeek,
    pendingReviewCount,
    attentionCount,
    trialWorksCount,
    deliveredThisWeekByDlg,
  }
}

export function getDelegationStats(delegationId, root, { now = Date.now(), timeZone = DEFAULT_TZ } = {}) {
  const runs = listRuns({ delegationId, limit: 200 }, root)
  const works = listWorks({ delegationId, limit: 200 }, root)
  const ws = weekStartMs(now, timeZone)

  let completedRuns = 0
  let partialRuns = 0
  let failedRuns = 0
  let durationSum = 0
  let durationCount = 0
  for (const r of runs) {
    if (r.status === 'completed') completedRuns++
    else if (r.status === 'partial' || r.status === 'pending_action') partialRuns++
    else if (r.status === 'failed') failedRuns++
    if (r.durationSec > 0 && r.status !== 'running') {
      durationSum += r.durationSec
      durationCount++
    }
  }

  const formalWorks = works.filter((w) => !w.isTrial)
  const trialWorks = works.filter((w) => w.isTrial)
  const platformSet = new Set()
  for (const w of formalWorks) {
    for (const p of w.platforms || []) platformSet.add(p)
  }

  return {
    delegationId,
    totalRuns: runs.length,
    completedRuns,
    partialRuns,
    failedRuns,
    successRate: runs.length ? Math.round(((completedRuns + partialRuns) / runs.length) * 100) : 0,
    avgDurationSec: durationCount ? Math.round(durationSum / durationCount) : 0,
    formalWorksCount: formalWorks.length,
    weeklyDelivered: formalWorks.filter((w) => w.createdAt >= ws).length,
    trialWorksCount: trialWorks.length,
    pendingReviewCount: formalWorks.filter((w) => w.reviewStatus === 'pending_review').length,
    approvedCount: formalWorks.filter((w) => w.reviewStatus === 'approved' || w.reviewStatus === 'published').length,
    draftSavedCount: formalWorks.filter((w) => w.publishStatus === 'draft_saved').length,
    platforms: [...platformSet],
  }
}
