import test from 'node:test'
import assert from 'node:assert/strict'
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from 'jose'
import { identityClaims, cookieValue, currentUser, nativeIdentityMatches } from './identity.mjs'

test('stable IDs keep same-name users separate; administrator comes from verified main profile', () => {
  const a = identityClaims({ id: 'A', name: '同名', superAdmin: false })
  const b = identityClaims({ id: 'B', name: '同名', superAdmin: true })
  assert.notEqual(a.sub, b.sub)
  assert.notEqual(a.email, b.email)
  assert.deepEqual(a.roles, [])
  assert.deepEqual(b.roles, ['mind-map-admin'])
  assert.throws(() => identityClaims({ id: 'service', service: true }))
})
test('session validation ignores injected identity headers and requires authenticated main session', async () => {
  assert.equal(cookieValue('mind_map_session=a; mind_map_session=b', 'mind_map_session'), '')
  let called = false
  assert.equal(await currentUser('', { mainUrl: 'http://app', fetcher: () => { called = true } }), null)
  assert.equal(called, false)
  const user = await currentUser('mind_map_session=real-session; refreshToken=private', {
    mainUrl: 'http://app', fetcher: async (_url, options) => {
      assert.equal(options.headers.Cookie, 'mind_map_session=real-session')
      return { ok: true, json: async () => ({ enabled: true, authenticated: true, user: { id: 'A' } }) }
    }
  })
  assert.equal(user.id, 'A')
  assert.equal(await currentUser('mind_map_session=expired', {
    mainUrl: 'http://app', fetcher: async () => ({ ok: true, json: async () => ({ enabled: true, authenticated: false }) })
  }), null)
})
test('native bearer and refresh cookies cannot carry user A into main user B', async () => {
  const secret = 'test-key-only'.repeat(4)
  const id = '123456789012345678901234'
  const issuer = 'https://example.test/ai-identity'
  const nativeUser = { provider: 'openid', openidIssuer: issuer, openidId: identityClaims({ id: 'A' }).sub }
  const db = { collection: () => ({ findOne: async () => nativeUser }) }
  const token = await new SignJWT({ id }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('5m').sign(new TextEncoder().encode(secret))
  const common = { db, jwtSecret: secret, refreshSecret: secret, issuer }
  assert.equal(await nativeIdentityMatches({ ...common, authorization: 'Bearer ' + token, user: { id: 'A' } }), true)
  assert.equal(await nativeIdentityMatches({ ...common, authorization: 'Bearer ' + token, user: { id: 'B' } }), false)
  assert.equal(await nativeIdentityMatches({ ...common, cookie: 'refreshToken=' + token, user: { id: 'B' } }), false)
  assert.equal(await nativeIdentityMatches({ ...common, authorization: 'Bearer tampered', user: { id: 'A' } }), false)
  assert.equal(await nativeIdentityMatches({ ...common, cookie: 'refreshToken=' + token + '; refreshToken=other', user: { id: 'A' } }), false)
  assert.equal(await nativeIdentityMatches({ ...common, issuer: 'https://other.test', authorization: 'Bearer ' + token, user: { id: 'A' } }), false)
  nativeUser.provider = 'local'
  assert.equal(await nativeIdentityMatches({ ...common, authorization: 'Bearer ' + token, user: { id: 'A' } }), false)
})

test('reused provider ID tokens and opaque refresh tokens remain bound to the same main user', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const issuer = 'https://example.test/ai-identity', clientId = 'native-client'
  const oidcKeySet = createLocalJWKSet({ keys: [{ ...await exportJWK(publicKey), kid: 'test-key' }] })
  const sign = (sub, aud = clientId, exp = '5m') => new SignJWT({ sub }).setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).setIssuer(issuer).setAudience(aud).setExpirationTime(exp).sign(privateKey)
  const a = identityClaims({ id: 'A' }).sub
  const db = { collection: () => ({ findOne: async query => query.openidId === a ? { provider: 'openid' } : null }) }
  const common = { db, issuer, clientId, oidcKeySet, jwtSecret: 'legacy', refreshSecret: 'legacy', findRefreshToken: async value => value === 'opaque-refresh' ? { accountId: a, clientId, isExpired: false } : null }
  const token = await sign(a)
  assert.equal(await nativeIdentityMatches({ ...common, authorization: 'Bearer ' + token, user: { id: 'A' } }), true)
  assert.equal(await nativeIdentityMatches({ ...common, authorization: 'Bearer ' + token, user: { id: 'B' } }), false)
  assert.equal(await nativeIdentityMatches({ ...common, authorization: 'Bearer ' + await sign(a, 'wrong-client'), user: { id: 'A' } }), false)
  assert.equal(await nativeIdentityMatches({ ...common, authorization: 'Bearer ' + await sign(a, clientId, '-1s'), user: { id: 'A' } }), false)
  assert.equal(await nativeIdentityMatches({ ...common, cookie: 'refreshToken=opaque-refresh', user: { id: 'A' } }), true)
  assert.equal(await nativeIdentityMatches({ ...common, cookie: 'refreshToken=opaque-refresh', user: { id: 'B' } }), false)
  assert.equal(await nativeIdentityMatches({ ...common, findRefreshToken: async () => ({ accountId: a, clientId: 'other' }), cookie: 'refreshToken=opaque-refresh', user: { id: 'A' } }), false)
  assert.equal(await nativeIdentityMatches({ ...common, findRefreshToken: async () => ({ accountId: a, clientId, isExpired: true }), cookie: 'refreshToken=opaque-refresh', user: { id: 'A' } }), false)
})
