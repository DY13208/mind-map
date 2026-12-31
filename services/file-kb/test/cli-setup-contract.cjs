'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { createHandler } = require('../src/server')
const { createApi } = require('../src/api')
const { createStorage } = require('../src/storage')
const { createLimiter } = require('../src/ratelimit')
const { sha256, SESSION_SQL, createAuthenticator } = require('../src/auth')

const ORIGIN = 'https://wcpd.test:8991'
const ROOT = '/api/kb/cli-setup/'
const key = (namedCurve = 'prime256v1') => crypto.generateKeyPairSync('ec', { namedCurve }).publicKey
  .export({ format: 'der', type: 'spki' }).toString('base64')
const cookie = value => 'mind_map_session=' + value
const user = { userId: 'alice', publicKey: key() }

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kb-cli-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const published = path.resolve(__dirname, '../src/assets/wcpd-cli-setup')
  const bytes = await fs.readFile(published + '.zip')
  const digest = crypto.createHash('sha256').update(bytes).digest('hex')
  assert.equal(digest, '4a91da1d8a3ec45c3e434b80f6c4dca54d532299edb7ebb99a2c4bf131da085e')
  const asset = path.join(root, 'wcpd-cli-setup')
  await fs.writeFile(asset + '.zip', bytes)
  await fs.copyFile(published + '.sha256', asset + '.sha256')
  const storage = createStorage(root)
  await storage.init()
  const sessions = new Map([['one', 'alice'], ['two', 'alice'], ['other', 'bob']].map(([id, owner]) => [sha256(id), owner]))
  const files = [], audit = [], links = []
  let time = Date.now()
  const now = () => time
  const row = val => ({ rows: val ? [val] : [] })
  async function query(sql, args = []) {
    if (sql === SESSION_SQL) {
      const id = sessions.get(args[0])
      const end = new Date(now() + 3600000)
      return row(id && { user_id: id, expires_at: end, absolute_expires_at: end })
    }
    if (/from kb.mcp_tokens t/.test(sql) && /where t.token_hash = \$1/.test(sql)) {
      return row({ user_id: 'alice', live_user_id: 'alice', scopes: ['kb:read'] })
    }
    if (/from public.wecom_users/.test(sql)) return row({ user_id: 'alice' })
    if (/^(begin|commit|rollback|select pg_advisory_xact_lock)/.test(sql)) return row()
    if (/^select id from kb.files where owner_id/.test(sql)) {
      assert.match(sql, /team_id is null and folder_id is null/)
      return row(files.find(f => f.owner_id === args[0] && f.name === args[1] && f.sha256 === args[2]))
    }
    if (sql.startsWith('insert into kb.files')) {
      assert.match(sql, /folder_id, inherit_acl/)
      assert.match(sql, /\$1,\$1,null,false,/)
      assert.match(sql, /'stored','archive'/)
      const [owner_id, name, size, sha256, storage_key] = args
      const f = { id: crypto.randomUUID(), owner_id, name, size, sha256, storage_key, processing_kind: 'archive', status: 'stored' }
      files.push(f)
      return row(f)
    }
    if (/select f\.\* from kb\.files f/.test(sql)) {
      assert.match(sql, /kb\.effective_role/)
      return row(files.find(f => f.id === args[0] && f.owner_id === args[1]))
    }
    if (sql.startsWith('insert into kb.audit')) { audit.push(args); return row() }
    if (sql.includes('kb.direct_links')) links.push(sql)
    throw new Error('unexpected SQL')
  }
  const pool = { query, connect: async () => ({ query, release() {} }) }
  const config = { enabled: true, authCacheTtlMs: 30000, maxBatchBytes: 1 << 20, maxFileBytes: 1 << 20 }
  const api = createApi({ pool, storage, config, limiter: createLimiter(), cliSetupOptions: { now, assetsDir: root } })
  const authenticator = createAuthenticator({ query, now, ttlMs: 30000, resolveOidc: async () => 'alice' })
  const server = http.createServer(createHandler({ config, authenticator, api }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  function request(action, body, options = {}) {
    const origin = options.origin || ORIGIN
    const headers = { origin, host: new URL(origin).host, 'content-type': 'application/json', ...options.headers }
    if (options.session || (!options.anonymous && ['session', 'cancel'].includes(action))) headers.cookie = cookie(options.session || 'one')
    const reqPath = action.startsWith('/') ? action : ROOT + action
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: reqPath, method: options.method || 'POST', headers }, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => {
          const data = Buffer.concat(chunks)
          resolve({ status: res.statusCode, body: res.headers['content-type']?.startsWith('application/json') ? JSON.parse(data) : data,
            cache: res.headers['cache-control'] })
        })
      })
      req.on('error', reject)
      req.end(typeof body === 'string' ? body : JSON.stringify(body))
    })
  }
  async function issue() {
    const result = await request('session', user)
    assert.equal(result.status, 200, result.body.code)
    assert.equal(result.cache, 'no-store')
    return result.body
  }
  return { request, issue, files, links, audit, bytes, digest, asset, sessions, now, advance: ms => { time += ms } }
}

