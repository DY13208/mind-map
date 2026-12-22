import test from 'node:test'
import assert from 'node:assert/strict'
import { authenticateBearer, issueMcpUserToken, verifyMcpUserToken, AuthError } from '../src/auth.mjs'

const SECRET = 'a'.repeat(64)

test('mmcp_v1 user tokens verify with the shared MCP_TOKEN secret', () => {
  const token = issueMcpUserToken('yulingtong', SECRET)
  assert.match(token, /^mmcp_v1\./)
  assert.deepEqual(verifyMcpUserToken(token, SECRET), { userId: 'yulingtong' })
  assert.equal(verifyMcpUserToken(token, 'b'.repeat(64)), null)
  assert.equal(verifyMcpUserToken(`${token}x`, SECRET), null)
})

test('authenticateBearer accepts mmcp tokens and (by default) the raw token', () => {
  assert.deepEqual(authenticateBearer(`Bearer ${issueMcpUserToken('alice', SECRET)}`, { secret: SECRET }), { id: 'alice', via: 'mmcp' })
  assert.deepEqual(authenticateBearer(`Bearer ${SECRET}`, { secret: SECRET }), { id: 'mcp-token', via: 'static' })
})

test('raw token can be disabled and invalid credentials throw 401', () => {
  assert.throws(
    () => authenticateBearer(`Bearer ${SECRET}`, { secret: SECRET, allowStatic: false }),
    err => err instanceof AuthError && err.status === 401 && err.code === 'unauthorized'
  )
  assert.throws(() => authenticateBearer('', { secret: SECRET }), err => err.status === 401)
  assert.throws(() => authenticateBearer('Bearer nope', { secret: SECRET }), err => err.status === 401)
  assert.throws(() => authenticateBearer('Bearer whatever', { secret: '' }), err => err.status === 503 && err.code === 'auth_unavailable')
})
