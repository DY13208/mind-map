import { createHash } from 'node:crypto'
import { jwtVerify } from 'jose'
import { ObjectId } from 'mongodb'

export function cookieValue(header, name) {
  const matches = String(header || '').split(';').map(v => v.trim()).filter(v => v.startsWith(name + '='))
  if (matches.length !== 1) return ''
  try { return decodeURIComponent(matches[0].slice(name.length + 1)) } catch { return '' }
}

export function identityClaims(user) {
  if (!user || typeof user.id !== 'string' || !user.id || user.service || user.mcp) throw new Error('Missing user identity')
  const sub = createHash('sha256').update('mind-map:' + user.id).digest('hex')
  return {
    sub, name: String(user.name || user.id), preferred_username: 'mm-' + sub.slice(0, 24),
    email: sub + '@users.mindmap.invalid', email_verified: true,
    roles: user.superAdmin === true ? ['mind-map-admin'] : []
  }
}

export async function currentUser(cookie, { mainUrl, fetcher = fetch }) {
  const session = cookieValue(cookie, 'mind_map_session')
  if (!session) return null
  const response = await fetcher(mainUrl + '/api/auth/me', {
    headers: { Cookie: 'mind_map_session=' + encodeURIComponent(session) },
    signal: AbortSignal.timeout(5000), redirect: 'error'
  })
  if (!response.ok) throw new Error('Main authentication unavailable')
  const data = await response.json()
  if (data.enabled !== true || data.authenticated !== true || !data.user?.id) return null
  return data.user
}

export async function nativeIdentityMatches({ authorization, cookie, user, db, jwtSecret, refreshSecret, issuer, oidcKeySet, clientId, findRefreshToken }) {
  const bearer = /^Bearer ([^\s]+)$/i.exec(String(authorization || ''))
  if (authorization && !bearer) return false
  if (String(cookie || '').split(';').filter(v => v.trim().startsWith('refreshToken=')).length > 1) return false
  const refresh = cookieValue(cookie, 'refreshToken')
  const token = bearer?.[1] || refresh
  if (!token) return true // Native OIDC bootstrap / native API will still enforce its own auth.
  // Native token reuse authenticates API calls with a signed provider ID token,
  // and refresh calls with an opaque provider refresh token. Bind both to the
  // current main-app identity just as strictly as the legacy native JWTs.
  if (bearer && oidcKeySet && clientId) {
    try {
      const { payload } = await jwtVerify(token, oidcKeySet, { algorithms: ['RS256'], issuer, audience: clientId })
      if (payload.sub !== identityClaims(user).sub) return false
      const nativeUser = await db.collection('users').findOne({ provider: 'openid', openidIssuer: issuer, openidId: payload.sub })
      return !!nativeUser
    } catch { /* A legacy native JWT may still be in flight during migration. */ }
  }
  if (!bearer && findRefreshToken) {
    try {
      const grant = await findRefreshToken(token)
      if (grant) return grant.isExpired !== true && grant.clientId === clientId && grant.accountId === identityClaims(user).sub
    } catch { return false }
  }
  const secret = bearer ? jwtSecret : refreshSecret
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ['HS256'] })
    if (typeof payload.id !== 'string' || !/^[a-f\d]{24}$/i.test(payload.id)) return false
    const nativeUser = await db.collection('users').findOne({ _id: new ObjectId(payload.id) }, { projection: { openidId: 1, openidIssuer: 1, provider: 1 } })
    return nativeUser?.provider === 'openid' && nativeUser.openidIssuer === issuer && nativeUser.openidId === identityClaims(user).sub
  } catch { return false }
}
