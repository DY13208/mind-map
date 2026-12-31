'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { SESSION_COOKIE, SESSION_SQL, parseCookies, sha256 } = require('./auth')
const { loadVisibleFile } = require('./access')
const { httpError } = require('./errors')
const { createLimiter } = require('./ratelimit')
const { withTx } = require('./tx')

const PACKAGE_NAME = 'wcpd-cli-setup-connect.zip'
// Publish the v2.4.0 link and digest together. A new local ZIP and sidecar
// must not silently advertise an older release from the permanent share.
const RELEASE_URL = 'https://share.liangce.ai/s/g8bbs55yyg/file/EBQzlmLGcte78vxnVkTFNz3w8b7H6dZFsOW_PKWKd7o'
const RELEASE_SHA256 = '4a91da1d8a3ec45c3e434b80f6c4dca54d532299edb7ebb99a2c4bf131da085e'
const TTL = 10 * 60 * 1000
const MAX_BODY = 2048
const MAX_PENDING = 2048

function validPublicKey(value) {
  if (typeof value !== 'string' || value.length !== 124) return false
  const der = Buffer.from(value, 'base64')
  if (der.length !== 91 || der.toString('base64') !== value) return false
  try {
    const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' })
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' &&
      key.export({ format: 'der', type: 'spki' }).equals(der)
  } catch (_) { return false }
}

function setupOrigin(req) {
  const { origin, host, 'sec-fetch-site': site, 'x-forwarded-proto': proto } = req.headers
  let parsed
  try { parsed = new URL(origin) } catch (_) {}
  if (!parsed || parsed.protocol !== 'https:' || parsed.origin !== origin ||
      parsed.host !== String(host).toLowerCase() || (site && site !== 'same-origin') || (proto && proto !== 'https')) {
    throw httpError(403, 'origin_denied')
  }
  return origin
}

async function readBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw httpError(415, 'unsupported_media')
  const tooLarge = () => {
    req.resume()
    throw httpError(413, 'body_too_large')
  }
  if (Number(req.headers['content-length']) > MAX_BODY) tooLarge()
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > MAX_BODY) tooLarge()
    chunks.push(chunk)
  }
  let body
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch (_) {}
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'bad_json')
  return body
}

// The client never chooses the file, object key, checksum or destination.
async function prepareAsset(storage, assetsDir, config) {
  const filename = path.join(assetsDir, 'wcpd-cli-setup')
  const expected = (await fs.readFile(filename + '.sha256', 'utf8')).trim()
  const bytes = await fs.readFile(filename + '.zip')
  if (expected !== RELEASE_SHA256 || crypto.createHash('sha256').update(bytes).digest('hex') !== RELEASE_SHA256) {
    throw httpError(503, 'cli_setup_package_invalid', '安装包与已发布版本不一致，请联系管理员同步更新安装包、分享链接和 SHA-256 校验值。')
  }
  if (bytes.length > config.maxFileBytes || bytes.length > config.maxBatchBytes) throw httpError(413, 'file_too_large')
  const tmp = storage.tmpPath()
  try {
    await fs.writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 })
    const key = await storage.commitTemp(tmp, expected)
    return { name: PACKAGE_NAME, size: bytes.length, sha256: expected, key }
  } finally {
    await fs.rm(tmp, { force: true })
  }
}

async function savePackage(pool, user, asset) {
  return withTx(pool, async db => {
    // Same lock and deduplication key as ordinary KB uploads. Breaking root
    // inheritance also prevents the default company-wide edit grant in 016.
    await db.query("select pg_advisory_xact_lock(hashtext('kb.upload.admission'))")
    const existing = await db.query(
      `select id from kb.files where owner_id = $1 and team_id is null and folder_id is null
       and name = $2 and sha256 = $3 and deleted_at is null for update`,
      [user.id, asset.name, asset.sha256])
    let id = existing.rows[0]?.id
    if (!id) {
      const inserted = await db.query(
        `insert into kb.files (owner_id, created_by, folder_id, inherit_acl, name, ext, mime, size,
          sha256, storage_key, status, processing_kind, status_detail)
         values ($1,$1,null,false,$2,'zip','application/zip',$3,$4,$5,'stored','archive','仅存储，可下载原文件')
         returning id`, [user.id, asset.name, asset.size, asset.sha256, asset.key])
      id = inserted.rows[0].id
      await db.query("insert into kb.audit (actor, action, target, meta) values ($1,'file.upload',$2,$3)",
        [user.id, id, { source: 'cli-setup', name: asset.name, size: asset.size, sha256: asset.sha256 }])
    }
    const file = await loadVisibleFile(db, user, id)
    if (file.owner_id !== user.id || file.sha256 !== asset.sha256 || file.storage_key !== asset.key ||
        Number(file.size) !== asset.size || file.processing_kind !== 'archive' || file.status !== 'stored') {
      throw httpError(409, 'cli_setup_package_conflict')
    }
    return { fileId: id, sha256: asset.sha256, downloadUrl: RELEASE_URL }
  })
}

