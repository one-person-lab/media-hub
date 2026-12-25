import test from 'node:test'
import assert from 'node:assert/strict'
import { classify, nextOf, labelOf, loginEvidenceOf, humanize, humanError, egoCrash, egoResult, stepHint, hintFor } from './error-catalog.mjs'


const TAKEOVER_CRASH = [
  "Error: Control of this task space is with the user, either through task.handOff() or a takeover in the browser, so browser commands are paused.",
  'This is a hard stop, not an obstacle to route around — do not retry and do not take control back on your own.',
  'Wait until the user explicitly asks you to continue, then take control back and resume:',
  '  const task = await takeOverTaskSpace(spaceId)',
  '',
  'Offer the user choices like "Continue" or "Finish task" if your harness supports it; otherwise tell them: "You now control this task space. Reply \'continue\' when ready and I will resume."',
  '    at buildEgoError (file:///Users/ethan/workspace/code/one-person-hub/media-hub/[eval1]:449:19)',
  '    at stopForUserControl (file:///Users/ethan/workspace/code/one-person-hub/media-hub/[eval1]:8940:28)',
  '',
  "ego's nodejs process exited with code 1.",
].join('\n')


const TAKEOVER_PAUSE = TAKEOVER_CRASH.replace(/^Error: /, '').split('\n    at ')[0]


const CASES = [
  
  ['设备登录超限，请腾出登录位', 'login_device_limit'],
  ['小红书未登录，请先在 Ego Lite 登录 creator.xiaohongshu.com', 'login_expired'],
  ['公众号未登录或拿不到 token：请在 Ego Lite 里扫码登录 mp.weixin.qq.com', 'login_expired'],
  
  ['没拿到公众号后台的 token', 'login_expired'],
  ['电脑设备登录超限，请重新登录', 'login_device_limit'],
  ['要采集的专辑（灵感库）在小红书上没找到，专辑页上现有的是：一个也没有', 'favorite_albums_unavailable'],
  ['要采集的专辑（灵感库）在小红书上没找到，专辑页上现有的是：稍后看', 'favorite_album_missing'],
  
  ['未登录：后台摆着扫码墙（请使用微信扫码）', 'login_expired'],
  ['未登录：视频号助手把人弹回了登录页（https://channels.weixin.qq.com/login.html）', 'login_expired'],
  
  ['笔记列表接口未出现（这一次没测出来，不代表登录掉了）', 'page_changed'],
  
  ['等待风控解除超时。发布页已在 Ego Lite 打开，请手动关闭弹窗/完成验证', 'risk_verify'],
  ['等待验证超时。页面已在 Ego Lite 打开，请人工完成后重试。', 'risk_verify'],
  
  ['填写不完整（标题/正文/图缺一项），不保存草稿', 'content_incomplete'],
  ['这篇没有配图，小红书图文必须有图', 'content_incomplete'],
  ['「保存草稿」仍是禁用态（平台认为内容没就绪，多半是图还在上）', 'content_incomplete'],
  ['找不到「保存草稿」按钮，页面可能改版；表单已填好，交人工点', 'page_changed'],
  ['没能切到「上传图文」tab，页面可能改版', 'page_changed'],
  
  ['「抖音」正在存草稿，一次只能推一个（共用浏览器和参数文件）', 'browser_busy'],
  ['collect 进行中（共用浏览器登录信息），等结束后再存草稿', 'browser_busy'],
  ['spawn ego-browser ENOENT', 'browser_missing'],
  
  
  ['Control of this task space is with the user, either through task.handOff() or a takeover in the browser, so browser commands are paused.', 'browser_takeover'],
  
  ['「抖音·成长号」还没收过登录信息：在授权页给它扫一次码', 'account_unauthorized'],
  
  
  ['开不出浏览器：小红书未登录，请先在 Ego Lite 登录 creator.xiaohongshu.com\n    at taskSpace (file:///x/run-ego.mjs:1:1)\n    at async openBackend (file:///x/open-login.mjs:2:2)\nego\'s nodejs process exited with code 1.', 'login_expired'],
  
  ['账号「抖音-成长号」未添加发布脚本（config/accounts.json 的 script 字段）', 'account_unregistered'],
  
  ['脚本没跑起来，请看服务端日志（ego 退出码 1）', 'script_crashed'],
  ['等待视频号后台响应超时', 'too_slow'],
  ['generated.json 不存在', 'data_read_failed'],
]

test('真实失败措辞都归到对应的类', () => {
  for (const [text, code] of CASES) assert.equal(classify(text), code, text)
})

test('逐平台失败只给人话与下一步，不带脚本原文', () => {
  const hint = stepHint('没拿到公众号后台的 token')
  assert.equal(hint.code, 'login_expired')
  assert.equal(hint.note, '登录状态已过期')
  assert.match(hint.action, /扫码/)
  assert.doesNotMatch(`${hint.note}${hint.action}`, /token|Ego|\.json/)
  
  const unknown = stepHint('某个全新的机器异常 XY-42')
  assert.equal(unknown.note, '采集失败')
  assert.equal(unknown.action, '')
})

