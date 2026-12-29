/* eslint-env node */
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { webcrypto: { subtle } } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const { createLocalCliServer } = require('../public/tools/wcpd-local-cli.cjs')

const origin = 'https://test.example:8989'
const owner = '测试员工'
const fakeStatus = `
require('node:assert/strict').deepEqual(process.argv.slice(3), ['auth', 'show', '--status'])
console.error('private-fake-log')
const mode = process.argv[2]
if (mode === 'timeout') setTimeout(() => {}, 9000)
else if (mode === 'failure') { console.log('authorized'); process.exitCode = 1 }
else if (mode === 'extra') console.log('authorized private-fake-value')
else if (mode === 'overflow') console.log('private-fake-value'.repeat(2000))
else console.log(mode)
`

async function browser(namedCurve = 'P-256') {
  const { publicKey, privateKey } = await subtle.generateKey({ name: 'ECDSA', namedCurve }, false, ['sign', 'verify'])
  return {
    publicKey: Buffer.from(await subtle.exportKey('spki', publicKey)).toString('base64'),
    async sign(challenge) {
      const signature = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, Buffer.from(challenge))
      return { challenge, signature: Buffer.from(signature).toString('base64') }
    }
  }
}

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'wcpd-device 测试-'))
  const deviceFile = path.join(cwd, 'devices', 'trust.json')
  const cli = path.join(cwd, 'stub.cjs')
  fs.writeFileSync(cli, fakeStatus)
  let active
  async function close() {
    if (!active) return
    const { server } = active
    active = null
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  }
  t.after(async () => {
    await close()
    if (fs.existsSync(deviceFile)) fs.unlinkSync(deviceFile)
    if (fs.existsSync(path.dirname(deviceFile))) fs.rmdirSync(path.dirname(deviceFile))
    fs.unlinkSync(cli)
    fs.rmdirSync(cwd)
  })
  async function boot(options = {}) {
    await close()
    // 两个可执行入口均为本测试目录内的模拟脚本。绝不调用个人连接器。
    const service = createLocalCliServer({
      origin, cwd, cli, deviceFile, wecomAuthCommand: null, ...options
    })
    active = service
    service.server.listen(0, '127.0.0.1')
    await once(service.server, 'listening')
    const port = service.server.address().port
    const initial = service.token
    const request = (url, data, headers = {}) => new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port, path: url, method: data === undefined ? 'GET' : 'POST',
        headers: {
          Origin: origin, 'X-WCPD-User': encodeURIComponent(owner), 'Content-Type': 'application/json',
          ...(!['/device/challenge', '/device/restore'].includes(url) ? { Authorization: 'Bearer ' + initial } : {}),
          ...headers
        }
      }, res => {
        let raw = ''
        res.setEncoding('utf8').on('data', chunk => { raw += chunk })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(raw) }))
      })
      req.on('error', reject)
      req.end(data === undefined ? undefined : JSON.stringify(data))
    })
    const challenge = async () => {
      const res = await request('/device/challenge', {})
      assert.equal(res.status, 200)
      assert.equal(res.headers['cache-control'], 'no-store')
      assert.deepEqual(Object.keys(res.body), ['challenge'])
      assert.match(res.body.challenge, /^[a-zA-Z0-9_-]{43}$/)
      return res.body.challenge
    }
    return { service, request, initial, challenge }
  }
  return { boot, cwd, cli, deviceFile }
}

