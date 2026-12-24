const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('http')
const { createMcpDeviceConfigHandler } = require('../bin/mcpDeviceConfig')
const { verifyMcpUserToken } = require('../bin/mcpUserToken')

test('device authorization requires login and confirmation, then returns personal config once', async t => {
  let clock = 100000
  const handler = createMcpDeviceConfigHandler({
    now: () => clock, secret: () => 'test-secret',
    authenticateRequest: async req => req.headers['x-test-user'] ? { id: req.headers['x-test-user'] } : null
  })
  const server = http.createServer((req, res) => handler(req, res).catch(() => { res.writeHead(500); res.end() }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const origin = `http://127.0.0.1:${server.address().port}`
  const create = async () => {
    const r = await fetch(`${origin}/api/mcp-config/device`, { method: 'POST' })
    assert.equal(r.status, 201)
    return r.json()
  }
  const device = await create()
  assert.ok(!device.verification_uri.includes(device.device_code))
  const poll = code => fetch(device.poll_uri, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: code }) })
  assert.equal((await poll('wrong')).status, 400)
  assert.equal((await poll(device.device_code)).status, 202)
  assert.equal((await poll(device.device_code)).status, 429)
  const redirect = await fetch(device.verification_uri, { redirect: 'manual' })
  assert.equal(redirect.status, 302)
  assert.ok(redirect.headers.get('location').startsWith('/api/auth/login?return_to='))
  const page = await fetch(device.verification_uri, { headers: { 'x-test-user': 'user-a' } })
  const html = await page.text()
  assert.ok(html.includes(device.user_code))
  assert.ok(!html.includes(device.device_code))
  const nonce = html.match(/name="nonce" value="([^"]+)"/)[1]
  const confirm = (user, value) => fetch(device.verification_uri, { method: 'POST', headers: { 'x-test-user': user, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ nonce: value }) })
  assert.equal((await confirm('user-a', 'wrong')).status, 403)
  assert.equal((await confirm('user-b', nonce)).status, 403)
  clock += 3000
  assert.equal((await poll(device.device_code)).status, 202)
  assert.equal((await confirm('user-a', nonce)).status, 200)
  assert.equal((await confirm('user-a', nonce)).status, 403)
  clock += 3000
  const result = await poll(device.device_code)
  assert.equal(result.status, 200)
  assert.equal(result.headers.get('cache-control'), 'no-store')
  const config = (await result.json()).mcpServers['wcpd']
  assert.equal(config.url, `${origin}/mcp`)
  assert.deepEqual(verifyMcpUserToken(config.headers.Authorization.slice(7), 'test-secret'), { userId: 'user-a' })
  assert.equal((await poll(device.device_code)).status, 400)
  const expired = await create()
  clock += 300001
  assert.equal((await poll(expired.device_code)).status, 400)
  assert.equal((await fetch(expired.verification_uri)).status, 400)
})

test('confirmed bundle is issued once even while credential preparation is in flight', async t => {
  let clock = 100000, issued = 0, release
  const handler = createMcpDeviceConfigHandler({ now: () => clock, secret: () => 'fixture-secret',
    authenticateRequest: async req => ({ id: 'owner', mcp: req.headers['x-mcp-user'] === '1' }),
    issueConfig: async (userId, origin) => {
      assert.equal(userId, 'owner'); issued++
      await new Promise(resolve => { release = resolve })
      return Object.fromEntries(['wcpd', 'wcpd-wiki', 'file-kb'].map(name => [name, { type: 'http', url: origin + '/' + name, headers: { Authorization: 'Bearer fixture' } }]))
    }
  })
  const server = http.createServer((req, res) => handler(req, res).catch(() => { res.writeHead(500); res.end() }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close())
  const origin = `http://127.0.0.1:${server.address().port}`
  const device = await (await fetch(origin + '/api/mcp-config/device', { method: 'POST' })).json()
  const poll = () => fetch(device.poll_uri, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: device.device_code }) })
  assert.equal((await poll()).status, 202); assert.equal(issued, 0)
  assert.equal((await fetch(device.verification_uri, { headers: { 'x-mcp-user': '1' } })).status, 403)
  const html = await (await fetch(device.verification_uri)).text()
  assert.match(html, /文档、文件知识库/)
  const nonce = html.match(/name="nonce" value="([^"]+)"/)[1]
  await fetch(device.verification_uri, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ nonce }) })
  clock += 3000
  const first = poll()
  while (!release) await new Promise(resolve => setTimeout(resolve, 5))
  clock += 3000
  const second = await poll()
  assert.equal(second.status, 202); assert.equal((await second.json()).error, 'configuration_pending'); assert.equal(issued, 1)
  release()
  const result = await first
  assert.equal(result.status, 200); assert.equal(result.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Object.keys((await result.json()).mcpServers), ['wcpd', 'wcpd-wiki', 'file-kb'])
  assert.equal((await poll()).status, 400)
})