test('「退出码」不再冒充「平台侧超时」', () => {
  
  assert.equal(classify('ego\'s nodejs process exited with code 1.'), 'script_crashed')
  
  assert.equal(nextOf('script_crashed'), '')
  assert.equal(labelOf('script_crashed'), '任务未完成')
})

test('导航超时与断网要认出类，不能掉进「任务未完成」兜底', () => {
  assert.equal(
    classify('PageNavigationTimeoutError: page.goto timed out after 15000ms waiting for load'),
    'too_slow',
  )
  assert.equal(classify('page.goto failed: net::ERR_CONNECTION_CLOSED'), 'network_failed')
  const timed = egoCrash([
    'PageNavigationTimeoutError: page.goto timed out after 15000ms waiting for load; navigation committed at "https://creator.douyin.com/creator-micro/content/upload"',
    '    at navigationTimeout (file:///x:1:1)',
    "ego's nodejs process exited with code 1.",
  ].join('\n'))
  assert.equal(timed.code, 'too_slow')
  assert.equal(timed.error, '等待平台响应超时')
  const closed = egoCrash([
    'Error: page.goto failed: net::ERR_CONNECTION_CLOSED',
    '    at navigateInPage (file:///x:1:1)',
    "ego's nodejs process exited with code 1.",
  ].join('\n'))
  assert.equal(closed.code, 'network_failed')
  assert.equal(closed.error, '网络连接已中断')
})

test('只有「号本身不行」的类才写回登录信息', () => {
  
  assert.equal(loginEvidenceOf('login_expired'), 'out')
  assert.equal(loginEvidenceOf('account_unauthorized'), 'out')
  assert.equal(loginEvidenceOf('wrong_account'), 'out')
  
  for (const code of ['risk_verify', 'too_slow', 'network_failed', 'page_changed', 'browser_takeover', 'browser_busy', 'script_crashed']) {
    assert.equal(loginEvidenceOf(code), '', code)
  }
})

test('一行式失败体也要认：视频号那句「未登录」以前被整个跳过', () => {
  
  const out = [
    '[ego-browser:notice] Ego Lite update is available.',
    '[sph-publish] 基线：草稿箱条数没读出来（页面可能改版）',
    '[sph-publish] 编辑页到位: true',
    '{"ok":false,"error":"视频号助手未登录，请先在 Ego Lite 扫码登录 channels.weixin.qq.com"}',
    '',
    "ego's nodejs process exited with code 1.",
  ].join('\n')
  const r = egoResult(out)
  assert.equal(r.ok, false)
  assert.equal(classify(r.error), 'login_expired')
})

test('多行结果仍然取最后一个，中途日志里的碎 JSON 不裹进来', () => {
  const out = [
    '[ks-publish] 配乐: {"want":"III (Find Yourself)","applied":true,"note":"III(Find Yourself)"}',
    '{',
    '  "ok": true,',
    '  "filled": true,',
    '  "images": {',
    '    "want": 7,',
    '    "got": 7',
    '  }',
    '}',
  ].join('\n')
  assert.deepEqual(egoResult(out), { ok: true, filled: true, images: { want: 7, got: 7 } })
})

test('崩溃原文里混着正常日志时，只认 Error 段', () => {
  
  const out = [
    '[xhs-publish] 传图后：风控遮罩已自动移除（纯前端 DOM），继续',
    'Error: TypeError: Cannot read properties of undefined',
    '    at fill (file:///x/publish.mjs:10:1)',
    "ego's nodejs process exited with code 1.",
  ].join('\n')
  assert.equal(egoCrash(out).code, 'script_crashed')
})

test('接管崩溃：界面说中文，建议是「结束接管」而不是「重试一次」', () => {
  const r = egoCrash(TAKEOVER_CRASH)
  assert.equal(r.code, 'browser_takeover')
  assert.equal(r.error, '浏览器当前被手动接管')
  assert.equal(nextOf(r.code), '请在 Ego Lite 中结束接管后再试')
  assert.doesNotMatch(r.error, /Finish task/)
})

test('login 退出码为 0 的裸多行暂停说明仍返回中文接管失败', () => {
  const r = egoResult(TAKEOVER_PAUSE)
  assert.equal(r.ok, false)
  assert.equal(r.code, 'browser_takeover')
  assert.equal(r.error, '浏览器当前被手动接管')
  assert.doesNotMatch(r.error, /[a-z]/i)
  assert.equal(nextOf(r.code), '请在 Ego Lite 中结束接管后再试')
})

test('裸暂停说明前的正常日志不参与失败归类', () => {
  const out = [
    '[ego-browser:notice] Ego Lite update is available.',
    '[xhs-publish] 传图后：风控遮罩已自动移除（纯前端 DOM），继续',
    TAKEOVER_PAUSE,
  ].join('\n')
  assert.deepEqual(egoResult(out), { ok: false, code: 'browser_takeover', error: '浏览器当前被手动接管' })
})

