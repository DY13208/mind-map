const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const text = value => (typeof value === 'string' ? value.trim() : '')

export const looksLikeUid = value => UUID.test(text(value))

// Accept the shorthand shapes agents commonly send; anything unrecognised passes through for server validation.
export function normalizeSelector(raw) {
  if (raw === null || raw === undefined) return raw
  if (typeof raw === 'string') {
    const value = text(raw)
    if (!value) return undefined
    return { type: looksLikeUid(value) ? 'uid' : 'name', value }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return raw
  const selector = { ...raw }
  if (typeof selector.value === 'string') selector.value = selector.value.trim()
  if (!selector.type) {
    if (Array.isArray(selector.segments) && selector.segments.length) selector.type = 'path'
    else if (text(selector.uid)) Object.assign(selector, { type: 'uid', value: text(selector.uid) })
    else if (text(selector.name)) Object.assign(selector, { type: 'name', value: text(selector.name) })
    else if (Array.isArray(selector.values) && selector.values.length) selector.type = 'uids'
    else if (Array.isArray(selector.uids) && selector.uids.length) selector.type = 'uids'
    else if (selector.value) selector.type = looksLikeUid(selector.value) ? 'uid' : 'name'
  }
  if (selector.type === 'uids' && !Array.isArray(selector.values) && Array.isArray(selector.uids)) {
    selector.values = selector.uids
  }
  delete selector.uid
  delete selector.name
  delete selector.uids
  if (selector.type === 'path') delete selector.value
  return selector
}

function candidateOf(item = {}) {
  const data = item.data || {}
  return {
    uid: item.uid || data.uid || '',
    text: String(data.text || item.text || '').replace(/<[^>]+>/g, '').slice(0, 120),
    ...(Array.isArray(item.path) ? { path: item.path } : {})
  }
}

/**
 * After NODE_NOT_FOUND, either recover an unambiguous selector mistake (a title passed as uid)
 * or attach fuzzy candidates to the error. Never chooses among candidates.
 */
export async function recoverNodeNotFound(err, body, runQuery) {
  const selector = body && body.selector
  if (!err || err.code !== 'NODE_NOT_FOUND' || !selector || !selector.value) return null
  if (selector.type === 'uid' && !looksLikeUid(selector.value)) {
    try {
      const result = await runQuery({ ...body, selector: { type: 'name', value: selector.value } })
      return { ...result, selector_corrected: { from: 'uid', to: 'name', value: selector.value } }
    } catch (_) {}
  }
  if (selector.type !== 'name' && looksLikeUid(selector.value)) return null
  if (selector.match === 'fuzzy' || body.cursor) return null
  try {
    const fuzzy = await runQuery({
      selector: { type: 'name', value: selector.value, match: 'fuzzy' },
      scope: 'self',
      page_size: 10,
      attachment_content: 'metadata'
    })
    const candidates = (Array.isArray(fuzzy && fuzzy.items) ? fuzzy.items : [])
      .concat(Array.isArray(fuzzy && fuzzy.candidates) ? fuzzy.candidates : [])
      .map(candidateOf).filter(c => c.uid).slice(0, 10)
    if (candidates.length) err.details = { ...(err.details || {}), candidates }
  } catch (_) {}
  return null
}
