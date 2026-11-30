import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { createBackchannelDispatcher } = createRequire(import.meta.url)('../oidc-backchannel.cjs')
test('only the configured OIDC origin and prefix use the private provider', () => {
  const calls = []
  const original = { dispatch: options => calls.push(['original', options]) }
  const internal = { dispatch: options => calls.push(['internal', options]) }
  const dispatcher = createBackchannelDispatcher({
    issuer: 'https://192.168.0.204:8991/ai-identity', internalBase: 'http://librechat-sso:3090', original, internal
  })
  dispatcher.dispatch({ origin: 'https://192.168.0.204:8991', path: '/ai-identity/token', headers: ['authorization', 'test-client', 'host', 'wrong'] })
  assert.equal(calls[0][0], 'internal')
  assert.equal(calls[0][1].origin, 'http://librechat-sso:3090')
  assert.equal(calls[0][1].path, '/ai-identity/token')
  assert.ok(calls[0][1].headers.includes('test-client'))
  assert.ok(calls[0][1].headers.includes('192.168.0.204:8991'))
  assert.ok(!calls[0][1].headers.includes('wrong'))
  dispatcher.dispatch({ origin: 'https://api.deepseek.com', path: '/v1/chat/completions' })
  dispatcher.dispatch({ origin: 'https://192.168.0.204:8991', path: '/api/user' })
  dispatcher.dispatch({ origin: 'https://192.168.0.204:8991', path: '/ai-identity-other/token' })
  assert.deepEqual(calls.slice(1).map(c => c[0]), ['original', 'original', 'original'])
  assert.throws(() => createBackchannelDispatcher({ issuer: 'https://app.test/ai-identity', internalBase: 'http://untrusted:3090', original, internal }))
})