test('终端配对后只持久化绑定和公开 SPKI，重启后用 WebCrypto 签名恢复本次令牌', async t => {
  const { boot, cwd, deviceFile } = fixture(t)
  let completed = 0
  const first = await boot({ onDeviceRegistered() { completed++; throw new Error('fake IPC closed') } })
  const { publicKey, sign } = await browser()
  const health = (await first.request('/health')).body
  assert.equal(health.devicePairing, true)
  assert.equal(health.deviceRegistered, false)
  assert.equal(health.wecomStatus, false)
  assert.equal((await first.request('/device/challenge', {})).status, 401)
  assert.equal((await first.request('/device/register', { publicKey }, { Authorization: '' })).status, 401)
  assert.equal(fs.existsSync(deviceFile), false)
  for (let i = 0; i < 2; i++) {
    const registered = await first.request('/device/register', { publicKey })
    assert.equal(registered.status, 200)
    assert.deepEqual(registered.body, { ok: true })
  }
  assert.equal(first.service.deviceRegistered, true)
  assert.equal(completed, 1)
  assert.equal((await first.request('/health')).body.deviceRegistered, true)
  assert.deepEqual(JSON.parse(fs.readFileSync(deviceFile, 'utf8')), {
    origin, cwd: fs.realpathSync.native(cwd), user: owner, publicKey
  })
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(deviceFile).mode & 0o077, 0)
    assert.equal(fs.statSync(path.dirname(deviceFile)).mode & 0o077, 0)
  }
  const stale = await sign(await first.challenge())
  const next = await boot()
  assert.equal(next.service.deviceRegistered, true)
  assert.notEqual(first.initial, next.initial)
  assert.equal((await next.request('/health', undefined, { Authorization: 'Bearer ' + first.initial })).status, 401)
  assert.equal((await next.request('/device/restore', stale)).status, 401)
  const proof = await sign(await next.challenge())
  const restored = await next.request('/device/restore', proof)
  assert.equal(restored.status, 200)
  assert.equal(restored.headers['cache-control'], 'no-store')
  assert.deepEqual(restored.body, { token: next.initial })
  assert.equal((await next.request('/device/restore', proof)).status, 401)
  assert.equal((await next.request('/health', undefined, { Authorization: 'Bearer ' + restored.body.token })).status, 200)
})

test('拒绝非 P-256、公钥替换、伪造签名、跨站点和跨账号恢复，验证失败也消费挑战', async t => {
  const { boot, deviceFile } = fixture(t)
  const { request, challenge } = await boot()
  const a = await browser()
  const b = await browser()
  const otherCurve = await browser('P-384')
  for (const bad of [[], null, {}, { publicKey: a.publicKey, user: 'other' },
    { publicKey: 'bad' }, { publicKey: otherCurve.publicKey }]) {
    assert.equal((await request('/device/register', bad)).status, 400)
  }
  assert.equal((await request('/device/register', { publicKey: a.publicKey })).status, 200)
  const before = fs.readFileSync(deviceFile, 'utf8')
  assert.equal((await request('/device/register', { publicKey: b.publicKey })).status, 409)
  assert.equal(fs.readFileSync(deviceFile, 'utf8'), before)
  const proof = await a.sign(await challenge())
  for (const headers of [{ Host: 'site.invalid' }, { Origin: 'https://other.example' }, { 'X-WCPD-User': 'other' }]) {
    assert.equal((await request('/device/challenge', {}, headers)).status, 403)
    assert.equal((await request('/device/restore', proof, headers)).status, 403)
    assert.equal((await request('/device/forget', {}, headers)).status, 403)
  }
  assert.equal((await request('/device/restore', await b.sign(proof.challenge))).status, 401)
  assert.equal((await request('/device/restore', proof)).status, 401)
  assert.equal((await request('/device/restore', { challenge: await challenge(), signature: 'bad' })).status, 401)
  assert.equal((await request('/device/challenge', { user: owner })).status, 400)
  assert.equal((await request('/device/forget', {}, { Authorization: '' })).status, 401)
  assert.equal((await request('/device/forget', { path: 'not-allowed' })).status, 400)
  assert.equal((await request('/device/register', { publicKey: 'x'.repeat(5000) })).status, 413)
})

test('挑战有独立限额和期限，解除信任后立即拒绝旧令牌、旧签名与换号', async t => {
  const { boot, deviceFile } = fixture(t)
  let forgotten = 0
  const { request, challenge, service } = await boot({ onDeviceForgotten() { forgotten++ } })
  const a = await browser()
  await request('/device/register', { publicKey: a.publicKey })
  const challenges = new Set()
  for (let n = 0; n < 32; n++) challenges.add(await challenge())
  assert.equal(challenges.size, 32)
  assert.equal((await request('/device/challenge', {})).status, 429)
  const stale = await a.sign([...challenges][0])
  const now = Date.now()
  const clock = t.mock.method(Date, 'now', () => now + 61000)
  assert.equal((await request('/device/restore', stale)).status, 401)
  const proof = await a.sign(await challenge())
  clock.mock.restore()
  assert.deepEqual((await request('/device/forget', {})).body, { ok: true })
  assert.equal(service.deviceRegistered, false)
  assert.equal(fs.existsSync(deviceFile), false)
  assert.equal((await request('/health')).status, 401)
  assert.equal((await request('/device/restore', proof)).status, 401)
  assert.equal((await request('/device/challenge', {})).status, 401)
  assert.equal((await request('/device/register', { publicKey: a.publicKey }, { 'X-WCPD-User': 'other' })).status, 401)
  assert.equal(forgotten, 1)
  assert.equal((await boot()).service.deviceRegistered, false)
})

