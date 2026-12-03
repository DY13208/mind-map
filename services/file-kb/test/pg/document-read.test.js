'use strict'
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const test = require('node:test')
const { enabled, setup, makeFile } = require('./helpers')
const { getDocument, readDocument } = require('../../src/read')

test('reads parsed pages with bounded database work and fresh access checks', { skip: !enabled }, async () => {
  const pool = await setup()
  const owner = 'read-' + randomUUID()
  const viewer = 'view-' + randomUUID()
  let fileId, folderId
  try {
    const folder = await pool.query(
      `insert into kb.folders(name, owner_id)
       values ('Read fixture', $1) returning id`, [owner])
    folderId = folder.rows[0].id
    const { file, runId } = await makeFile(pool, { owner })
    fileId = file.id
    await pool.query(
      `update kb.files set folder_id=$2, current_run_id=$3, parse_version=1, status='done'
        where id=$1`, [fileId, folderId, runId])
    const grant = () => pool.query(
      `insert into kb.acl(folder_id, principal_type, principal_id, role, created_by)
       values ($1, 'user', $2, 'viewer', $3)`, [folderId, viewer, owner])
    await grant()
    const fallback = { grid: [['资料', '表格']] }
    const ignored = { grid: [['x'.repeat(50000)]] }
    await pool.query(
      `insert into kb.blocks(file_id, run_id, seq, type, text, data)
       values ($1,$2,0,'text','A😀B',$3), ($1,$2,1,'table','',$4)`,
      [fileId, runId, ignored, fallback])

    const user = { id: viewer, scopeFolderIds: [folderId] }
    const options = { fileId, length: 2 }
    const queries = []
    const db = {
      async query(sql, params) {
        const result = await pool.query(sql, params)
        queries.push(result.rows)
        return result
      }
    }
    const first = await readDocument(db, user, options)
    assert.equal(first.blocks[0].text, 'A')
    assert.equal(queries.length, 3)
    assert.equal(queries[1][0].data, null)
    assert.deepEqual(queries[1][1].data, fallback)

    let cursor = first.next_cursor
    const parts = [...first.blocks]
    for (let pages = 1; cursor; pages++) {
      assert.ok(pages < 30, 'document cursor must reach the final page')
      const page = await readDocument(pool, user, { ...options, cursor })
      parts.push(...page.blocks)
      cursor = page.next_cursor
    }
    assert.equal(parts.map(block => block.text).join(''), 'A😀B' + JSON.stringify(fallback))
    assert.equal((await getDocument(pool, { id: owner }, fileId)).id, fileId)
    for (const [caller, id] of [
      [{ id: owner, scopeFolderIds: [] }, fileId],
      [{ id: 'outsider', superAdmin: true }, fileId],
      [user, 'invalid']
    ]) {
      await assert.rejects(getDocument(pool, caller, id), { status: 404, code: 'missing' })
    }

    async function changeAfterBlocks(sql, params, change) {
      const result = await pool.query(sql, params)
      if (sql.includes('from kb.blocks')) await change()
      return result
    }
    await assert.rejects(readDocument({
      query: (sql, params) => changeAfterBlocks(sql, params, () =>
        pool.query('delete from kb.acl where folder_id=$1', [folderId]))
    }, user, options), { status: 404, code: 'missing' })
    await grant()
    await assert.rejects(readDocument({
      query: (sql, params) => changeAfterBlocks(sql, params, () =>
        pool.query('update kb.files set parse_version=2 where id=$1', [fileId]))
    }, user, options), { status: 409, code: 'parse_changed' })
    await assert.rejects(readDocument(pool, user, { ...options, cursor: first.next_cursor }),
      { status: 409, code: 'parse_changed' })
  } finally {
    if (fileId) await pool.query('delete from kb.files where id=$1', [fileId])
    if (folderId) await pool.query('delete from kb.folders where id=$1', [folderId])
    await pool.end()
  }
})
