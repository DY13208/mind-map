'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { applyDirect } = require('../bin/collabV2/directApplier')
const { createMemoryStore } = require('../bin/collabV2/directStore')

function fixture() {
  const data = { uid: 'a', text: '<p>项目</p>', richText: true, __fv: { text: 509 } }
  const store = createMemoryStore({ a: { isRoot: true, data, children: [] } })
  return async fields => {
    const payload = {
      uid: 'a', traceId: 'tr-test', expected: { uid: 'a', '__fv.text': 509 }, ...fields
    }
    const result = await applyDirect(store, { type: 'node.update', payload }, { version: 536 })
    return { result, saved: (await store.getLive('a')).data }
  }
}

test('legacy background sync preserves the title and its version', async () => {
  for (const extra of [{}, { richText: null, fillColor: '#123456' }]) {
    const { result, saved } = await fixture()({ text: null, ...extra })
    assert.equal(saved.text, '<p>项目</p>')
    assert.equal(saved.richText, true)
    assert.equal(saved.__fv.text, 509)
    assert.equal(saved.traceId, undefined)
    assert.equal(saved.fillColor, extra.fillColor)
    assert.equal(result.event.payload.text, saved.text)
    assert.ok(!('text' in result.inversePayload.payload.patch))
  }
})

test('explicit rename, empty string and nested deletion remain valid', async () => {
  for (const text of ['新名称', '']) {
    const { saved } = await fixture()({ text, richText: null })
    assert.equal(saved.text, text)
    assert.equal(saved.richText, undefined)
    assert.equal(saved.__fv.text, 536)
  }
  const { saved } = await fixture()({ patch: { text: null, richText: null } })
  assert.equal(saved.text, undefined)
})
