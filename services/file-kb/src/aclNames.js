'use strict'
// Same local identity mirror used by mind-map permissions. Never fetch the remote
// directory once per member while opening a knowledge-base permissions dialog.
async function withAclNames(db, acl) {
  const ids = [...new Set((acl.grants || []).filter(g => g.subjectType === 'user').map(g => g.subjectId))]
  const names = new Map()
  if (ids.length) {
    const result = await db.query('select user_id,name from public.wecom_users where user_id=any($1::text[])', [ids])
    for (const row of result.rows) names.set(row.user_id, row.name)
  }
  return { ...acl, subjectNamesComplete: true, grants: (acl.grants || []).map(g => ({ ...g, ...(names.get(g.subjectId) && g.subjectType === 'user' ? { subjectName: names.get(g.subjectId) } : {}) })) }
}
module.exports = { withAclNames }
