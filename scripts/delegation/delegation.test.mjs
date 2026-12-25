import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  claimNextTask,
  computeNextRunAt,
  createRun,
  enqueueTask,
  getDelegation,
  getDelegationSummary,
  getRun,
  getWork,
  heartbeatTask,
  isTopicBlocked,
  listDelegations,
  listRuns,
  listTasks,
  listWorks,
  markTaskRunning,
  openDelegationDb,
  recordTopicHistory,
  recordWorkPublishIdempotency,
  recoverExpiredTasks,
  saveDelegation,
  setDelegationStatus,
  updateRun,
  upsertWork,
} from './delegation-db.mjs'
import { classifyDelegationError } from './error-policy.mjs'
import { createDelegationRuntime, createExecutorAdapter } from './agent-runtime.mjs'
import { resolveTopic } from './topic-engine.mjs'
import { assembleCardPages, ensureAssetsForCard, resolveCardIntent, selectCardTemplate } from './pipeline.mjs'
import { checkImageDeliverable, checkVideoDeliverable, autoFixImageDeliverable } from './quality-check.mjs'
import { createDelegationService } from './service.mjs'
import { parseCreationIntent } from './intent-parser.mjs'
import { getDelegationTopicQueueView } from './topic-engine.mjs'
import { planDelegation, delegationDict, upsertDelegation, setEnabled } from '../delegate-core.mjs'

function makeSandbox() {
  const root = mkdtempSync(join(tmpdir(), 'dlg-v2-'))
  mkdirSync(join(root, 'config'), { recursive: true })
  mkdirSync(join(root, 'metrics'), { recursive: true })
  mkdirSync(join(root, 'src/data'), { recursive: true })
  mkdirSync(join(root, 'content/Projects/作品'), { recursive: true })
  mkdirSync(join(root, 'content/Projects/配图'), { recursive: true })
  mkdirSync(join(root, 'content/Projects/发布排期/小红书/待发布'), { recursive: true })
  mkdirSync(join(root, 'content/Projects/发布排期/抖音/待发布'), { recursive: true })

  writeFileSync(join(root, 'config/products.json'), JSON.stringify({
    products: [
      {
        name: 'BuildHub',
        oneLiner: '独立开发者公开构建导航与工具集',
        entry: 'https://buildhub.dev',
        facts: ['收录真实独立开发产品与构建日志', '提供上线工具清单与每日更新'],
        screens: [],
      },
      {
        name: '醒醒老己小程序',
        oneLiner: '日常情绪陪伴与微习惯打卡小程序',
        facts: ['每日三分钟复盘提醒'],
        screens: [],
      },
    ],
  }))

  writeFileSync(join(root, 'config/accounts.json'), JSON.stringify([
    { id: '小红书', platform: '小红书', key: 'xiaohongshu', group: 'brand' },
    { id: '抖音', platform: '抖音', key: 'douyin', group: 'brand' },
  ]))

  writeFileSync(join(root, 'config/account-groups.json'), JSON.stringify({
    groups: [{ id: 'brand', name: '品牌主账号' }],
  }))

  writeFileSync(join(root, 'config/card-templates.json'), JSON.stringify({
    default: 'n-knowledge',
    templates: [
      { key: 'n-knowledge', label: '知识科普', contentType: 'knowledge', theme: 'mist-line', layouts: { cover: 'cover', body: 'items', closing: 'closing' }, pages: 5, status: 'active' },
      { key: 'cv-ref', label: '参考模板', contentType: 'view', kind: 'reference', status: 'active' },
    ],
  }))

  writeFileSync(join(root, 'config/card-themes.json'), JSON.stringify({
    themes: [{ key: 'mist-line', label: '雾灰细线' }],
  }))

  writeFileSync(join(root, 'config/card-layouts.json'), JSON.stringify({
    layouts: [{ layout: 'cover' }, { layout: 'items' }, { layout: 'closing' }],
  }))

  writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    topics: [],
    viral: [],
    readings: [],
    articles: [],
  }))

  return root
}

/** 生成指定宽高有效 PNG 头+像素的最小测试文件（>10KB 通过过小保护） */
function makeValidPngBuffer(width = 1242, height = 1660) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8
  ihdrData[9] = 2
  const ihdr = Buffer.concat([Buffer.from([0, 0, 0, 13]), Buffer.from('IHDR'), ihdrData, Buffer.alloc(4)])
  const pad = Buffer.alloc(12_000, 0x41)
  return Buffer.concat([sig, ihdr, pad])
}

