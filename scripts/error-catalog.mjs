#!/usr/bin/env node



const RULES = [
  { code: 'identity_unknown', zh: '未能核实平台账号', when: /未能核实平台账号/, next: '请重新授权并确认平台显示的账号' },
  { code: 'account_duplicate', zh: '这个账号已添加', when: /这个账号已添加/, next: '请在账号管理中选择已有账号' },
  { code: 'account_busy', zh: '账号正在执行任务', when: /账号正在执行任务/, next: '请在任务结束后重试' },
  { code: 'account_timeout', zh: '等待登录超时', when: /等待登录超时/, next: '请重新打开登录窗口' },
  { code: 'account_network', zh: '未能连接平台', when: /未能连接平台/, next: '请检查网络后重试' },
  { code: 'account_storage', zh: '未能保存授权信息', when: /未能保存授权信息/, next: '请检查磁盘空间和文件权限后重试' },
  { code: 'account_cleanup', zh: '未能清除全部登录信息', when: /未能清除全部登录信息/, next: '请重启客户端后重试' },
  { code: 'account_closed', zh: '授权窗口已关闭', when: /授权窗口已关闭/, next: '请重新打开窗口完成登录' },
  { code: 'account_changed', zh: '账号信息已变更', when: /账号信息已变更/, next: '请刷新账号列表后重试' },
  { code: 'account_limit', zh: '已达到当前会员的账号上限', when: /已达到当前会员的账号上限/, next: '请移除不用的账号或升级会员' },
  { code: 'draft_manual', zh: '内容已填入平台编辑器', when: /内容已填入平台编辑器/, next: '请到平台确认是否已保存' },
  { code: 'publish_unconfirmed', zh: '平台未确认发布结果', when: /平台未确认发布结果/, next: '请先在平台核对，避免重复发布' },
  { code: 'draft_changed', zh: '稿件或目标账号已变更', when: /稿件或目标账号已变更/, next: '请重新预览后再试' },
  { code: 'publish_already_submitted', zh: '此稿已提交', when: /此稿已提交/, next: '请到平台核对发布结果' },
  { code: 'draft_account_mismatch', zh: '稿件与目标账号不符', when: /稿件与目标账号不符/, next: '请重新选择账号' },
  { code: 'publish_failed', zh: '发布未完成', when: /发布未完成/, next: '请核对平台状态后重试' },
  { code: 'platform_manual', zh: '此操作需要在平台后台完成', when: /此操作需要在平台后台完成/, next: '请打开账号后台继续' },
  {
    code: 'local_browser_open_failed',
    zh: '无法在浏览器打开本机工作区',
    when: /无法在浏览器打开本机工作区/,
    next: '请回到 Loop 桌面端重试',
  },
  {
    code: 'publish_not_authorized',
    zh: '账号未授权此发布方式',
    when: /账号未授权此发布方式/,
    next: '在授权页修改发布方式，或保存草稿',
  },
  {
    code: 'video_draft_manual',
    zh: '暂不支持自动保存视频草稿',
    when: /暂不支持自动保存视频草稿/,
    next: '打开平台后台，选择上传视频',
  },
  {
    code: 'draft_save_unconfirmed',
    zh: '平台未确认草稿是否已保存',
    when: /平台未确认草稿已保存|草稿保存结果未确认/,
    next: '请先核对平台草稿箱，避免重复保存',
  },
  {
    code: 'video_draft_unconfirmed',
    zh: '平台未确认视频草稿是否已保存',
    when: /平台未确认视频草稿已保存/,
    next: '先到平台草稿箱核对，再决定是否重试',
  },
  {
    code: 'video_draft_exists',
    zh: '平台上已有未发布的视频草稿',
    when: /已有未发布的视频草稿/,
    next: '先到平台后台核对现有草稿，处理后再保存',
  },
  {
    code: 'video_reference_missing',
    zh: '成片未填写参考视频链接',
    when: /成片缺少参考视频链接/,
    next: '在作品的创作信息里补上实际观看的爆款原片链接',
  },
  {
    code: 'video_missing',
    zh: '作品中没有可用的成片',
    when: /作品缺少成片/,
    next: '核对参考视频能否播放，再完成制作并导出成片',
  },
  {
    code: 'login_device_limit',
    zh: '登录设备数量已达上限',
    when: /设备登录超限|登录设备.*(满|上限)/,
    next: '在平台的登录设备列表里退出一台旧设备，再重新扫码登录',
  },
  {
    code: 'favorite_albums_unavailable',
    zh: '无法读取收藏专辑列表',
    
    when: /(?:没读到|未读取到|读取失败)[^\n]{0,24}收藏专辑列表|收藏专辑列表读取失败|专辑页上现有的是：一个也没有/,
    next: '在小红书网页确认能打开收藏专辑，再同步',
  },
  {
    code: 'favorite_album_missing',
    zh: '未找到要同步的收藏专辑',
    when: /要采集的专辑.*在小红书上(?:没|未)找到/,
    next: '核对采集条件里的专辑名称，再同步',
  },
  {
    code: 'risk_verify',
    zh: '平台要求完成安全验证',
    when: /风控|验证码|验证超时|安全验证|滑块|完成验证|关闭弹窗/,
    next: '在浏览器完成验证后重试',
  },
  {
    
    code: 'wrong_account',
    zh: '登录的账号与目标账号不一致',
    when: /登录态其实是别人的|登录信息其实是别人的|读到的是「/,
    next: '在「授权」页用目标账号重新扫码',
  },
  {
    code: 'account_unauthorized',
    zh: '账号尚未完成授权',
    when: /还没收过登录态|还没收过登录信息|没收过这个号的登录态|没收过这个号的登录信息|还没扫过码|还没有.{0,12}的登录信息/,
    next: '在「授权」页完成扫码后重试',
  },
  {
    code: 'login_expired',
    zh: '登录状态已过期',
    
    
    
    when: /未登录|需要扫码|扫码登录|拿不到\s*token|(?:没|未)拿到[^\n]*token|无法获取\s*token|未获取到.*token|已退出登录|不在登录页|登录已?失效|掉线/,
    next: '在「授权」页重新扫码后重试',
  },
  {
    code: 'content_incomplete',
    zh: '作品内容尚未填写完整',
    when: /填写不完整|缺少配图|没有配图|图(?:片)?(?:没|未)传齐|内容(?:没|未)就绪|禁用态?/,
    next: '补齐素材或文案后重试',
  },
  {
    code: 'account_unregistered',
    zh: '账号尚未配置发布',
    when: /未(?:添加|登记)发布脚本|未在 config\/accounts\.json (?:添加|登记)|账号「.+」未/,
    next: '在「授权」页添加账号后重试',
  },
  {
    
    code: 'client_only',
    zh: '此操作仅支持桌面应用',
    when: /网页版做不了|桌面客户端|client-only/,
    next: '在桌面应用中完成此操作',
  },
  {
    code: 'browser_missing',
    zh: '浏览器组件尚未安装',
    when: /ENOENT.*ego|command not found.*ego|ego-browser.*(?:ENOENT|not found|未安装)|启动器没装|执行器没装/,
    next: '安装 Ego Lite 后重启应用',
  },
  {
    code: 'browser_login_access_denied',
    zh: '浏览器禁止读取登录信息',
    when: /Reading cookies is not allowed|浏览器禁止读取登录信息/i,
    next: '在 Ego Lite 将 Cookie 读取设为 Enabled，重启浏览器后重新授权',
  },
  {
    code: 'browser_location_required',
    zh: '需要处理位置权限请求',
    when: /browser permission prompt for location access|等待处理位置权限/i,
    next: '在 Ego Lite 选择允许或拒绝位置访问，再重试',
  },
  {
    code: 'browser_permission_required',
    zh: '需要处理浏览器权限请求',
    when: /browser permission prompt|等待处理浏览器权限/i,
    next: '在 Ego Lite 处理权限提示后重试',
  },
  {
    code: 'browser_takeover',
    
    
    zh: '浏览器当前被手动接管',
    when: /Control of this task space|task\.handOff|takeover in the browser|handOff\(\)|The user now controls this task space/i,
    next: '请在 Ego Lite 中结束接管后再试',
  },
  {
    code: 'browser_busy',
    zh: '浏览器正在执行其他任务',
    when: /正在(?:存草稿|推草稿)|进行中|一次只能|已有.*进行中|先等它|先等它完成|撞车/,
    next: '等待当前任务结束后重试',
  },
  {
    code: 'page_changed',
    zh: '页面内容已变更，未找到所需元素',
    when: /可能改版|找不到|未能切到|没能切到|没进到|未出现|定位不到/,
    next: '打开平台后台，确认页面可用后重试',
  },
  {
    code: 'network_failed',
    zh: '网络连接已中断',
    when: /ERR_CONNECTION|ECONNRESET|ECONNREFUSED|ENOTFOUND|socket hang up|net::ERR_/i,
    next: '检查网络后重试',
  },
  {
    code: 'too_slow',
    zh: '等待平台响应超时',
    
    when: /超时|没读到后台|未读取到后台|timed?\s*out|TimeoutError/i,
    next: '打开平台后台核对结果后再重试',
  },
  {
    code: 'data_read_failed',
    zh: '无法读取作品数据',
    when: /generated\.json|gen:data|解析中断|数据.*读不到|R4 违规/,
    next: '检查最近编辑的内容，保存后重试',
  },
  {
    
    
    code: 'llm_balance',
    zh: '当前模型没有可用额度',
    when: /余额不足|无可用资源包|Request rejected \(429\)/,
    next: '到「设置 → AI 模型」换一个有额度的模型，或给当前模型充值',
  },
  {
    code: 'fill_queue_stale',
    zh: '采集的选题尚未进入队列',
    when: /表没重建|表未重建|选题队列没回话|选题队列未回话/,
    next: '稍后重新运行',
  },
  {
    code: 'fill_no_new',
    zh: '本次采集未获得新选题',
    when: /(?:没|未)等到新卡/,
    next: '稍后重新运行',
  },
  {
    code: 'fill_crashed',
    zh: '采集任务未完成',
    when: /采集(?:没跑成|未完成)（退出码|补采(?:没起来|未启动|没结束|未结束)/,
    next: '稍后重新运行',
  },
  {
    
    
    
    code: 'script_crashed',
    zh: '任务未完成',
    when: /退出码|exited with code|脚本没跑起来|中途停[了止]|被掐|SIGKILL/,
    next: '',
  },
]

