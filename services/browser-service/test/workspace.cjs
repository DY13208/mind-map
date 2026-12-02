const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const compiler = require('../../../web/node_modules/vue-template-compiler')
const source = compiler.parseComponent(fs.readFileSync(require.resolve('../../../web/src/pages/Edit/components/BrowserWorkspace.vue'), 'utf8'))
const timers = []
const context = { AbortController, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length }, clearTimeout() {}, onAuthUserChange() {},
  window: { location: { origin: 'https://wcpd.example' } },
  fetch: async () => ({ ok: true, json: async () => ({ state: 'ready', viewPath: '/browser/view/' }) }) }
vm.runInNewContext(source.script.content.replace(/^import .*$/gm, '').replace('export default', 'component ='), context)
test('startup checks immediately then at 500ms; warm sessions render immediately and use slower liveness checks; failures/destruction stop polling', async () => {
  assert.deepEqual(compiler.compile(source.template.content).errors, [])
  const methods = context.component.methods
  const view = { ...context.component.data(), ...methods, url: 'https://workbuddy.link/' }
  view.state = 'starting'; view.scheduleCheck(0); assert.equal(timers.at(-1).ms, 0)
  view.scheduleCheck(); assert.equal(timers.at(-1).ms, 500)
  view.state = 'ready'; view.scheduleCheck(); assert.equal(timers.at(-1).ms, 2000)
  const previous = timers.length
  view.state = 'failed'; view.scheduleCheck(); assert.equal(timers.length, previous)
  view.state = 'starting'; view._isDestroyed = true; view.scheduleCheck(); assert.equal(timers.length, previous)
  const warm = { ...context.component.data(), ...methods, url: 'https://workbuddy.link/' }
  await warm.open()
  assert.equal(warm.state, 'ready'); assert.equal(timers.at(-1).ms, 2000)
  context.fetch = async () => ({ ok: true, json: async () => ({ state: 'starting', viewPath: '/browser/view/' }) })
  const cold = { ...context.component.data(), ...methods, url: 'https://workbuddy.link/' }
  await cold.open()
  assert.equal(cold.state, 'starting'); assert.equal(timers.at(-1).ms, 0)
  let finishOldCheck
  context.fetch = async path => path === '/api/browser/status'
    ? new Promise(resolve => { finishOldCheck = resolve })
    : ({ ok: true, json: async () => ({ state: 'ready', viewPath: '/browser/view/' }) })
  const pending = cold.checkConnection()
  assert.equal(cold._checking, true)
  await cold.open()
  assert.equal(cold.state, 'ready'); assert.equal(cold._checking, false)
  finishOldCheck({ ok: true, json: async () => ({ state: 'starting' }) })
  await pending
  assert.equal(cold.state, 'ready'); assert.equal(timers.at(-1).ms, 2000)
})
test('the loading cover waits for the actual stream frame; unrelated window messages cannot reveal a black frame', () => {
  const frameWindow = {}, view = { ...context.component.data(), ...context.component.methods, $refs: { streamFrame: { contentWindow: frameWindow } } }
  view.state = 'ready'
  assert.equal(view.streamReady, false)
  view.onStreamMessage({ source: {}, origin: 'https://wcpd.example', data: { type: 'wcpd-browser-stream', ready: true } })
  assert.equal(view.streamReady, false)
  view.onStreamMessage({ source: frameWindow, origin: 'https://evil.example', data: { type: 'wcpd-browser-stream', ready: true } })
  assert.equal(view.streamReady, false)
  view.onStreamMessage({ source: frameWindow, origin: 'https://wcpd.example', data: { type: 'wcpd-browser-stream', ready: true } })
  assert.equal(view.streamReady, true)
  view.onStreamMessage({ source: frameWindow, origin: 'https://wcpd.example', data: { type: 'wcpd-browser-stream', ready: false } })
  assert.equal(view.streamReady, false)
  assert.equal(timers.at(-1).ms, 25000)
})