test('未指定设备文件或来源的旧服务不启用恢复，未认证探测不能抢先绑定', async t => {
  const { boot, deviceFile } = fixture(t)
  const { request } = await boot({ deviceFile: undefined })
  assert.equal((await request('/health')).body.devicePairing, false)
  assert.equal((await request('/device/register', {})).status, 404)
  assert.deepEqual((await request('/wecom/auth/status')).body, { state: 'unknown' })
  const local = await boot({ origin: '' })
  const from = { Origin: 'http://localhost:8080', 'X-WCPD-User': 'other' }
  assert.equal((await local.request('/device/challenge', {}, from)).status, 404)
  const health = await local.request('/health', undefined, { Origin: 'http://localhost:8081' })
  assert.equal(health.status, 200)
  assert.equal(health.body.devicePairing, false)
  assert.equal(fs.existsSync(deviceFile), false)
})

test('站点、工作目录、记录内容不符时拒绝启动信任，不改写原记录', async t => {
  const { boot, deviceFile } = fixture(t)
  const { request } = await boot()
  const { publicKey } = await browser()
  await request('/device/register', { publicKey })
  const before = fs.readFileSync(deviceFile, 'utf8')
  await assert.rejects(boot({ origin: 'https://other.example' }), /reset-device/)
  await assert.rejects(boot({ cwd: path.dirname(deviceFile) }), /reset-device/)
  assert.equal(fs.readFileSync(deviceFile, 'utf8'), before)
  fs.writeFileSync(deviceFile, 'private-broken-data')
  await assert.rejects(boot(), /reset-device/)
  assert.equal(fs.readFileSync(deviceFile, 'utf8'), 'private-broken-data')
})

test('本机外部重置、卸载或替换文件后立即撤销运行中的信任，不会删除新记录', async t => {
  const { boot, deviceFile } = fixture(t)
  const a = await browser()
  const b = await browser()
  for (const change of ['removed', 'replaced', 'modified']) {
    let forgotten = 0
    const { service, request, challenge } = await boot({ onDeviceForgotten() { forgotten++ } })
    assert.equal((await request('/device/register', { publicKey: a.publicKey })).status, 200)
    const proof = await a.sign(await challenge())
    const replacement = JSON.stringify({
      ...JSON.parse(fs.readFileSync(deviceFile, 'utf8')), publicKey: b.publicKey
    })
    if (change !== 'modified') fs.unlinkSync(deviceFile)
    if (change !== 'removed') fs.writeFileSync(deviceFile, replacement, { mode: 0o600 })
    if (change === 'removed') assert.equal((await request('/device/restore', proof)).status, 401)
    assert.equal((await request('/health')).status, 401)
    assert.equal((await request('/device/forget', {})).status, 401)
    assert.equal((await request('/device/challenge', {})).status, 401)
    assert.equal(service.deviceRegistered, false)
    assert.equal(service.token, null)
    assert.equal(forgotten, 1)
    if (change !== 'removed') {
      assert.equal(fs.readFileSync(deviceFile, 'utf8'), replacement)
      fs.unlinkSync(deviceFile)
    }
  }
})

test('仅已配对账号可查看机器人授权状态，固定命令只识别两个状态，其他输出均保密', async t => {
  const { boot, cli } = fixture(t)
  for (const mode of ['authorized', 'unauthorized', 'extra', 'failure', 'overflow', 'timeout']) {
    const { request } = await boot({ wecomAuthCommand: { exe: process.execPath, args: [cli, mode] } })
    assert.equal((await request('/health')).body.wecomStatus, true)
    assert.equal((await request('/wecom/auth/status', undefined, { Authorization: '' })).status, 401)
    assert.equal((await request('/wecom/auth/status', undefined, { 'X-WCPD-User': 'other' })).status, 403)
    assert.equal((await request('/wecom/auth/status', { args: ['changed'] })).status, 404)
    const res = await request('/wecom/auth/status')
    assert.equal(res.status, 200)
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.deepEqual(res.body, { state: ['authorized', 'unauthorized'].includes(mode) ? mode : 'unknown' })
  }
})
