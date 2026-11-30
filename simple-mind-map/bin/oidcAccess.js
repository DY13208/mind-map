const crypto = require('crypto')

const DEFAULT_URL = 'http://librechat-sso:3090/internal/access-token'
const cache = new Map()

function resolveUrl(explicit) {
  if (explicit !== undefined) return String(explicit || '').trim()
  const configured = process.env.OIDC_MCP_RESOLVE_URL
  if (configured === undefined) return DEFAULT_URL
  return String(configured).trim()
}

function resetOidcAccessCache() {
  cache.clear()
}

// Exchanges the caller's own OpenID access token for their main-app user id.
// The token is not logged. A transport failure is an unavailable dependency,
// not an anonymous session.
async function resolveOidcUserId(token, options = {}) {
  const raw = String(token || '').trim()
  if (!raw || raw.length > 8192) return null
  const url = resolveUrl(options.url)
  if (!url) return null
  const fetcher = options.fetcher || fetch
  const now = typeof options.now === 'number' ? options.now : Date.now()
  const key = crypto.createHash('sha256').update(raw).digest('hex')
  const hit = cache.get(key)
  if (hit && hit.expires > now) return hit.userId
  let response
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: raw }),
      signal: AbortSignal.timeout(options.timeoutMs || 4000),
      redirect: 'error'
    })
  } catch (err) {
    const wrapped = new Error('oidc unavailable')
    wrapped.statusCode = 503
    wrapped.cause = err
    throw wrapped
  }
  if (response.status === 401) return null
  if (!response.ok) {
    const wrapped = new Error('oidc unavailable')
    wrapped.statusCode = 503
    throw wrapped
  }
  const data = await response.json().catch(() => null)
  const userId = data && typeof data.userId === 'string' ? data.userId.trim() : ''
  if (!userId || userId.length > 160) return null
  cache.set(key, { userId, expires: now + 30000 })
  return userId
}

module.exports = { resolveOidcUserId, resetOidcAccessCache }
