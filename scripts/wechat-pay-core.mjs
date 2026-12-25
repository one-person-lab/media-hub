
import { createPrivateKey, createSign, createDecipheriv, createHash, createVerify, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

const NATIVE_URL = 'https://api.mch.weixin.qq.com/v3/pay/transactions/native'

function envOf(env, ...keys) {
  for (const k of keys) {
    const v = String(env[k] || '').trim()
    if (v) return v
  }
  return ''
}

function mchId(env = process.env) {
  return envOf(env, 'WECHAT_PAY_MCH_ID', 'WXPAY_MCHID')
}
function serialNo(env = process.env) {
  return envOf(env, 'WECHAT_PAY_SERIAL_NO', 'WXPAY_SERIAL_NO')
}
function apiV3Key(env = process.env) {
  return envOf(env, 'WECHAT_PAY_API_V3_KEY', 'WXPAY_APIV3_KEY')
}
function appId(env = process.env) {
  return envOf(env, 'WECHAT_PAY_APP_ID', 'WXPAY_APPID', 'WECHAT_APP_ID')
}

function privateKeyPem(env = process.env) {
  const inline = envOf(env, 'WECHAT_PAY_PRIVATE_KEY')
  if (inline) return inline.replace(/\\n/g, '\n')
  const path = envOf(env, 'WECHAT_PAY_PRIVATE_KEY_PATH', 'WXPAY_KEY_PATH')
  if (!path || !existsSync(path)) return ''
  try { return readFileSync(path, 'utf8') } catch { return '' }
}

export function wechatPayConfigured(env = process.env) {
  return !!(mchId(env) && serialNo(env) && privateKeyPem(env) && apiV3Key(env) && appId(env))
}

function authHeader(method, urlPath, body, env = process.env) {
  const pem = privateKeyPem(env)
  const nonce = randomBytes(16).toString('hex')
  const ts = Math.floor(Date.now() / 1000).toString()
  const message = `${method}\n${urlPath}\n${ts}\n${nonce}\n${body}\n`
  const sign = createSign('RSA-SHA256').update(message).sign(createPrivateKey(pem), 'base64')
  return `WECHATPAY2-SHA256-RSA2048 mchid="${mchId(env)}",nonce_str="${nonce}",timestamp="${ts}",serial_no="${serialNo(env)}",signature="${sign}"`
}


export async function createNativePay({ outTradeNo, description, amountYuan, notifyUrl, env = process.env, fetchImpl = fetch }) {
  if (!wechatPayConfigured(env)) return { ok: false, error: '微信支付未配置' }
  const fen = Math.round(Number(amountYuan) * 100)
  if (!(fen > 0)) return { ok: false, error: '金额不正确' }
  const bodyObj = {
    appid: appId(env),
    mchid: mchId(env),
    description: String(description || '会员').slice(0, 127),
    out_trade_no: String(outTradeNo).slice(0, 32),
    notify_url: String(notifyUrl),
    amount: { total: fen, currency: 'CNY' },
  }
  const body = JSON.stringify(bodyObj)
  const urlPath = '/v3/pay/transactions/native'
  let r
  try {
    r = await fetchImpl(NATIVE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: authHeader('POST', urlPath, body, env),
      },
      body,
    })
  } catch (e) {
    return { ok: false, error: e?.message || '微信支付请求失败' }
  }
  const text = await r.text()
  let data = {}
  try { data = JSON.parse(text) } catch {  }
  if (!r.ok) {
    return { ok: false, error: data?.message || data?.code || `微信支付下单失败（${r.status}）` }
  }
  if (!data.code_url) return { ok: false, error: '微信支付没有返回付款码' }
  return { ok: true, codeUrl: data.code_url, prepayId: data.prepay_id || '' }
}


