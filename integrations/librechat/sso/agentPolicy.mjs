// The main app computes superAdmin from MIND_MAP_SUPER_ADMIN_IDS. Never trust
// LibreChat's cached role, agent ownership, or any browser-supplied role header.
export function canManageAgentRequest(user, uri, method) {
  if (user?.superAdmin === true) return true
  let path
  try { path = decodeURIComponent(new URL(String(uri), 'http://internal').pathname).replace(/\/{2,}/g, '/').replace(/\/$/, '') } catch { return false }
  if (['GET', 'HEAD', 'OPTIONS'].includes(String(method).toUpperCase())) return true
  if (/^\/ai-workspace\/api\/agents$/.test(path)) return false
  if (/^\/ai-workspace\/api\/agents\/v1\/agents(?:\/|$)/.test(path)) return false
  if (/^\/ai-workspace\/api\/agents\/actions(?:\/|$)/.test(path)) return false
  if (/^\/ai-workspace\/api\/agents\/agent_[^/]+(?:\/|$)/.test(path)) return false
  if (/^\/ai-workspace\/api\/agents\/[^/]+\/(?:duplicate|revert|avatar|channels|subagents)(?:\/|$)/.test(path)) return false
  if (['PATCH', 'PUT', 'DELETE'].includes(String(method).toUpperCase()) && /^\/ai-workspace\/api\/agents\/[^/]+$/.test(path)) return false
  if (/^\/ai-workspace\/api\/permissions\/agents?(?:\/|$)/.test(path)) return false
  if (/^\/ai-workspace\/api\/admin(?:\/|$)/.test(path)) return false
  return true // Chat, tool execution, uploads and personal conversation controls.
}

// Native role permissions drive its UI and its own API checks as a second layer.
export async function syncAgentRolePolicy(db) {
  const roles = db.collection('roles')
  const results = await Promise.all(['USER', 'ADMIN'].map(name => roles.updateOne({ name }, { $set: {
    'permissions.AGENTS.USE': true,
    'permissions.AGENTS.CREATE': name === 'ADMIN',
    'permissions.AGENTS.SHARE': name === 'ADMIN',
    'permissions.AGENTS.SHARE_PUBLIC': false,
    'permissions.SCHEDULES.USE': true,
    'permissions.SCHEDULES.CREATE': true
  } })))
  return results.every(result => result.matchedCount === 1)
}