const BY_CODE = new Map(RULES.map((r) => [r.code, r]))


export function classify(text) {
  const s = String(text || '')
  if (!s) return null
  return RULES.find((r) => r.when.test(s))?.code ?? null
}


export function labelOf(code) {
  return BY_CODE.get(code)?.zh ?? ''
}


const LOGIN_EVIDENCE = new Set([
  'login_expired', 'account_unauthorized', 'wrong_account', 'login_device_limit', 'account_unregistered',
])

export function requiresBrowserAction(code) {
  return ['browser_location_required', 'browser_permission_required', 'browser_takeover'].includes(code)
}


export function loginEvidenceOf(code) {
  return LOGIN_EVIDENCE.has(code) ? 'out' : ''
}


export function nextOf(code) {
  return BY_CODE.get(code)?.next ?? ''
}


const FAIL_LINE = {
  favorites: '同步收藏失败',
  'favorites-source': '素材下载失败',
  'publish-check': '发布核对失败',
}
export function failLine(task) {
  return FAIL_LINE[task] || '采集失败'
}


export function stepHint(raw, task) {
  const code = classify(raw) || ''
  return { note: labelOf(code) || failLine(task), code, action: nextOf(code) }
}


export function hintFor(raw) {
  const code = classify(raw)
  if (code) return { note: labelOf(code), action: nextOf(code), code }
  return { note: String(raw || '').trim() || '操作未完成，请重试', action: '', code: '' }
}