export async function queryNativePay(outTradeNo, { env = process.env, fetchImpl = fetch } = {}) {
  if (!wechatPayConfigured(env)) return { ok: false, error: '微信支付未配置' }
  const id = encodeURIComponent(String(outTradeNo || ''))
  const urlPath = `/v3/pay/transactions/out-trade-no/${id}?mchid=${encodeURIComponent(mchId(env))}`
  let r
  try {
    r = await fetchImpl(`https://api.mch.weixin.qq.com${urlPath}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: authHeader('GET', urlPath, '', env),
      },
    })
  } catch (e) {
    return { ok: false, error: e?.message || '微信支付查单失败' }
  }
  const text = await r.text()
  let data = {}
  try { data = JSON.parse(text) } catch {  }
  if (!r.ok) {
    return { ok: false, error: data?.message || data?.code || `微信支付查单失败（${r.status}）` }
  }
  return {
    ok: true,
    tradeState: data.trade_state || '',
    transactionId: data.transaction_id || '',
    amountFen: data.amount?.total,
    outTradeNo: data.out_trade_no || String(outTradeNo),
  }
}

export function decryptNotifyResource(resource, env = process.env) {
  const key = Buffer.from(apiV3Key(env))
  if (key.length !== 32) throw new Error('WECHAT_PAY_API_V3_KEY / WXPAY_APIV3_KEY 长度要对')
  const { ciphertext, associated_data: aad, nonce } = resource || {}
  const buf = Buffer.from(String(ciphertext || ''), 'base64')
  const data = buf.subarray(0, buf.length - 16)
  const tag = buf.subarray(buf.length - 16)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(String(nonce || '')))
  decipher.setAuthTag(tag)
  if (aad) decipher.setAAD(Buffer.from(String(aad)))
  return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'))
}

export function verifyNotifySignature({ timestamp, nonce, body, signature, serial }, env = process.env) {
  const certPem = (() => {
    const inline = envOf(env, 'WECHAT_PAY_PLATFORM_CERT')
    if (inline) return inline.replace(/\\n/g, '\n')
    const path = envOf(env, 'WECHAT_PAY_PLATFORM_CERT_PATH', 'WXPAY_PUBLIC_KEY_PATH')
    if (!path || !existsSync(path)) return ''
    try { return readFileSync(path, 'utf8') } catch { return '' }
  })()
  if (!certPem) return { ok: true, skipped: true }
  const message = `${timestamp}\n${nonce}\n${body}\n`
  const ok = createVerify('RSA-SHA256').update(message).verify(certPem, String(signature || ''), 'base64')
  return { ok, serial: serial || '' }
}

export function parsePayNotify(rawBody, headers = {}, env = process.env) {
  const body = typeof rawBody === 'string' ? rawBody : String(rawBody || '')
  const sig = verifyNotifySignature({
    timestamp: headers['wechatpay-timestamp'] || headers['Wechatpay-Timestamp'],
    nonce: headers['wechatpay-nonce'] || headers['Wechatpay-Nonce'],
    body,
    signature: headers['wechatpay-signature'] || headers['Wechatpay-Signature'],
    serial: headers['wechatpay-serial'] || headers['Wechatpay-Serial'],
  }, env)
  if (!sig.ok) return { ok: false, error: '微信支付通知验签失败' }
  let envelope
  try { envelope = JSON.parse(body) } catch { return { ok: false, error: '通知不是 JSON' } }
  let resource
  try { resource = decryptNotifyResource(envelope.resource, env) } catch (e) {
    return { ok: false, error: e?.message || '通知解密失败' }
  }
  if (resource.trade_state && resource.trade_state !== 'SUCCESS') {
    return { ok: false, error: `支付状态是 ${resource.trade_state}` }
  }
  return {
    ok: true,
    outTradeNo: resource.out_trade_no,
    transactionId: resource.transaction_id,
    amountFen: resource.amount?.total,
  }
}

export const notifyOkBody = () => JSON.stringify({ code: 'SUCCESS', message: '成功' })
export const notifyFailBody = (msg) => JSON.stringify({ code: 'FAIL', message: String(msg || '失败').slice(0, 64) })

export function sha256Hex(s) {
  return createHash('sha256').update(String(s)).digest('hex')
}
