import { linkPublishedArticle } from '../collect-note-core.mjs'

export function createPublishedLinkRoute({ json, readBody, refresh }) {
  return async function publishedLink(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false })
    try {
      const result = linkPublishedArticle(JSON.parse((await readBody(req)) || '{}'))
      if (result.ok) refresh()
      return json(res, result.ok ? 200 : 400, result)
    } catch {
      return json(res, 500, { ok: false, code: 'saveFailed' })
    }
  }
}
