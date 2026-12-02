const crypto = require('node:crypto')
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
function signature(secret, method, path, user, session, admin, time, nonce) {
  return crypto.createHmac('sha256', secret).update(JSON.stringify([method, path, user, session, admin, time, nonce])).digest('hex')
}
function signedHeaders(secret, method, path, user, session, admin = false) {
  const time = String(Date.now()), nonce = crypto.randomBytes(16).toString('hex'), role = admin ? '1' : '0'
  return { 'x-browser-user': user, 'x-browser-session': session, 'x-browser-admin': role, 'x-browser-time': time, 'x-browser-nonce': nonce,
    'x-browser-signature': signature(secret, method, path, user, session, role, time, nonce) }
}
function verifier(secret, now = Date.now) {
  const seen = new Map()
  return req => {
    const h = req.headers, user = h['x-browser-user'], session = h['x-browser-session'], time = h['x-browser-time'], nonce = h['x-browser-nonce'], admin = h['x-browser-admin']
    if (!user || user.length > 160 || !/^[a-f0-9]{64}$/.test(session || '') || !/^[a-f0-9]{32}$/.test(nonce || '') || !['0', '1'].includes(admin) || !/^\d{13}$/.test(time || '') || Math.abs(now() - Number(time)) > 30000) return null
    for (const [key, expires] of seen) if (expires < now()) seen.delete(key)
    if (seen.size > 10000 || seen.has(nonce)) return null
    const expected = signature(secret, req.method, req.url, user, session, admin, time, nonce)
    const actual = h['x-browser-signature'] || ''
    if (!/^[a-f0-9]{64}$/.test(actual) || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) return null
    seen.set(nonce, now() + 60000)
    return { user, session, admin: admin === '1', id: digest(user) }
  }
}
module.exports = { digest, signature, signedHeaders, verifier }