function createCliSetup({ pool, storage, config, limiter, assetsDir = path.join(__dirname, 'assets'), now = Date.now }) {
  // One service process. Restarting invalidates outstanding tickets. Never
  // persist a ticket, browser cookie, device public key or pairing secret.
  const pending = new Map()
  const rate = createLimiter({ perMinute: 10, now })
  const redeemRate = createLimiter({ perMinute: 600, now })
  let issuing = 0

  function discard(hash) {
    clearTimeout(pending.get(hash)?.timer)
    pending.delete(hash)
  }

  async function issue(user, sessionHash, origin, publicKey) {
    for (const [hash, entry] of pending) if (entry.expiry <= now()) discard(hash)
    if (pending.size + issuing >= MAX_PENDING || !rate.take(user.id) || !limiter.take(user.id)) {
      throw httpError(429, 'rate_limited')
    }
    const lease = limiter.acquire(user.id)
    if (!lease.ok) throw httpError(429, lease.code)
    issuing++
    try {
      const asset = await prepareAsset(storage, assetsDir, config)
      const result = await savePackage(pool, user, asset)
      const ticket = crypto.randomBytes(32).toString('base64url')
      const hash = sha256(ticket)
      const expiry = now() + TTL
      const timer = setTimeout(() => discard(hash), TTL).unref()
      pending.set(hash, { userId: user.id, sessionHash, origin, publicKey, expiry, timer })
      return { ...result, ticket, expiresAt: new Date(expiry).toISOString() }
    } finally {
      issuing--
      lease.release()
    }
  }

  return async function handle(req, user, action) {
    if (req.method !== 'POST' || req.url !== '/api/kb/cli-setup/' + action) throw httpError(404, 'not_found')
    const origin = setupOrigin(req)
    if (req.headers.authorization !== undefined) throw httpError(403, 'session_required')
    let sessionHash
    if (action === 'redeem') {
      if (user || req.headers.cookie !== undefined) throw httpError(403, 'cookie_not_allowed')
      if (!redeemRate.take('redeem')) throw httpError(429, 'rate_limited')
    } else {
      const cookie = parseCookies(req.headers.cookie)[SESSION_COOKIE]
      if (!user?.id || user.via !== 'session' || !cookie) throw httpError(403, 'session_required')
      sessionHash = sha256(cookie)
    }
    const body = await readBody(req)
    if (action === 'session') {
      if (body.userId !== user.id) throw httpError(403, 'account_mismatch')
      if (Object.keys(body).length !== 2 || !validPublicKey(body.publicKey)) throw httpError(400, 'invalid_public_key')
      try { return await issue(user, sessionHash, origin, body.publicKey) } catch (err) {
        if ([404, 409, 413, 429, 503].includes(err.status)) throw err
        throw httpError(503, 'cli_setup_unavailable')
      }
    }
    if (Object.keys(body).length !== 1 || typeof body.ticket !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(body.ticket)) {
      throw httpError(400, 'bad_setup_ticket')
    }
    const hash = sha256(body.ticket)
    const entry = pending.get(hash)
    if (action === 'cancel') {
      if (entry && entry.origin === origin && entry.userId === user.id && entry.sessionHash === sessionHash) discard(hash)
      return { ok: true }
    }
    if (action !== 'redeem' || !entry || entry.origin !== origin) throw httpError(401, 'invalid_setup_ticket')
    // Claim synchronously before the first await, even across concurrent requests.
    discard(hash)
    if (entry.expiry <= now()) throw httpError(401, 'invalid_setup_ticket')
    const result = await pool.query(SESSION_SQL, [entry.sessionHash]).catch(() => { throw httpError(503, 'auth_unavailable') })
    if (result.rows[0]?.user_id !== entry.userId || entry.expiry <= now()) throw httpError(401, 'invalid_setup_ticket')
    return { userId: entry.userId, origin, publicKey: entry.publicKey, expiresAt: new Date(entry.expiry).toISOString() }
  }
}

module.exports = { createCliSetup }
