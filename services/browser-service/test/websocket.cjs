const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { once } = require('node:events')
const WebSocket = require('../../../simple-mind-map/node_modules/ws')
const { verifier } = require('../signature.cjs')
const { createBrowserGateway, revoke } = require('../../../simple-mind-map/bin/browserGateway')
test('gateway signs server identity, preserves text/binary streaming in both directions, revokes active socket on logout', { timeout: 10000 }, async () => {
  process.env.BROWSER_ENABLED = 'true'; process.env.BROWSER_GATEWAY_SECRET = 'g'.repeat(64)
  const verify = verifier(process.env.BROWSER_GATEWAY_SECRET)
  const service = http.createServer()
  const wss = new WebSocket.Server({ noServer: true })
  service.on('upgrade', (req, socket, head) => {
    const principal = verify(req)
    assert.equal(principal.user, 'actual-user')
    wss.handleUpgrade(req, socket, head, ws => ws.on('message', data => ws.send(data, { binary: typeof data !== 'string' })))
  })
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve))
  const original = http.request, originalGet = http.get
  http.request = (opts, ...args) => {
    if ((opts.hostname || opts.host) === 'browser-service') opts = { ...opts, hostname: '127.0.0.1', host: '127.0.0.1', port: service.address().port }
    return original.call(http, opts, ...args)
  }
  http.get = (opts, ...args) => { const request = http.request(opts, ...args); request.end(); return request }
  const gateway = createBrowserGateway({ authenticateRequest: async () => ({ id: 'actual-user' }), isAuthEnabled: () => true,
    isAllowedOrigin: req => req.headers.origin === 'https://wcpd.example', isSuperAdminUser: () => false })
  const publicServer = http.createServer()
  publicServer.on('upgrade', (req, socket, head) => gateway.handleUpgrade(req, socket, head))
  await new Promise(resolve => publicServer.listen(0, '127.0.0.1', resolve))
  let client
  const wait = (promise, label) => Promise.race([promise, new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(label + ' timed out')), 3000); timer.unref(); promise.finally(() => clearTimeout(timer)).catch(() => {}) })])
  try {
    client = new WebSocket(`ws://127.0.0.1:${publicServer.address().port}/browser/view/websocket`, {
      headers: { Origin: 'https://wcpd.example', Cookie: 'other=1; mind_map_session=opaque', 'x-forwarded-proto': 'https', 'x-browser-user': 'forged-user' }
    })
    await wait(once(client, 'open'), 'open')
    let response = once(client, 'message'); client.send('kd,65'); assert.equal((await wait(response, 'text'))[0], 'kd,65')
    response = once(client, 'message'); client.send(Buffer.from([0, 255, 1, 128]), { binary: true })
    assert.deepEqual((await wait(response, 'binary'))[0], Buffer.from([0, 255, 1, 128]))
    const closed = once(client, 'close')
    revoke({ headers: { cookie: 'mind_map_session=opaque; other=changed' } })
    await wait(closed, 'logout')
  } finally {
    http.request = original
    http.get = originalGet
    if (client) client.terminate()
    for (const ws of wss.clients) ws.terminate()
    publicServer.closeAllConnections(); service.closeAllConnections()
    publicServer.close(); service.close(); wss.close()
  }
})