test('SQLite 兼容迁移：旧 delegations.json 与 delegate-runs.json 无损迁入，且写回镜像同步', () => {
  const root = makeSandbox()
  writeFileSync(join(root, 'config/delegations.json'), JSON.stringify({
    delegations: [{
      id: 'legacy-1',
      name: '旧 BuildHub 委托',
      enabled: true,
      brand: 'BuildHub',
      form: 'image',
      brief: '分享独立开发真实构建经验',
      accounts: ['小红书'],
      at: ['09:00'],
      days: [1, 2, 3, 4, 5, 6, 7],
      card: { layout: '', theme: '', pages: 5 },
      queue: { minLeft: 2, keywords: ['BuildHub'], fillCount: 3 },
      limitMinutes: 40,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }],
  }))

  writeFileSync(join(root, 'metrics/delegate-runs.json'), JSON.stringify({
    runs: [{
      id: 'legacy-1',
      name: '旧 BuildHub 委托',
      no: 1,
      startedAt: Date.now() - 120_000,
      finishedAt: Date.now() - 60_000,
      outcome: 'failed',
      error: '选题检查失败',
      stages: { pick: 'fail' },
      minutes: 1,
    }],
  }))

  openDelegationDb(root)
  const dlgs = listDelegations(root)
  assert.equal(dlgs.length, 1)
  assert.equal(dlgs[0].id, 'legacy-1')
  assert.equal(dlgs[0].goal, '分享独立开发真实构建经验')
  assert.equal(dlgs[0].status, 'enabled')

  const runs = listRuns({ delegationId: 'legacy-1' }, root)
  assert.equal(runs.length, 1)
  assert.equal(runs[0].status, 'failed')
  assert.equal(runs[0].errorMessage, '选题检查失败')

  // 通过 saveDelegation 修改后，config/delegations.json 也保持兼容更新
  saveDelegation({ ...dlgs[0], deliveryMode: 'draft' }, root)
  const mirrored = JSON.parse(readFileSync(join(root, 'config/delegations.json'), 'utf8'))
  assert.equal(mirrored.delegations[0].deliveryMode, 'draft')
})

test('创作分组单独写入委托并通过数据库保留', () => {
  const root = makeSandbox()
  const plan = planDelegation({
    name: '分组创作', goal: '写一篇原创文章', executionMode: 'once', deliveryMode: 'studio',
    creationGroupId: 'brand', accountGroups: [], accounts: [],
  }, delegationDict(root), root)
  upsertDelegation(plan, root)
  const saved = getDelegation(plan.id, root)
  assert.equal(saved.creationGroupId, 'brand')
  assert.deepEqual(saved.accountGroups, [])
})

test('队列调度：单委托最多一个活动任务、租约领取、心跳保活与重启自动恢复', () => {
  const root = makeSandbox()
  const planned = planDelegation({
    id: 'd1',
    name: '队列测试',
    brand: 'BuildHub',
    goal: '构建实践',
    accounts: ['小红书'],
    at: ['08:40'],
  }, delegationDict(root), root)
  saveDelegation(planned, root)

  let t = 1_000_000
  const enq1 = enqueueTask({ delegationId: 'd1', triggerType: 'manual', dedupKey: 'k1', availableAt: t }, root, { now: t })
  assert.equal(enq1.enqueued, true)

  // 同委托已有 waiting 任务时不允许再入第二个活动任务
  const enq2 = enqueueTask({ delegationId: 'd1', triggerType: 'manual', dedupKey: 'k2', availableAt: t }, root, { now: t })
  assert.equal(enq2.enqueued, false)
  assert.equal(enq2.reason, 'already_active')

  const claimed = claimNextTask({ owner: 'worker-a', now: t, leaseMs: 10_000 }, root)
  assert.equal(claimed?.id, enq1.task.id)
  assert.equal(claimed?.attempt, 1)

  const run = createRun({ delegationId: 'd1', delegationName: '队列测试', taskId: claimed.id, currentStage: 'render', startedAt: t }, root)
  markTaskRunning(claimed.id, run.id, 'worker-a', root, { now: t, leaseMs: 10_000 })
  updateRun(run.id, { artifacts: { copyReady: true, title: '测试标题' } }, root)
  const hb = heartbeatTask(claimed.id, 'worker-a', root, { now: t + 5_000, leaseMs: 10_000 })
  assert.equal(hb, true)

  // 模拟进程重启，任务被回收到 waiting 并携带断点阶段与 runId
  const rec = recoverExpiredTasks({ startup: true, now: t + 6_000 }, root)
  assert.equal(rec.recovered.length, 1)
  assert.equal(rec.recovered[0].resumeStage, 'render')

  const waiting = listTasks({ status: 'waiting' }, root)
  assert.equal(waiting.length, 1)
  assert.equal(waiting[0].resumeFromRunId, run.id)
  assert.equal(waiting[0].resumeStage, 'render')
})

test('离线等待与恢复：本地执行器离线不直接判失败；恢复后按合并策略合并过期触发不批量轰炸', async () => {
  const root = makeSandbox()
  // 使用固定 2026-12-15 08:30 (Asia/Shanghai = 00:30 UTC) 作为基准
  const t0 = Date.parse('2026-12-15T00:30:00.000Z')
  let clock = t0
  let online = false

  const planned = planDelegation({
    id: 'offline-dlg',
    name: '离线恢复委托',
    brand: 'BuildHub',
    goal: '写开发笔记',
    accounts: ['小红书'],
    status: 'enabled',
    enabled: true,
    trialPassed: true,
    frequency: { type: 'daily', at: ['08:40', '10:00'], days: [1, 2, 3, 4, 5, 6, 7], timezone: 'Asia/Shanghai' },
    advanced: { catchupPolicy: 'merge', limitMinutes: 30, maxRetries: 2, maxConsecutiveFailures: 3 },
  }, delegationDict(root), root)
  saveDelegation(planned, root, { now: t0 })

  const executor = {
    checkOnline: () => ({ online, reason: online ? '' : '本地执行器离线' }),
    detectCapabilities: () => ({ browser: true, cardRender: true, ffmpeg: true, openfilm: true, tts: true }),
    listConfiguredAgents: () => [{ id: 'codebuddy', label: 'CodeBuddy', installed: true, online }],
  }

  let execCount = 0
  const runtime = createDelegationRuntime({
    root,
    executor,
    now: () => clock,
    executeRun: async () => {
      execCount++
      return { ok: true }
    },
  })

  // 时间推进到 11:00 (03:00 UTC) —— 错过了 08:40 与 10:00 两个时刻
  clock = Date.parse('2026-12-15T03:00:00.000Z')
  runtime.tickSchedule(clock)
  // 离线状态调用 processOneTask：保持 waiting，不失败、不扣连败计数
  const offlineRes = await runtime.processOneTask({ nowMs: clock })
  assert.equal(offlineRes, null)
  assert.equal(execCount, 0)
  assert.equal(listTasks({ status: 'waiting' }, root).length, 1, '离线合并过期触发：只保留 1 条合并任务')
  assert.equal(getDelegation('offline-dlg', root).status, 'enabled', '离线等待不得标记异常')

  // 本地执行器恢复上线 → 立即领取并只执行合并后的 1 次创作
  online = true
  const res1 = await runtime.processOneTask({ nowMs: clock + 1000 })
  assert.equal(res1?.ok, true)
  assert.equal(execCount, 1)

  const dlgAfter = getDelegation('offline-dlg', root)
  assert.ok(dlgAfter.nextRunAt > clock + 1000, '完成后推进 nextRunAt 到未来下一次时刻')
})

