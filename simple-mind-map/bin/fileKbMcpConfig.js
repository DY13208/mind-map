const crypto = require('crypto')
const NAME = 'WCPD 快捷接入'
const LEGACY_NAME = 'WCPD 快捷接入（只读）'
const SCOPES = ['kb:read', 'kb:write']
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
function tokenFor(userId, id, secret) {
  return crypto.createHmac('sha256', secret).update('wcpd-file-kb-copy-v1\0' + userId + '\0' + id).digest('hex')
}
async function config(pool, req, { create = false, secret = process.env.MCP_TOKEN, env = process.env } = {}) {
  const user = req.authUser
  if (!user?.id || user.service || user.mcp) throw Object.assign(new Error('请使用当前账号登录后复制配置'), { statusCode: 403 })
  if (!secret || secret.length < 32) throw Object.assign(new Error('接入服务尚未配置'), { statusCode: 503 })
  const days = key => {
    if (!String(env[key] || '').trim()) return null
    const value = Number(env[key])
    if (!Number.isInteger(value) || value < 1 || value > 36500) throw Object.assign(new Error('令牌有效期配置无效'), { statusCode: 503 })
    return value
  }
  const maxDays = days('FILE_KB_MCP_TOKEN_MAX_TTL_DAYS')
  let defaultDays = days('FILE_KB_MCP_TOKEN_DEFAULT_TTL_DAYS')
  if (maxDays) defaultDays = Math.min(defaultDays || maxDays, maxDays)
  const expiresAt = defaultDays ? new Date(Date.now() + defaultDays * 86400000) : null
  const maxExpiry = maxDays ? new Date(Date.now() + maxDays * 86400000) : null
  const db = await pool.connect()
  try {
    await db.query('begin')
    if (create) await db.query('select pg_advisory_xact_lock(hashtext($1))', ['file-kb-copy:' + user.id])
    const rows = await db.query(`select id, token_hash, scopes from kb.mcp_tokens where user_id=$1 and name = any($2::text[])
      and revoked_at is null and (expires_at is null or expires_at>now())
      and ($3::timestamptz is null or expires_at<=$3::timestamptz)
      and scope_folder_ids is null
      and (scopes = ARRAY['kb:read']::text[] or scopes = ARRAY['kb:read','kb:write']::text[])
      order by created_at desc`, [user.id, [NAME, LEGACY_NAME], maxExpiry])
    let value = rows.rows.find(row => digest(tokenFor(user.id, row.id, secret)) === row.token_hash)
    if (value && !(value.scopes || []).includes('kb:write')) {
      await db.query(`update kb.mcp_tokens set name=$2, scopes=ARRAY['kb:read','kb:write']::text[] where id=$1`, [value.id, NAME])
    }
    if (!value && create) {
      const id = crypto.randomUUID(), raw = tokenFor(user.id, id, secret)
      await db.query(`insert into kb.mcp_tokens(id,user_id,name,token_prefix,token_hash,scopes,expires_at) values($1,$2,$3,$4,$5,ARRAY['kb:read','kb:write']::text[],$6)`, [id,user.id,NAME,raw.slice(0,8),digest(raw),expiresAt])
      await db.query(`insert into kb.audit(actor,action,target,meta) values($1,'mcp.token',$2,$3)`, [user.id,raw.slice(0,8),{ managed: true, scopes: SCOPES }])
      value = { id }
    }
    await db.query('commit')
    return value ? { token: tokenFor(user.id, value.id, secret), id: value.id, scopes: SCOPES, reused: rows.rows.some(row => row.id === value.id) } : { token: '', id: null }
  } catch (error) {
    await db.query('rollback')
    if (['42P01', '3F000'].includes(error.code)) throw Object.assign(new Error('文件知识库尚未启用'), { statusCode: 503 })
    throw error
  } finally { db.release() }
}
module.exports = { config, tokenFor, NAME, LEGACY_NAME, SCOPES }
