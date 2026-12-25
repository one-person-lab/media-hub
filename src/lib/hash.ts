// 分享链接可能被截断，详情参数不完整时仍应能打开列表。
export function detailFromHash(view?: string): string {
  const [current, value = ''] = location.hash.replace(/^#\/?/, '').split('/')
  if (view && view !== current) return ''
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}