test('异常分类与 3 次连续失败熔断：可恢复重试后转阶段恢复；连续 3 次失败后自动暂停调度', async () => {
  const root = makeSandbox()
  const t0 = 1_000_000
  const planned = planDelegation({
    id: 'cb-dlg',
    name: '熔断测试',
    brand: 'BuildHub',
    goal: '功能拆解',
    accounts: ['小红书'],
    at: ['08:40'],
    status: 'enabled',
    enabled: true,
    trialPassed: true,
    advanced: { maxRetries: 1, maxConsecutiveFailures: 3, limitMinutes: 30, catchupPolicy: 'merge' },
  }, delegationDict(root), root)
  saveDelegation(planned, root, { now: t0 })

  const executor = {
    checkOnline: () => ({ online: true }),
    detectCapabilities: () => ({ browser: true, cardRender: true, ffmpeg: true, openfilm: true, tts: true }),
  }

  let clock = t0
  let mode = 'net_fail'
  const seenResumeStages = []

  const runtime = createDelegationRuntime({
    root,
    executor,
    now: () => clock,
    executeRun: async ({ resumeStage }) => {
      seenResumeStages.push(resumeStage)
      if (mode === 'net_fail') {
        const cls = classifyDelegationError('fetch failed ETIMEDOUT')
        return { ok: false, failedStage: 'render', errorCode: cls.code, errorMessage: cls.message, errorSuggestion: cls.suggestion, recoverable: cls.recoverable }
      }
      return { ok: true }
    },
  })

  // 1) 可恢复错误触发第 1 次失败 → 自动退避重试，且从 render 阶段恢复
  runtime.triggerManual('cb-dlg', { triggerType: 'schedule' })
  const rRetry = await runtime.processOneTask({ nowMs: clock })
  assert.equal(rRetry.retrying, true)
  clock += 60_000
  mode = 'ok'
  const rRecovered = await runtime.processOneTask({ nowMs: clock })
  assert.equal(rRecovered.ok, true)
  assert.equal(seenResumeStages[1], 'render', '第二次自动重试必须从安全的 render 断点恢复')

  // 2) 连续 3 次彻底失败（含不可恢复或耗尽重试）触发自动熔断，委托状态变 error
  mode = 'net_fail'
  for (let i = 0; i < 3; i++) {
    runtime.triggerManual('cb-dlg', { triggerType: 'schedule' })
    clock += 10_000
    await runtime.processOneTask({ nowMs: clock }) // attempt 1 -> backoff
    clock += 60_000
    await runtime.processOneTask({ nowMs: clock }) // attempt 2 -> exhausted -> consecutiveFailures++
  }

  const breakerDlg = getDelegation('cb-dlg', root)
  assert.equal(breakerDlg.status, 'error')
  assert.equal(breakerDlg.enabled, false)
  assert.equal(breakerDlg.consecutiveFailures, 3)
  assert.ok(breakerDlg.lastError.length > 0)
  assert.ok(breakerDlg.lastSuggestion.length > 0)
})

