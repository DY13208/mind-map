'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { applyDirect } = require('../bin/collabV2/directApplier')
const { createMemoryStore } = require('../bin/collabV2/directStore')
const fs = require('node:fs')
const vm = require('node:vm')

function source(file) {
  return fs.readFileSync(require.resolve('../src/' + file), 'utf8').replace(/\r\n/g, '\n')
}

function editorMethod(file, name) {
  const code = source(file)
  const start = code.indexOf('  ' + name + '(')
  const end = code.indexOf('\n  }', start) + 4
  const utils = source('utils/index')
  const escape = utils.slice(utils.indexOf('export const htmlEscape ='), utils.indexOf('\n}', utils.indexOf('export const htmlEscape =')) + 2)
  return vm.runInNewContext(escape.replace('export ', '') + '\n;({' + code.slice(start, end) + '})', {
    isUndef: value => value == null || value === '',
    focusInput() {}
  })[name]
}

test('loading a legacy node without a title does not break rich text conversion', () => {
  const convert = editorMethod('plugins/RichText', 'handleDataToRichText')
  const data = { uid: 'a', __fv: { text: 536 } }
  convert(data)
  assert.equal(data.text, '')
  assert.equal(data.__fv.text, 536)
})

for (const [file, name] of [['plugins/RichText', 'showEditText'], ['core/render/TextEdit', 'showEditTextBox']]) {
  test(name + ' opens a missing title as an empty editor', () => {
    const show = editorMethod(file, name)
    const node = {
      getData: () => undefined, hasCustomWidth: () => false,
      style: { merge: () => 14, domText() {} },
      _textData: { node: { attr: key => key === 'data-height' ? 16 : 0 } }
    }
    let opened = false
    const editor = {
      mindMap: {
        opt: { openRealtimeRenderOnNodeTextEdit: true }, view: { scale: 1.5 },
        emit() {}, renderer: { textEdit: { registerTmpShortcut() {} } }
      },
      textEditNode: { style: {} }, textNodePaddingX: 2, textNodePaddingY: 2,
      registerTmpShortcut() {}, addNodeTextStyleToTextEditNode() {}, initQuillEditor() {},
      setQuillContainerMinHeight() {}, setIsShowTextEdit() {}, focus() {},
      beginEditSession() { opened = true }
    }
    show.call(editor, { node, rect: { width: 0, height: 0, top: 0, left: 0 } })
    assert.equal(editor.textEditNode.innerHTML, '')
    assert.equal(opened, true)
    if (name === 'showEditText') assert.equal(editor.textEditNode.style.transform, 'scale(1.5, 1.5)')
  })
}

test('a missing title can be saved using the existing field version', async () => {
  const { createEditSessionManager } = await import('../src/utils/collabEditSession.js')
  const data = { uid: 'a', __fv: { text: 536 }, resetRichText: true }
  const store = createMemoryStore({ a: { isRoot: true, data, children: [] } })
  const manager = createEditSessionManager()
  const { id } = manager.begin({ uid: 'a', fields: ['text', 'richText'], snapshot: { data } })
  const patch = { text: '<p>重新输入</p>', richText: true }
  manager.updateDraft(id, patch)
  assert.ok(manager.validate(id, { data }).ok)
  const payload = { uid: 'a', patch, expected: manager.buildExpected(id) }
  await applyDirect(store, { type: 'node.update', payload }, { version: 537 })
  const saved = (await store.getLive('a')).data
  assert.equal(saved.text, patch.text)
  assert.equal(saved.__fv.text, 537)
})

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
