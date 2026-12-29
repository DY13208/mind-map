const assert = require('assert')
const {
  DEFAULT_BYTE_LIMIT,
  decodeCursor,
  encodeCursor,
  normalizeName,
  normalizeRequest,
  queryLegacyNodes
} = require('../bin/nodeQuery')

function expectCode(fn, code) {
  assert.throws(fn, err => err && err.code === code)
}

function testNormalizeName() {
  assert.strictEqual(normalizeName('<p>  Alpha&nbsp; Beta </p>'), 'alpha beta')
  assert.strictEqual(normalizeName('<span>项目</span> 计划'), '项目 计划')
}

function testRequestRules() {
  const absolute = normalizeRequest({ scope: 'level', level: 2 })
  assert.strictEqual(absolute.level_mode, 'absolute')
  assert.strictEqual(absolute.page_size, 800)
  assert.strictEqual(absolute.byte_limit, DEFAULT_BYTE_LIMIT)
  assert.strictEqual(DEFAULT_BYTE_LIMIT, 64 * 1024)

  const relative = normalizeRequest({
    scope: 'level',
    level: 1,
    level_mode: 'relative',
    selector: { type: 'path', segments: ['根', '计划'] }
  })
  assert.deepStrictEqual(relative.selector.segments, ['根', '计划'])
  expectCode(
    () => normalizeRequest({ scope: 'level', level: 1, selector: { type: 'uid', value: 'n1' } }),
    'INVALID_QUERY'
  )
  expectCode(
    () => normalizeRequest({ scope: 'subtree' }),
    'MISSING_SELECTOR'
  )
  expectCode(
    () => normalizeRequest({ scope: 'self', selector: { type: 'path', segments: ['根'], match: 'fuzzy' } }),
    'INVALID_SELECTOR'
  )
  expectCode(
    () => normalizeRequest({ scope: 'self', selector: { type: 'uid', value: 'n1' }, include_write_hints: 'true' }),
    'INVALID_QUERY'
  )
  const summary = { scope: 'self', selector: { type: 'uid', value: 'n1' }, projection: 'summary' }
  assert.strictEqual(normalizeRequest(summary).attachment_content, 'metadata')
  expectCode(() => normalizeRequest({ ...summary, projection: 'unknown' }), 'INVALID_QUERY')
  const hintedSummary = normalizeRequest({ ...summary, include_write_hints: true })
  assert.strictEqual(hintedSummary.projection, 'summary')
  assert.strictEqual(hintedSummary.projection_upgraded, false)
  for (const options of [
    { include_subtree_token: true },
    { attachment_content: 'preview' }
  ]) {
    const upgraded = normalizeRequest({ ...summary, ...options })
    assert.strictEqual(upgraded.projection, 'full')
    assert.strictEqual(upgraded.projection_upgraded, true)
  }
  const noteFuzzy = normalizeRequest({
    scope: 'self',
    selector: { type: 'name', value: '统计周期', match: 'fuzzy', search_in: 'note' }
  })
  assert.strictEqual(noteFuzzy.selector.search_in, 'note')
  expectCode(
    () => normalizeRequest({ scope: 'self', selector: { type: 'name', value: '目标', search_in: 'note' } }),
    'INVALID_SELECTOR'
  )
  const batch = normalizeRequest({ scope: 'self', uids: ['n2', 'n1', 'n2'] })
  assert.deepStrictEqual(batch.selector, { type: 'uids', match: 'exact', values: ['n2', 'n1'] })
  const merged = normalizeRequest({
    scope: 'self',
    selector: { type: 'uid', value: 'n1' },
    uids: ['n2', 'n1']
  })
  assert.deepStrictEqual(merged.selector.values, ['n1', 'n2'])
  const alias = normalizeRequest({ scope: 'self', selector: { uids: ['n3'] } })
  assert.deepStrictEqual(alias.selector.values, ['n3'])
}

function testCursorRoundtrip() {
  const encoded = encodeCursor({ v: 1, q: 'fingerprint', version: 7, offset: 3 })
  assert.deepStrictEqual(decodeCursor(encoded), {
    v: 1,
    q: 'fingerprint',
    version: 7,
    offset: 3
  })
  expectCode(() => decodeCursor('not-a-cursor'), 'INVALID_CURSOR')
}

