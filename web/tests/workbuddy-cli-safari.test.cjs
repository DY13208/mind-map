'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { webcrypto } = require('node:crypto')
const { File } = require('node:buffer')
const fs = require('node:fs')
const path = require('node:path')
const { code } = require('@babel/core').transformSync(
  fs.readFileSync(path.join(__dirname, '../src/utils/workbuddyCliClient.js'), 'utf8'),
  { babelrc: false, configFile: false, plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')] }
)
const compile = new Function('exports', 'navigator', 'fetch', 'window', 'indexedDB', 'crypto', 'File', code)
const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const safari = { userAgent: mac + ' Version/18.4 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 }
const https = 'https://127.0.0.1:8797'

function load(browser, fetch, indexedDB) {
  const cli = {}
  compile(cli, browser, fetch, { crypto: webcrypto, isSecureContext: true, indexedDB }, indexedDB, webcrypto, File)
  return cli
}

test('只为 macOS Safari 选择 HTTPS，带有 Safari 标识的其他浏览器仍兼容现有服务', async () => {
  for (const [browser, expected] of [
    [safari, true],
    [{ userAgent: safari.userAgent }, true],
    [{ ...safari, maxTouchPoints: 5 }, false],
    [{ ...safari, userAgent: mac + ' Chrome/132.0.0.0 Safari/537.36' }, false],
    [{ ...safari, userAgent: mac + ' Chrome/132.0.0.0 Safari/537.36 Edg/132.0.0.0' }, false],
    [{ ...safari, userAgent: mac + ' Firefox/125.0' }, false],
    [{ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/132 Safari/537.36' }, false],
    [undefined, false]
  ]) {
    const calls = []
    const cli = load(browser, async url => { calls.push(url); return Response.json({ ok: true }) })
    assert.equal(cli.usesSafariCliHttps(), expected)
    await cli.createCliClient('viewer', 'test-only').health()
    assert.deepEqual(calls, [(expected ? https : 'http://127.0.0.1:8798') + '/health'])
  }
})

function deviceStore(keys) {
  return {
    open() {
      const req = { result: {
        transaction() {
          const tx = { objectStore: () => ({
            get: () => ({ result: keys }),
            add: value => { keys = value; return {} }
          }) }
          queueMicrotask(() => tx.oncomplete())
          return tx
        },
        close() {}
      } }
      queueMicrotask(() => req.onsuccess())
      return req
    }
  }
}

test('Safari 用单次码登记公钥，完成签名后才获独立令牌，刷新后用原密钥恢复', async () => {
  const invitation = 'WCPD-' + 'A'.repeat(20)
  const store = deviceStore()
  const calls = []
  let publicKey
  const fetch = async (url, { headers, body }) => {
    assert.ok(url.startsWith(https + '/device/'))
    const action = url.split('/').pop()
    calls.push(action)
    const data = JSON.parse(body)
    if (action === 'add') {
      assert.equal(headers.Authorization, 'Bearer ' + invitation)
      assert.deepEqual(Object.keys(data), ['publicKey'])
      publicKey = await webcrypto.subtle.importKey('spki', Buffer.from(data.publicKey, 'base64'),
        { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
      return Response.json({ ok: true })
    }
    assert.equal(headers.Authorization, undefined)
    if (action === 'challenge') return Response.json({ challenge: 'A'.repeat(43) })
    assert.equal(action, 'restore')
    assert.ok(await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey,
      Buffer.from(data.signature, 'base64'), Buffer.from(data.challenge)))
    return Response.json({ token: 'test-only' })
  }
  const first = load(safari, fetch, store)
  const current = () => true
  assert.ok(first.isCliBrowserCode(invitation))
  assert.equal(await first.addCliBrowser('viewer', invitation, current), 'test-only')
  assert.equal(await load(safari, fetch, store).restoreCliDevice('viewer', current, async () => {}), 'test-only')
  assert.deepEqual(calls, ['add', 'challenge', 'restore', 'challenge', 'restore'])
})

test('Safari 的设备恢复、配对、企微、任务与报告始终使用同一个本机 HTTPS 入口', async () => {
  const calls = []
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  const indexedDB = deviceStore(keys)
  const cli = load(safari, async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/challenge')) return Response.json({ challenge: 'a'.repeat(43) })
    if (url.endsWith('/restore')) return Response.json({ token: 'test-only' })
    if (url.endsWith('/stream')) return new Response('{"state":"done","text":"完成"}\n',
      { headers: { 'Content-Type': 'application/x-ndjson' } })
    if (url.endsWith('/report')) return new Response('test')
    return Response.json({ ok: true })
  }, indexedDB)
  const token = await cli.restoreCliDevice('viewer', () => true, async () => {})
  assert.equal(token, 'test-only')
  const client = cli.createCliClient('viewer', token)
  await client.health()
  await client.registerDevice('test-key')
  await client.wecomState()
  await client.startWecomAuth()
  await client.wecomAuthStatus('id')
  await client.cancelWecomAuth('id')
  await client.submit('test-id', 'test')
  await client.permission('job', 'id', false)
  await client.status('job')
  const snapshots = []
  await client.stream('job', item => snapshots.push(item))
  assert.deepEqual(snapshots, [{ state: 'done', text: '完成' }])
  const file = await client.report('job', { name: 'doc.txt', type: 'text/plain', size: 4 })
  assert.equal(await file.text(), 'test')
  await client.stop('job')
  await client.forgetDevice()
  const routes = ['/device/challenge', '/device/restore', '/health', '/device/register', '/wecom/auth/status',
    '/wecom/auth/start', '/wecom/auth/id', '/wecom/auth/id/cancel', '/jobs', '/jobs/job/permission',
    '/jobs/job', '/jobs/job/stream', '/jobs/job/report', '/jobs/job/stop', '/device/forget']
  assert.deepEqual(calls.map(item => item.url), routes.map(route => https + route))
  for (const [index, { options }] of calls.entries()) {
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.headers.Authorization, index < 2 ? undefined : 'Bearer test-only')
  }
})

test('Safari 连接失败时提示检查本机证书，不降级 HTTP，不吞掉服务端的具体错误', async () => {
  const calls = []
  const cli = load(safari, async url => {
    calls.push(url)
    if (url.endsWith('/health')) throw new TypeError('Load failed')
    return Response.json({ error: '来源未授权' }, { status: 403 })
  })
  const client = cli.createCliClient('viewer', 'test-only')
  await assert.rejects(client.health(), /Safari.*https:\/\/127\.0\.0\.1:8797.*证书/)
  await assert.rejects(client.status('job'), { status: 403, message: '来源未授权' })
  assert.deepEqual(calls, [https + '/health', https + '/jobs/job'])
})
