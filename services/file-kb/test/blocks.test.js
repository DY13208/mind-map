'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { docToBlocks } = require('../src/structurer/blocks')

test('docToBlocks keeps body reading order for normal documents', () => {
  const doc = {
    body: { children: [{ $ref: '#/texts/0' }, { $ref: '#/texts/1' }] },
    texts: [
      { label: 'text', text: 'first' },
      { label: 'text', text: 'second' }
    ]
  }
  const texts = docToBlocks(doc).map(b => b.text).filter(Boolean)
  assert.deepEqual(texts, ['first', 'second'])
})

test('docToBlocks falls back to ordered texts when body has no text refs', () => {
  const doc = {
    body: { children: [{ $ref: '#/pictures/0' }] },
    pictures: [{ label: 'picture', captions: [], children: [] }],
    texts: [
      { label: 'text', text: '找回单据' },
      { label: 'text', text: '逐行比对' }
    ],
    tables: []
  }
  const blocks = docToBlocks(doc)
  assert.ok(blocks.some(b => b.type === 'picture'))
  const texts = blocks.map(b => String(b.text || '').trim()).filter(Boolean)
  assert.deepEqual(texts, ['找回单据', '逐行比对'])
})

test('docToBlocks does not duplicate texts that the body already references', () => {
  const doc = {
    body: { children: [{ $ref: '#/texts/1' }] },
    pictures: [],
    texts: [
      { label: 'text', text: 'unreferenced' },
      { label: 'text', text: 'referenced' }
    ],
    tables: []
  }
  const texts = docToBlocks(doc).map(b => b.text).filter(Boolean)
  assert.deepEqual(texts, ['referenced'], 'body text wins and the fallback stays off')
})

test('docToBlocks falls back to tables too when the body has no text', () => {
  const doc = {
    body: { children: [] },
    texts: [],
    tables: [
      {
        label: 'table',
        data: {
          table_cells: [
            { text: 'A', start_row_offset_idx: 0, start_col_offset_idx: 0 }
          ]
        }
      }
    ]
  }
  const texts = docToBlocks(doc).map(b => b.text).filter(Boolean)
  assert.deepEqual(texts, ['A'])
})