function testLegacyFallbackScopes() {
  const obj = {
    root: { isRoot: true, position: 'a0', data: { uid: 'root', text: '根' }, children: ['other', 'target'] },
    other: { position: 'a0', data: { uid: 'other', text: '无关' }, children: ['other-leaf'] },
    'other-leaf': { position: 'a0', data: { uid: 'other-leaf', text: '无关叶子' }, children: [] },
    target: { position: 'a1', data: { uid: 'target', text: '目标' }, children: ['detail'] },
    detail: { position: 'a0', data: { uid: 'detail', text: '详情' }, children: [] }
  }
  const subtree = queryLegacyNodes(obj, 'legacy', 3, {
    selector: { type: 'path', segments: ['根', '目标'] }, scope: 'subtree'
  })
  assert.deepStrictEqual(subtree.items.map(item => item.uid), ['target', 'detail'])
  assert.ok(subtree.warnings.includes('legacy_snapshot_fallback：该导图尚未建立 room_nodes，已使用兼容快照读取'))
  const level = queryLegacyNodes(obj, 'legacy', 3, {
    scope: 'level', level: 1, level_mode: 'absolute'
  })
  assert.deepStrictEqual(level.items.map(item => item.uid), ['other', 'target'])
  const siblings = queryLegacyNodes(obj, 'legacy', 3, {
    selector: { type: 'uid', value: 'target' }, scope: 'siblings'
  })
  assert.deepStrictEqual(siblings.items.map(item => item.uid), ['other', 'target'])
  const batch = queryLegacyNodes(obj, 'legacy', 3, {
    selector: { type: 'uids', values: ['detail', 'missing', 'other'] }, scope: 'self'
  })
  assert.deepStrictEqual(batch.items.map(item => item.uid), ['detail', 'other'])
  assert.deepStrictEqual(batch.missing_uids, ['missing'])
  assert.strictEqual(batch.returned, 2)
  assert.strictEqual(batch.requested, 3)
  assert.deepStrictEqual(batch.pending_uids, [])
  const noteOnly = queryLegacyNodes({
    ...obj,
    detail: { position: 'a0', data: { uid: 'detail', text: '详情', note: '只出现在备注里的统计周期' }, children: [] }
  }, 'legacy', 3, {
    selector: { type: 'name', value: '统计周期', match: 'fuzzy' }, scope: 'self'
  })
  assert.deepStrictEqual(noteOnly.candidates, [])
  const noteHit = queryLegacyNodes({
    ...obj,
    detail: { position: 'a0', data: { uid: 'detail', text: '详情', note: '只出现在备注里的统计周期' }, children: [] }
  }, 'legacy', 3, {
    selector: { type: 'name', value: '统计周期', match: 'fuzzy', search_in: 'note' }, scope: 'self'
  })
  assert.deepStrictEqual(noteHit.candidates.map(item => item.uid), ['detail'])
  const compat = queryLegacyNodes(obj, 'legacy', 3, {
    scope: 'self',
    selector: { type: 'uid', value: 'target' },
    uids: ['detail', 'other']
  })
  assert.deepStrictEqual(compat.items.map(item => item.uid), ['target', 'detail', 'other'])
  const fuzzy = queryLegacyNodes(obj, 'legacy', 3, {
    selector: { type: 'name', value: '目', match: 'fuzzy' }, scope: 'self'
  })
  assert.strictEqual(fuzzy.match_status, 'candidates')
  assert.deepStrictEqual(fuzzy.candidates.map(item => item.uid), ['target'])
  expectCode(
    () => normalizeRequest({ scope: 'children', selector: { type: 'uids', values: ['target'] } }),
    'INVALID_QUERY'
  )
}

