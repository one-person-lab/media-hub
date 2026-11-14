#!/usr/bin/env node
/**
 * 失败归类：一条失败 → 你该做的下一步。
 *
 * 采集与存草稿的脚本本来就写成人话（「小红书未登录，请先在 Ego Lite 登录…」），
 * 这里不重写它们，只补一句「所以现在该点哪」——界面原样渲染 error + action 两个字段，
 * 分类与措辞只有这一份，别再在视图里各写一套。
 *
 * 规则从具体到宽泛：「等待风控解除超时」同时含风控与超时，必须先认风控。
 * 认不出来的照旧只回原文，不硬编一句猜测。
 *
 * `zh` 是界面上那句短的失败摘要。脚本崩在 ego 的堆栈里时，能抓到的往往只剩英文残句
 * （2026-10-24 公众号那条被压成「Finish task」），这种残句自证不了归类，改用 `zh`。
 */

/** 每类的判据（认原文子串）、界面短标签与该做的下一步；数组顺序即优先级 */
const RULES = [
  {
    code: 'login_device_limit',
    zh: '登录设备位满',
    when: /设备登录超限|登录设备.*(满|上限)/,
    next: '先去那个平台的登录设备列表里退出一个旧设备，再回来重新扫码',
  },
  {
    code: 'risk_verify',
    zh: '平台要验证',
    when: /风控|验证码|验证超时|安全验证|滑块|完成验证|关闭弹窗/,
    next: '到那个浏览器里手动把验证做完，再回来重试这一版；平台不会放过机器代填，重试第三次只会更伤号',
  },
  {
    // 比「还没收过登录态」「未登录」都具体：这套 cookie 是真实有效的，只是它根本不属于这一行
    code: 'wrong_account',
    zh: '登的是别人的账号',
    when: /登录态其实是别人的|读到的是「/,
    next: '重新扫一次：在平台登录页先点「使用其他头像、昵称或账号」，再用这个账号自己的 App 扫；扫完界面会核对后台读到的是不是这个账号',
  },
  {
    code: 'account_unauthorized',
    zh: '还没扫码',
    when: /还没收过登录态|没收过这个号的登录态|还没扫过码/,
    next: '到「授权」页点这一行的「去授权」，扫一次码；登录态存到本机后，采集和存草稿才认这个账号',
  },
  {
    code: 'login_expired',
    zh: '登录过期',
    // 公众号后台首页取不到地址上的凭据也是登录掉了：这句以前写成「没拿到…token」，认不出来，
    // 界面就只剩一句机器话，连「去扫码」都不给（2026-11-12 数据复盘页头实测）。
    when: /未登录|需要扫码|扫码登录|拿不到\s*token|没拿到.*token|已退出登录|不在登录页|登录已?失效|掉线/,
    next: '到「账号」页重新扫码登录，登录回来再重试',
  },
  {
    code: 'content_incomplete',
    zh: '内容没齐',
    when: /填写不完整|缺少配图|没有配图|图没传齐|内容没就绪|禁用态/,
    next: '回创作台把缺的图或文字补齐再推；不会把半截内容塞存草稿',
  },
  {
    code: 'account_unregistered',
    zh: '账号没添加',
    when: /未(?:添加|登记)发布脚本|未在 config\/accounts\.json (?:添加|登记)|账号「.+」未/,
    next: '到「授权」页点「授权账号」把这个账号添加上，再推',
  },
  {
    // 远程模式（服务器上对外那一份）挡下的执行类请求。重试一万次也不会通：这台机器上没有本机浏览器桥
    code: 'client_only',
    zh: '网页版做不了',
    when: /网页版做不了|桌面客户端|client-only/,
    next: '采集、存草稿、扫码授权都要用你自己电脑上那个已登录的浏览器，网页版这台机器上没有；装桌面客户端再做这一条',
  },
  {
    code: 'browser_missing',
    zh: '执行器未安装',
    when: /ego-browser|ENOENT.*ego|command not found.*ego|启动器没装|执行器没装/,
    next: '安装浏览器执行器（Ego Lite 命令行工具），安装后重启应用',
  },
  {
    code: 'browser_takeover',
    // Ego 接管原文（"Control of this task space is with the user, either through task.handOff() or a
    // takeover in the browser..."）：那一屏被人手接过去了，脚本的命令全 paused。重试没用，得先放手
    zh: '浏览器被接管',
    when: /Control of this task space|task\.handOff|takeover in the browser|handOff\(\)/i,
    next: '请在 Ego Lite 中结束接管后继续授权',
  },
  {
    code: 'browser_busy',
    zh: '浏览器正忙',
    when: /正在(?:存草稿|推草稿)|正在跑|一次只能|已有.*在跑|先等它|先等它完成|撞车/,
    next: '等手上那件跑完再点；采集、检测、存草稿共用同一个浏览器，同一时刻只能干一件',
  },
  {
    code: 'page_changed',
    zh: '页面改版了',
    when: /可能改版|找不到|没能切到|没进到|未出现|定位不到/,
    next: '这一版改你在平台后台手动建草稿；把这条报错留着，方便以后照着新页面对准',
  },
  {
    code: 'too_slow',
    zh: '平台响应超时',
    when: /超时|没读到后台/,
    next: '重试一次；连着两次就是平台侧卡住了，先去平台后台看一眼实际到哪一步',
  },
  {
    code: 'data_read_failed',
    zh: '文件读不到',
    when: /generated\.json|gen:data|解析中断|数据.*读不到|R4 违规/,
    next: '照上面那句改好它点名的那份文件（改不动就把它移出内容库），存好后点重试',
  },
  {
    // 服务商这句 1113 分不清「整户没钱」和「这个模型没买资源包」：账户里有额度、只是当前
    // 模型没额度时也会原样返回它。摘要与下一步都得覆盖后者，别让人对着有余额的账户去充值。
    code: 'llm_balance',
    zh: '模型没有可用额度',
    when: /余额不足|无可用资源包|Request rejected \(429\)/,
    next: '到「设置 → AI 模型」换一个有额度的模型，或给当前模型充值',
  },
  {
    code: 'fill_queue_stale',
    zh: '采到的选题还没进队列',
    when: /表没重建|选题队列没回话/,
    next: '稍后点「立即运行」重试',
  },
  {
    code: 'fill_no_new',
    zh: '采集没带回新选题',
    when: /没等到新卡/,
    next: '稍后点「立即运行」重试',
  },
  {
    code: 'fill_crashed',
    zh: '采集没跑成',
    when: /采集没跑成（退出码|补采没起来|补采没收工/,
    next: '稍后点「立即运行」重试',
  },
  {
    // 兜底，必须排最后：进程崩了这件事本身说明不了原因，「退出码」不是「平台慢」的证据
    // （2026-10-24 公众号被人手接管，原文带 exited with code 1，被旧 too_slow 认成「重试一次」）
    code: 'script_crashed',
    zh: '中途停了',
    when: /退出码|exited with code|脚本没跑起来|中途停了|被掐|SIGKILL/,
    next: '这一次没成功，但不是平台挡的：展开下面的日志看它崩在哪，再单独重试这一次',
  },
]

