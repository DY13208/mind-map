const crypto = require('crypto')
const roomAcl = require('./roomAcl')

function signature(secret, timestamp, body) {
  return crypto.createHmac('sha256', secret).update(timestamp + '\n' + body).digest('hex')
}
async function handle(req, res, { pool, queryRoomNodes, secret = process.env.MCP_TOKEN, now = Date.now, assertRoomAccess = roomAcl.assertRoomAccess } = {}) {
  if (new URL(req.url, 'http://internal').pathname !== '/api/internal/ai-schedules/read') return false
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)) }
  if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true }
  let raw = ''
  for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 32768) { send(413, { error: 'request too large' }); return true } }
  const match = /^Schedule (\d+)\.([a-f0-9]{64})$/.exec(req.headers.authorization || '')
  if (!secret || secret.length < 32 || !match || Math.abs(now() - Number(match[1])) > 30000 || !crypto.timingSafeEqual(Buffer.from(match[2]), Buffer.from(signature(secret, match[1], raw)))) {
    send(401, { error: 'unauthorized' }); return true
  }
  try {
    const body = JSON.parse(raw)
    if (typeof body.userId !== 'string' || !body.userId || typeof body.roomKey !== 'string' || body.roomKey.length > 256) throw Object.assign(new Error('invalid identity or room'), { statusCode: 400 })
    const live = await pool.query('select user_id from wecom_users where user_id=$1', [body.userId])
    if (!live.rows.length) throw Object.assign(new Error('账号不可用'), { statusCode: 403 })
    await assertRoomAccess(pool, { authUser: { id: body.userId }, forceAcl: true, headers: {} }, body.roomKey, 'read')
    const q = body.query || {}
    // Only node content reads are accepted, regardless of agent instructions.
    if (!['self', 'children', 'subtree', 'level'].includes(q.scope)) throw Object.assign(new Error('invalid read scope'), { statusCode: 400 })
    const result = await queryRoomNodes(body.roomKey, { ...q, page_size: Math.min(Number(q.page_size) || 200, 200), include_write_hints: false, include_subtree_token: false, attachment_content: 'metadata' })
    send(200, result)
  } catch (error) { send(error.statusCode || 500, { error: error.message, code: error.code || 'SCHEDULE_READ_FAILED' }) }
  return true
}
module.exports = { handle, signature }