test('位置权限提示优先于退出码与通用浏览器接管', () => {
  const out = [
    'Error: A browser permission prompt for location access has appeared.',
    'The user now controls this task space. Wait for the user to handle the prompt.',
    'Resume only after the user confirms, using takeOverTaskSpace(spaceId).',
    '    at buildEgoError (file:////[eval1]:467:19)',
    "ego's nodejs process exited with code 1.",
  ].join('\n')
  assert.deepEqual(egoResult(out), { ok: false, code: 'browser_location_required', error: '需要处理位置权限请求' })
  assert.match(nextOf('browser_location_required'), /允许或拒绝位置访问/)
  assert.equal(egoResult('A browser permission prompt for camera access has appeared.').code, 'browser_permission_required')
  assert.equal(loginEvidenceOf('browser_location_required'), '')
})

test('成功 JSON 优先于此前的裸暂停说明', () => {
  for (const json of ['{"ok":true,"authorized":true}', '{\n  "ok": true,\n  "authorized": true\n}']) {
    assert.deepEqual(egoResult(`${TAKEOVER_PAUSE}\n${json}`), { ok: true, authorized: true })
  }
})

test('没有 Error 段或裸暂停说明时，不从正常进度日志猜失败原因', () => {
  const out = [
    '[ego-browser:notice] Ego Lite update is available.',
    '[xhs-publish] 传图后：风控遮罩已自动移除（纯前端 DOM），继续',
    '[login] task.handOff() completed',
    '[login] 授权完成',
  ].join('\n')
  assert.deepEqual(egoResult(out), { ok: false, code: '', error: '[login] 授权完成' })
})

test('摘要本身已经认得出类时，原样留着那句人话', () => {
  const out = [
    'Error: 视频号助手未登录，请先在 Ego Lite 扫码登录 channels.weixin.qq.com',
    '    at openBackend (file:///x/sph-publish.mjs:88:1)',
    "ego's nodejs process exited with code 1.",
  ].join('\n')
  const r = egoCrash(out)
  assert.equal(r.code, 'login_expired')
  assert.match(r.error, /^视频号助手未登录/)
})

test('认不出类的崩溃不硬编猜测，保留原摘要', () => {
  const out = 'Error: 一个没人见过的报错\n    at x (file:///y/z.mjs:1:1)\nego\'s nodejs process exited with code 1.'
  const r = egoCrash(out)
  assert.equal(r.code, 'script_crashed')
  assert.match(r.error, /一个没人见过的报错/)
  assert.equal(labelOf('nope'), '')
})

test('认不出来的不硬编猜测', () => {
  assert.equal(classify('今天没有过门槛'), null)
  assert.equal(classify(''), null)
  assert.equal(classify(null), null)
})

test('有下一步的类措辞不空；兜底类留给重试键，不复读废话', () => {
  for (const [, code] of CASES) {
    const next = nextOf(code)
    if (code === 'script_crashed') {
      assert.equal(next, '', 'script_crashed 下一步应留空，由界面重试键承担')
      continue
    }
    assert.ok(next.trim(), `${code} 缺下一步措辞`)
    assert.doesNotMatch(next, /npm run|scripts\/|\.mjs/, `${code} 的措辞里不该出现命令或路径`)
  }
})

test('响应体补 code 与 action，原文不动', () => {
  const out = humanize({ ok: false, error: '小红书未登录，请先在 Ego Lite 登录 creator.xiaohongshu.com' })
  assert.equal(out.code, 'login_expired')
  assert.equal(out.error, '小红书未登录，请先在 Ego Lite 登录 creator.xiaohongshu.com')
  assert.ok(out.action)
})

test('认不出的类不带 action（界面就不渲染这一行）', () => {
  const out = humanize({ ok: false, error: '一个没人见过的报错' })
  assert.equal(out.code, null)
  assert.equal(out.action, undefined)
})

test('成功体不插手（服务里每个响应都过这道，加字段只能限于失败）', () => {
  const ok = { ok: true, articles: [1, 2] }
  assert.deepEqual(humanize(ok), ok)
})

test('异常对象也能直接变成人话响应', () => {
  const out = humanError(new Error('collect 进行中（共用浏览器登录信息），等结束后再存草稿'), { busy: true })
  assert.equal(out.ok, false)
  assert.equal(out.busy, true)
  assert.equal(out.code, 'browser_busy')
})

test('生成失败：服务商那句 1113 不许当成「去充值」——账户有额度、只是这个模型没额度也会这么报', () => {
  const hint = hintFor('余额不足或无可用资源包,请充值。')
  assert.equal(hint.code, 'llm_balance')
  assert.equal(hint.note, '当前模型没有可用额度')
  assert.match(hint.action, /换一个有额度的模型/)
  
  assert.doesNotMatch(hint.note, /1113|请充值|余额不足/)
})

test('生成失败：归不上类的中文原话照旧显示，不硬套「采集失败」', () => {
  const hint = hintFor('这条还没有原文，先重新生成原文再一键同款')
  assert.equal(hint.note, '这条还没有原文，先重新生成原文再一键同款')
  assert.equal(hint.action, '')
  assert.equal(hintFor('').note, '操作未完成，请重试')
})