const BY_CODE = new Map(RULES.map((r) => [r.code, r]))

/** 原文 → 类；认不出回 null */
export function classify(text) {
  const s = String(text || '')
  if (!s) return null
  return RULES.find((r) => r.when.test(s))?.code ?? null
}

/** 类 → 界面上那句短摘要；没有这一类回空串 */
export function labelOf(code) {
  return BY_CODE.get(code)?.zh ?? ''
}

/** 这一类失败说的是「这个账号的登录证据」本身，值得写回 login-state 让下一次起串前的预检认得。
 *  风控、超时、页面改版只是这一次的事，写进去会把一次抖动记成号不行。 */
const LOGIN_EVIDENCE = new Set([
  'login_expired', 'account_unauthorized', 'wrong_account', 'login_device_limit', 'account_unregistered',
])

/** 类 → 该写进 login-state 的登录态（'out'）；不是号本身的问题回空串 */
export function loginEvidenceOf(code) {
  return LOGIN_EVIDENCE.has(code) ? 'out' : ''
}

/** 类 → 该做的下一步；没有这一类回空串，界面据此不渲染这一行 */
export function nextOf(code) {
  return BY_CODE.get(code)?.next ?? ''
}

/**
 * 逐平台失败原因 → 界面可读的一句短摘要 + 归类 + 该做的下一步。
 * 采集留痕与实时进度共用这一份：脚本抛出的原文只留在日志与 metrics 里，界面不拼字段名和异常文本。
 * 认不出的类照旧不硬编猜测，只给「这次没采到」，下一步留空由动作键本身承担。
 */
export function stepHint(raw) {
  const code = classify(raw) || ''
  return { note: labelOf(code) || '这次没采到', code, action: nextOf(code) }
}

/**
 * 生成类失败的界面文案：认得出类就给「一句短摘要 + 该做的下一步」，认不出就留脚本
 * 写好的那句中文原话（它本来就是给人看的），不硬猜成「这次没采到」。
 * 服务商的原始异常只留在日志与 metrics 里，不进弹层。
 */
export function hintFor(raw) {
  const code = classify(raw)
  if (code) return { note: labelOf(code), action: nextOf(code), code }
  return { note: String(raw || '').trim() || '这次没做成', action: '', code: '' }
}

/** 「脚本崩了」这件事本身说明不了原因，等于没认出来 */
const WEAK = (code) => !code || code === 'script_crashed'

/** ego 脚本崩在启动阶段（没有 JSON 输出）时，stdout 是「<消息>" at fn (file:…) at …」的堆栈。
 *  界面只要那句消息：旧写法 out.slice(-400) 会把堆栈尾巴截半句灌进横幅（2026-09-27 task space 被占即如此）。 */
