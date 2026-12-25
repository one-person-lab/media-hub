import { markArticlePublished, setArticleSkipped } from '../collect-note-core.mjs'

export function createArticleStatusRoute({ json, readBody, refresh }) {
  return async function articleStatus(req, res) {
    if (req.method !== 'POST') return json(res, 405, { ok: false })
    try {
      const body = JSON.parse((await readBody(req)) || '{}')
      const { action } = body
      let result
      if (action === 'publish') result = markArticlePublished(body)
      else if (action === 'skip') result = setArticleSkipped({ ...body, skipped: true })
      else if (action === 'unskip') result = setArticleSkipped({ ...body, skipped: false })
      else return json(res, 400, { ok: false, code: 'invalidAction' })
      if (result.ok) refresh()
      return json(res, result.ok ? 200 : 400, result)
    } catch {
      return json(res, 500, { ok: false, code: 'saveFailed' })
    }
  }
}
