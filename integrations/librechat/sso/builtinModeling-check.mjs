import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, readFileSync as read, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { ensureBuiltinModeling } from './builtinModeling.mjs'
const require = createRequire(import.meta.url)
const { installBuiltinSkill, decorateBuiltinRegistry } = require('../builtin-assets.cjs')
const source = new URL('../builtins/wcpd-modeling.json', import.meta.url)
const template = JSON.parse(readFileSync(source, 'utf8'))

test('bundled skill preserves the current instructions and all six appendices with a stable native ID', t => {
  const directory = mkdtempSync(join(tmpdir(), 'wcpd-builtin-skill-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const first = installBuiltinSkill({ source, directory })
  const second = installBuiltinSkill({ source, directory })
  assert.equal(first.id, second.id)
  assert.equal(first.file, second.file)
  const text = read(first.file, 'utf8')
  assert.ok(text.includes(template.skill.body))
  for (const label of ['A', 'B', 'C', 'D', 'E', 'F']) assert.match(text, new RegExp('附录 ' + label))
  assert.match(text, /"displayTitle":"WCPD 建模执行规范（内置）"/)
  const skill = {}
  decorateBuiltinRegistry({ getById: id => { assert.equal(id, first.id); return skill } }, template)
  assert.equal(skill.displayTitle, 'WCPD 建模执行规范（内置）')
  assert.equal(skill.authorName, '系统内置')
})

test('adopts the existing expert, binds the deployment skill, grants member use and remains idempotent', async () => {
  let manifest = null
  let expert = { id: 'agent_existing', _id: 'resource-existing', name: template.legacyName, author: 'admin', skills: ['old-inline-skill'] }
  const admin = { _id: 'admin', role: 'ADMIN', provider: 'openid', openidIssuer: 'https://app/ai-identity' }
  let allowAdmin = false
  const calls = []
  const db = { collection(name) { return {
    async findOne() { return name === 'users' ? (allowAdmin ? admin : null) : name === 'agents' ? expert : manifest },
    async updateOne(_query, update) { manifest = update.$set }
  } } }
  const native = async (user, path, method = 'GET', body) => {
    assert.equal(user._id, 'admin')
    calls.push({ path, method, body })
    if (path.startsWith('/skills/')) return { source: 'deployment', name: 'wcpd-modeling' }
    if (method === 'PATCH') { expert = { ...expert, ...body }; return expert }
    if (path.endsWith('/expanded')) return expert
    return {}
  }
  const options = { db, native, issuer: admin.openidIssuer, template }
  assert.deepEqual(await ensureBuiltinModeling(options), { ready: false, reason: 'waiting_for_administrator' })
  assert.equal(calls.length, 0)
  allowAdmin = true
  const first = await ensureBuiltinModeling(options)
  assert.equal(first.agentId, 'agent_existing')
  assert.equal(expert.name, 'WCPD 建模专家（内置）')
  assert.deepEqual(expert.skills, [first.skillId])
  const grant = calls.find(c => c.path.startsWith('/permissions/'))
  assert.equal(grant.body.public, false)
  assert.deepEqual(grant.body.updated.map(g => g.accessRoleId), ['agent_viewer', 'agent_editor'])
  assert.equal(calls.filter(c => c.method === 'PATCH').length, 1)
  await ensureBuiltinModeling(options)
  assert.equal(calls.filter(c => c.method === 'PATCH').length, 1)
  assert.equal(calls.filter(c => c.method === 'POST').length, 0)
  expert.skills = []
  await ensureBuiltinModeling(options)
  assert.equal(calls.filter(c => c.method === 'PATCH').length, 2)
  assert.deepEqual(expert.skills, [first.skillId])
})