function egoErrorText(out) {
  const cut = out.search(/\n?\s+at\s+(?:async\s+)?[\w#$][\w.$]*\s*[(/]/)
  const head = cut < 0 ? out : out.slice(0, cut)
  let line = (head.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '').replace(/^Error:\s*/i, '')
  const quoted = line.match(/"([^"]{10,})"/)
  if (quoted) line = quoted[1]
  line = line.replace(/^["']|["']$/g, '')
  const code = (out.match(/exited with code (\d+)/) || [])[1]
  // 带一帧调用栈：TypeError 这种「一句话说不清在哪」的错，帧上那行（文件:行:列）才是关键；
  // 整段堆栈仍留在 /tmp/media-hub-push-raw.log，界面只带第一帧，够定位又不糊一屏。
  const frame = (out.slice(cut < 0 ? 0 : cut).match(/at\s+(?:async\s+)?([^\n]+)/) || [])[1]
  const tail = frame && /TypeError|ReferenceError|SyntaxError|RangeError/.test(line)
    ? ` · ${frame.replace(/^file:\/\//, '').trim().slice(0, 110)}`
    : ''
  const msg = ((line || '中途停了，没拿到结果') + tail).slice(0, 300)
  return code && !/exited with code/.test(msg) ? `${msg}（ego 退出码 ${code}）` : msg
}

/** 失败原因取最后一段「Error: …」到第一帧堆栈之间；无 Error: 时只认 Ego 裸暂停说明的开头。
 *  拿整段 stdout 归类会把「风控遮罩已自动移除」这类正常日志当成风控失败。 */
function egoErrorBlock(out) {
  let at = Math.max(out.lastIndexOf('\nError:'), out.startsWith('Error:') ? 0 : -1)
  if (at < 0) at = out.search(/^[ \t]*Control of this task space is with the user\b/im)
  if (at < 0) return ''
  const rest = out.slice(at).replace(/^\s*Error:/, '')
  const cut = rest.search(/\n\s+at\s+(?:async\s+)?[\w#$][\w.$]*\s*[(/]/)
  return (cut < 0 ? rest : rest.slice(0, cut)).trim()
}

/** 一次 ego 崩溃 → { error, code }：error 是界面上那句，code 是这一类的归类。
 *  2026-10-24 公众号那条真因是「任务空间被人手接管」，但摘要被 egoErrorText 压成
 *  「Finish task（ego 退出码 1）」，归类只看这句就一路掉进兜底、给出「重试一次」的错误建议。
 *  所以摘要认不出类时改吃 Error 段原文，界面那句换成这一类的中文名。 */
export function egoCrash(out) {
  const s = String(out || '')
  const summary = egoErrorText(s)
  const fromSummary = classify(summary)
  const code = WEAK(fromSummary) ? (classify(egoErrorBlock(s)) || fromSummary) : fromSummary
  const exit = (s.match(/exited with code (\d+)/) || [])[1]
  const error = code && fromSummary !== code
    ? `${labelOf(code)}${exit ? `（ego 退出码 ${exit}）` : ''}`
    : summary
  return { error, code: code || '' }
}

/**
 * 给一个失败响应补上 code 与 action。
 * 成功体原样通过；已有的 code 不覆盖（脚本自己报的类最准），error 一律留原文。
 */
export function humanize(obj) {
  if (obj?.ok) return obj
  const code = obj.code || classify(obj.error)
  const action = code ? nextOf(code) : ''
  return action ? { ...obj, code, action } : { ...obj, code }
}

/** 从 ego 脚本的混合输出里取**最后一个**完整 JSON 对象——发布脚本先打日志、最后 console.log(JSON.stringify(obj, null, 2))。
 *  旧写法 /\{[\s\S]*\}/ 贪婪匹配会把中途日志里的碎 JSON 一并裹进来，2026-09-25 视频号成功被解析成假失败。
 *  一行式 JSON 也要认：视频号脚本的失败体就是一行 {"ok":false,"error":"…"}，
 *  旧写法只认独立成行的「{」「}」，这种一行体被整个跳过，那句「未登录」从没到过界面（2026-10-24 实测）。 */
function parseLastJson(text) {
  const lines = String(text || '').split('\n')
  for (let end = lines.length - 1; end >= 0; end--) {
    const t = lines[end].trim()
    if (t.startsWith('{') && t.endsWith('}')) {
      try { return JSON.parse(t) } catch { /* 不是完整对象，继续往上找 */ }
    }
    if (t !== '}') continue
    for (let start = end - 1; start >= 0; start--) {
      if (lines[start].trim() !== '{') continue
      try { return JSON.parse(lines.slice(start, end + 1).join('\n')) } catch { /* 不是配对的花括号，继续往上找 */ }
    }
  }
  return null
}

/** 一次 ego 存草稿的输出 → 脚本自报的结果；没 JSON 时按崩溃原文归类。
 *  界面上那句与这一类的归类（code）都由这里定，队列与单版端点拿的是同一份成品。 */
export function egoResult(out) {
  const s = String(out || '')
  return parseLastJson(s) ?? { ok: false, ...egoCrash(s) }
}

/** 兜底：抛出来的异常直接变成人话响应体 */
export function humanError(err, extra = {}) {
  return humanize({ ok: false, error: String(err?.message || err || '失败'), ...extra })
}