test('session stores the verified v2.4.0 archive privately and returns the permanent URL without issuing KB links', async t => {
  const f = await setup(t)
  const issued = await f.issue()
  assert.deepEqual(Object.keys(issued).sort(), ['downloadUrl', 'expiresAt', 'fileId', 'sha256', 'ticket'])
  assert.match(issued.ticket, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(Date.parse(issued.expiresAt), f.now() + 600000)
  assert.equal(issued.downloadUrl, 'https://share.liangce.ai/s/g8bbs55yyg/file/EBQzlmLGcte78vxnVkTFNz3w8b7H6dZFsOW_PKWKd7o')
  assert.equal(issued.sha256, f.digest)
  const raw = '/api/kb/files/' + issued.fileId + '/raw'
  assert.deepEqual((await f.request(raw, undefined, { method: 'GET', session: 'one' })).body, f.bytes)
  assert.equal((await f.request(raw, undefined, { method: 'GET' })).status, 401)
  assert.equal((await f.request(raw, undefined, { method: 'GET', session: 'other' })).status, 404)
  const again = await f.issue()
  assert.notEqual(again.ticket, issued.ticket)
  assert.equal(again.fileId, issued.fileId)
  assert.equal(f.files.length, 1)
  assert.equal(f.audit.length, 1)
  assert.equal(again.downloadUrl, issued.downloadUrl)
  assert.equal(JSON.stringify([f.files, f.audit, f.links]).includes(issued.ticket), false)
  const bob = await f.request('session', { ...user, userId: 'bob' }, { session: 'other' })
  assert.equal(bob.status, 200)
  assert.notEqual(bob.body.fileId, issued.fileId)
  assert.equal(bob.body.downloadUrl, issued.downloadUrl)
  assert.equal(f.links.length, 0)
  assert.equal(f.files.length, 2)
})

test('redeem binds origin and device, returns no credentials, and consumes atomically', async t => {
  const f = await setup(t)
  const { ticket, expiresAt } = await f.issue()
  assert.equal((await f.request('redeem', { ticket }, { origin: 'https://other.test:8991' })).status, 401)
  assert.equal((await f.request('redeem', { ticket }, { session: 'one' })).status, 403)
  assert.equal((await f.request('redeem', { ticket, userId: 'bob' })).status, 400)
  const responses = await Promise.all([f.request('redeem', { ticket }), f.request('redeem', { ticket })])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 401])
  assert.deepEqual(responses.find(r => r.status === 200).body, { ...user, origin: ORIGIN, expiresAt })
  assert.equal((await f.request('redeem', { ticket })).status, 401)
})

test('only the original account, session and origin can cancel, and cancellation is idempotent', async t => {
  const f = await setup(t)
  const { ticket } = await f.issue()
  for (const options of [{ session: 'other' }, { session: 'two' }, { origin: 'https://other.test' }]) {
    assert.deepEqual((await f.request('cancel', { ticket }, options)).body, { ok: true })
  }
  assert.equal((await f.request('redeem', { ticket })).status, 200)
  const next = { ticket: (await f.issue()).ticket }
  for (let i = 0; i < 2; i++) assert.deepEqual((await f.request('cancel', next)).body, { ok: true })
  assert.equal((await f.request('redeem', next)).status, 401)
})