function testLegacyWriteHints() {
  const obj = {
    root: { isRoot: true, data: { uid: 'root', text: '根' }, children: ['target'] },
    target: {
      position: 'a0',
      data: {
        uid: 'target',
        text: '目标',
        note: '备注',
        hyperlink: 'https://example.test',
        hyperlinkTitle: '链接',
        __fv: { text: '12', note: 4, hyperlink: 2 }
      },
      children: []
    }
  }
  const query = { selector: { type: 'uid', value: 'target' }, scope: 'self' }
  const original = queryLegacyNodes(obj, 'legacy', 3, query)
  const disabled = queryLegacyNodes(obj, 'legacy', 3, { ...query, include_write_hints: false })
  assert.deepStrictEqual(disabled, original, 'disabled hints must keep the legacy response unchanged')
  assert.ok(!Object.prototype.hasOwnProperty.call(original.items[0], 'write_hints'))

  const hinted = queryLegacyNodes(obj, 'legacy', 3, { ...query, include_write_hints: true })
  assert.deepStrictEqual(hinted.items[0].write_hints, {
    update: {
      text: { uid: 'target', '__fv.text': 12 },
      note: { uid: 'target', '__fv.note': 4 },
      hyperlink: { uid: 'target', '__fv.hyperlink': 2 },
      knowledgeFiles: { uid: 'target', '__fv.knowledgeFiles': 0 }
    }
  })
  assert.ok(hinted.items[0].data.hyperlinkTitle === '链接')

  const invalid = queryLegacyNodes({
    root: { isRoot: true, data: { uid: 'root', text: '根' }, children: ['bad'] },
    bad: { data: { uid: 'bad', text: '异常', __fv: { text: 'not-a-version' } }, children: [] }
  }, 'legacy', 3, { selector: { type: 'uid', value: 'bad' }, scope: 'self', include_write_hints: true })
  assert.deepStrictEqual(invalid.items[0].write_hints, {
    update: {
      note: { uid: 'bad', '__fv.note': 0 },
      hyperlink: { uid: 'bad', '__fv.hyperlink': 0 },
      knowledgeFiles: { uid: 'bad', '__fv.knowledgeFiles': 0 }
    }
  })
  assert.ok(invalid.warnings.some(warning => warning.includes('text 字段版本异常')))

  const hintedPage = queryLegacyNodes({
    root: { isRoot: true, data: { uid: 'root', text: '根' }, children: ['first', 'second'] },
    first: { position: 'a0', data: { uid: 'first', text: '一', __fv: { text: 1 } }, children: [] },
    second: { position: 'a1', data: { uid: 'second', text: '二', __fv: { text: 2 } }, children: [] }
  }, 'legacy', 3, { selector: { type: 'uid', value: 'root' }, scope: 'children', page_size: 1, include_write_hints: true })
  assert.ok(hintedPage.has_more)
  expectCode(() => queryLegacyNodes({
    root: { isRoot: true, data: { uid: 'root', text: '根' }, children: ['first', 'second'] },
    first: { position: 'a0', data: { uid: 'first', text: '一', __fv: { text: 1 } }, children: [] },
    second: { position: 'a1', data: { uid: 'second', text: '二', __fv: { text: 2 } }, children: [] }
  }, 'legacy', 3, { selector: { type: 'uid', value: 'root' }, scope: 'children', page_size: 1, cursor: hintedPage.next_cursor }), 'INVALID_CURSOR')

  const oldPage = queryLegacyNodes({
    root: { isRoot: true, data: { uid: 'root', text: '根' }, children: ['first', 'second'] },
    first: { position: 'a0', data: { uid: 'first', text: '一' }, children: [] },
    second: { position: 'a1', data: { uid: 'second', text: '二' }, children: [] }
  }, 'legacy', 3, { selector: { type: 'uid', value: 'root' }, scope: 'children', page_size: 1 })
  const explicitDisabledPage = queryLegacyNodes({
    root: { isRoot: true, data: { uid: 'root', text: '根' }, children: ['first', 'second'] },
    first: { position: 'a0', data: { uid: 'first', text: '一' }, children: [] },
    second: { position: 'a1', data: { uid: 'second', text: '二' }, children: [] }
  }, 'legacy', 3, { selector: { type: 'uid', value: 'root' }, scope: 'children', page_size: 1, include_write_hints: false })
  assert.strictEqual(explicitDisabledPage.next_cursor, oldPage.next_cursor, 'false must not change existing cursor fingerprints')

  const large = {
    root: { isRoot: true, data: { uid: 'root', text: '根' }, children: ['large'] },
    large: { data: { uid: 'large', text: '文字'.repeat(6000), __fv: { text: 'bad', note: 'bad', hyperlink: 'bad', knowledgeFiles: 'bad' } }, children: [] }
  }
  const fragmented = queryLegacyNodes(large, 'legacy', 3, {
    selector: { type: 'uid', value: 'large' }, scope: 'self', byte_limit: 4096, include_write_hints: true
  })
  assert.ok(fragmented.items[0].content_fragment, 'large text should use the existing fragment response')
  assert.ok(!fragmented.items[0].write_hints, 'no condition should be emitted for invalid field versions')
  assert.strictEqual(fragmented.warnings.filter(warning => warning.includes('字段版本异常')).length, 4)
  assert.ok(Buffer.byteLength(JSON.stringify(fragmented), 'utf8') <= fragmented.byte_limit,
    'legacy and field-version warnings must remain inside the response byte budget')
}

