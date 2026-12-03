'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { knowledgeMountPayload, prepareKnowledgeMount } = require('../bin/nodeKnowledgeMount')
const { assertNodeWritePreconditions } = require('../bin/nodeUpdateExpected')
const { isMcpDirectShape } = require('../bin/mcpDirectPolicy')

const file = 'e3cbfd65-3e0d-4c2b-8c97-dc8c624654d1'
const folder = '5da4a758-3ecc-4d9a-a6d9-e3a5beb5884b'
const expected = { uid: 'node-a', '__fv.knowledgeFiles': 8 }

test('mounts accept only bounded typed IDs and a matching field version', () => {
  const item = { kind: 'file', id: file, name: 'untrusted', extractedText: 'untrusted' }
  assert.deepEqual(knowledgeMountPayload('node-a', {
    items: [item, { ...item, id: file.toUpperCase() }], expected
  }).patch, { knowledgeFiles: [{ kind: 'file', id: file }] })
  assert.throws(() => knowledgeMountPayload('node-a', { items: [item] }), { code: 'PRECONDITION_REQUIRED' })
  assert.throws(() => knowledgeMountPayload('node-b', { items: [item], expected }), { code: 'REPLACE_CONFLICT' })
  assert.throws(() => knowledgeMountPayload('node-a', { items: Array(21).fill(item), expected }),
    { code: 'INVALID_KNOWLEDGE_REFERENCES' })
})

test('server uses visible database metadata and preserves the request identity', async () => {
  const command = {
    type: 'node.update',
    actorId: 'fixture-user',
    payload: knowledgeMountPayload('node-a', {
      items: [{ kind: 'file', id: file }, { kind: 'folder', id: folder }],
      expected
    })
  }
  let calls = 0
  const actor = { kind: 'actor' }
  const fileRow = { kind: 'file', id: file, name: '采购资料.pdf', size: '400', parse_version: 2 }
  const folderRow = { kind: 'folder', id: folder, name: '合同' }
  const dbWith = rows => ({
    async query(sql, params) {
      calls += 1
      assert.deepEqual(params, ['fixture-user', [file], [folder]])
      assert.match(sql, /effective_role\('file'/)
      assert.match(sql, /effective_role\('folder'/)
      return { rows }
    }
  })

  const known = new Set(['node-a'])
  const source = { principalId: command.actorId }
  assert.equal(isMcpDirectShape(command, source, known), false)
  assert.equal(isMcpDirectShape(command, source, known, true), true)
  const prepared = await prepareKnowledgeMount(dbWith([folderRow, fileRow, actor]), command)
  assert.equal(calls, 1)
  assert.equal(prepared.payload.patch.knowledgeFiles[0].name, fileRow.name)
  assert.equal(prepared.payload.patch.knowledgeFiles[0].extractedText, undefined)
  assert.equal(prepared.payload.patch.knowledgeFiles[1].recursive, true)
  assert.equal(command.payload.patch.knowledgeFiles[0].name, undefined)
  await assert.rejects(prepareKnowledgeMount(dbWith([fileRow, actor]), command),
    { code: 'KNOWLEDGE_REFERENCE_NOT_FOUND' })
  await assert.rejects(prepareKnowledgeMount(dbWith([]), command), { code: 'KB_MOUNT_USER_REQUIRED' })

  const assertVersion = version => assertNodeWritePreconditions({
    type: command.type,
    uid: 'node-a',
    payload: prepared.payload,
    baselineNode: { data: { __fv: { knowledgeFiles: version } } }
  })
  assert.doesNotThrow(() => assertVersion(8))
  assert.throws(() => assertVersion(9), { code: 'REPLACE_CONFLICT' })
  // Older browser commands retain the existing write contract.
  assert.doesNotThrow(() => assertNodeWritePreconditions({
    type: command.type, uid: 'node-a', payload: { patch: { knowledgeFiles: [] } }
  }))
})
