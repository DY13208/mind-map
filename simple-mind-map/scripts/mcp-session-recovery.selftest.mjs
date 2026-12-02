import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import mcpUserToken from '../bin/mcpUserToken.js'
import { createMcpHttpServer } from '../../services/file-kb-mcp/src/server.mjs'

const secret = 'session-recovery-isolated-test-secret'
const token = mcpUserToken.issueMcpUserToken('recovery-test-user', secret)
const initialize = {
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'recovery-test', version: '1' } }
}

async function request(url, { method = 'POST', session, body, authorization = token } = {}) {
  return fetch(url, {
    method,
    headers: {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      ...(authorization ? { Authorization: `Bearer ${authorization}` } : {}),
      ...(session ? { 'Mcp-Session-Id': session } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(8000)
  })
}

async function startMindMap(port) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../bin/mcpServer.mjs', import.meta.url)), '--http'], {
    env: { ...process.env, MCP_TOKEN: secret, MCP_HOST: '127.0.0.1', MCP_PORT: String(port), OIDC_MCP_RESOLVE_URL: '', MIND_MAP_API: 'http://127.0.0.1:1' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  })
  let output = ''
  child.stdout.on('data', chunk => { output = (output + chunk).slice(-8000) })
  child.stderr.on('data', chunk => { output = (output + chunk).slice(-8000) })
  let spawnError
  child.on('error', error => { spawnError = error })
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, 'exit')
    child.kill()
    await exited
  }
  for (let attempt = 0; attempt < 100; attempt++) {
    if (spawnError || child.exitCode !== null) break
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(200) })
      await response.text()
      if (response.ok) return stop
    } catch {}
    await delay(100)
  }
  await stop()
  throw new Error(`MCP test server failed to start: ${spawnError || output}`)
}

async function assertRecovery(url, restart) {
  const opened = await request(url, { body: initialize })
  assert.equal(opened.status, 200, await opened.text())
  const oldSession = opened.headers.get('mcp-session-id')
  assert.ok(oldSession)
  if (restart) await restart()
  else {
    const closed = await request(url, { method: 'DELETE', session: oldSession })
    assert.equal(closed.status, 200, await closed.text())
  }

  for (const method of ['GET', 'DELETE', 'POST']) {
    const stale = await request(url, { method, session: oldSession, body: method === 'POST' ? { jsonrpc: '2.0', id: 2, method: 'tools/list' } : undefined })
    assert.equal(stale.status, 404, `${method}: ${await stale.text()}`)
    assert.equal(stale.headers.get('www-authenticate'), null, 'stale session must not trigger OAuth')
    const missing = await request(url, { method, body: method === 'POST' ? { jsonrpc: '2.0', id: 3, method: 'tools/list' } : undefined })
    assert.equal(missing.status, 400, `${method} without session: ${await missing.text()}`)
  }

  for (const authorization of ['', 'invalid-test-token']) {
    const rejected = await request(url, { body: initialize, authorization })
    assert.equal(rejected.status, 401, await rejected.text())
  }

  // Reuse the exact credential, initialize without the stale session, then list tools.
  const reopened = await request(url, { body: initialize })
  assert.equal(reopened.status, 200, await reopened.text())
  const session = reopened.headers.get('mcp-session-id')
  assert.ok(session)
  assert.notEqual(session, oldSession)
  const ready = await request(url, { session, body: { jsonrpc: '2.0', method: 'notifications/initialized' } })
  assert.equal(ready.status, 202, await ready.text())
  const listed = await request(url, { session, body: { jsonrpc: '2.0', id: 4, method: 'tools/list' } })
  assert.equal(listed.status, 200)
  assert.match(await listed.text(), /"tools":\[/)
  const closed = await request(url, { method: 'DELETE', session })
  assert.equal(closed.status, 200, await closed.text())
}

test('mind-map: restart loses the session but the same personal token can reconnect without OAuth', { timeout: 30000 }, async () => {
  const probe = http.createServer()
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  let stop = await startMindMap(port)
  try {
    await assertRecovery(`http://127.0.0.1:${port}/mcp`, async () => {
      await stop()
      stop = await startMindMap(port)
    })
  } finally { await stop() }
})

test('file-kb: terminated sessions return 404 and retain static-token access', { timeout: 15000 }, async () => {
  const server = createMcpHttpServer({
    authenticate: async req => {
      if (req.headers.authorization !== `Bearer ${token}`) throw Object.assign(new Error('unauthorized'), { status: 401 })
      return { id: 'recovery-test-user' }
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try { await assertRecovery(`http://127.0.0.1:${server.address().port}/mcp`) }
  finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