function testByteBudgetAcrossPages() {
  const root = { data: { text: '根' }, children: [] }
  const tree = { root }
  for (let i = 0; i < 45; i++) {
    const uid = 'child-' + String(i).padStart(2, '0')
    root.children.push(uid)
    tree[uid] = { data: { text: '常规节点😀"\\\n'.repeat(28) }, children: [] }
  }
  const input = { selector: { type: 'uid', value: 'root' }, scope: 'children', byte_limit: 4096 }
  const uids = []
  let cursor
  for (let page = 0; page < root.children.length; page++) {
    const response = queryLegacyNodes(tree, 'legacy', 9, { ...input, cursor })
    assert.ok(Buffer.byteLength(JSON.stringify(response), 'utf8') <= input.byte_limit)
    assert.ok(response.items.every(item => !item.content_fragment))
    uids.push(...response.items.map(item => item.uid))
    if (!response.next_cursor) break
    assert.ok(!decodeCursor(response.next_cursor).fragment)
    cursor = response.next_cursor
  }
  assert.deepStrictEqual(uids, root.children)

  const text = '"\\\n\u0001😀'.repeat(3000)
  tree.large = { data: { text }, children: [] }
  root.children.push('large')
  const largeInput = { selector: { type: 'uid', value: 'large' }, scope: 'self', byte_limit: 8192 }
  let reconstructed = ''
  cursor = undefined
  for (let page = 0; page < 30; page++) {
    const response = queryLegacyNodes(tree, 'legacy', 9, { ...largeInput, cursor })
    assert.ok(Buffer.byteLength(JSON.stringify(response), 'utf8') <= largeInput.byte_limit)
    const fragment = response.items[0]?.content_fragment
    if (!fragment) break
    assert.strictEqual(fragment.offset, reconstructed.length)
    reconstructed += fragment.value
    cursor = response.next_cursor
    if (fragment.complete) break
  }
  assert.strictEqual(reconstructed, text)
}

function createFakeQueryDb(nodeData) {
  const rows = [
    { uid: 'root', parent_uid: null, position: '', data: { uid: 'root', text: '根' }, is_root: true, node_version: 0 },
    { uid: 'target', parent_uid: 'root', position: 'a0', data: { uid: 'target', ...nodeData }, is_root: false, node_version: 1 }
  ]
  const calls = []
  return {
    calls,
    async query(sql, params = []) {
      const statement = String(sql).toLowerCase()
      calls.push({ sql: statement, params })
      if (statement.includes('select version from rooms')) return { rows: [{ version: 9 }] }
      if (statement.includes('with recursive ancestors as')) {
        return { rows: params[1].filter(uid => rows.some(row => row.uid === uid)).map(uid => ({
          target_uid: uid,
          path_parts: uid === 'root' ? ['根'] : ['根', '目标'],
          absolute_depth: uid === 'root' ? 0 : 1,
          has_cycle: false
        })) }
      }
      if (statement.includes('select uid, parent_uid, position, data, is_root, node_version')) {
        return { rows: rows.filter(row => params[1].includes(row.uid)) }
      }
      if (statement.includes("jsonb_build_object('text', data->'text', '__fv', data->'__fv') as data")) {
        return { rows: rows.filter(row => params[1].includes(row.uid)).map(row => ({
          ...row, data: { text: row.data.text, __fv: row.data.__fv }
        })) }
      }
      if (statement.includes("jsonb_build_object('text', data->'text') as data")) {
        return { rows: rows.filter(row => params[1].includes(row.uid)).map(row => ({
          ...row, data: { text: row.data.text }
        })) }
      }
      throw new Error(`Unexpected fake query: ${statement}`)
    }
  }
}

