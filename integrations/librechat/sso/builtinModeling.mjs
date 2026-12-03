import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

export async function ensureBuiltinModeling({ db, native, issuer, template }) {
  const registry = db.collection('wcpd_builtin_agents')
  const saved = await registry.findOne({ _id: template.key })
  const existing = saved?.agentId
    ? await db.collection('agents').findOne({ id: saved.agentId })
    : await db.collection('agents').findOne({ name: { $in: [template.name, template.legacyName] } })
  // Native API permissions remain authoritative. Bootstrap only after a verified
  // OpenID administrator exists; never elevate an ordinary account for provisioning.
  let owner = existing && await db.collection('users').findOne({ _id: existing.author, provider: 'openid', role: 'ADMIN', openidIssuer: issuer })
  owner ||= await db.collection('users').findOne({ provider: 'openid', role: 'ADMIN', openidIssuer: issuer })
  if (!owner) return { ready: false, reason: 'waiting_for_administrator' }
  const skillId = createHash('sha1').update('deployment-skill:' + template.skill.name).digest('hex').slice(0, 24)
  const sourceHash = createHash('sha256').update(JSON.stringify(template)).digest('hex')
  let agent = existing
  if (!agent || saved?.sourceHash !== sourceHash || !agent.skills?.some(id => String(id) === skillId)) {
    const skill = await native(owner, '/skills/' + skillId)
    if (skill.source !== 'deployment' || skill.name !== template.skill.name) throw new Error('Bundled modeling skill is not loaded by LibreChat')
    const body = {
      ...template.agent,
      name: template.name,
      description: '系统内置 · ' + template.agent.description,
      skills_enabled: true, skills_scope: 'selected', skills: [skillId]
    }
    const result = agent
      ? await native(owner, '/agents/' + encodeURIComponent(agent.id), 'PATCH', body)
      : await native(owner, '/agents', 'POST', body)
    const id = result.id || result.agent?.id || agent?.id
    if (!id) throw new Error('Built-in modeling expert was not created')
    const expanded = await native(owner, '/agents/' + encodeURIComponent(id) + '/expanded')
    agent = expanded.agent || expanded
  }
  if (!agent?._id || !agent.skills?.some(id => String(id) === skillId)) throw new Error('Built-in modeling expert skill binding is incomplete')
  await native(owner, '/permissions/agent/' + agent._id, 'PUT', {
    updated: [{ type: 'role', id: 'USER', accessRoleId: 'agent_viewer' }, { type: 'role', id: 'ADMIN', accessRoleId: 'agent_editor' }],
    removed: [], public: false
  })
  await registry.updateOne({ _id: template.key }, { $set: { agentId: agent.id, skillId, sourceHash, updatedAt: new Date() } }, { upsert: true })
  return { ready: true, agentId: agent.id, skillId }
}

export function startBuiltinModeling({ db, native, issuer, templatePath = '/app/builtins/wcpd-modeling.json', log = console }) {
  const template = JSON.parse(readFileSync(templatePath, 'utf8'))
  let busy = false, timer, lastError
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      const result = await ensureBuiltinModeling({ db, native, issuer, template })
      if (result.ready) { clearInterval(timer); log.info('[builtin-modeling] ready:', result.agentId) }
    } catch (error) {
      if (error.message !== lastError) log.warn('[builtin-modeling] provisioning pending:', error.message)
      lastError = error.message
    } finally { busy = false }
  }
  timer = setInterval(tick, 15000)
  timer.unref()
  void tick()
  return () => clearInterval(timer)
}
