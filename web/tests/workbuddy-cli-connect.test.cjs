const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { webcrypto, createHash } = require('node:crypto')
const babel = require('@babel/core')
const code = babel.transformSync(fs.readFileSync(path.join(__dirname, '../src/utils/workbuddyCliClient.js'), 'utf8'), {
  babelrc: false, configFile: false, plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')]
}).code
const origin = 'https://work.example.test:8991'
const session = {
  ticket: 'x'.repeat(43),
  sha256: createHash('sha256').update(fs.readFileSync(path.join(__dirname, '../../services/file-kb/src/assets/wcpd-cli-setup.zip'))).digest('hex'),
  downloadUrl: 'https://share.liangce.ai/s/g8bbs55yyg/file/EBQzlmLGcte78vxnVkTFNz3w8b7H6dZFsOW_PKWKd7o'
}
function setup() { return { ...session, expiresAt: new Date(Date.now() + 600000).toISOString() } }
function load(fetch) {
  const client = {}
  const store = new Map()
  const indexedDB = { open() {
    const req = { result: {
      transaction() {
        const tx = { objectStore: () => ({
          get: key => ({ result: store.get(key) }),
          add: (value, key) => ({ result: store.set(key, value) })
        }) }
        queueMicrotask(() => tx.oncomplete())
        return tx
      },
      close() {}
    } }
    queueMicrotask(() => req.onsuccess())
    return req
  } }
  const location = new URL(origin + '/?room=secret-room&code=secret-session')
  new Function('exports', 'fetch', 'crypto', 'window', 'indexedDB', 'navigator', code)(
    client, fetch, webcrypto, { location, crypto: webcrypto, indexedDB, isSecureContext: true }, indexedDB, {})
  return { client, store }
}

test('启动提示只包含受限安装信息，使用当前站点，只有 Safari 带 --https', () => {
  const { client } = load()
  const grant = setup()
  const prompt = client.buildCliConnectPrompt(grant, origin, false)
  assert.deepEqual(prompt.split('\n').slice(0, 3), [
    '请帮我安装「wcpd-cli-connect」v2.4.0。',
    '下载地址（永久有效）：' + session.downloadUrl,
    '下载后解压，先阅读里面的说明，再安装到你当前使用的客户端，完成后告诉我怎么开始使用。'
  ])
  assert.ok(prompt.includes(session.sha256))
  assert.match(prompt, /优先复用本机 WorkBuddy 对 CodeBuddy 的授权.*--login.*确认.*勿提取凭据/)
  assert.match(prompt, /自动配对当前账号/)
  assert.doesNotMatch(prompt, /\/api\/kb\/public\/files\//)
  assert.ok(prompt.includes(origin + '/api/kb/cli-setup/redeem'))
  assert.equal(prompt.split('\n').at(-1), session.ticket)
  assert.doesNotMatch(prompt, /--https|secret-session|secret-room|Cookie|Bearer|--reset-device|bypassPermissions/)
  const safari = client.buildCliConnectPrompt(grant, origin, true)
  assert.match(safari, /scripts\/start.cjs --origin "https:\/\/work\.example\.test:8991" --https/)
  assert.ok(new URLSearchParams({ prompt: safari }).toString().length < 1900)
  for (const overrides of [
    { ticket: 'x' }, { expiresAt: new Date(1).toISOString() }, { sha256: 'not-verified' }, { sha256: 'f'.repeat(64) },
    { downloadUrl: 'https://other.test/file.zip' }, { downloadUrl: session.downloadUrl + '?code=private' }
  ]) assert.throws(() => client.buildCliConnectPrompt({ ...grant, ...overrides }, origin, false))
  assert.throws(() => client.buildCliConnectPrompt(grant, 'http://work.example.test', false))
})

test('取消、换账号或登录过期时不签名，只有公钥发往浏览器同源接口', async () => {
  const calls = []
  let active = true, loggedIn = true
  const { client, store } = load(async (url, options) => {
    const body = JSON.parse(options.body)
    calls.push(url)
    assert.equal(options.redirect, 'error')
    if (url.endsWith('/session')) {
      assert.deepEqual(Object.keys(body).sort(), ['publicKey', 'userId'])
      assert.equal(options.credentials, 'same-origin')
      assert.equal(body.userId, 'person')
      assert.equal(store.get('person').privateKey.extractable, false)
      return Response.json(setup())
    }
    if (url.endsWith('/cancel')) {
      assert.deepEqual(body, { ticket: session.ticket })
      return Response.json({ ok: true })
    }
    assert.ok(url.endsWith('/device/challenge'))
    assert.equal(options.credentials, 'omit')
    assert.deepEqual(body, { setupId: createHash('sha256').update(session.ticket).digest('hex') })
    return Response.json({ challenge: 'A'.repeat(43) })
  })
  await assert.rejects(client.beginCliSetup('person', () => true, async () => false), /登录/)
  assert.equal(calls.length, 0)
  const result = await client.beginCliSetup('person', () => active, async () => loggedIn)
  loggedIn = false
  await assert.rejects(result.tryConnect(), /登录状态/)
  active = false
  assert.equal(await result.tryConnect(), '')
  await result.cancel()
  assert.deepEqual(calls, ['/api/kb/cli-setup/session', 'http://127.0.0.1:8798/device/challenge', '/api/kb/cli-setup/cancel'])
})