function testLegacySummary() {
  const obj = { root: { isRoot: true, data: { text: '根' }, children: ['n0'] } }
  const longTitle = '😀"\\复杂标题'.repeat(75)
  for (let i = 0; i < 12; i++) {
    obj['n' + i] = {
      children: i === 11 ? [] : ['n' + (i + 1)],
      data: { text: '<span>' + longTitle + '</span>', note: '私有备注', attachmentId: 'test-attachment', __fv: { text: 2 } }
    }
  }
  const query = { selector: { type: 'uid', value: 'n11' }, scope: 'path', byte_limit: 4096 }
  const input = { ...query, projection: 'summary' }
  const first = queryLegacyNodes(obj, 'legacy', 3, input)
  assert.strictEqual(first.projection, 'summary')
  assert.deepStrictEqual(first.omitted_fields, ['data.*(except text)'])
  assert.ok(first.resolved_target.path_truncated)
  assert.ok(Buffer.byteLength(JSON.stringify(first.resolved_target.path)) <= 768)
  assert.ok(first.next_cursor)
  expectCode(() => queryLegacyNodes(obj, 'legacy', 4, { ...input, cursor: first.next_cursor }), 'STALE_CURSOR')
  expectCode(() => queryLegacyNodes(obj, 'legacy', 3, { ...query, cursor: first.next_cursor }), 'INVALID_CURSOR')
  const forged = encodeCursor({ ...decodeCursor(first.next_cursor), fragment: { uid: 'n11', offset: 0 } })
  expectCode(() => queryLegacyNodes(obj, 'legacy', 3, { ...input, cursor: forged }), 'INVALID_CURSOR')

  const uidList = []
  let page = first
  while (page) {
    assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 4096)
    assert.ok(page.items.length)
    for (const item of page.items) {
      uidList.push(item.uid)
      assert.strictEqual(item.text_truncated, item.uid !== 'root')
      assert.deepStrictEqual(Object.keys(item.data), ['text'])
      assert.ok(!item.content_fragment)
      assert.ok(Buffer.byteLength(JSON.stringify(item.path)) <= 768)
      assert.ok(Buffer.byteLength(JSON.stringify(item.data.text)) - 2 <= 256)
      if (item.text_truncated) assert.ok(item.data.text.endsWith('…') && longTitle.startsWith(item.data.text.slice(0, -1)))
    }
    assert.ok(uidList.length <= Object.keys(obj).length, 'summary cursor chain must terminate')
    page = page.next_cursor
      ? queryLegacyNodes(obj, 'legacy', 3, { ...input, cursor: page.next_cursor })
      : null
  }
  assert.deepStrictEqual(uidList, Object.keys(obj))

  const ambiguous = { selector: { type: 'name', value: longTitle }, scope: 'self', projection: 'summary' }
  assert.throws(() => queryLegacyNodes(obj, 'legacy', 3, ambiguous), err =>
    err.code === 'NODE_AMBIGUOUS' &&
    err.candidates.length > 0 &&
    err.candidates.every(candidate => candidate.text_truncated && candidate.path_truncated))

  const fullInput = { ...query, byte_limit: DEFAULT_BYTE_LIMIT, page_size: 1 }
  const full = queryLegacyNodes(obj, 'legacy', 3, fullInput)
  const explicitFull = queryLegacyNodes(obj, 'legacy', 3, { ...fullInput, projection: 'full' })
  assert.deepStrictEqual(explicitFull, full)
}

