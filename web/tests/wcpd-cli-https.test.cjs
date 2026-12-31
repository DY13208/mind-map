/* eslint-env node */
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { generateKeyPairSync } = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const os = require('node:os')
const path = require('node:path')
const selfsigned = require('selfsigned')
const { createLocalCliServer } = require('../public/tools/wcpd-local-cli.cjs')

const host = '127.0.0.1'
const origin = 'https://wcpd.example:8989'

// 只在当前测试进程中信任临时证书，不改系统钥匙串，不依赖个人 CLI 或固定端口。
function testCertificate() {
  const pair = selfsigned.generate([{ name: 'commonName', value: 'WCPD loopback test' }], {
    keySize: 2048, algorithm: 'sha256', days: 1,
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 7, ip: host }] }
    ]
  })
  return { key: pair.private, cert: pair.cert }
}

async function close(listener) {
  if (!listener.listening) return
  const closed = once(listener, 'close')
  listener.close()
  listener.closeAllConnections()
  await closed
}

async function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'wcpd-https-'))
  const cli = path.join(cwd, 'fake.cjs')
  const deviceFile = path.join(cwd, 'device.json')
  fs.writeFileSync(cli, `
    process.stdin.resume()
    process.stdin.on('end', () => console.log(JSON.stringify({ type: 'result', result: '模拟正文' })))
  `)
  const tls = testCertificate()
  const service = createLocalCliServer({ cli, cwd, origin, deviceFile, wecomAuthCommand: null, tls })
  const { server, tlsServer, token } = service
  t.after(async () => {
    service.close()
    await Promise.all([close(server), close(tlsServer)])
    if (fs.existsSync(deviceFile)) fs.unlinkSync(deviceFile)
    fs.unlinkSync(cli)
    fs.rmdirSync(cwd)
  })
  await Promise.all([server, tlsServer].map(listener => {
    listener.listen(0, host)
    return once(listener, 'listening')
  }))
  const plainPort = server.address().port
  const securePort = tlsServer.address().port
  const request = (url, { plain = false, method = 'GET', headers, body, ca = tls.cert } = {}) =>
    new Promise((resolve, reject) => {
      const req = (plain ? http : https).request({
        host, port: plain ? plainPort : securePort, path: url, agent: false,
        method: body ? 'POST' : method,
        ...(!plain && { ca, rejectUnauthorized: true }),
        headers: {
          Origin: origin, 'X-WCPD-User': 'alice', Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json', ...headers
        }
      }, res => {
        let value = ''
        res.setEncoding('utf8').on('data', chunk => { value += chunk })
        res.on('end', () => resolve({
          status: res.statusCode, headers: res.headers,
          data: value && (url.endsWith('/stream') ? value.trim().split('\n').map(JSON.parse) : JSON.parse(value))
        }))
      })
      req.on('error', reject)
      req.end(body && JSON.stringify(body))
    })
  return { service, request, plainPort, securePort }
}

test('HTTPS 验证环回证书、预检、来源与实际端口，未经配对不能访问', async t => {
  const { request, plainPort, securePort } = await fixture(t)
  await assert.rejects(request('/health', { ca: [] }), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })
  const preflight = await request('/jobs', {
    method: 'OPTIONS', headers: { Authorization: '', 'X-WCPD-User': '', 'Access-Control-Request-Private-Network': 'true' }
  })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers['access-control-allow-origin'], origin)
  assert.equal(preflight.headers['access-control-allow-private-network'], 'true')
  const wrongOrigin = await request('/health', { headers: { Origin: 'https://other.example' } })
  assert.equal(wrongOrigin.status, 403)
  assert.equal(wrongOrigin.headers['access-control-allow-origin'], undefined)
  for (const plain of [true, false]) {
    const headers = { Host: host + ':' + (plain ? securePort : plainPort) }
    assert.equal((await request('/health', { plain, headers })).status, 403)
    assert.equal((await request('/health', { plain, headers: { Authorization: '' } })).status, 401)
  }
})

test('HTTPS 配对与任务可在两个入口共享，解除配对对两者同时生效', async t => {
  const { request } = await fixture(t)
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const body = { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }
  assert.equal((await request('/device/register', { body })).status, 200)
  assert.equal((await request('/health', { plain: true })).data.deviceRegistered, true)
  assert.equal((await request('/health', { plain: true, headers: { 'X-WCPD-User': 'bob' } })).status, 403)
  const task = { requestId: 'https-test', prompt: '测试' }
  const submitted = await request('/jobs', { body: task })
  assert.equal(submitted.status, 202)
  const id = submitted.data.id
  assert.equal((await request('/jobs', { plain: true, body: task })).data.id, id)
  const stream = await request('/jobs/' + id + '/stream')
  assert.equal(stream.data.at(-1).state, 'done')
  assert.equal(stream.data.at(-1).text, '模拟正文')
  assert.equal((await request('/jobs/' + id, { plain: true })).data.text, '模拟正文')
  assert.equal((await request('/device/forget', { body: {} })).status, 200)
  assert.equal((await request('/health')).status, 401)
  assert.equal((await request('/health', { plain: true })).status, 401)
})

test('关闭 HTTP 入口时仍可用 HTTPS 提交任务', async t => {
  const { service, request } = await fixture(t)
  await close(service.server)
  const result = await request('/jobs', { body: { requestId: 'https-only', prompt: '测试' } })
  assert.equal(result.status, 202)
  const stream = await request('/jobs/' + result.data.id + '/stream')
  assert.equal(stream.data.at(-1).state, 'done')
})
