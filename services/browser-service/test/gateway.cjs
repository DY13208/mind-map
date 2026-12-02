const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { createBrowserGateway, sessionKey } = require('../../../simple-mind-map/bin/browserGateway')
test('gateway rejects disabled, anonymous, service, unencrypted, cross-site and revoked sessions', async () => {
  let user = null, authEnabled = true
  const gateway = createBrowserGateway({ authenticateRequest: async () => user, isAuthEnabled: () => authEnabled,
    isAllowedOrigin: req => req.headers.origin === 'https://wcpd.example', isSuperAdminUser: () => false })
  const server = http.createServer(async (req, res) => {
    if (!await gateway.handleHttp(req, res, new URL(req.url, 'http://local').pathname)) { res.writeHead(404); res.end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const get = (path = '/api/browser/config', options = {}) => fetch(base + path, { ...options,
    headers: { cookie: 'mind_map_session=opaque', 'x-forwarded-proto': 'https', ...options.headers } })
  try {
    process.env.BROWSER_ENABLED = 'false'
    assert.deepEqual(await (await get()).json(), { enabled: false })
    Object.assign(process.env, { BROWSER_ENABLED: 'true', BROWSER_GATEWAY_SECRET: 'k'.repeat(64) })
    assert.equal((await get()).status, 403)
    user = { id: 'a', service: true }; assert.equal((await get()).status, 403)
    user = { id: 'a', mcp: true }; assert.equal((await get()).status, 403)
    user = { id: 'a' }; authEnabled = false; assert.equal((await get()).status, 403)
    authEnabled = true
    assert.equal((await get(undefined, { headers: { 'x-forwarded-proto': 'http' } })).status, 403)
    assert.equal((await get(undefined, { headers: { cookie: '' } })).status, 403)
    assert.equal((await get(undefined, { headers: { origin: 'https://evil.example' } })).status, 403)
    assert.equal((await get(undefined, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
    assert.deepEqual(await (await get()).json(), { enabled: true })
    assert.equal((await get('/api/browser/open', { method: 'POST', body: '{}' })).status, 403)
    assert.equal((await get('/browser/cdp/json/version')).status, 404)
    user = null; assert.equal((await get()).status, 403)
    const rejected = []
    await gateway.handleUpgrade({ url: '/browser/view/websocket', headers: { cookie: 'mind_map_session=opaque', origin: 'https://wcpd.example', 'x-forwarded-proto': 'https' } }, { end: value => rejected.push(value) }, Buffer.alloc(0))
    assert.match(rejected[0], /403 Forbidden/)
    assert.equal(sessionKey({ headers: { cookie: 'other=1; mind_map_session=abc' } }), sessionKey({ headers: { cookie: 'mind_map_session=abc; other=2' } }))
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
})