function testLegacyUidBatchPagination() {
  const obj = { root: { isRoot: true, data: { text: '根' }, children: [] } }
  const values = []
  for (let i = 0; i < 50; i++) {
    const uid = 'batch-' + String(i).padStart(2, '0')
    values.push(uid)
    obj.root.children.push(uid)
    obj[uid] = {
      position: 'a' + String(i).padStart(2, '0'),
      data: { uid, text: '节点' + i, note: '长备注'.repeat(80), __fv: { text: 1, note: 1 } },
      children: []
    }
  }
  const input = {
    selector: { type: 'uids', values },
    scope: 'self',
    include_write_hints: true,
    byte_limit: 4096
  }
  const seen = []
  let cursor
  let pages = 0
  while (pages < 60) {
    const page = queryLegacyNodes(obj, 'legacy', 3, { ...input, cursor })
    pages += 1
    assert.ok(page.items.length > 0, 'uid batch page must not be empty while unread nodes remain')
    assert.strictEqual(page.returned, page.items.length)
    assert.strictEqual(page.requested, 50)
    seen.push(...page.items.map(item => item.uid))
    if (!page.has_more) {
      assert.deepStrictEqual(page.pending_uids, [])
      break
    }
    assert.ok(page.pending_uids.length > 0)
    cursor = page.next_cursor
  }
  assert.deepStrictEqual(seen, values)
  assert.strictEqual(new Set(seen).size, 50)
}

async function testDatabaseSummary() {
  const { queryRoomNodes } = require('../bin/nodeQuery')
  const db = createFakeQueryDb({ text: '<p>短标题</p>', note: '长备注'.repeat(600), attachmentId: 'sample' })
  const input = { selector: { type: 'uid', value: 'target' }, scope: 'self', projection: 'summary' }
  const page = await queryRoomNodes(db, 'test', input)
  assert.deepStrictEqual(page.items[0].data, { text: '短标题' })
  assert.strictEqual(page.items[0].text_truncated, false)
  assert.ok(!page.items[0].path_truncated)
  assert.ok(db.calls.some(call => call.sql.includes("jsonb_build_object('text', data->'text') as data")))
  assert.strictEqual(db.calls.filter(call => call.sql.includes('with recursive ancestors as')).length, 1)
  assert.strictEqual(db.calls.length, 3, 'UID lookup uses one ancestor lookup and one item read after fetching the version')
  await assert.rejects(
    queryRoomNodes(db, 'test', { ...input, selector: { type: 'uid', value: 'missing' } }),
    error => error.code === 'NODE_NOT_FOUND'
  )
}

async function testDatabaseWriteHintsAndFragments() {
  const { queryRoomNodes } = require('../bin/nodeQuery')
  const input = { selector: { type: 'uid', value: 'target' }, scope: 'self' }
  const data = { text: '目标', note: '备注', hyperlink: 'https://example.test', hyperlinkTitle: '标题', __fv: { text: 5, note: 6, hyperlink: 7 } }
  const withoutHintsDb = createFakeQueryDb(data)
  const withoutHints = await queryRoomNodes(withoutHintsDb, 'fake-db-room', input)
  const explicitFalse = await queryRoomNodes(createFakeQueryDb(data), 'fake-db-room', { ...input, include_write_hints: false })
  assert.deepStrictEqual(explicitFalse, withoutHints, 'default database response must remain unchanged')

  const withHintsDb = createFakeQueryDb(data)
  const withHints = await queryRoomNodes(withHintsDb, 'fake-db-room', { ...input, include_write_hints: true })
  const compactHints = await queryRoomNodes(createFakeQueryDb(data), 'fake-db-room', {
    ...input, projection: 'summary', include_write_hints: true
  })
  assert.strictEqual(compactHints.projection, 'summary')
  assert.deepStrictEqual(compactHints.items[0].data, { text: '目标' })
  assert.ok(!Object.prototype.hasOwnProperty.call(compactHints.items[0].data, 'note'))
  assert.deepStrictEqual(compactHints.items[0].write_hints.update.text, { uid: 'target', '__fv.text': 5 })
  assert.ok(!compactHints.warnings.some(warning => warning.includes('已改用 full')))
  assert.deepStrictEqual(withHints.items[0].write_hints.update, {
    text: { uid: 'target', '__fv.text': 5 },
    note: { uid: 'target', '__fv.note': 6 },
    hyperlink: { uid: 'target', '__fv.hyperlink': 7 },
    knowledgeFiles: { uid: 'target', '__fv.knowledgeFiles': 0 }
  })
  assert.strictEqual(withHintsDb.calls.length, withoutHintsDb.calls.length,
    'write hints must not add database queries')

  const longData = { text: '文字'.repeat(6000), __fv: { text: 8 } }
  const longDb = createFakeQueryDb(longData)
  const longInput = { selector: input.selector, scope: 'self', byte_limit: 4096, include_write_hints: true }
  const first = await queryRoomNodes(longDb, 'fake-db-room', longInput)
  assert.ok(first.items[0].content_fragment)
  assert.deepStrictEqual(first.items[0].write_hints.update.text, { uid: 'target', '__fv.text': 8 })
  assert.ok(Buffer.byteLength(JSON.stringify(first), 'utf8') <= first.byte_limit)
  const callsBeforeNextFragment = longDb.calls.length
  const next = await queryRoomNodes(longDb, 'fake-db-room', { ...longInput, cursor: first.next_cursor })
  assert.ok(next.items[0].content_fragment)
  assert.deepStrictEqual(next.items[0].write_hints.update.text, { uid: 'target', '__fv.text': 8 })
  assert.ok(Buffer.byteLength(JSON.stringify(next), 'utf8') <= next.byte_limit)
  assert.strictEqual(longDb.calls.length - callsBeforeNextFragment, callsBeforeNextFragment,
    'fragment continuation must not issue extra queries for write hints')
}

