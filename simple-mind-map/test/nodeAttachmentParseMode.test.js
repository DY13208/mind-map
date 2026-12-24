'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const extract = require('../bin/nodeKnowledge/extract')
const store = require('../bin/nodeKnowledge/store')
const { createCompressedChinesePdf } = require('./helpers/compressedChinesePdf')

function createMemoryDb() {
  const rows = new Map()
  return {
    rows,
    async query(sql, params = []) {
      const text = String(sql).replace(/\s+/g, ' ').trim().toLowerCase()
      if (text.startsWith('create') || text.startsWith('alter')) return { rows: [] }
      if (text.includes('insert into node_attachments')) {
        const row = {
          id: params[0],
          room_key: params[1],
          node_uid: params[2],
          content_hash: params[3],
          file_name: params[4],
          mime_type: params[5],
          byte_size: params[6],
          cos_key: params[7],
          status: params[8],
          error_message: '',
          extracted_text: '',
          extracted_chars: 0,
          source_kind: params[9],
          created_by: params[10],
          created_at: new Date(),
          updated_at: new Date()
        }
        rows.set(row.id, row)
        rows.set(`hash:${row.room_key}:${row.content_hash}`, row)
        return { rows: [row] }
      }
      if (text.startsWith('select status, extracted_text from node_attachments where id = $1')) {
        const row = rows.get(params[0])
        return { rows: row ? [row] : [] }
      }
      if (text.startsWith('update node_attachments set updated_at = now()')) {
        const row = rows.get(params[0])
        if (!row) return { rows: [] }
        row.updated_at = new Date()
        return { rows: [{ id: row.id }] }
      }
      if (text.includes('update node_attachments set')) {
        const row = rows.get(params[0])
        if (!row) return { rows: [] }
        row.status = params[1]
        row.error_message = params[2]
        row.extracted_text = params[3]
        row.extracted_chars = params[4]
        row.updated_at = new Date()
        return { rows: [row] }
      }
      if (text.includes('where room_key = $1 and content_hash = $2')) {
        const row = rows.get(`hash:${params[0]}:${params[1]}`)
        return { rows: row ? [row] : [] }
      }
      if (text.includes('where room_key = $1 and id = $2') || text.includes('where a.room_key = $1 and a.id = $2')) {
        const row = rows.get(params[1])
        if (!row || row.room_key !== params[0]) return { rows: [] }
        if (text.includes('substr(a.extracted_text')) {
          const offset = Number(params[2] || 0)
          const limit = Number(params[3] || 4000)
          return {
            rows: [{
              ...row,
              extracted_chars: String(row.extracted_text || '').length,
              text_slice: String(row.extracted_text || '').slice(offset, offset + limit)
            }]
          }
        }
        return { rows: [row] }
      }
      return { rows: [] }
    }
  }
}

async function waitFor(predicate, timeoutMs = 1000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('timeout')
}

test('compressed Chinese PDF extracts readable text', async () => {
  const pdf = createCompressedChinesePdf('你好世界')
  const result = await extract.extractBuffer(pdf, {
    fileName: '中文.pdf',
    mimeType: 'application/pdf'
  })
  assert.equal(result.status, 'ready')
  assert.match(result.extractedText, /你好世界/)
})

test('garbled PDF text is not stored as ready', async () => {
  const result = await extract.extractBuffer(Buffer.from('%PDF-1.4\n%%EOF'), {
    fileName: 'bad.pdf',
    mimeType: 'application/pdf'
  })
  assert.equal(result.status, 'failed')
  assert.equal(result.extractedText, '')
})

test('auto mode still parses uploads immediately', async () => {
  const previous = process.env.NODE_ATTACHMENT_PARSE_MODE
  process.env.NODE_ATTACHMENT_PARSE_MODE = 'auto'
  try {
    const db = createMemoryDb()
    const saved = await store.createFromBuffer(db, {
      roomKey: 'room-auto',
      buffer: Buffer.from('auto parse text', 'utf8'),
      fileName: 'a.txt',
      mimeType: 'text/plain'
    })
    assert.equal(saved.status, 'ready')
    assert.match(saved.extractedText, /auto parse text/)
  } finally {
    if (previous == null) delete process.env.NODE_ATTACHMENT_PARSE_MODE
    else process.env.NODE_ATTACHMENT_PARSE_MODE = previous
  }
})

test('on_demand upload stores the original file without parsing', async () => {
  const previous = process.env.NODE_ATTACHMENT_PARSE_MODE
  process.env.NODE_ATTACHMENT_PARSE_MODE = 'on_demand'
  const original = extract.extractBuffer
  let calls = 0
  extract.extractBuffer = async (...args) => {
    calls += 1
    return original(...args)
  }
  try {
    const db = createMemoryDb()
    const saved = await store.createFromBuffer(db, {
      roomKey: 'room-demand',
      buffer: Buffer.from('later parse', 'utf8'),
      fileName: 'a.txt',
      mimeType: 'text/plain'
    })
    assert.equal(saved.status, 'pending')
    assert.equal(saved.extractedText, '')
    assert.equal(calls, 0)
  } finally {
    extract.extractBuffer = original
    if (previous == null) delete process.env.NODE_ATTACHMENT_PARSE_MODE
    else process.env.NODE_ATTACHMENT_PARSE_MODE = previous
  }
})

