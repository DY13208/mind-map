import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createMcpHttpServer } from '../src/server.mjs'

const require = createRequire(import.meta.url)
const { enabled, setup } = require('../../file-kb/test/pg/helpers')
const tool = 'list_knowledge_entries'

async function connect(t, query, user) {
  const server = createMcpHttpServer({ query, authenticate: async () => user })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const client = new Client({ name: 'kb-entry-test', version: '1' })
  t.after(async () => {
    await client.close()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.address().port}/mcp`)))
  return client
}

function call(client, args) {
  return client.callTool({ name: tool, arguments: args })
}

test('the File KB MCP advertises cursor-paged file and folder lookup', async t => {
  const folder = { id: randomUUID(), name: 'A 资料', kind: 0, resource: { parent_id: null } }
  const nextFolder = { id: randomUUID(), name: 'B 资料', kind: 0, resource: { parent_id: null } }
  const visited = []
  const client = await connect(t, async (sql, params) => {
    assert.match(sql, /from kb\.folders/)
    assert.match(sql, /kb\.effective_role\('folder'/)
    assert.ok(params.includes('%资料%'))
    visited.push(sql)
    return { rows: params.includes(folder.id) ? [nextFolder] : [folder, nextFolder] }
  }, { id: 'entry-reader' })
  const listed = (await client.listTools()).tools.find(item => item.name === tool)
  for (const name of ['folderId', 'q', 'kind', 'cursor', 'limit']) assert.ok(listed.inputSchema.properties[name])
  const args = { q: '资料', kind: 'folder', limit: 1 }
  const first = (await call(client, args)).structuredContent
  assert.deepEqual(first.items, [{ id: folder.id, name: folder.name, kind: 'folder', parentId: null }])
  assert.ok(first.nextCursor)
  const second = (await call(client, { ...args, cursor: first.nextCursor })).structuredContent
  assert.deepEqual(second.items, [{ id: nextFolder.id, name: nextFolder.name, kind: 'folder', parentId: null }])
  assert.equal(second.nextCursor, null)
  const wrongFilter = await call(client, { ...args, kind: 'file', cursor: first.nextCursor })
  assert.equal(wrongFilter.isError, true)
  assert.equal(wrongFilter.structuredContent.code, 'bad_cursor')
  assert.equal(visited.length, 2)
})

test('SQL browsing through the real File KB MCP SDK honors inherited ACL, token scope, deletion and revocation', { skip: !enabled }, async t => {
  const pool = await setup()
  t.after(() => pool.end())
  const owner = 'kb-owner-' + randomUUID()
  const reader = 'kb-reader-' + randomUUID()
  const label = '知识库_验收%' + randomUUID().slice(0, 8)
  const folderIds = []
  const cleanup = async () => {
    await pool.query('delete from kb.files where owner_id=$1', [owner])
    for (const id of folderIds.reverse()) await pool.query('delete from kb.folders where id=$1', [id])
  }
  const createFolder = async (name, parent = null) => {
    const row = (await pool.query(
      'insert into kb.folders (name,owner_id,parent_id) values ($1,$2,$3) returning id',
      [name, owner, parent])).rows[0]
    folderIds.push(row.id)
    return row.id
  }
  const createFile = async (name, parent, inherit = true, deleted = false) =>
    (await pool.query(
      `insert into kb.files (name,owner_id,folder_id,size,sha256,storage_key,created_by,inherit_acl,deleted_at)
       values ($1,$2,$3,1,repeat('a',64),$1,$2,$4,case when $5 then now() end) returning id`,
      [name, owner, parent, inherit, deleted])).rows[0].id
  const grant = id => pool.query(
    `insert into kb.acl (folder_id,principal_type,principal_id,role,created_by)
     values ($1,'user',$2,'viewer',$3)`, [id, reader, owner])
  try {
    const root = await createFolder('根目录 ' + label)
    const child = await createFolder(label + ' 子文件夹', root)
    const outside = await createFolder(label + ' 其他范围')
    const file = await createFile(label + ' 直属.txt', root)
    const childFile = await createFile(label + ' 子目录.txt', child)
    await createFile(label + ' 越权.txt', root, false)
    await createFile(label + ' 已删除.txt', root, true, true)
    await createFile(label + ' 超出范围.txt', outside)
    await grant(root)
    await grant(outside)
    const client = await connect(t, (sql, params) => pool.query(sql, params), { id: reader, scopeFolderIds: [root] })

    const list = async args => {
      const output = await call(client, args)
      assert.ok(!output.isError, JSON.stringify(output.structuredContent))
      return output.structuredContent
    }
    const collect = async args => {
      const items = []
      let cursor
      for (let pages = 0; pages < 8; pages++) {
        const page = await list({ ...args, cursor })
        items.push(...page.items)
        cursor = page.nextCursor
        if (!cursor) return items
      }
      assert.fail('lookup should stop after the last page')
    }
    assert.deepEqual((await collect({ q: label, limit: 1 })).map(item => item.id).sort(), [root, child, file, childFile].sort())
    const files = await collect({ kind: 'file', q: label, limit: 1 })
    assert.deepEqual(files.map(item => item.id).sort(), [file, childFile].sort())
    assert.ok(files.every(item => item.kind === 'file' && item.name.endsWith('.txt')))
    assert.deepEqual((await collect({ folderId: root, limit: 1 })).map(item => item.id), [child, file])
    const denied = await call(client, { folderId: outside })
    assert.equal(denied.isError, true)
    assert.equal(denied.structuredContent.code, 'missing')
    await pool.query('delete from kb.acl where folder_id=$1', [root])
    assert.deepEqual((await list({ q: label })).items, [])
  } finally {
    await cleanup()
  }
})
