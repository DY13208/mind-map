const assert = require('assert')
const crypto = require('crypto')
const storage = require('../bin/storage')

async function expectCode(run, code) {
  await assert.rejects(run, err => err && err.code === code)
}

async function main() {
  await storage.initSchema()
  const pool = storage.getPool()
  const roomKey = `node-query-${crypto.randomUUID()}`
  try {
    await pool.query(
      `insert into rooms(room_key, title, cos_key, version)
       values ($1, 'node query test', $2, 1)`,
      [roomKey, `test/${roomKey}.json`]
    )
    const rows = [
      ['root', null, 'a0', {
        uid: 'root',
        text: '<p>根&nbsp;节点</p>',
        imgMap: { original: 'data:image/png;base64,not-for-mcp' },
        image: 'data:image/png;base64,not-for-mcp'
      }, true],
      ['wide', 'root', 'a0', { uid: 'wide', text: '无关分支' }, false],
      ['wide-leaf', 'wide', 'a0', { uid: 'wide-leaf', text: '无关叶子' }, false],
      ['target', 'root', 'a1', { uid: 'target', text: '<span>目标</span>' }, false],
      ['detail', 'target', 'a0', {
        uid: 'detail', text: '详细信息', note: '只属于目标分支',
        image: 'https://example.invalid/detail.png', imageTitle: '详情图', imageSize: { width: 20, height: 10 }
      }, false],
      ['copy-a', 'root', 'a2', { uid: 'copy-a', text: '重复节点' }, false],
      ['copy-b', 'root', 'a3', { uid: 'copy-b', text: '重复节点' }, false],
      ['note-only', 'root', 'a4', { uid: 'note-only', text: '备注节点', note: '只出现在备注里的统计周期' }, false],
      ['large', 'target', 'a1', {
        uid: 'large', text: 'x'.repeat(30000), attachmentId: 'fixture-test', __fv: { text: 13 }
      }, false]
    ]
    for (const [uid, parentUid, position, data, isRoot] of rows) {
      await pool.query(
        `insert into room_nodes(room_key, uid, parent_uid, position, data, is_root, node_version)
         values ($1, $2, $3, $4, $5::jsonb, $6, 1)`,
        [roomKey, uid, parentUid, position, JSON.stringify(data), isRoot]
      )
    }

    const byPath = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'path', segments: ['根 节点', '目标'] },
      scope: 'subtree',
      page_size: 10
    })
    assert.deepStrictEqual(byPath.items.map(item => item.uid), ['target', 'detail', 'large'])
    assert.strictEqual(byPath.has_more, false)
    assert.ok(!byPath.items.some(item => item.uid === 'wide' || item.uid === 'wide-leaf'))
    assert.strictEqual(byPath.items[1].data.image, 'https://example.invalid/detail.png')
    assert.deepStrictEqual(byPath.items[1].data.imageSize, { width: 20, height: 10 })

    const rootOnly = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'uid', value: 'root' }, scope: 'self'
    })
    assert.ok(!Object.prototype.hasOwnProperty.call(rootOnly.items[0].data, 'imgMap'))
    assert.strictEqual(rootOnly.items[0].data.image, null)
    assert.ok(rootOnly.omitted_fields.includes('data.imgMap'))
    assert.ok(rootOnly.omitted_fields.includes('data.image(base64)'))

    const absolute = await storage.queryRoomNodes(roomKey, {
      scope: 'level', level: 1, level_mode: 'absolute', page_size: 10
    })
    assert.deepStrictEqual(absolute.items.map(item => item.uid), ['wide', 'target', 'copy-a', 'copy-b', 'note-only'])

    const relative = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'uid', value: 'target' },
      scope: 'level', level: 1, level_mode: 'relative', page_size: 10
    })
    assert.deepStrictEqual(relative.items.map(item => item.uid), ['detail', 'large'])
    assert.strictEqual(relative.has_more, false)

    await expectCode(
      () => storage.queryRoomNodes(roomKey, {
        selector: { type: 'name', value: '重复节点' }, scope: 'self'
      }),
      'NODE_AMBIGUOUS'
    )

    const fuzzy = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'name', value: '目标x', match: 'fuzzy' }, scope: 'self'
    })
    assert.strictEqual(fuzzy.match_status, 'candidates')
    assert.ok(fuzzy.candidates.some(item => item.uid === 'target'))
    const titleMiss = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'name', value: '统计周期', match: 'fuzzy' }, scope: 'self'
    })
    assert.deepStrictEqual(titleMiss.candidates, [])
    const noteHit = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'name', value: '统计周期', match: 'fuzzy', search_in: 'note' }, scope: 'self'
    })
    assert.deepStrictEqual(noteHit.candidates.map(item => item.uid), ['note-only'])

    const target = { type: 'uid', value: 'target' }
    for (const [options, uids] of [
      [{ scope: 'self', selector: target }, ['target']],
      [{ scope: 'children', selector: target }, ['detail', 'large']],
      [{ scope: 'subtree', selector: target }, ['target', 'detail', 'large']],
      [{ scope: 'path', selector: target }, ['root', 'target']],
      [{ scope: 'level', selector: target, level: 1, level_mode: 'relative' }, ['detail', 'large']],
      [{ scope: 'level', level: 1 }, ['wide', 'target', 'copy-a', 'copy-b', 'note-only']]
    ]) {
      const summary = await storage.queryRoomNodes(roomKey, { ...options, projection: 'summary', byte_limit: 4096 })
      assert.strictEqual(summary.projection, 'summary')
      assert.strictEqual(summary.has_more, false)
      assert.deepStrictEqual(summary.items.map(item => item.uid), uids)
      assert.ok(summary.items.every(item =>
        Object.keys(item.data).join(',') === 'text' && item.text_truncated === (item.uid === 'large')
      ))
      const large = summary.items.find(item => item.uid === 'large')
      if (large) {
        assert.strictEqual(large.path_truncated, true)
        assert.strictEqual(large.content_fragment, undefined)
      }
    }
    const fuzzySummary = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'name', value: '目标x', match: 'fuzzy' }, scope: 'self', projection: 'summary'
    })
    assert.deepStrictEqual(fuzzySummary.candidates.map(item => item.uid), fuzzy.candidates.map(item => item.uid))
    const pagedSummary = {
      selector: { type: 'path', segments: ['根 节点', '目标'] }, scope: 'subtree', page_size: 2, projection: 'summary'
    }
    const summaryFirst = await storage.queryRoomNodes(roomKey, pagedSummary)
    const summaryNext = await storage.queryRoomNodes(roomKey, { ...pagedSummary, cursor: summaryFirst.next_cursor })
    assert.deepStrictEqual([...summaryFirst.items, ...summaryNext.items].map(item => item.uid), ['target', 'detail', 'large'])
    await expectCode(
      () => storage.queryRoomNodes(roomKey, { ...pagedSummary, cursor: summaryFirst.next_cursor, projection: 'full' }),
      'INVALID_CURSOR'
    )

    await pool.query(
      `update room_nodes
       set data = jsonb_set(data, '{text}', to_jsonb('已重命名目标'::text))
       where room_key = $1 and uid = 'target'`,
      [roomKey]
    )
    const renamed = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'name', value: '已重命名目标' }, scope: 'self'
    })
    assert.strictEqual(renamed.items[0].uid, 'target')

    const first = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'uid', value: 'root' }, scope: 'subtree', page_size: 1
    })
    assert.strictEqual(first.items.length, 1)
    assert.strictEqual(first.has_more, true)
    const second = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'uid', value: 'root' }, scope: 'subtree', page_size: 1, cursor: first.next_cursor
    })
    assert.strictEqual(second.items.length, 1)
    assert.notStrictEqual(second.items[0].uid, first.items[0].uid)

    const batchUids = []
    for (let i = 0; i < 50; i++) {
      const uid = 'batch-' + String(i).padStart(2, '0')
      batchUids.push(uid)
      await pool.query(
        `insert into room_nodes(room_key, uid, parent_uid, position, data, is_root, node_version)
         values ($1, $2, 'root', $3, $4::jsonb, false, 1)`,
        [roomKey, uid, 'b' + String(i).padStart(2, '0'), JSON.stringify({
          uid,
          text: '批量' + i,
          note: '分页备注'.repeat(90),
          __fv: { text: 1, note: 1, hyperlink: 0 }
        })]
      )
    }
    const batchInput = {
      selector: { type: 'uids', values: batchUids },
      scope: 'self',
      include_write_hints: true,
      byte_limit: 65536
    }
    const batchSeen = []
    let batchCursor
    let batchPages = 0
    let firstBatch
    while (batchPages < 10) {
      const page = await storage.queryRoomNodes(roomKey, { ...batchInput, cursor: batchCursor })
      if (!firstBatch) firstBatch = page
      batchPages += 1
      assert.ok(page.items.length > 0, 'uids page must not be empty while pending_uids remain')
      assert.strictEqual(page.returned, page.items.length)
      assert.strictEqual(page.requested, 50)
      batchSeen.push(...page.items.map(item => item.uid))
      if (!page.has_more) {
        assert.deepStrictEqual(page.pending_uids, [])
        break
      }
      assert.ok(page.pending_uids.length > 0)
      batchCursor = page.next_cursor
    }
    assert.ok(firstBatch.has_more, '50 hinted full nodes should exceed one default page')
    assert.deepStrictEqual(batchSeen, batchUids)
    assert.strictEqual(new Set(batchSeen).size, 50)

    const compact = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'uids', values: batchUids },
      scope: 'self',
      projection: 'summary',
      include_write_hints: true
    })
    assert.strictEqual(compact.projection, 'summary')
    assert.strictEqual(compact.has_more, false)
    assert.strictEqual(compact.items.length, 50)
    assert.ok(compact.items.every(item => item.write_hints && item.data.note == null))

    const fragmented = await storage.queryRoomNodes(roomKey, {
      selector: { type: 'uid', value: 'large' }, scope: 'self', byte_limit: 4096
    })
    assert.ok(fragmented.items[0].content_fragment)
    assert.ok(Buffer.byteLength(JSON.stringify(fragmented), 'utf8') <= fragmented.byte_limit)
    assert.strictEqual(fragmented.has_more, true)

    await pool.query('update rooms set version = 2 where room_key = $1', [roomKey])
    await expectCode(
      () => storage.queryRoomNodes(roomKey, {
        selector: { type: 'uid', value: 'root' }, scope: 'subtree', page_size: 1, cursor: first.next_cursor
      }),
      'STALE_CURSOR'
    )
    await expectCode(
      () => storage.queryRoomNodes(roomKey, { ...pagedSummary, cursor: summaryFirst.next_cursor }),
      'STALE_CURSOR'
    )
    console.log('nodeQuery PostgreSQL tests passed')
  } finally {
    await pool.query('delete from rooms where room_key = $1', [roomKey]).catch(() => {})
    await pool.end()
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
