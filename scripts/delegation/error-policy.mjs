#!/usr/bin/env node
/**
 * 创作委托错误分类与恢复策略：
 * - 严格区分「可恢复错误（有限自动重试）」与「不可恢复错误（直接提示人工处理）」。
 * - 输出全部为人话摘要 + 可执行的下一步操作，技术日志留在执行详情里。
 */
import { classify, labelOf, nextOf } from '../error-catalog.mjs'

const POLICY_RULES = [
  {
    code: 'model_access_denied',
    recoverable: false,
    when: /Access to model denied|eligible for using the model|model_not_found|does not exist/i,
    message: '当前选择的模型不可用或无访问权限',
    suggestion: '在「设置 → 智能体 / 自定义模型」切换可用的本地智能体或模型',
  },
  {
    code: 'llm_balance',
    recoverable: false,
    when: /余额不足|无可用资源包|Request rejected \(429\).*1113|insufficient_quota/i,
    message: '当前模型服务额度不足',
    suggestion: '到「设置 → 自定义模型」切换有额度的模型，或改用本地智能体执行',
  },
  {
    code: 'auto_publish_unauthorized',
    recoverable: false,
    when: /自动发布未授权|未明确确认自动发布/,
    message: '未开启自动发布授权',
    suggestion: '在委托设置中勾选自动发布授权确认，或改用「审核后发布」',
  },
  {
    code: 'external_source_empty',
    recoverable: false,
    when: /外部选题来源暂无可用内容|没有符合条件的外部素材|仅基于外部素材/,
    message: '外部选题来源暂无可用内容',
    suggestion: '补充采集相关内容，或在委托设置中开启「允许原创选题兜底」',
  },
  {
    code: 'missing_config',
    recoverable: false,
    when: /品牌.*不存在|品牌.*还没登记|账号不存在|至少选择一个发布账号|缺少.*模板|配置缺失/,
    message: '委托配置不完整或引用对象已失效',
    suggestion: '打开委托设置检查关联品牌、发布账号和模板配置',
  },
  {
    code: 'capability_unsupported',
    recoverable: false,
    when: /暂不支持|能力不支持|未安装.*(?:ffmpeg|openfilm|ego)|找不到选中的智能体/i,
    message: '本机缺少所需的创作工具或执行能力',
    suggestion: '打开「设置 → 工具」检查并安装所需本地工具后重试',
  },
  {
    code: 'account_unauthorized',
    recoverable: false,
    when: /还没收过登录|尚未完成授权|未登录|登录.*过期|登录.*失效|需要扫码|别人的/,
    message: '目标平台账号未登录或授权已过期',
    suggestion: '前往「授权」页重新扫码登录后，再执行发布',
  },
  {
    code: 'executor_offline',
    recoverable: true,
    when: /执行器离线|executor offline|agent unavailable/i,
    message: '本地智能体当前离线，等待恢复连接',
    suggestion: '检查本地智能体服务状态，恢复在线后将自动继续执行',
  },
  {
    code: 'rate_limited',
    recoverable: true,
    when: /HTTP 429|rate limit|too many requests|访问量过大|限流/i,
    message: '模型或平台接口请求过于频繁，稍后自动重试',
    suggestion: '等待片刻后自动重试，或错开高峰时段运行',
  },
  {
    code: 'network_transient',
    recoverable: true,
    when: /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|socket hang up|HTTP 502|HTTP 503|HTTP 504|服务暂不可用/i,
    message: '网络连接或上游服务暂时异常',
    suggestion: '检查网络连接后等待自动重试，或点击「从失败阶段重试」',
  },
  {
    code: 'browser_busy',
    recoverable: true,
    when: /已有.*进行中|浏览器正在|占用|busy/i,
    message: '本地浏览器正被其他任务占用',
    suggestion: '等待当前任务完成后将自动继续执行',
  },
  {
    code: 'execution_timeout',
    recoverable: true,
    when: /超时|timed?\s*out|TimeoutError/i,
    message: '本阶段执行超时，已完成前序阶段已保留',
    suggestion: '点击「从失败阶段重试」继续执行，或适当放宽单集耗时上限',
  },
  {
    code: 'quality_failed',
    recoverable: false,
    when: /质量检查未通过|机械核查不过|成片检查未通过/,
    message: '作品质量检查未通过',
    suggestion: '展开执行详情查看具体检查项，修改后从渲染或文案阶段重试',
  },
  {
    code: 'process_interrupted',
    recoverable: true,
    when: /进程中断|进程重启|租约超时/,
    message: '应用重启或连接中断，已完成阶段成果已保留',
    suggestion: '等待自动恢复或点击「从失败阶段重试」继续',
  },
]

export function classifyDelegationError(raw, fallbackCode = '') {
  const text = String(raw || '').trim()
  for (const rule of POLICY_RULES) {
    if (rule.when.test(text)) {
      return {
        code: rule.code,
        recoverable: rule.recoverable,
        message: text.length <= 120 && /[\u4e00-\u9fff]/.test(text) && !/Access to model|Error:|HTTP \d{3}/i.test(text)
          ? text
          : rule.message,
        suggestion: rule.suggestion,
      }
    }
  }
  const catCode = fallbackCode || classify(text) || ''
  if (catCode) {
    const nonRec = new Set([
      'account_unauthorized', 'login_expired', 'wrong_account', 'login_device_limit',
      'account_unregistered', 'llm_balance', 'client_only', 'browser_missing',
      'publish_not_authorized', 'video_draft_manual',
    ])
    return {
      code: catCode,
      recoverable: !nonRec.has(catCode),
      message: labelOf(catCode) || text.slice(0, 140) || '执行未完成',
      suggestion: nextOf(catCode) || '展开执行详情查看具体原因并重试',
    }
  }
  const clean = text.split('\n')[0].trim().slice(0, 160)
  return {
    code: 'unknown_error',
    recoverable: false,
    message: clean || '执行未完成',
    suggestion: '查看执行详情中的阶段产物与日志，排查后点击重试',
  }
}