test('选题引擎：拦截无关爆款、永久历史去重、允许原创时生成原创、禁止原创时诚实阻塞', async () => {
  const root = makeSandbox()
  // 插入两条完全无关的鸡汤笔记与一条已使用的标题
  writeFileSync(join(root, 'src/data/generated.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    topics: [
      {
        title: '人类快感TOP50排行榜',
        file: 'Projects/选题池/unrelated.md',
        status: '待创作',
        form: 'image',
        product: 'BuildHub',
        sourceFile: 'Inbox/爆款采集/xhs/unrelated.md',
        sourceUrl: 'https://www.xiaohongshu.com/explore/123',
        script: '今天聊一聊生活中的多巴胺与美食快乐排行',
      },
    ],
    viral: [],
    readings: [],
    articles: [],
  }))
  mkdirSync(join(root, 'content/Inbox/爆款采集/xhs'), { recursive: true })
  writeFileSync(join(root, 'content/Inbox/爆款采集/xhs/unrelated.md'), '# 人类快感TOP50')

  const dlg = planDelegation({
    id: 'topic-test',
    name: 'BuildHub 选题验证',
    brand: 'BuildHub',
    goal: '拆解独立开发者每日提交与功能迭代',
    accounts: ['小红书'],
    at: ['08:40'],
  }, delegationDict(root), root)
  saveDelegation(dlg, root)

  let callCount = 0
  const mockExecutor = {
    generateText: async ({ system }) => {
      callCount++
      // 第一次是 verifyExternalRelevance 对「人类快感TOP50排行榜」的判断 -> 判定无关
      if (system.includes('内容选题审核编辑')) {
        return { ok: true, text: JSON.stringify({ ok: false, reason: '生活美食内容与 BuildHub 独立开发定位无关' }) }
      }
      // 第二次是原创选题生成
      return {
        ok: true,
        text: JSON.stringify({
          title: 'BuildHub 每日功能上架拆解清单',
          angle: '说明独立开发者怎样用每天一条小步更新拿到首批种子用户',
          keyFacts: ['收录真实独立开发产品与构建日志'],
          source: 'brand_kb',
        }),
      }
    },
  }

  const picked = await resolveTopic({ delegation: dlg, root, executor: mockExecutor })
  assert.equal(picked.ok, true)
  assert.equal(picked.topic.title, 'BuildHub 每日功能上架拆解清单')
  assert.equal(picked.topic.source, 'brand_kb')
  assert.equal(isTopicBlocked('topic-test', '人类快感top50排行榜', root), true, '无关选题必须记入永久屏蔽历史，不再循环失败')
  assert.ok(existsSync(join(root, picked.topic.rel)), '生成的原创选题应真实落盘在 content/Projects/作品/')

  // 显式禁止原创且要求外部素材时，不得伪造数据，必须明确阻塞提示
  const strictDlg = {
    ...dlg,
    topicPolicy: { ...dlg.topicPolicy, allowOriginal: false, requireExternal: true },
  }
  const strictRes = await resolveTopic({ delegation: strictDlg, root, executor: mockExecutor })
  assert.equal(strictRes.ok, false)
  assert.equal(strictRes.errorCode, 'external_source_empty')
})

test('质量门禁：拦截缺失图片/尺寸异常/跨品牌串词；放行真实完整的图文与视频产物', () => {
  const root = makeSandbox()
  const dlg = { brand: 'BuildHub', form: 'image' }
  const draftRel = 'content/Projects/发布排期/小红书/待发布/demo.md'
  writeFileSync(join(root, draftRel), [
    '# BuildHub 实操指南',
    '配图数据：demo-cards.json',
    '## 正文',
    '这里详细记录了 BuildHub 如何帮助独立开发者整理构建日志与产品清单，按步骤完成每日公开构建分享。（AI 辅助整理）',
  ].join('\n'))

  const jsonRel = 'content/Projects/配图/demo-cards.json'
  writeFileSync(join(root, jsonRel), JSON.stringify({
    slug: 'demo-cards',
    product: 'BuildHub',
    intent: 'promo',
    pages: [
      { layout: 'cover', title: ['BuildHub', ['实践', 'hot']], echo: '实操路径', items: [{ zh: '公开构建日志' }] },
      { layout: 'items', title: '步骤一', items: [{ zh: '记录每天解决的一个具体技术卡点' }] },
      { layout: 'closing', commercial: true, head: '下一步', lines: ['打开主页查看收录清单'], cta: '欢迎体验 BuildHub' },
    ],
  }))

  // 未生成 PNG 时质量检查必须失败
  const failQc = checkImageDeliverable({ root, delegation: dlg, drafts: [{ platform: '小红书', rel: draftRel }], expectPages: 3, slug: 'demo-cards' })
  assert.equal(failQc.passed, false)
  assert.match(failQc.summary, /配图输出目录不存在/)

  // 写入 3 张 1242x1660 PNG 后通过质量检查
  const outDir = join(root, 'public/cards/demo-cards')
  mkdirSync(outDir, { recursive: true })
  const pngBuf = makeValidPngBuffer(1242, 1660)
  writeFileSync(join(outDir, '01.png'), pngBuf)
  writeFileSync(join(outDir, '02.png'), pngBuf)
  writeFileSync(join(outDir, '03.png'), pngBuf)

  const okQc = checkImageDeliverable({ root, delegation: dlg, drafts: [{ platform: '小红书', rel: draftRel }], expectPages: 3, slug: 'demo-cards' })
  assert.equal(okQc.passed, true, okQc.summary)

  // 跨品牌串词（在 BuildHub 稿中混入「醒醒老己小程序」）必须被质量门禁拦住
  writeFileSync(join(root, draftRel), [
    '# BuildHub 实操指南',
    '配图数据：demo-cards.json',
    '## 正文',
    '这里提到了不相关的醒醒老己小程序，导致品牌串联。',
  ].join('\n'))
  const leakQc = checkImageDeliverable({ root, delegation: dlg, drafts: [{ platform: '小红书', rel: draftRel }], expectPages: 3, slug: 'demo-cards' })
  assert.equal(leakQc.passed, false)
  assert.match(leakQc.summary, /品牌相关性.*醒醒老己小程序/)
})

