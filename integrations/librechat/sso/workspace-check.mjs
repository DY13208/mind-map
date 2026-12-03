import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { installWorkspace } from './workspace.mjs'

test('workspace MCP previews, applies once, isolates users and denies ordinary account agent creation', async t => {
  const plans = new Map(), writes = []
  const db = { collection() { return {
    async createIndex() {}, async insertOne(p) { plans.set(p._id, p) },
    async findOneAndUpdate(q, update) { const p = plans.get(q._id); if (!p || p.owner !== q.owner || p.status !== q.status || p.expiresAt <= new Date()) return null; Object.assign(p, update.$set); return p },
    async updateOne(q, update) { Object.assign(plans.get(q._id), update.$set) }
  } } }
  const app = express()
  await installWorkspace(app, { db, resolveUser: async token => ({ _id: token, role: 'USER' }), native: async (user, path, method, body) => {
    writes.push({ user: user._id, path, method, body })
    if (path === '/memories') return { created: true, memory: { key: body.key } }
    return { _id: 'mongo-id', ...(path === '/presets' ? { presetId: 'public-preset' } : {}), ...body }
  } })
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => server.close())
  const connect = async token => {
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.address().port}/workspace-mcp`), { requestInit: { headers: { Authorization: 'Bearer ' + token } } }))
    t.after(() => client.close())
    return client
  }
  const alice = await connect('a'.repeat(32)), bob = await connect('b'.repeat(32))
  const call = async (client, name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text)
  assert.equal((await alice.listTools()).tools.length, 4)
  const denied = await call(alice, 'workspace_plan', { resource: 'agent', action: 'create', payload: { name: '禁止' } })
  assert.equal(denied.code, 'ADMIN_REQUIRED')
  const preview = await call(alice, 'workspace_plan', { resource: 'skill', action: 'create', payload: { name: 'test-skill', description: '测试', body: '技能正文' } })
  assert.equal(preview.preview.name, 'test-skill')
  assert.equal(writes.length, 0)
  assert.equal((await call(bob, 'workspace_apply', { plan_id: preview.plan_id })).code, 'PLAN_NOT_FOUND')
  assert.equal((await call(alice, 'workspace_apply', { plan_id: preview.plan_id })).ok, true)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].path, '/skills')
  assert.equal((await call(alice, 'workspace_apply', { plan_id: preview.plan_id })).code, 'PLAN_NOT_FOUND')
  for (const [resource, payload, expectedId] of [
    ['bookmark', { tag: 'my-bookmark' }, 'my-bookmark'],
    ['preset', { title: 'my-preset' }, 'public-preset'],
    ['memory', { key: 'my_memory', value: '内容' }, 'my_memory']
  ]) {
    const plan = await call(alice, 'workspace_plan', { resource, action: 'create', payload })
    assert.equal((await call(alice, 'workspace_apply', { plan_id: plan.plan_id })).id, expectedId)
  }
  const badKey = await call(alice, 'workspace_plan', { resource: 'memory', action: 'create', payload: { key: 'memory123', value: '内容' } })
  assert.equal(badKey.code, 'INVALID_PAYLOAD')
})
