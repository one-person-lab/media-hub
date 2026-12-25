#!/usr/bin/env node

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
  const r = await confirmOrder(id)
  say(r)
  if (!r.ok) process.exit(1)
} else if (cmd === 'cancel') {
  if (!id) { console.error('用法：credit-orders.mjs cancel <单号>'); process.exit(1) }
  const r = await cancelOrder(id)
  say(r)
  if (!r.ok) process.exit(1)
} else {
  console.error('用法：credit-orders.mjs list | confirm <单号> | cancel <单号>')
  process.exit(1)
}