test('发布幂等性与服务全套动作：review-work / publish-work 避免重复推送，duplicate / summary 正确统计', async () => {
  const root = makeSandbox()
  const planned = planDelegation({
    id: 'idem-dlg',
    name: '幂等委托',
    brand: 'BuildHub',
    goal: '功能说明',
    accounts: ['小红书', '抖音'],
    at: ['08:40'],
  }, delegationDict(root), root)
  saveDelegation(planned, root)

  const draft1 = 'content/Projects/发布排期/小红书/待发布/t1.md'
  const draft2 = 'content/Projects/发布排期/抖音/待发布/t1.md'
  writeFileSync(join(root, draft1), '# 标题\n\n## 正文\n\n内容测试')
  writeFileSync(join(root, draft2), '# 标题\n\n## 抖音文案\n\n内容测试')

  const work = upsertWork({
    id: 'w-1',
    delegationId: 'idem-dlg',
    runId: 'r-1',
    workKey: 't1',
    topicRel: 'content/Projects/作品/t1.md',
    title: '幂等测试标题',
    brand: 'BuildHub',
    form: 'image',
    platforms: ['小红书', '抖音'],
    draftRels: [draft1, draft2],
    quality: { passed: true, summary: '通过' },
    reviewStatus: 'pending_review',
    publishStatus: 'unpublished',
  }, root)

  const summary = getDelegationSummary(root)
  assert.equal(summary.deliveredThisWeek, 1)
  assert.equal(summary.pendingReviewCount, 1)

  const pushCalls = []
  const srv = createDelegationService({
    root,
    port: 5999,
    token: 'tok',
    autoStart: false,
    fetchImpl: async (url, init) => {
      pushCalls.push(JSON.parse(String(init?.body || '{}')))
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    },
  })

  // 审核通过
  const rev = srv.reviewWork(work.id, { action: 'approve', note: 'LGTM' })
  assert.equal(rev.ok, true)
  assert.equal(rev.work.reviewStatus, 'approved')

  // 第一次推送到两个账号
  const pub1 = await srv.publishWork(work.id, { mode: 'draft' })
  assert.equal(pub1.ok, true)
  assert.equal(pushCalls.length, 2)
  assert.equal(getWork(work.id, root).publishStatus, 'draft_saved')

  // 第二次重复推送：由于存在幂等记录，直接跳过不再触发 /__push
  const pub2 = await srv.publishWork(work.id, { mode: 'draft' })
  assert.equal(pub2.ok, true)
  assert.equal(pushCalls.length, 2, '幂等机制必须拦截重复推送，不产生重复外部请求')
  assert.equal(pub2.results.every((r) => r.skipped), true)
})