function createFakeFuzzyDb() {
  const rows = [
    { uid: 'root', parent_uid: null, search_name: '根', text: '根' },
    { uid: 'jia', parent_uid: 'root', search_name: '甲方计划', text: '甲方计划' },
    { uid: 'yi', parent_uid: 'root', search_name: '乙方', text: '乙方' }
  ]
  return {
    async query(sql, params = []) {
      const statement = String(sql).toLowerCase()
      if (statement.includes('select version from rooms')) return { rows: [{ version: 3 }] }
      if (statement.includes('search_name %')) return { rows: [] }
      if (statement.includes('room_nodes_search_name_trgm_idx')) return { rows: [{ ready: true }] }
      if (statement.includes('search_name like')) {
        const needle = String(params[1] || '')
        return {
          rows: rows
            .filter(row => row.search_name.includes(needle))
            .map(row => ({ uid: row.uid, parent_uid: row.parent_uid, text: row.text, score: row.search_name === needle ? 1 : 0.6 }))
        }
      }
      if (statement.includes('with recursive ancestors as')) {
        return {
          rows: params[1].map(uid => {
            const row = rows.find(item => item.uid === uid)
            return {
              target_uid: uid,
              path_parts: row && row.parent_uid ? ['根', row.text] : ['根'],
              absolute_depth: row && row.parent_uid ? 1 : 0,
              has_cycle: false
            }
          })
        }
      }
      throw new Error(`Unexpected fake fuzzy query: ${statement}`)
    }
  }
}

async function testShortFuzzyContains() {
  const { queryRoomNodes } = require('../bin/nodeQuery')
  const page = await queryRoomNodes(createFakeFuzzyDb(), 'fake-fuzzy-room', {
    selector: { type: 'name', value: '甲', match: 'fuzzy' },
    scope: 'self'
  })
  assert.strictEqual(page.match_status, 'candidates')
  assert.deepStrictEqual(page.candidates.map(item => item.uid), ['jia'])
  assert.strictEqual(page.candidates[0].text, '甲方计划')
}

async function testMapRefSummaryAndOversizedMetadata() {
  const { queryRoomNodes } = require('../bin/nodeQuery')
  const input = { selector: { type: 'uid', value: 'target' }, scope: 'self' }
  const uidMap = {}
  for (let i = 0; i < 80; i++) uidMap['local-' + i] = 'peer-' + i + '-' + 'x'.repeat(40)
  const summarized = await queryRoomNodes(
    createFakeQueryDb({
      text: '引用节点',
      mapRef: { mapId: 'other-room', nodeId: 'peer-root', type: 'node', uidMap }
    }),
    'fake-db-room',
    input
  )
  assert.deepStrictEqual(summarized.items[0].data.mapRef, {
    mapId: 'other-room',
    nodeId: 'peer-root',
    type: 'node'
  })
  assert.ok(summarized.omitted_fields.includes('data.mapRef(summary)'))
  assert.ok(!JSON.stringify(summarized).includes('peer-0-'))

  const oversized = await queryRoomNodes(
    createFakeQueryDb({
      text: '大字段节点',
      customBlob: 'Z'.repeat(120000)
    }),
    'fake-db-room',
    { ...input, byte_limit: 4096 }
  )
  assert.strictEqual(oversized.items[0].uid, 'target')
  assert.strictEqual(oversized.items[0].data.text, '大字段节点')
  assert.strictEqual(oversized.items[0].metadata_omitted, true)
  assert.ok(!Object.hasOwn(oversized.items[0].data, 'customBlob'))
  assert.ok(oversized.warnings.some(warning => warning.includes('不要用相同参数重试')))
}

