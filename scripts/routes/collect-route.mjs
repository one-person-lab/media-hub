
import { spawn } from 'node:child_process'
import { nodeExecutable, nodeEnv } from '../desktop/node-runtime.mjs'
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  handleCollect, writeDraftMd, deleteDraftMd, deleteTopicDrafts, scheduleNote,
  writeTopicMd, promoteTopic, setTopicForm, archiveTopicMd, archiveNoteMd, archiveViralMd, markTopicConverted, markSaved, writeCardJson,
  writeBenchmarkMd, archiveBenchmarkMd, loadAiContext,
} from '../collect-note-core.mjs'
import { applyLessonSection } from '../lesson-core.mjs'
import { captureScriptOnce } from '../capture-script.mjs'
import { holdJob, STOPPED_TEXT } from '../run-jobs.mjs'
import { runTeardown, runReviewDraft, extractScript, chatCompletion } from '../llm-core.mjs'
import { refineTargets, runRefinePlan, applyRefineEdits } from '../refine-core.mjs'
import { planSameStyle, writeSameStyle } from '../same-style-core.mjs'
import { readProducts, writeProduct, listShotImages } from '../products-core.mjs'
import { dropClone, promoteClone, sanitizeTokens, saveClone } from '../clone-visual-core.mjs'
import { dropVideoTemplate, promoteVideoCandidate, saveVideoCandidates } from '../video-harvest-core.mjs'
import { distillVideoStructures } from '../video-distill-core.mjs'
import { activeContent, activeWorkspaceRoot } from '../user-workspace.mjs'
import { formatCreationContext, readCreationSnapshot } from '../creation/creation-context.mjs'
import { GATES } from '../entitlement-core.mjs'