test('expiry and logout invalidate outstanding tickets and session creation cannot use stale auth cache', async t => {
  const f = await setup(t)
  const first = await f.issue()
  f.advance(600000)
  assert.equal((await f.request('redeem', { ticket: first.ticket })).status, 401)
  const second = await f.issue()
  f.sessions.clear()
  assert.equal((await f.request('redeem', { ticket: second.ticket })).status, 401)
  assert.equal((await f.request('session', user)).status, 401)
})

test('reject anonymous sessions, MCP, OpenID, account mismatch, cross-origin, HTTP and non-JSON requests', async t => {
  const f = await setup(t)
  assert.equal((await f.request('session', user, { anonymous: true })).status, 401)
  assert.equal((await f.request('cancel', {}, { anonymous: true })).status, 401)
  for (const token of ['a'.repeat(64), 'opaque-oidc']) {
    assert.equal((await f.request('session', user, { headers: { authorization: 'Bearer ' + token } })).status, 403)
  }
  assert.equal((await f.request('session', { ...user, userId: 'bob' })).status, 403)
  for (const options of [{ origin: 'http://wcpd.test:8991' }, { headers: { host: 'other.test' } },
    { headers: { 'sec-fetch-site': 'cross-site' } }, { headers: { 'sec-fetch-site': 'same-site' } },
    { headers: { 'x-forwarded-proto': 'http' } }]) {
    assert.equal((await f.request('session', user, options)).status, 403)
  }
  assert.equal((await f.request('session', user, { headers: { 'content-type': 'text/plain' } })).status, 415)
  assert.equal((await f.request('redeem', undefined, { method: 'GET' })).status, 401)
  assert.equal((await f.request('redeem?unsafe', {})).status, 401)
  assert.equal((await f.request('redeem/', {})).status, 401)
  assert.equal(f.links.length, 0)
})

test('invalid or noncanonical keys, extra file selectors, malformed and oversize requests cannot issue a ticket', async t => {
  const f = await setup(t)
  const last = user.publicKey.slice(0, -3)
  for (const publicKey of [null, '', last + '!!=', 'A'.repeat(122) + '==', key('secp256k1'), key('secp384r1'), user.publicKey + '\n']) {
    assert.equal((await f.request('session', { ...user, publicKey })).status, 400)
  }
  assert.equal((await f.request('session', { ...user, fileId: crypto.randomUUID() })).status, 400)
  assert.equal((await f.request('session', '{bad json')).status, 400)
  assert.equal((await f.request('session', 'x'.repeat(2049))).status, 413)
  assert.equal(f.files.length, 0)
})

test('a replaced package fails even if its sidecar was also updated', async t => {
  const f = await setup(t)
  const modified = Buffer.concat([f.bytes, Buffer.from('modified')])
  await fs.writeFile(f.asset + '.zip', modified)
  for (const digest of [f.digest, crypto.createHash('sha256').update(modified).digest('hex')]) {
    await fs.writeFile(f.asset + '.sha256', digest)
    const result = await f.request('session', user)
    assert.equal(result.status, 503)
    assert.equal(result.body.code, 'cli_setup_package_invalid')
    assert.match(result.body.error, /同步更新/)
    assert.equal(result.body.ticket, undefined)
    assert.equal(result.body.downloadUrl, undefined)
  }
  assert.equal(f.files.length, 0)
  assert.equal(f.links.length, 0)
})

test('missing or corrupted packages fail closed, and allocation is throttled', async t => {
  const f = await setup(t)
  await fs.writeFile(f.asset + '.sha256', 'a'.repeat(64))
  assert.equal((await f.request('session', user)).status, 503)
  await fs.rm(f.asset + '.zip')
  assert.equal((await f.request('session', user)).status, 503)
  assert.equal(f.files.length, 0)
  await fs.writeFile(f.asset + '.zip', f.bytes)
  await fs.writeFile(f.asset + '.sha256', f.digest)
  for (let i = 0; i < 8; i++) await f.issue()
  assert.equal((await f.request('session', user)).status, 429)
  f.advance(60000)
  await f.issue()
})
