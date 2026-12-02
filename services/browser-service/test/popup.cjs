const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const compiler = require('../../../web/node_modules/vue-template-compiler')
const parsed = compiler.parseComponent(fs.readFileSync(require.resolve('../../../web/src/pages/Edit/components/NodeAttachmentPreview.vue'), 'utf8'))
const requests = []
const context = { fetch: (url, options) => { requests.push({ url, ...JSON.parse(options.body) }); return Promise.resolve({ ok: true }) } }
vm.runInNewContext(parsed.script.content.replace(/^import .*$/gm, '').replace('export default', 'component ='), context)
test('closing the browser popup releases its own tab once; minimizing preserves the same handle for resume', () => {
  const component = context.component
  const view = { ...component.data(), ...component.methods, previewMode: 'browser', browserOpenId: 'wcpd-open-00000001' }
  view.browserMinimized = true
  component.watch.visible.call(view, false)
  assert.equal(view.browserOpenId, 'wcpd-open-00000001'); assert.equal(requests.length, 0)
  view.browserMinimized = false
  component.watch.visible.call(view, false)
  assert.equal(view.browserOpenId, '')
  assert.equal(requests[0].url, '/api/browser/tabs/close')
  assert.equal(requests[0].openId, 'wcpd-open-00000001')
  view.resetPreview()
  assert.equal(requests.length, 1)
})
