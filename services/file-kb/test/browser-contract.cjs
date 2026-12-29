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
  assert.ok(root.sql.includes('f.folder_id is null'))
  assert.ok(root.sql.includes('f.folder_id is not null'))
  assert.ok(root.sql.includes('p.id = f.folder_id'))
  assert.ok(root.sql.includes("kb.effective_role('folder', p.id"))
  assert.ok(root.sql.includes('kb.acl'))
  for (const options of [{ q: 'a.py' }, { global: true }]) {
    seen.length = 0
    await listBrowser(pool, { id: 'alice' }, options)
    const sql = seen.find(item => item.sql.includes('from kb.files')).sql
    assert.ok(!sql.includes('f.folder_id is null'))
    assert.ok(!sql.includes('union all'))
  }
  seen.length = 0
  await listBrowser(pool, { id: 'alice' }, { folderId: id })
  const nested = seen.find(item => item.sql.includes('from kb.files'))
  assert.ok(nested.sql.includes('f.folder_id = $'))
  assert.ok(nested.params.includes(id))
})

test('a short folder page advances the cursor into files', async () => {
  const folder = { kind: 0, name: 'alpha', id, resource: {} }
  const file = { kind: 1, name: 'readme', id: '22222222-2222-4222-8222-222222222222', resource: {} }
  const seen = []
  const pool = {
    query: async sql => {
      seen.push(sql)
      if (sql.includes('from kb.files') || sql.includes('kb.files f')) return { rows: [file] }
      return { rows: [folder] }
    }
  }
  const page = await listBrowser(pool, { id: 'alice' }, { limit: 50 })
  assert.equal(page.rows.length, 1)
  assert.equal(page.rows[0].kind, 0)
  assert.ok(page.nextCursor)
  const next = await listBrowser(pool, { id: 'alice' }, { limit: 50, cursor: page.nextCursor })
  assert.equal(next.rows[0].kind, 1)
  assert.ok(seen.some(sql => sql.includes('kb.files')))
  assert.equal(seen.filter(sql => sql.includes('from kb.folders d')).length, 1)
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

    const parent = (await client.query(`insert into kb.folders(owner_id, name) values ($1, 'secret-parent') returning id`, [owner])).rows[0]
    const child = (await client.query(`insert into kb.folders(owner_id, parent_id, name) values ($1, $2, 'shared-child') returning id`, [owner, parent.id])).rows[0]
    const nestedFile = (await client.query(
      `insert into kb.files(owner_id, folder_id, name, size, sha256, storage_key, created_by)
       values ($1, $2, 'shared-nested.txt', 1, $3, 'test-browser-share', $1) returning id`,
      [owner, parent.id, 'a'.repeat(64)]
    )).rows[0]
    const guest = owner + '_guest'
    await client.query(`insert into kb.acl(folder_id, principal_type, principal_id, role, created_by) values ($1, 'user', $2, 'viewer', $3)`, [child.id, guest, owner])
    await client.query(`insert into kb.acl(file_id, principal_type, principal_id, role, created_by) values ($1, 'user', $2, 'viewer', $3)`, [nestedFile.id, guest, owner])
    const guestRoot = await listBrowser(client, { id: guest }, { limit: 50 })
    const guestNames = guestRoot.rows.map(row => row.name)
    assert.ok(guestNames.includes('shared-child'))
    assert.ok(!guestNames.includes('secret-parent'))
    const guestFiles = await listBrowser(client, { id: guest }, { limit: 50, cursor: guestRoot.nextCursor })
    assert.ok(guestFiles.rows.some(row => row.name === 'shared-nested.txt'))
    const ownerRoot = await listBrowser(client, { id: owner }, { limit: 200 })
    assert.ok(ownerRoot.rows.some(row => row.name === 'secret-parent'))
    assert.ok(!ownerRoot.rows.some(row => row.name === 'shared-child'))
    const scopedChild = await listBrowser(client, { id: owner, scopeFolderIds: [child.id] }, { limit: 50 })
    assert.deepEqual(scopedChild.rows.map(row => row.name), ['shared-child'])
  } finally {
    await client.query('rollback'); client.release(); await pool.end()
  }
})
