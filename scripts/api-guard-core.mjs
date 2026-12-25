


const EXTENSION_ORIGIN = 'chrome-extension://'


export function originAllowed(headers = {}) {
  const origin = headers.origin
  if (!origin) return true
  if (origin.startsWith(EXTENSION_ORIGIN)) return true
  try {
    return new URL(origin).host === String(headers.host || '').trim()
  } catch {
    return false
  }
}


export const isMutating = (method) => !['GET', 'HEAD', 'OPTIONS'].includes(String(method || '').toUpperCase())


export function corsHeaders(headers = {}) {
  const origin = headers.origin
  if (!origin || !originAllowed(headers)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  }
}


export const GUARD_DENIED = '这个请求不是从工作台发出来的，已拒绝'
