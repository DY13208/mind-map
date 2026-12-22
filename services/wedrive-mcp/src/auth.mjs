// Bearer auth for the WeDrive MCP.
//
// Accepts two kinds of credentials, mirroring the rest of WCPD:
//   1. mmcp_v1.<payload>.<sig> user tokens issued by simple-mind-map/bin/mcpUserToken.js
//      (HMAC-SHA256 over the base64url payload, key = MCP_TOKEN).
//   2. The raw MCP_TOKEN itself (service-to-service / local debugging, unless
//      WEDRIVE_ALLOW_STATIC_TOKEN=0).
import crypto from 'node:crypto'

const PREFIX = 'mmcp_v1'

export class AuthError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

function secretOf(value) {
  return String(value || '').trim()
}

function sign(payload, key) {
  return crypto.createHmac('sha256', key).update(payload).digest('base64url')
}

export function issueMcpUserToken(userId, secret) {
  const key = secretOf(secret)
  const uid = String(userId || '').trim().slice(0, 160)
  if (!key || !uid) throw new Error('MCP token secret and user id are required')
  const payload = Buffer.from(JSON.stringify({ v: 1, uid }), 'utf8').toString('base64url')
  return `${PREFIX}.${payload}.${sign(payload, key)}`
}

export function verifyMcpUserToken(token, secret) {
  const key = secretOf(secret)
  const parts = String(token || '').split('.')
  if (!key || parts.length !== 3 || parts[0] !== PREFIX) return null
  const expected = sign(parts[1], key)
  const actualBuffer = Buffer.from(parts[2])
  const expectedBuffer = Buffer.from(expected)
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    return null
  }
  try {
    const data = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    const uid = String((data && data.uid) || '').trim().slice(0, 160)
    return data && data.v === 1 && uid ? { userId: uid } : null
  } catch (_) {
    return null
  }
}

export function bearerToken(header) {
  const match = /^Bearer\s+(.+)$/i.exec(String(header || ''))
  return match ? match[1].trim() : ''
}

// Returns { id, via } for a valid Authorization header, throws AuthError otherwise.
export function authenticateBearer(header, { secret = process.env.MCP_TOKEN, allowStatic = process.env.WEDRIVE_ALLOW_STATIC_TOKEN !== '0' } = {}) {
  const token = bearerToken(header)
  if (!token) throw new AuthError(401, 'unauthorized', 'missing bearer token')
  const key = secretOf(secret)
  if (!key) throw new AuthError(503, 'auth_unavailable', 'MCP_TOKEN is not configured')
  const user = verifyMcpUserToken(token, key)
  if (user) return { id: user.userId, via: 'mmcp' }
  if (allowStatic && token.length === key.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(key))) {
    return { id: 'mcp-token', via: 'static' }
  }
  throw new AuthError(401, 'unauthorized', 'invalid token')
}
