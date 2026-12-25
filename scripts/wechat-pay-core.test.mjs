import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wechatPayConfigured, decryptNotifyResource } from './wechat-pay-core.mjs'
import { createCipheriv, randomBytes } from 'node:crypto'

test('没配齐凭据时不算已配置', () => {
  assert.equal(wechatPayConfigured({}), false)
  assert.equal(wechatPayConfigured({ WECHAT_PAY_MCH_ID: '1' }), false)
})

test('配齐五项后算已配置', () => {
  assert.equal(wechatPayConfigured({
    WECHAT_PAY_MCH_ID: 'mch',
    WECHAT_PAY_SERIAL_NO: 'serial',
    WECHAT_PAY_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nMIIEowIBAAKCAQEA0Z3VS5JJcds3xfn/ygWyF6PZGFw=\n-----END PRIVATE KEY-----',
    WECHAT_PAY_API_V3_KEY: '0123456789abcdef0123456789abcdef',
    WECHAT_APP_ID: 'wxapp',
  }), true)
})

test('认 BuildHub 的 WXPAY_* 变量名', () => {
  assert.equal(wechatPayConfigured({
    WXPAY_MCHID: 'mch',
    WXPAY_SERIAL_NO: 'serial',
    WECHAT_PAY_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nMIIEowIBAAKCAQEA0Z3VS5JJcds3xfn/ygWyF6PZGFw=\n-----END PRIVATE KEY-----',
    WXPAY_APIV3_KEY: '0123456789abcdef0123456789abcdef',
    WXPAY_APPID: 'wxapp',
  }), true)
})

test('通知 resource 能按 APIv3 密钥解开', () => {
  const key = Buffer.from('0123456789abcdef0123456789abcdef')
  const nonceStr = randomBytes(12).toString('base64').slice(0, 12)
  const nonce = Buffer.from(nonceStr)
  const plaintext = Buffer.from(JSON.stringify({
    out_trade_no: 'co_abc',
    transaction_id: 'wx_tx_1',
    trade_state: 'SUCCESS',
    amount: { total: 5900 },
  }))
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from('transaction'))
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  const ciphertext = Buffer.concat([enc, tag]).toString('base64')
  const got = decryptNotifyResource({
    ciphertext,
    associated_data: 'transaction',
    nonce: nonceStr,
  }, { WECHAT_PAY_API_V3_KEY: '0123456789abcdef0123456789abcdef' })
  assert.equal(got.out_trade_no, 'co_abc')
  assert.equal(got.amount.total, 5900)
})
