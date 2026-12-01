'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { listBrowser } = require('../src/browser')
const id = '11111111-1111-4111-8111-111111111111'

test('browser bounds page size, parameterizes filters and retains scoped ACL checks', async () => {
  let query
  const seen = []
  const pool = { query: async (sql, params) => { query = { sql, params }; seen.push(sql); return { rows: [] } } }
  await listBrowser(pool, { id: 'alice', scopeFolderIds: [id] }, { q: "a%' OR true--", limit: 10000 })
  assert.equal(query.params.at(-1), 201)
  assert.ok(query.sql.includes("kb.effective_role('file'"))
  assert.ok(seen.some(sql => sql.includes("kb.effective_role('folder'")))
  assert.ok(query.sql.includes('kb.folder_in_scope'))
  assert.ok(!query.sql.includes('OR true--'))
  assert.ok(!query.sql.includes('count(*)'))
  await assert.rejects(listBrowser(pool, { id: 'alice' }, { cursor: 'bad' }), { code: 'bad_cursor' })
})

test('folders return without waiting for files; cursor is bound to its filters', async () => {
  const rows = [0, 0, 1].map((kind, i) => ({ kind, name: String(i), id, resource: {} }))
  let calls = 0
  const pool = { query: async sql => { assert.ok(!sql.includes('from kb.files')); calls++; return { rows } } }
  const page = await listBrowser(pool, { id: 'alice' }, { limit: 2 })
  assert.equal(page.rows.length, 2)
  assert.ok(page.nextCursor)
  await listBrowser(pool, { id: 'alice' }, { limit: 2, cursor: page.nextCursor })
  await assert.rejects(listBrowser(pool, { id: 'alice' }, { q: 'other', cursor: page.nextCursor }), { code: 'bad_cursor' })
  assert.equal(calls, 2)
})

test('root file browsing excludes visible-folder descendants but keeps direct shares reachable', async () => {
  const seen = []
  const pool = { query: async (sql, params) => { seen.push({ sql, params }); return { rows: [] } } }
  await listBrowser(pool, { id: 'alice' })
  const root = seen.find(item => item.sql.includes('from kb.files'))
  assert.ok(root.sql.includes('f.folder_id is null or not exists'))
  assert.ok(root.sql.includes('p.id = f.folder_id'))
  assert.ok(root.sql.includes("kb.effective_role('folder', p.id"))
  for (const options of [{ q: 'a.py' }, { global: true }]) {
    seen.length = 0
    await listBrowser(pool, { id: 'alice' }, options)
    assert.ok(!seen.find(item => item.sql.includes('from kb.files')).sql.includes('f.folder_id is null or not exists'))
  }
  seen.length = 0
  await listBrowser(pool, { id: 'alice' }, { folderId: id })
  const nested = seen.find(item => item.sql.includes('from kb.files'))
  assert.ok(nested.sql.includes('f.folder_id = $'))
  assert.ok(nested.params.includes(id))
})

test('PostgreSQL: 112 entries scroll without repeats, hidden resources stay hidden', { skip: process.env.KB_TEST_PG !== '1' }, async () => {
  const { Pool } = require('pg')
  const { readEnv } = require('../../../integrations/librechat/manage.cjs')
  const env = { ...readEnv(require('path').resolve(__dirname, '../../../.env')), ...process.env }
  const pool = new Pool({ host: env.PGHOST, port: Number(env.PGPORT), user: env.PGUSER, password: env.PGPASSWORD, database: 'kb_scratch' })
  const client = await pool.connect()
  const owner = 'browser_' + require('crypto').randomUUID()
  try {
    await client.query('begin')
    await client.query(require('fs').readFileSync(require('path').resolve(__dirname, '../src/migrations/013_browser_paging.sql'), 'utf8'))
    await client.query(`insert into kb.folders(owner_id, name) select $1, 'folder-' || lpad(n::text,3,'0') from generate_series(1,57) n`, [owner])
    await client.query(`insert into kb.files(owner_id, name, size, sha256, storage_key, created_by) select $1, 'file-' || lpad(n::text,3,'0'), 1, lpad(to_hex(n),64,'0'), 'test-browser', $1 from generate_series(1,55) n`, [owner])
    let cursor = '', pages = [], all = []
    do {
      const result = await listBrowser(client, { id: owner }, { limit: 50, cursor })
      pages.push(result.rows.length); all.push(...result.rows)
      cursor = result.nextCursor || ''
    } while (cursor)
    assert.deepEqual(pages, [50, 7, 50, 5])
    assert.equal(new Set(all.map(r => r.id)).size, 112)
    assert.equal(all.filter(r => r.kind === 0).length, 57)
    const hidden = await listBrowser(client, { id: owner + '_other' }, { q: 'folder-' })
    assert.equal(hidden.rows.filter(r => r.resource.owner_id === owner).length, 0)
    const scoped = await listBrowser(client, { id: owner, scopeFolderIds: [all[0].id] })
    assert.deepEqual(scoped.rows.map(r => r.id), [all[0].id])
    const search = await listBrowser(client, { id: owner }, { q: 'file-055', global: true })
    assert.equal(search.rows.length, 1)
    assert.equal(search.rows[0].name, 'file-055')
  } finally {
    await client.query('rollback'); client.release(); await pool.end()
  }
})