export function createCollectRoutes(deps) {
  const {
    root: ROOT, content: fallbackContent, logger, json, readBody, errText, refresh,
    getSyncJob, taskCn, creditOk, denyCredit, chargeCredits,
    VIRAL_SEARCH_FILE, BENCH_SEARCH_FILE,
    renderCardPages, renderTemplateThumbs, renderClonePreview,
    gate, tierOf, noteActivation,
  } = deps

  
  const denied = (req, res, gateName, ctx) => {
    const d = gate?.(req, gateName, ctx)
    if (!d) return false
    json(res, d.status, d.body)
    return true
  }

  
  const watermarkOf = (req) => (tierOf?.(req) === 'free' ? 'Made with Loop · loop.buildhub.cn' : '')

  
  async function collect(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const result = await handleCollect(JSON.parse((await readBody(req)) || '{}'))
      json(res, 200, result)
      logger.info(`[collect] ${result.file}${result.image ? ' (+图)' : ''}${result.videoFile ? ` (+源片 public/${result.videoFile})` : ''}${result.keptAnalysis ? ' (已保留拆解)' : ''}${result.converted ? ` (已建作品「${result.converted}」)` : ''}`)
      refresh()
      autoTeardown(result.file, { rescan: true })
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  function autoTeardown(rel, { rescan = false } = {}) {
    const wsRoot = activeWorkspaceRoot('')
    const dataRoot = wsRoot || ROOT
    const run = () => {
      const abs = join(dataRoot, rel)
      if (!existsSync(abs)) return
      const md = readFileSync(abs, 'utf8')
      
      if (/^analysis:/m.test(md) && /^\s*subject:\s*\S/m.test(md) && !/^\s*why:\s*\S/m.test(md)) return
      if (!extractScript(md)) {
        logger.info(`[teardown] 跳过 ${rel}：没有「## 脚本」段（原图/原视频未获取到，可在详情页点「重新生成原文」）`)
        return
      }
      logger.info(`[teardown] 开始 ${rel}`)
      runTeardown(rel, (m) => logger.info(`[teardown] ${rel} ${m}`))
        .then((r) => logger.info(r.ok ? `[teardown] ✓ ${rel} 五层已写回` : `[teardown] 失败 ${rel}：${r.error}`))
        .then(() => refresh(wsRoot))
    }
    if (!rescan) return run()
    
    captureScriptOnce(rel, { root: dataRoot })
      .then((s) => logger.info(s.ok ? `[script] ${s.name}：${s.kind} ${s.chars} 字` : `[script] 跳过 ${rel}：${s.error}`))
      .catch((e) => logger.info(`[script] 失败 ${rel}：${errText(e)}`))
      .then(() => refresh(wsRoot))
      .then(run)
      .catch((e) => logger.info(`[teardown] 失败 ${rel}：${errText(e)}`))
  }

  
  function favoriteSourcePending() {
    const dir = join(activeContent(fallbackContent), 'Inbox/采集笔记/收藏')
    if (!existsSync(dir)) return false
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name)
        if (e.isDirectory()) {
          if (walk(p)) return true
        } else if (e.name.endsWith('.md')) {
          const md = readFileSync(p, 'utf8')
          if (!/^(sourceImages|videoFile|videoSrc):\s*\S/m.test(md)) return true
        }
      }
      return false
    }
    return walk(dir)
  }

  
  async function teardownFavoritePending() {
    const dir = join(activeContent(fallbackContent), 'Inbox/采集笔记/收藏')
    if (!existsSync(dir)) return
    const files = []
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name))
        else if (e.name.endsWith('.md')) files.push(join(d, e.name))
      }
    }
    walk(dir)
    const todo = files.filter((f) => {
      const md = readFileSync(f, 'utf8')
      return (!/^analysis:/m.test(md) || !/^\s*subject:\s*\S/m.test(md)) && extractScript(md)
    })
    if (!todo.length) return
    logger.info(`[teardown] 收藏笔记待拆 ${todo.length} 张`)
    for (const abs of todo) {
      const rel = abs.startsWith(`${ROOT}/`) ? abs.slice(ROOT.length + 1) : abs
      const r = await runTeardown(rel, (m) => logger.info(`[teardown] ${rel} ${m}`)).catch((e) => ({ ok: false, error: errText(e) }))
      logger.info(`[teardown] ${rel} ${r.ok ? '五层已写回' : `失败：${r.error}`}`)
    }
    refresh()
  }

  
  async function captureScriptWithSource(rel) {
    if (!existsSync(join(ROOT, rel))) return { ok: false, error: '笔记文件不存在' }
    const ac = new AbortController()
    let egoChild = null
    const releaseJob = holdJob('script', {
      label: '重新生成原文',
      stop: () => {
        ac.abort()
        if (egoChild && egoChild.exitCode === null) egoChild.kill('SIGTERM')
      },
    })
    try {
      const md = readFileSync(join(ROOT, rel), 'utf8')
      const hasMaterial = /^(sourceImages|videoFile|videoSrc):\s*\S/m.test(md)
      if (/^source: (viral|favorite)$/m.test(md) && !hasMaterial) {
        if (getSyncJob() && getSyncJob().finishedAt === null) {
          return { ok: false, error: `已有任务进行中（${taskCn(getSyncJob().task)}），共用浏览器登录状态，等结束后再重新生成原文` }
        }
        const name = rel.split('/').pop()
        const { code, out } = await new Promise((done) => {
          egoChild = spawn(nodeExecutable, ['scripts/run-ego.mjs', 'scripts/viral-collect.mjs', '--args', `--source=${name}`], { cwd: ROOT, windowsHide: true, env: nodeEnv() })
          let tail = ''
          egoChild.on('error', () => done({ code: -1, out: { ok: false, error: '采集未能启动，请重启客户端后再试' } }))
          egoChild.stdout.on('data', (c) => (tail = (tail + c).slice(-8000)))
          egoChild.stderr.on('data', (c) => (tail = (tail + c).slice(-8000)))
          const killer = setTimeout(() => egoChild.kill('SIGKILL'), 6 * 60_000)
          egoChild.on('close', (code) => {
            clearTimeout(killer)
            const m = tail.match(/\[viral:source\] (\{.*\})/)
            done({ code, out: m ? JSON.parse(m[1]) : null, tail })
          })
        })
        logger.info(`[script] 重新生成原文 ${rel} exit=${code} ${JSON.stringify(out || {})}`)
        if (ac.signal.aborted) return { ok: false, aborted: true, error: STOPPED_TEXT }
        if (!out?.ok) return { ok: false, error: out?.error || `重新生成原文失败（exit ${code}）：${(out?.tail || '').split('\n').filter(Boolean).pop() || 'Ego Lite 无响应'}` }
      }
      return await captureScriptOnce(rel, { root: ROOT, signal: ac.signal })
    } finally {
      releaseJob()
    }
  }

  async function captureScriptApi(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const { file } = JSON.parse((await readBody(req)) || '{}')
      if (!file) throw new Error('缺少 file')
      const r = await captureScriptWithSource(file)
      logger.info(`[script] ${file} → ${r.ok ? `${r.kind} ${r.chars} 字` : r.error}`)
      json(res, 200, r)
      refresh()
      if (r.ok) autoTeardown(file, { rescan: false })
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function note(req, res, url) {
    if (req.method !== 'DELETE') return json(res, 405, { ok: false, error: 'DELETE only' })
    const rel = url.searchParams.get('file') || ''
    try {
      json(res, 200, { ...archiveNoteMd(rel), ok: true })
      logger.info(`[note] archive ${rel}`)
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function viral(req, res, url) {
    if (req.method !== 'DELETE') return json(res, 405, { ok: false, error: 'DELETE only' })
    const rel = url.searchParams.get('file') || ''
    try {
      json(res, 200, { ...archiveViralMd(rel), ok: true })
      logger.info(`[viral] archive ${rel}`)
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  function viralSearch(req, res) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    try {
      json(res, 200, { ok: true, ...JSON.parse(readFileSync(VIRAL_SEARCH_FILE, 'utf8')) })
    } catch {
      json(res, 200, { ok: true, rows: [] })
    }
  }

  
  function benchmarkSearch(req, res) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only' })
    try {
      json(res, 200, { ok: true, ...JSON.parse(readFileSync(BENCH_SEARCH_FILE, 'utf8')) })
    } catch {
      json(res, 200, { ok: true, rows: [] })
    }
  }

  
  async function benchmark(req, res, url) {
    if (req.method === 'DELETE') {
      const rel = url.searchParams.get('file') || ''
      try {
        json(res, 200, { ...archiveBenchmarkMd(rel), ok: true })
        logger.info(`[benchmark] archive ${rel}`)
        refresh()
      } catch (e) {
        json(res, 400, { ok: false, error: errText(e) })
      }
      return
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST/DELETE only' })
    try {
      const payload = JSON.parse((await readBody(req)) || '{}')
      if (!payload.url) throw new Error('先把主页链接粘进来')
      const r = writeBenchmarkMd(payload)
      json(res, 200, r)
      logger.info(`[benchmark] 手动添加 ${r.rel}`)
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function draft(req, res, url) {
    if (req.method === 'DELETE') {
      if (url.searchParams.get('scope') === 'topic') {
        try {
          const out = deleteTopicDrafts(url.searchParams.get('key') || '', url.searchParams.get('rel') || '')
          json(res, 200, out)
          logger.info(`[draft] 整份删除 ${out.count} 个版本${out.archived ? `，作品 → ${out.archived}` : ''}`)
          refresh()
        } catch (e) {
          json(res, 400, { ok: false, error: errText(e), got: req.url })
        }
        return
      }
      const rel = url.searchParams.get('file') || ''
      try {
        json(res, 200, deleteDraftMd(rel))
        logger.info(`[draft] 已删除 ${rel}`)
        refresh()
      } catch (e) {
        json(res, 400, { ok: false, error: errText(e), got: req.url })
      }
      return
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST/DELETE only' })
    try {
      const payload = JSON.parse((await readBody(req)) || '{}')
      if (!payload.account) throw new Error('缺少 account')
      const r = writeDraftMd(payload)
      json(res, 200, { ok: true, ...r })
      logger.info(`[draft] ${r.rel}`)
      noteActivation?.(req, 'draft')
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function topic(req, res, url) {
    if (req.method === 'DELETE') {
      const rel = url.searchParams.get('file') || ''
      try {
        json(res, 200, { ...archiveTopicMd(rel), ok: true })
        logger.info(`[topic] archive ${rel}`)
        refresh()
      } catch (e) {
        json(res, 400, { ok: false, error: errText(e) })
      }
      return
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST/DELETE only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      
      if (p.rel && p.form && !p.platforms) {
        const r = setTopicForm(p.rel, p.form)
        json(res, 200, { ...r, ok: true })
        logger.info(`[topic] form ${p.rel} → ${p.form}`)
        refresh()
        return
      }
      const r = p.rel ? promoteTopic(p.rel, p.platforms, undefined, { copyFrom: p.copyFrom }) : writeTopicMd(p)
      
      let convertMarkError
      if (p.sourceRel && !(p.rel && p.account)) {
        try {
          markTopicConverted(p.sourceRel)
        } catch (e) {
          convertMarkError = errText(e)
        }
      }
      json(res, 200, { ...r, ok: true, ...(convertMarkError ? { convertMarkError } : {}) })
      logger.info(`[topic] ${p.rel ? 'promote' : 'create'} ${p.rel || p.title}`)
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function saved(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      if (!p.file) throw new Error('缺少 file')
      const r = markSaved(p.file, p.on !== false)
      json(res, 200, { ...r, ok: true })
      logger.info(`[saved] ${p.on === false ? 'unsave' : 'save'} ${p.file}`)
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function schedule(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const { rel, date } = JSON.parse((await readBody(req)) || '{}')
      if (!rel || !date) throw new Error('缺少 rel 或 date')
      const r = scheduleNote(rel, date)
      json(res, 200, { ...r, ok: true })
      logger.info(`[schedule] ${date} ← ${rel}`)
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function lesson(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      const rels = (Array.isArray(p.files) && p.files.length ? p.files : [p.rel])
        .map((x) => String(x || '').replaceAll('\\', '/'))
        .filter(Boolean)
      if (!rels.length) throw new Error('缺少 rel')
      const body = String(p.text || '').trim()
      const targets = rels.map((rel) => {
        if (!/^content\/Projects\/发布排期\//.test(rel)) throw new Error('只能写发布排期里的稿件：' + rel)
        const abs = join(ROOT, rel)
        if (!existsSync(abs)) throw new Error('稿件不存在：' + rel)
        return { rel, abs, md: readFileSync(abs, 'utf8') }
      })
      const written = []
      for (const { rel, abs, md } of targets) {
        const updated = applyLessonSection(md, body)
        if (updated === md) continue
        writeFileSync(abs, updated)
        written.push(rel)
      }
      json(res, 200, { ok: true, written: written.length })
      logger.info(`[lesson] ${written.length} 版写回${written.length ? `：${written.map((x) => x.split('/').pop()).join(' ')}` : '（内容没变化）'}`)
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function review(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      const rel = String(p.rel || '')
      if (!/^content\/Projects\/发布排期\//.test(rel.replaceAll('\\', '/'))) {
        throw new Error('只能复盘发布排期里的稿')
      }
      if (!existsSync(join(ROOT, rel))) throw new Error('稿件不存在：' + rel)
      const wgate = creditOk(req, 'review')
      if (wgate.denied) return denyCredit(res, wgate)
      const commit = p.commit !== false
      const r = await runReviewDraft({
        rel,
        performanceScore: typeof p.performanceScore === 'number' ? p.performanceScore
          : (typeof p.dataScore === 'number' ? p.dataScore : null),
        scoreNote: String(p.scoreNote || ''),
        pattern: String(p.pattern || ''),
        commit,
      }, (m) => logger.info(`[review] ${m}`))
      chargeCredits(wgate, r.ok)
      json(res, 200, r)
      if (r.ok) {
        logger.info(`[review] ${commit ? `已写复盘 ${r.written || 0} 版` : '仅预览'} ${rel}`)
        if (commit && r.written) refresh()
      }
    } catch (e) {
      json(res, 200, { ok: false, error: errText(e) })
    }
  }

  
  async function product(req, res) {
    const workspaceRoot = activeWorkspaceRoot(ROOT)
    if (req.method === 'GET') {
      json(res, 200, { ok: true, products: readProducts(workspaceRoot).products.map(({ references, ...item }) => item), images: listShotImages(workspaceRoot) })
      return
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET/POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      if (p.mode === 'logo') {
        const { buf, ext } = decodeUploadImage(p.data)
        const dir = join(activeWorkspaceRoot(ROOT), 'public/brand')
        mkdirSync(dir, { recursive: true })
        const file = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}${ext}`
        writeFileSync(join(dir, file), buf)
        json(res, 200, { ok: true, file: `public/brand/${file}`, bytes: buf.length })
        return
      }
      
      if (!p.originalName && denied(req, res, GATES.PERSONA, { products: readProducts(workspaceRoot).products.length })) return
      const saved = writeProduct(p.product ?? p, { originalName: p.originalName, root: workspaceRoot })
      json(res, 200, { ok: true, product: Object.fromEntries(Object.entries(saved).filter(([key]) => key !== 'references')) })
      logger.info(`[product] ${p.originalName ? '改' : '建'} ${saved.name}`)
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function sameStyle(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      const plan = await planSameStyle(p)
      if (p.mode !== 'write') {
        json(res, 200, { ok: true, plan })
        return
      }
      if (!plan.ok) {
        json(res, 400, { ok: false, error: plan.errors.join('；'), errors: plan.errors })
        return
      }
      if (getSyncJob() && getSyncJob().finishedAt === null) {
        json(res, 200, { ok: false, error: `${taskCn(getSyncJob().task)} 进行中（共用同一个浏览器），等结束后再生成` })
        return
      }
      const written = writeSameStyle(plan)
      let rendered = []
      let renderError = ''
      try {
        const r = await renderCardPages(written.cardRel, null, { watermark: watermarkOf(req) })
        rendered = r.rendered || []
      } catch (e) {
        
        renderError = errText(e)
      }
      logger.info(`[same-style] ${plan.product.name} ← 方案「${plan.playbook.name}」：${written.slug}（${rendered.length} 页成图${renderError ? ' · 渲染未完成' : ''}）`)
      json(res, 200, { ok: true, plan, written, rendered, renderError })
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function card(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const { jsonRel, data, renderAll = false, renderPages = null } = JSON.parse((await readBody(req)) || '{}')
      if (!jsonRel || !data) throw new Error('缺少 jsonRel 或 data')
      if (getSyncJob() && getSyncJob().finishedAt === null) throw new Error(`${taskCn(getSyncJob().task)} 进行中（共用同一个浏览器），稍后再存配图`)
      const { changedPages } = writeCardJson(jsonRel, data)
      
      const only = Array.isArray(renderPages) && renderPages.length ? renderPages.map((i) => Number(i)) : null
      const pages = renderAll ? null : only || changedPages
      if (pages && !pages.length) {
        json(res, 200, { ok: true, saved: true, rendered: [] })
        logger.info('[card] 文字无改动，不渲染')
        return
      }
      try {
        const r = await renderCardPages(jsonRel, pages, { watermark: watermarkOf(req) })
        json(res, 200, { ok: true, saved: true, rendered: r.rendered, pageCount: r.pages })
        logger.info(`[card] 已存并重渲 ${r.rendered.join(',') || '全部'} 页`)
      } catch (e) {
        
        json(res, 200, { ok: true, saved: true, rendered: [], renderError: errText(e) })
        logger.info(`[card] 文字已存，渲染失败：${errText(e)}`)
      }
      
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function templateThumb(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      const keys = (Array.isArray(p.templates) ? p.templates : []).map(String).filter(Boolean).slice(0, 12)
      if (!keys.length) throw new Error('没说要刷新哪几条模板的预览图')
      const r = await renderTemplateThumbs(keys)
      json(res, 200, { ok: true, rendered: r.rendered || [], failed: r.failed || [] })
      logger.info(`[template-thumb] 已补渲 ${r.rendered?.join(',') || '无'}`)
      refresh()
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function cloneVisual(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    let p
    try {
      p = JSON.parse((await readBody(req)) || '{}')
    } catch {
      return json(res, 400, { ok: false, error: '参数不是合法 JSON' })
    }
    const mode = String(p.mode || '')
    try {
      if (mode === 'preview') {
        const layouts = (Array.isArray(p.layouts) ? p.layouts : []).map((s) => String(s)).filter(Boolean).slice(0, 3)
        if (!layouts.length) throw new Error('没说要预览哪几个版式')
        const themesCfg = JSON.parse(readFileSync(join(ROOT, 'config/card-themes.json'), 'utf8'))
        const { tokens, rejected } = sanitizeTokens(p.tokens, themesCfg)
        if (rejected.length) throw new Error(`这些颜色项收不下：${rejected.join('；')}`)
        if (!Object.keys(tokens).length) throw new Error('一个颜色项都没取到，预览出来也没得看')
        const r = await renderClonePreview(Buffer.from(JSON.stringify({ layouts, tokens })).toString('base64'))
        logger.info(`[clone-visual] 预览 ${r.pages.map((x) => `${x.layout}${x.cached ? '(复用)' : ''}`).join('、')}`)
        return json(res, 200, { ok: true, pages: r.pages })
      }
      if (mode === 'save') {
        const r = saveClone(p, { root: ROOT })
        
        if (r.duplicate) return json(res, 200, { ok: true, ...r })
        logger.info(`[clone-visual] 存候选 ${r.templateKey}${r.reusedTheme ? '（沿用现有皮）' : ''}`)
        json(res, 200, { ok: true, ...r })
        refresh()
        return
      }
      if (mode === 'promote' || mode === 'drop') {
        const r = mode === 'promote' ? promoteClone(p, { root: ROOT }) : dropClone(p, { root: ROOT })
        logger.info(`[clone-visual] ${mode === 'promote' ? '转正' : '删除'} ${r.templateKey}${r.droppedTheme ? `（连皮 ${r.droppedTheme} 一起清）` : ''}`)
        json(res, 200, { ok: true, ...r })
        refresh()
        return
      }
      throw new Error(`不认识的克隆模式「${mode || '未填'}」`)
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function videoHarvest(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    let p
    try {
      p = JSON.parse((await readBody(req)) || '{}')
    } catch {
      return json(res, 400, { ok: false, error: '参数不是合法 JSON' })
    }
    const mode = String(p.mode || 'save')
    try {
      if (mode === 'save') {
        const items = Array.isArray(p.items) ? p.items.slice(0, 60) : []
        if (!items.length) throw new Error('没说要收哪几条爆款')
        const r = saveVideoCandidates(items, { root: ROOT })
        logger.info(`[video-harvest] 收候选 ${r.saved.map((x) => x.key).join('、') || '无'}${r.skipped.length ? `（跳过 ${r.skipped.length}：${r.skipped.map((s) => s.why).join('；')}）` : ''}`)
        json(res, 200, { ok: true, ...r })
        if (r.saved.length) refresh()
        return
      }
      if (mode === 'promote' || mode === 'drop') {
        const r = mode === 'promote' ? promoteVideoCandidate(p, { root: ROOT }) : dropVideoTemplate(p, { root: ROOT })
        logger.info(`[video-harvest] ${mode === 'promote' ? '转正' : '删除'} ${r.templateKey}`)
        json(res, 200, { ok: true, ...r })
        refresh()
        return
      }
      if (mode === 'distill') {
        
        const r = distillVideoStructures(ROOT)
        logger.info(`[video-harvest] 蒸馏 ${r.sourceCount} 条 → ${r.structures.length} 种结构（可复用 ${r.reusableCount}）`)
        json(res, 200, {
          ok: true,
          sourceCount: r.sourceCount,
          structureCount: r.structures.length,
          reusableCount: r.reusableCount,
          structures: r.structures,
        })
        refresh()
        return
      }
      throw new Error(`不认识的添加模式「${mode || '未填'}」`)
    } catch (e) {
      json(res, 400, { ok: false, error: errText(e) })
    }
  }

  
  async function refine(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    try {
      const p = JSON.parse((await readBody(req)) || '{}')
      const root = activeWorkspaceRoot(ROOT)
      if (p.mode === 'apply') {
        const edits = Array.isArray(p.edits) ? p.edits.filter((e) => e && e.rel && String(e.after || '').trim()) : []
        if (!edits.length) return json(res, 400, { ok: false, error: '未勾选要写回的改动' })
        if (getSyncJob() && getSyncJob().finishedAt === null) {
          return json(res, 200, { ok: false, error: `${taskCn(getSyncJob().task)} 进行中（共用同一个浏览器），等结束后再写回` })
        }
        const { results, writes } = applyRefineEdits(root, edits)
        const rendered = []
        for (const w of writes) {
          if (w.kind === 'md') {
            const tmp = `${w.abs}.${process.pid}.tmp`
            writeFileSync(tmp, w.md)
            renameSync(tmp, w.abs)
            logger.info(`[refine] 已改 ${w.rel}`)
            continue
          }
          const { changedPages } = writeCardJson(w.rel, w.data, root)
          if (!changedPages.length) continue
          try {
            const r = await renderCardPages(w.rel, changedPages, { watermark: watermarkOf(req) })
            rendered.push(...r.rendered)
            logger.info(`[refine] ${w.rel} 已重渲第 ${r.rendered.join(',')} 页`)
          } catch (e) {
            
            results.push({ rel: w.rel, error: `配图文字已保存，页面未重新渲染：${errText(e)}` })
            logger.info(`[refine] 配图文字已存，渲染失败：${errText(e)}`)
          }
        }
        json(res, 200, { ok: true, results, rendered })
        refresh()
        return
      }

      const rgate = creditOk(req, 'refine')
      if (rgate.denied) return denyCredit(res, rgate)
      const targets = refineTargets(root, Array.isArray(p.targets) ? p.targets : [])
      const draft = targets.find((target) => target.kind === 'md')
      const snapshot = draft ? readCreationSnapshot(readFileSync(join(root, draft.rel), 'utf8')) : null
      const chars = targets.reduce((n, t) => n + t.text.length, 0)
      logger.info(`[refine] 问模型：${targets.length} 个可改单元 / ${chars} 字`)
      const r = await runRefinePlan({
        instruction: p.instruction,
        targets,
        
        basis: String(p.basis || '').slice(0, 30000),
        knowledge: snapshot ? formatCreationContext(snapshot) : loadAiContext(root, { ...p.creation, task: 'create', topic: p.instruction }),
        chat: (a) => chatCompletion(a),
      })
      chargeCredits(rgate, r.ok)
      json(res, 200, r)
    } catch (e) {
      json(res, 200, { ok: false, error: errText(e) })
    }
  }


  return {
    collect, captureScriptApi, note, viral, viralSearch, benchmarkSearch, benchmark,
    draft, topic, saved, schedule, lesson, review, product, sameStyle,
    card, templateThumb, cloneVisual, videoHarvest, refine,
    favoriteSourcePending, teardownFavoritePending, autoTeardown,
  }
}
