const { actor } = require('./accessRequests')
const schemas = new WeakMap()
async function schema(db) {
  if (!schemas.has(db)) schemas.set(db, db.query(`create table if not exists announcement_read_receipts (
    user_id text not null, announcement_id text not null, seen_at timestamptz not null default now(),
    primary key(user_id, announcement_id))`).catch(error => { schemas.delete(db); throw error }))
  await schemas.get(db)
}
async function receipts(db, req, ids) {
  const user = actor(req)
  if (ids !== undefined && (!Array.isArray(ids) || ids.length > 300 || ids.some(id => typeof id !== 'string' || !/^[a-z\d][a-z\d:_-]{0,159}$/i.test(id)))) {
    throw Object.assign(new Error('公告标识无效'), { statusCode: 400 })
  }
  await schema(db)
  if (ids && ids.length) await db.query(`insert into announcement_read_receipts(user_id, announcement_id)
    select $1, id from unnest($2::text[]) id on conflict(user_id,announcement_id) do nothing`, [user.id, [...new Set(ids)]])
  const result = await db.query('select announcement_id from announcement_read_receipts where user_id=$1 order by seen_at desc limit 2000', [user.id])
  return { ok: true, seenIds: result.rows.map(row => row.announcement_id) }
}
module.exports = { receipts }
