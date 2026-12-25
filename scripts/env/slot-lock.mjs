
const slots = new Map()


export function holdSlot(key, label = '') {
  if (!key) throw new Error('分槽需要 accountKey')
  if (slots.has(key)) throw new Error(`「${label || key}」所在环境正忙，同号一次只跑一件`)
  const entry = { key, label, since: Date.now() }
  slots.set(key, entry)
  return () => {
    if (slots.get(key) === entry) slots.delete(key)
  }
}

export function slotBusy(key) {
  return slots.has(key)
}

export function busySlots() {
  return [...slots.values()].map((s) => ({ ...s }))
}

export function busyLabel() {
  const list = busySlots()
  if (!list.length) return ''
  if (list.length === 1) return list[0].label || list[0].key
  return `${list.length} 个账号环境进行中`
}


export const __test = { clear: () => slots.clear(), size: () => slots.size }
