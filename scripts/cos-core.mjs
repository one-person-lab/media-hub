
import COS from 'cos-nodejs-sdk-v5'
import { cosConfigured } from './data-root.mjs'

function cfg(env = process.env) {
  return {
    SecretId: String(env.COS_SECRET_ID || '').trim(),
    SecretKey: String(env.COS_SECRET_KEY || '').trim(),
    Bucket: String(env.COS_BUCKET || '').trim(),
    Region: String(env.COS_REGION || '').trim(),
    Domain: String(env.COS_DOMAIN || '').trim(),
  }
}

let client = null

function getClient(env = process.env) {
  if (!cosConfigured(env)) throw new Error('未配置 COS（需 COS_SECRET_ID / KEY / BUCKET / REGION）')
  if (!client) {
    const c = cfg(env)
    client = new COS({ SecretId: c.SecretId, SecretKey: c.SecretKey })
  }
  return client
}


export function resetCosClient() {
  client = null
}

export { cosConfigured }


export function putObject(key, body, opts = {}) {
  const env = opts.env || process.env
  const c = cfg(env)
  const cos = getClient(env)
  const Key = String(key || '').replace(/^\/+/, '')
  if (!Key) return Promise.resolve({ ok: false, error: '对象键为空' })
  return new Promise((resolve) => {
    cos.putObject(
      {
        Bucket: c.Bucket,
        Region: c.Region,
        Key,
        Body: body,
        ContentType: opts.contentType || undefined,
      },
      (err, data) => {
        if (err) resolve({ ok: false, error: err.message || String(err) })
        else resolve({ ok: true, key: Key, etag: data?.ETag, location: data?.Location })
      },
    )
  })
}


export function getSignedUrl(key, expiresSec = 3600, env = process.env) {
  const c = cfg(env)
  const cos = getClient(env)
  const Key = String(key || '').replace(/^\/+/, '')
  if (!Key) return { ok: false, error: '对象键为空' }
  try {
    const url = cos.getObjectUrl({
      Bucket: c.Bucket,
      Region: c.Region,
      Key,
      Sign: true,
      Expires: expiresSec,
    })
    return { ok: true, url, key: Key }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
}

export function deleteObject(key, env = process.env) {
  const c = cfg(env)
  const cos = getClient(env)
  const Key = String(key || '').replace(/^\/+/, '')
  if (!Key) return Promise.resolve({ ok: false, error: '对象键为空' })
  return new Promise((resolve) => {
    cos.deleteObject(
      { Bucket: c.Bucket, Region: c.Region, Key },
      (err) => {
        if (err) resolve({ ok: false, error: err.message || String(err) })
        else resolve({ ok: true, key: Key })
      },
    )
  })
}


export function userObjectKey(userId, ...parts) {
  const uid = String(userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '_')
  const rest = parts.map((p) => String(p).replace(/^\/+/, '')).filter(Boolean).join('/')
  return `users/${uid}/${rest}`
}
