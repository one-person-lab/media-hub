#!/usr/bin/env node
/**
 * 积分订单核账（服务器上直接跑，绕开网页端）：
 *   node scripts/credit-orders.mjs list            全部订单
 *   node scripts/credit-orders.mjs confirm <单号>  确认收款并发积分/落会员
 *   node scripts/credit-orders.mjs cancel <单号>   作废
 * 支付渠道接上之前，后台端点只在本机开（CLIENT_ONLY_ROUTES）；公网那份的确认就在这敲一行。
 */
import { listOrders, confirmOrder, cancelOrder } from './credits-core.mjs'

const [cmd, id] = process.argv.slice(2)
const say = (o) => console.log(JSON.stringify(o, null, 1))

if (cmd === 'list') {
  const orders = listOrders()
  if (!orders.length) console.log('还没有订单')
  for (const o of orders) {
    console.log(`${o.id}  ${o.status.padEnd(9)}  ${o.label}  ¥${o.price}  ${o.userEmail || o.userId}  ${o.createdAt}`)
  }
} else if (cmd === 'confirm') {
  if (!id) { console.error('用法：credit-orders.mjs confirm <单号>'); process.exit(1) }
  const r = confirmOrder(id)
  say(r)
  if (!r.ok) process.exit(1)
} else if (cmd === 'cancel') {
  if (!id) { console.error('用法：credit-orders.mjs cancel <单号>'); process.exit(1) }
  const r = cancelOrder(id)
  say(r)
  if (!r.ok) process.exit(1)
} else {
  console.error('用法：credit-orders.mjs list | confirm <单号> | cancel <单号>')
  process.exit(1)
}