test('新功能设计覆盖：意图解析、无品牌无账号单次创作、试运行隔离转正、局部失败单账号重试与 1 轮质量自修复', async () => {
  const root = makeSandbox()
  writeFileSync(join(root, 'config/products.json'), JSON.stringify({
    products: [
      {
        name: '今晚整花活小程序',
        oneLiner: '聚会玩法小程序：8 个玩法、747 道题，按场合选题。',
        entry: '微信搜「今晚整花活」',
        facts: ['8 个玩法', '747 道题、86 对卧底词', '5 种场合'],
        screens: [],
      },
    ],
  }))

  // 1) 自然语言意图解析：能准确识别「今晚整花活小程序」/ 清单合集 / 自然植入 / 小红书 / 推送草稿箱
  const parsed = await parseCreationIntent({
    prompt: '帮我宣传今晚整花活小程序，做一篇聚会小游戏推荐的清单合集图文，自然植入产品，放到小红书草稿箱',
    root,
  })
  assert.equal(parsed.ok, true)
  assert.equal(parsed.recommendation.brand, '今晚整花活小程序')
  assert.equal(parsed.recommendation.executionMode, 'once')
  assert.equal(parsed.recommendation.creationConfig.contentType, '清单合集')
  assert.equal(parsed.recommendation.creationConfig.productPlacement, 'natural')
  assert.deepEqual(parsed.recommendation.accounts, ['小红书'])
  assert.equal(parsed.recommendation.deliveryMode, 'platform_draft')

  // 2) 单次创作允许不植入品牌、不选发布账号，且支持 1~12 页与保存到作品管理
  const studioOnce = planDelegation({
    name: '纯干货单次图文',
    goal: '写一篇朋友聚会不冷场的三个破冰原则',
    executionMode: 'once',
    form: 'image',
    brand: '',
    accounts: [],
    deliveryMode: 'studio',
    template: { mode: 'auto', pages: 1 },
    creationConfig: { contentType: '实用教程', productPlacement: 'none' },
  }, delegationDict(root), root)
  saveDelegation(studioOnce, root)
  assert.equal(studioOnce.executionMode, 'once')
  assert.equal(studioOnce.nextRunAt, null)
  assert.equal(studioOnce.template.pages, 1)

  // 3) 试运行隔离：试运行作品不计入本周正式交付与待审核，转正后计入统计并记历史去重
  const promoDlg = planDelegation({
    id: 'huohua-promo',
    name: '今晚整花活 · 清单合集',
    brand: '今晚整花活小程序',
    executionMode: 'once',
    form: 'image',
    goal: '推荐朋友聚会不冷场的玩法清单',
    accounts: ['小红书', '抖音'],
    deliveryMode: 'platform_draft',
    creationConfig: { contentType: '清单合集', productPlacement: 'natural' },
  }, delegationDict(root), root)
  saveDelegation(promoDlg, root)

  const dXhs = 'content/Projects/发布排期/小红书/待发布/huohua-1.md'
  const dDy = 'content/Projects/发布排期/抖音/待发布/huohua-1.md'
  writeFileSync(join(root, dXhs), '# 朋友聚会必备清单\n\n## 正文\n\n今晚整花活小程序收录了8个聚会玩法，直接按场合选题即可。')
  writeFileSync(join(root, dDy), '# 朋友聚会必备清单\n\n## 抖音文案\n\n今晚整花活小程序，8个玩法直接玩。')

  const trialWork = upsertWork({
    id: 'work-trial-1',
    delegationId: promoDlg.id,
    runId: 'run-trial-1',
    workKey: 'huohua-1',
    topicRel: 'content/Projects/作品/huohua-1.md',
    title: '朋友聚会必备清单',
    brand: '今晚整花活小程序',
    form: 'image',
    platforms: ['小红书', '抖音'],
    draftRels: [dXhs, dDy],
    platformVersions: [
      { accountId: '小红书', platform: '小红书', rel: dXhs, draftStatus: 'ready' },
      { accountId: '抖音', platform: '抖音', rel: dDy, draftStatus: 'ready' },
    ],
    quality: { passed: true, summary: '全部质量检查通过' },
    reviewStatus: 'pending_review',
    publishStatus: 'unpublished',
    isTrial: true,
  }, root)
  writeFileSync(join(root, 'content/Projects/作品/huohua-1.md'), '# 朋友聚会必备清单\n\n- 状态：试运行\n')

  const sumBefore = getDelegationSummary(root)
  assert.equal(sumBefore.deliveredThisWeek, 0, '试运行作品不得计入本周正式交付')
  assert.equal(sumBefore.trialWorksCount, 1)

  // 4) 部分成功 & 仅重试失败账号验证（模拟小红书成功，抖音失败，重试只补发抖音）
  const calls = []
  let failDouyin = true
  const srv = createDelegationService({
    root,
    port: 5998,
    token: 't',
    autoStart: false,
    executorOverrides: {
      generateText: async () => ({
        ok: true,
        text: JSON.stringify([
          { title: '聚会破冰游戏必玩Top5', judge: '多人热场立竿见影' },
          { title: '谁是卧底高阶词库推荐', judge: '86对卧底词轻松控场' },
        ]),
      }),
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'))
      calls.push(body.account)
      if (body.account === '抖音' && failDouyin) {
        return { ok: false, status: 502, json: async () => ({ ok: false, error: '抖音草稿接口临时超时' }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    },
  })

  // 未转正前禁止推草稿箱
  const blockedPub = await srv.publishWork(trialWork.id, { mode: 'draft' })
  assert.equal(blockedPub.ok, false)

  // 试运行转正 -> 计入统计并写入已用去重历史
  const promoted = srv.promoteTrial(trialWork.id)
  assert.equal(promoted.ok, true)
  assert.equal(promoted.work.isTrial, false)
  assert.equal(getDelegationSummary(root).deliveredThisWeek, 1)
  assert.equal(isTopicBlocked(promoDlg.id, '朋友聚会必备清单', root), true)

  const partialRes = await srv.publishWork(trialWork.id, { mode: 'draft' })
  assert.equal(partialRes.ok, false)
  assert.equal(partialRes.partial, true)
  assert.deepEqual(calls, ['小红书', '抖音'])

  // 只重试失败账号，不得重复推送已成功的小红书
  failDouyin = false
  const retryFailedRes = await srv.publishWork(trialWork.id, { mode: 'draft', onlyFailed: true })
  assert.equal(retryFailedRes.ok, true)
  assert.deepEqual(calls, ['小红书', '抖音', '抖音'])

  // 5) 另存为周期 & 选题队列排序移除
  const recRes = srv.saveAsRecurring(promoDlg.id)
  assert.equal(recRes.ok, true)
  assert.equal(recRes.delegation.executionMode, 'recurring')

  await srv.queueFill(recRes.id, { count: 2 })
  const q1 = getDelegationTopicQueueView(recRes.delegation, root)
  assert.equal(q1.length, 2)
  const reversed = [q1[1], q1[0]]
  srv.queueReorder(recRes.id, reversed)
  const q2 = getDelegationTopicQueueView(recRes.delegation, root)
  assert.equal(q2[0].title, reversed[0].title)
  srv.queueRemove(recRes.id, q2[0])
  const q3 = getDelegationTopicQueueView(recRes.delegation, root)
  assert.equal(q3.length, 1)

  // 6) 1 轮质量自动修复（条数超限 + 缺 AI 标识自动局部修复，无循环）
  const overflowCard = 'content/Projects/配图/overflow.json'
  writeFileSync(join(root, overflowCard), JSON.stringify({
    slug: 'overflow',
    pages: [{ layout: 'cover', title: ['测试标题'], items: [{ zh: '1' }, { zh: '2' }, { zh: '3' }, { zh: '4' }, { zh: '5' }, { zh: '6' }] }],
  }))
  const fix = autoFixImageDeliverable({
    root,
    cardJsonRel: overflowCard,
    drafts: [{ platform: '小红书', rel: dXhs }],
    qc: { passed: false, summary: '文字溢出' },
  })
  assert.equal(fix.fixed, true)
  assert.equal(fix.needRerender, true)
  const fixedCard = JSON.parse(readFileSync(join(root, overflowCard), 'utf8'))
  assert.equal(fixedCard.pages[0].items.length, 5)
})

test('配图管线回归：封面不丢标题、cv 烘焙图不当主题封面、兜底不硬编码、intent 取值合法', async () => {
  const root = makeSandbox()
  writeFileSync(join(root, 'config/card-templates.json'), JSON.stringify({
    default: 'n-knowledge',
    templates: [
      {
        key: 'cv-demo', label: 'Canva 参考', contentType: 'tutorial', kind: 'native', status: 'active',
        layouts: { cover: 'full-bleed-cover', body: 'steps', closing: 'arrow-strip' }, pages: 5,
        cover: 'cards/_canva/cv-demo.jpg',
      },
      { key: 'n-knowledge', label: '知识科普', contentType: 'knowledge', layouts: { cover: 'cover', body: 'items', closing: 'closing' }, pages: 5, status: 'active' },
    ],
  }))

  const delegation = {
    id: 'd1', name: '回归委托', brand: 'BuildHub',
    goal: '写一篇新手上手步骤教程', brief: '',
    template: { mode: 'auto' }, card: {}, creationConfig: { productPlacement: 'none' },
  }
  const topic = { title: '新手上手清单', answer: '先跑通最小闭环', rel: 'content/Projects/作品/x.md' }
  const brandCtx = { brandName: '', oneLiner: '', facts: [], screens: [], entry: '' }
  const plan = {
    coverTitle: '测试封面标题', coverEcho: '一句副句',
    coverHighlights: ['要点一', '要点二'],
    bodyPages: [{ title: '第一步', summary: '先做最小闭环', items: ['动手一', '动手二'] }],
    closingHead: '写在最后', closingLines: ['收束一句'], closingCta: '收藏备用',
  }

  // 自动匹配仍可命中 cv-* 模板拿正文版式，但封面必须降级为会渲染标题的文字版式
  const tpl = selectCardTemplate({ delegation, topic, root })
  assert.equal(tpl.key, 'cv-demo')
  const pages = assembleCardPages({ plan, tpl, delegation, brandCtx, topic })
  assert.equal(pages[0].layout, 'cover')
  assert.ok(Array.isArray(pages[0].title) && pages[0].title.length > 0, '封面必须带主题标题')
  assert.ok(!String(pages[0].img || '').includes('_canva'), 'cv-* 烘焙模板图不得作为主题封面')

  // 提供按主题另配的整页封面图时，full-bleed-cover 才保留
  const pagesBleed = assembleCardPages({
    plan: { ...plan, coverImage: 'public/materials/topic-cover.png' },
    tpl, delegation, brandCtx, topic,
  })
  assert.equal(pagesBleed[0].layout, 'full-bleed-cover')
  assert.equal(pagesBleed[0].img, 'public/materials/topic-cover.png')

  // 素材阶段兜底：full-bleed-cover 页引用了不存在的图时同样降级为文字封面
  const bleedCardRel = 'content/Projects/配图/bleed-guard.json'
  writeFileSync(join(root, bleedCardRel), JSON.stringify({
    slug: 'bleed-guard',
    pages: [
      { layout: 'full-bleed-cover', img: 'public/materials/missing.png', title: [['主题标题']], echo: '副句', items: [{ zh: '要点' }] },
      { layout: 'items', title: '正文', items: [{ zh: '内容' }] },
    ],
  }))
  await ensureAssetsForCard({
    cardJsonRel: bleedCardRel, delegation, topic, brandCtx, root, logger: { info: () => {} },
  })
  const fixedBleed = JSON.parse(readFileSync(join(root, bleedCardRel), 'utf8'))
  assert.equal(fixedBleed.pages[0].layout, 'cover')
  assert.equal(fixedBleed.pages[0].img, undefined)

  // 模板库为空时兜底不再硬编码 cv-eaguy7anz6g / full-bleed-cover
  writeFileSync(join(root, 'config/card-templates.json'), JSON.stringify({ default: 'missing', templates: [] }))
  const fallback = selectCardTemplate({ delegation, topic, root })
  assert.notEqual(fallback.key, 'cv-eaguy7anz6g')
  assert.notEqual(fallback.layouts?.cover, 'full-bleed-cover')

  // intent 只输出 CardIntent 合法值，绝不出现 editorial
  assert.equal(resolveCardIntent({ placement: 'none', brandName: '' }), 'value')
  assert.equal(resolveCardIntent({ placement: 'none', brandName: 'BuildHub' }), 'value')
  assert.equal(resolveCardIntent({ placement: 'natural', brandName: 'BuildHub' }), 'promo')
  for (const placement of ['none', 'natural', 'focused']) {
    for (const brandName of ['', 'BuildHub']) {
      assert.ok(['value', 'mixed', 'promo'].includes(resolveCardIntent({ placement, brandName })))
    }
  }
})

test('周期每日自动创作：试运行激活、手动启用生效、同分钟/同窗口去重与连续 3 天自动调度交付', async () => {
  const root = makeSandbox()
  // 2026-12-19 08:50 Asia/Shanghai (00:50 UTC)
  let clock = Date.parse('2026-12-19T00:50:00.000Z')

  // 1) 新建周期每日委托（先暂停，模拟「仅保存配置」）-> 手动开启即可接入定时，无需卡死在 !trialPassed
  const savedPaused = planDelegation({
    id: 'daily-manual-enable',
    name: '每日手动启用验证',
    brand: 'BuildHub',
    executionMode: 'recurring',
    status: 'paused',
    enabled: false,
    goal: '每日输出一条开发效率心得',
    accounts: ['小红书'],
    deliveryMode: 'studio',
    frequency: { type: 'daily', at: ['09:00'], days: [1, 2, 3, 4, 5, 6, 7], timezone: 'Asia/Shanghai' },
  }, delegationDict(root), root)
  saveDelegation(savedPaused, root, { now: clock })
  setEnabled(savedPaused.id, true, root)
  const afterManualEnable = getDelegation(savedPaused.id, root)
  assert.equal(afterManualEnable.status, 'enabled')
  assert.equal(afterManualEnable.trialPassed, true, '手动恢复/启用周期委托时必须同步允许定时调度')
  assert.ok(afterManualEnable.nextRunAt > clock, '必须生成未来下次执行时间')

  // 2) 新建另一条周期每日委托：走「创建并试运行 -> 自动激活周期调度 -> 连续 3 天每天 09:00 自动触发」
  const daily = planDelegation({
    id: 'daily-auto-3days',
    name: '今晚整花活每日图文',
    brand: 'BuildHub',
    executionMode: 'recurring',
    status: 'paused',
    enabled: false,
    trialPassed: false,
    goal: '每日推荐一个实用开发工具技巧',
    accounts: ['小红书'],
    deliveryMode: 'studio',
    frequency: { type: 'daily', at: ['09:00'], days: [1, 2, 3, 4, 5, 6, 7], timezone: 'Asia/Shanghai' },
  }, delegationDict(root), root)
  saveDelegation(daily, root, { now: clock })
  // 关闭 daily-manual-enable 以便专注统计 daily-auto-3days
  setEnabled(savedPaused.id, false, root)

  const scheduledRuns = []
  const runtime = createDelegationRuntime({
    root,
    executor: {
      checkOnline: () => ({ online: true }),
      detectCapabilities: () => ({ browser: true, cardRender: true, ffmpeg: true, openfilm: true, tts: true }),
    },
    now: () => clock,
    executeRun: async ({ run }) => {
      scheduledRuns.push({ triggerType: run.triggerType, dryRun: run.dryRun, at: clock })
      return { ok: true, artifacts: { title: `每日作品-${scheduledRuns.length}` } }
    },
  })

  // 首次试运行（08:51）成功后自动开启周期调度并计算当天 09:00 nextRunAt
  clock = Date.parse('2026-12-19T00:51:00.000Z')
  runtime.triggerManual('daily-auto-3days', { dryRun: true, triggerType: 'trial' })
  const trialRes = await runtime.processOneTask({ nowMs: clock })
  assert.equal(trialRes.ok, true)

  const activated = getDelegation('daily-auto-3days', root)
  assert.equal(activated.status, 'enabled')
  assert.equal(activated.trialPassed, true)
  const day1Slot = Date.parse('2026-12-19T01:00:00.000Z') // 12/19 09:00:00 CST
  assert.equal(activated.nextRunAt, day1Slot, '试运行完成后应精准锁定当期 09:00')

  // Day 1 09:00:00 整点自动触发（同分钟内重复扫描 tickSchedule 绝不重复入队，且 nextRunAt 必须推进到 Day 2）
  clock = day1Slot
  const trig1 = runtime.tickSchedule({ nowMs: clock })
  assert.equal(trig1.length, 1, 'Day 1 到点应触发 1 次定时任务')
  const dupSameMin = runtime.tickSchedule({ nowMs: clock + 30_000 })
  assert.equal(dupSameMin.length, 0, '同分钟/已推进窗口后不得重复触发')
  const exec1 = await runtime.processOneTask({ nowMs: clock + 500 })
  assert.equal(exec1?.ok, true)
  assert.equal(getDelegation('daily-auto-3days', root).nextRunAt, day1Slot + 86_400_000, 'Day 1 完成后 nextRunAt 必须推进到 Day 2 09:00')

  // Day 2 09:00:05 自动触发
  clock = day1Slot + 86_400_000 + 5000
  const trig2 = runtime.tickSchedule({ nowMs: clock })
  assert.equal(trig2.length, 1, 'Day 2 到点应触发 1 次定时任务')
  const exec2 = await runtime.processOneTask({ nowMs: clock + 1000 })
  assert.equal(exec2?.ok, true)
  assert.equal(getDelegation('daily-auto-3days', root).nextRunAt, day1Slot + 2 * 86_400_000)

  // Day 3 09:00:10 自动触发
  clock = day1Slot + 2 * 86_400_000 + 10_000
  const trig3 = runtime.tickSchedule({ nowMs: clock })
  assert.equal(trig3.length, 1, 'Day 3 到点应触发 1 次定时任务')
  const exec3 = await runtime.processOneTask({ nowMs: clock + 1000 })
  assert.equal(exec3?.ok, true)
  assert.equal(getDelegation('daily-auto-3days', root).nextRunAt, day1Slot + 3 * 86_400_000)

  // 汇总确认：1 次试运行 + 连续 3 次周期自动调度（非手动触发）
  assert.equal(scheduledRuns.length, 4)
  assert.equal(scheduledRuns[0].triggerType, 'trial')
  assert.deepEqual(
    scheduledRuns.slice(1).map((r) => r.triggerType),
    ['schedule', 'schedule', 'schedule'],
  )
})