const WEAK = (code) => !code || code === 'script_crashed'


function egoErrorText(out) {
  const cut = out.search(/\n?\s+at\s+(?:async\s+)?[\w#$][\w.$]*\s*[(/]/)
  const head = cut < 0 ? out : out.slice(0, cut)
  let line = (head.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '')
    .replace(/^(?:[A-Za-z]+Error|Error):\s*/i, '')
  
  const quoted = line.match(/"([^"]{10,})"/)
  if (quoted && !/timed?\s*out|Timeout|ERR_|ECONN|ENOTFOUND|socket hang up/i.test(line)) line = quoted[1]
  line = line.replace(/^["']|["']$/g, '')
  return (line || '任务中途停止，未获取到结果').slice(0, 300)
}


function egoErrorBlock(out) {
  const named = out.match(/(?:^|\n)((?:[A-Za-z]+Error|Error):[^\n]*)/)
  let at = named ? named.index + (named[0].startsWith('\n') ? 1 : 0) : -1
  if (at < 0) at = out.search(/^[ \t]*(?:Control of this task space is with the user|A browser permission prompt)\b/im)
  if (at < 0) return ''
  const rest = out.slice(at).replace(/^(?:[A-Za-z]+Error|Error):\s*/i, '')
  const cut = rest.search(/\n\s+at\s+(?:async\s+)?[\w#$][\w.$]*\s*[(/]/)
  return (cut < 0 ? rest : rest.slice(0, cut)).trim()
}


export function egoCrash(out) {
  const s = String(out || '')
  const summary = egoErrorText(s)
  const fromSummary = classify(summary)
  const fromBlock = classify(egoErrorBlock(s))
  let code = requiresBrowserAction(fromBlock) || WEAK(fromSummary) ? (fromBlock || fromSummary) : fromSummary
  if (WEAK(code) && /exited with code|SIGKILL|被掐/.test(s)) code = 'script_crashed'
  
  const useLabel = requiresBrowserAction(code)
    || (fromBlock && fromSummary !== fromBlock)
    || (code && !/[\u4e00-\u9fff]/.test(summary))
  const error = useLabel ? (labelOf(code) || summary) : summary
  return { error, code: code || '' }
}


export function humanize(obj) {
  if (obj?.ok) return obj
  
  const code = obj.code ?? classify(obj.error) ?? null
  const action = code ? nextOf(code) : ''
  return action ? { ...obj, code, action } : { ...obj, code }
}


function parseLastJson(text) {
  const lines = String(text || '').split('\n')
  for (let end = lines.length - 1; end >= 0; end--) {
    const t = lines[end].trim()
    if (t.startsWith('{') && t.endsWith('}')) {
      try { return JSON.parse(t) } catch {  }
    }
    if (t !== '}') continue
    for (let start = end - 1; start >= 0; start--) {
      if (lines[start].trim() !== '{') continue
      try { return JSON.parse(lines.slice(start, end + 1).join('\n')) } catch {  }
    }
  }
  return null
}


export function egoResult(out) {
  const s = String(out || '')
  return parseLastJson(s) ?? { ok: false, ...egoCrash(s) }
}


export function humanError(err, extra = {}) {
  return humanize({ ok: false, error: String(err?.message || err || '失败'), ...extra })
}
