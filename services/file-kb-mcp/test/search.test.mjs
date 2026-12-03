import test from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createMcpHttpServer } from '../src/server.mjs'

const folderId = '79d0dd3a-dca2-4694-8905-62a57119d90b'
const fileId = '52b05098-7900-4299-b75e-64a3f1bbf1d2'

test('MCP search supports scoped paging and optional compact output', async t => {
  const inspected = []
  const rows = Array.from({ length: 5 }, (_, i) => ({
    file_id: fileId,
    file_name: '合成验收资料.pdf',
    parse_version: 2,
    block_id: String(i + 1),
    page: i + 1,
    bbox: [0, 0, 1, 1],
    snippet: '合成验收资料。'.repeat(20),
    score: 0.5
  }))
  const query = async (sql, params) => {
    assert.equal(params[0], 'qa-user')
    assert.deepEqual(params[1], [folderId])
    assert.equal(params[2], folderId)
    assert.match(sql, /kb\.effective_role\('file', f\.id, \$1\)/)
    assert.match(sql, /kb\.folder_in_scope\(f\.folder_id, \$2::uuid\[\]\)/)
    assert.match(sql, /f\.folder_id = \$3::uuid/)
    inspected.push(sql)
    if (sql.startsWith('select count(')) return { rows: [{ n: rows.length }] }
    assert.match(sql, /order by score desc, file_id, hit_kind, hit_id/)
    const [limit, offset] = params.slice(-2)
    return { rows: rows.slice(offset, offset + limit) }
  }
  const server = createMcpHttpServer({
    query,
    authenticate: async () => ({ id: 'qa-user', scopeFolderIds: [folderId] })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const client = new Client({ name: 'kb-search-test', version: '1' })
  t.after(async () => {
    await client.close()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  })
  const url = `http://127.0.0.1:${server.address().port}/mcp`
  await client.connect(new StreamableHTTPClientTransport(new URL(url)))
  const tool = (await client.listTools()).tools.find(tool => tool.name === 'search_knowledge')
  for (const field of ['folderId', 'cursor', 'compact']) assert.ok(tool.inputSchema.properties[field])
  const args = { q: '验收', folderId, limit: 2 }
  const call = parameters => client.callTool({ name: 'search_knowledge', arguments: parameters })
  const original = await call(args)
  assert.ok(!original.isError)
  const full = original.structuredContent
  assert.deepEqual(full.items, full.results)
  assert.equal(full.total, 5)
  assert.equal(full.next_cursor, full.nextCursor)
  assert.equal(inspected.length, 2)
  inspected.length = 0
  const compact = await call({ ...args, compact: true })
  assert.ok(!compact.isError)
  assert.equal(inspected.length, 1)
  assert.deepEqual(compact.structuredContent, { results: full.results, nextCursor: full.nextCursor })
  assert.equal(compact.structuredContent.results[0].source.page, 1)
  assert.deepEqual(JSON.parse(compact.content[0].text), compact.structuredContent)
  const compactBytes = Buffer.byteLength(compact.content[0].text)
  const originalBytes = Buffer.byteLength(original.content[0].text)
  assert.ok(compactBytes < originalBytes * 0.6, { compactBytes, originalBytes })
  t.diagnostic(`Two hits: ${originalBytes} → ${compactBytes} response bytes; 2 → 1 SQL calls`)

  const ids = compact.structuredContent.results.map(item => item.blockId)
  let cursor = compact.structuredContent.nextCursor
  for (let page = 0; page < 2; page++) {
    assert.ok(cursor)
    const next = await call({ ...args, compact: true, cursor })
    assert.ok(!next.isError)
    ids.push(...next.structuredContent.results.map(item => item.blockId))
    cursor = next.structuredContent.nextCursor
  }
  assert.equal(cursor, null)
  assert.deepEqual(ids, ['1', '2', '3', '4', '5'])
  const badCursor = await call({ ...args, compact: true, cursor: 'invalid' })
  assert.equal(badCursor.isError, true)
  assert.equal(badCursor.structuredContent.code, 'bad_cursor')
  assert.equal(inspected.length, 3)
})