async function testAttachmentContentModes() {
  const { queryRoomNodes } = require('../bin/nodeQuery')
  const input = { selector: { type: 'uid', value: 'target' }, scope: 'self' }
  assert.strictEqual(normalizeRequest(input).attachment_content, 'preview')
  assert.strictEqual(normalizeRequest({ ...input, attachment_content: 'metadata' }).attachment_content, 'metadata')
  expectCode(() => normalizeRequest({ ...input, attachment_content: 'full' }), 'INVALID_QUERY')

  const extractedText = '附件正文'.repeat(10000)
  const metadataData = {
    text: '目标', note: '备注', attachmentId: 'attachment-1',
    attachmentName: '需求说明.pdf', attachmentMimeType: 'application/pdf',
    attachmentStatus: 'ready', attachmentError: '', attachmentExtractedText: extractedText,
    __fv: { text: 5, note: 6, attachment: 7 }
  }
  const metadata = await queryRoomNodes(
    createFakeQueryDb(metadataData), 'fake-db-room',
    { ...input, attachment_content: 'metadata', include_write_hints: true }
  )
  const item = metadata.items[0]
  assert.strictEqual(Object.hasOwn(item.data, 'attachmentExtractedText'), false)
  assert.strictEqual(item.data.attachmentId, 'attachment-1')
  assert.strictEqual(item.data.attachmentName, '需求说明.pdf')
  assert.strictEqual(item.data.attachmentStatus, 'ready')
  assert.strictEqual(item.data.note, '备注')
  assert.deepStrictEqual(item.data.__fv, metadataData.__fv)
  assert.deepStrictEqual(item.write_hints.update.text, { uid: 'target', '__fv.text': 5 })
  assert.deepStrictEqual(item.write_hints.update.note, { uid: 'target', '__fv.note': 6 })
  assert.deepStrictEqual(item.write_hints.update.hyperlink, { uid: 'target', '__fv.hyperlink': 0 })
  assert.ok(metadata.omitted_fields.includes('data.attachmentExtractedText'))
  assert.ok(Buffer.byteLength(JSON.stringify(metadata), 'utf8') <= metadata.byte_limit)

  const defaultPreview = await queryRoomNodes(
    createFakeQueryDb({ ...metadataData, attachmentExtractedText: '旧预览' }),
    'fake-db-room', input
  )
  assert.strictEqual(defaultPreview.items[0].data.attachmentExtractedText, '旧预览',
    'omitting the HTTP option must retain the legacy preview response')

  const longInput = { ...input, byte_limit: 4096 }
  const longDb = createFakeQueryDb({
    text: '文字'.repeat(6000),
    attachmentExtractedText: '附件预览'
  })
  const first = await queryRoomNodes(longDb, 'fake-db-room', longInput)
  assert.ok(first.items[0].content_fragment, 'node long-text fragment should remain supported')
  await assert.rejects(
    queryRoomNodes(longDb, 'fake-db-room', {
      ...longInput,
      attachment_content: 'metadata',
      cursor: first.next_cursor
    }),
    error => error && error.code === 'INVALID_CURSOR'
  )
  const next = await queryRoomNodes(longDb, 'fake-db-room', {
    ...longInput,
    cursor: first.next_cursor
  })
  assert.ok(next.items[0].content_fragment)
  assert.strictEqual(next.items[0].data.attachmentExtractedText, '附件预览')
}

testNormalizeName()
testRequestRules()
testCursorRoundtrip()
testLegacyFallbackScopes()
testLegacyWriteHints()
testByteBudgetAcrossPages()
testLegacySummary()
testLegacyUidBatchPagination()
testDatabaseWriteHintsAndFragments()
  .then(testAttachmentContentModes)
  .then(testShortFuzzyContains)
  .then(testMapRefSummaryAndOversizedMetadata)
  .then(testDatabaseSummary)
  .then(() => console.log('nodeQuery tests passed'))