test('device bundle includes only enabled services and binds credentials to the confirming user', async () => {
  const { mcpDeviceServers } = require('../bin/mcpDeviceServers')
  const env = { MCP_TOKEN: 'fixture-secret', KNOWLEDGE_MCP_JWT_SECRET: 'fixture-wiki', FILE_KB_ENABLED: 'true' }
  let calls = 0
  const fileKbConfig = async (pool, req, opts) => {
    assert.equal(req.authUser.id, 'owner'); assert.equal(opts.create, true); calls++
    return { token: 'fixture-kb' }
  }
  const servers = await mcpDeviceServers('owner', 'https://fixture.test', { env, fileKbConfig })
  assert.deepEqual(Object.keys(servers), ['wcpd', 'wcpd-wiki', 'file-kb'])
  assert.deepEqual(verifyMcpUserToken(servers.wcpd.headers.Authorization.slice(7), env.MCP_TOKEN), { userId: 'owner' })
  assert.equal(servers['file-kb'].url, 'https://fixture.test/file-kb-mcp/mcp')
  assert.equal(calls, 1)
  const minimal = await mcpDeviceServers('owner', 'https://fixture.test', { env: { MCP_TOKEN: env.MCP_TOKEN }, fileKbConfig })
  assert.deepEqual(Object.keys(minimal), ['wcpd']); assert.equal(calls, 1)
  const disabled = await mcpDeviceServers('owner', 'https://fixture.test', {
    env: { ...env, KNOWLEDGE_MCP_ENABLED: 'false' }, fileKbConfig
  })
  assert.deepEqual(Object.keys(disabled), ['wcpd', 'file-kb'])
})

test('failed bundle preparation remains retryable, but expiry during preparation never returns credentials', async t => {
  let clock = 100000, attempts = 0, release
  const handler = createMcpDeviceConfigHandler({ now: () => clock, secret: () => 'fixture-secret',
    authenticateRequest: async () => ({ id: 'owner' }),
    issueConfig: async () => {
      if (++attempts === 1) throw new Error('fixture transient failure')
      await new Promise(resolve => { release = resolve })
      return { wcpd: { headers: { Authorization: 'Bearer must-not-return' } } }
    }
  })
  const server = http.createServer((req, res) => handler(req, res).catch(() => { res.writeHead(500); res.end() }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close())
  const origin = `http://127.0.0.1:${server.address().port}`
  const device = await (await fetch(origin + '/api/mcp-config/device', { method: 'POST' })).json()
  const html = await (await fetch(device.verification_uri)).text(), nonce = html.match(/name="nonce" value="([^"]+)"/)[1]
  await fetch(device.verification_uri, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ nonce }) })
  const poll = () => fetch(device.poll_uri, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: device.device_code }) })
  assert.equal((await poll()).status, 503)
  clock += 3000
  const retry = poll()
  while (!release) await new Promise(resolve => setTimeout(resolve, 5))
  clock += 300001; release()
  const expired = await retry
  assert.equal(expired.status, 400); assert.ok(!(await expired.text()).includes('must-not-return'))
})