test('on_demand first read starts parse and concurrent reads parse once', async () => {
  const previous = process.env.NODE_ATTACHMENT_PARSE_MODE
  process.env.NODE_ATTACHMENT_PARSE_MODE = 'on_demand'
  const original = extract.extractBuffer
  let calls = 0
  extract.extractBuffer = async (...args) => {
    calls += 1
    await new Promise(resolve => setTimeout(resolve, 80))
    return original(...args)
  }
  try {
    const db = createMemoryDb()
    const saved = await store.createFromBuffer(db, {
      roomKey: 'room-demand',
      buffer: Buffer.from('concurrent parse', 'utf8'),
      fileName: 'a.txt',
      mimeType: 'text/plain'
    })
    const first = await store.getTextSlice(db, 'room-demand', saved.id)
    const second = await store.getTextSlice(db, 'room-demand', saved.id)
    assert.equal(first.attachment.status, 'processing')
    assert.match(String(first.message || first.attachment.errorMessage), /正在解析/)
    assert.equal(second.attachment.status, 'processing')
    await waitFor(async () => {
      const row = await store.getById(db, 'room-demand', saved.id)
      return row && row.status === 'ready'
    })
    assert.equal(calls, 1)
    const ready = await store.getTextSlice(db, 'room-demand', saved.id)
    assert.equal(ready.attachment.status, 'ready')
    assert.match(ready.text, /concurrent parse/)
  } finally {
    extract.extractBuffer = original
    if (previous == null) delete process.env.NODE_ATTACHMENT_PARSE_MODE
    else process.env.NODE_ATTACHMENT_PARSE_MODE = previous
  }
})

test('off mode does not parse and returns a clear hint', async () => {
  const previous = process.env.NODE_ATTACHMENT_PARSE_MODE
  process.env.NODE_ATTACHMENT_PARSE_MODE = 'off'
  const original = extract.extractBuffer
  let calls = 0
  extract.extractBuffer = async (...args) => {
    calls += 1
    return original(...args)
  }
  try {
    const db = createMemoryDb()
    const saved = await store.createFromBuffer(db, {
      roomKey: 'room-off',
      buffer: Buffer.from('should not parse', 'utf8'),
      fileName: 'a.txt',
      mimeType: 'text/plain'
    })
    const slice = await store.getTextSlice(db, 'room-off', saved.id)
    assert.equal(calls, 0)
    assert.equal(slice.attachment.status, 'pending')
    assert.match(String(slice.message || slice.attachment.errorMessage), /解析已关闭/)
  } finally {
    extract.extractBuffer = original
    if (previous == null) delete process.env.NODE_ATTACHMENT_PARSE_MODE
    else process.env.NODE_ATTACHMENT_PARSE_MODE = previous
  }
})

test('approval attachments still parse on upload in on_demand mode', async () => {
  const previous = process.env.NODE_ATTACHMENT_PARSE_MODE
  process.env.NODE_ATTACHMENT_PARSE_MODE = 'on_demand'
  try {
    const db = createMemoryDb()
    const saved = await store.createFromBuffer(db, {
      roomKey: 'approval-request:demo',
      sourceKind: 'approval_request',
      waitExtract: true,
      buffer: Buffer.from('approval text', 'utf8'),
      fileName: 'a.txt',
      mimeType: 'text/plain'
    })
    assert.equal(saved.status, 'ready')
    assert.match(saved.extractedText, /approval text/)
  } finally {
    if (previous == null) delete process.env.NODE_ATTACHMENT_PARSE_MODE
    else process.env.NODE_ATTACHMENT_PARSE_MODE = previous
  }
})

test('failed reparse keeps previously extracted text', async () => {
  const previous = process.env.NODE_ATTACHMENT_PARSE_MODE
  process.env.NODE_ATTACHMENT_PARSE_MODE = 'auto'
  const original = extract.extractBuffer
  try {
    const db = createMemoryDb()
    const saved = await store.createFromBuffer(db, {
      roomKey: 'room-keep',
      buffer: Buffer.from('keep this text', 'utf8'),
      fileName: 'a.txt',
      mimeType: 'text/plain'
    })
    extract.extractBuffer = async () => ({
      status: 'failed',
      extractedText: '',
      errorMessage: 'boom'
    })
    const failed = await store.reextractStored(db, 'room-keep', saved.id)
    const latest = failed && failed.extractedText != null
      ? failed
      : await store.getById(db, 'room-keep', saved.id)
    assert.match(String(latest.extractedText || ''), /keep this text/)
  } finally {
    extract.extractBuffer = original
    if (previous == null) delete process.env.NODE_ATTACHMENT_PARSE_MODE
    else process.env.NODE_ATTACHMENT_PARSE_MODE = previous
  }
})
