'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { webcrypto } = require('node:crypto')
const { File } = require('node:buffer')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const Vue = require('vue')

const tick = () => new Promise(resolve => setImmediate(resolve))
const jobId = '4a085e38-d82e-4938-a805-648ec03c8103'
const html = '<!doctype html><html><body>private-file-content</body></html>'
const report = { name: '复盘.html', size: Buffer.byteLength(html), type: 'text/html' }
const request = {
  title: 'D：直播复盘', nodeUid: 'origin-d', autoAttach: true, prepare: async () => 'private-prompt'
}

// 只复用编译结果，重开页面后模块内存从头加载。
const compiled = new Map()
function compile(name) {
  if (!compiled.has(name)) {
    const filename = name.replace(/^@\//, '') + (name.endsWith('.vue') ? '' : '.js')
    const source = fs.readFileSync(path.join(__dirname, '../src', filename), 'utf8')
    const { code } = babel.transformSync(name.endsWith('.vue') ? compiler.parseComponent(source).script.content : source, {
      babelrc: false, configFile: false, plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')]
    })
    compiled.set(name, new Function('require', 'exports', 'window', 'sessionStorage', 'localStorage', 'fetch', 'File', code))
  }
  return compiled.get(name)
}

function storage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
    dump: () => JSON.stringify([...data])
  }
}

// 真正销毁并重建 Vue 面板。只有浏览器存储和模拟的本机 CLI 在页面间保留。
function fixture(t, { locks, submitGate } = {}) {
  const events = new EventTarget()
  const window = {
    location: new URL('https://wcpd.example/edit'), crypto: webcrypto, navigator: { locks },
    sessionStorage: storage(), localStorage: storage(),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events)
  }
  const calls = []
  const writes = []
  const paired = new Set()
  let snapshot = { id: jobId, state: 'running', text: 'private-draft' }
  async function fetch(url, options) {
    const { pathname } = new URL(url)
    calls.push(options.method + ' ' + pathname)
    if (pathname === '/health') return Response.json({
      ok: true, streaming: true, workbuddy: true, interactions: true, reportFile: true, htmlReport: true
    })
    if (pathname === '/jobs') {
      if (submitGate) await submitGate
      return Response.json({ id: jobId, state: 'running' }, { status: 202 })
    }
    if (!snapshot) return Response.json({ error: '任务已过期' }, { status: 404 })
    if (pathname === '/jobs/' + jobId) return Response.json(snapshot)
    if (pathname === '/jobs/' + jobId + '/report') return new Response(html)
    if (pathname === '/jobs/' + jobId + '/stream') {
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from(JSON.stringify(snapshot) + '\n'))
          options.signal.addEventListener('abort', () => controller.close(), { once: true })
        }
      })
      return new Response(body, { headers: { 'content-type': 'application/x-ndjson' } })
    }
    return Response.json({ error: 'unexpected request' }, { status: 404 })
  }
  async function publish(task, markdown, file) {
    writes.push({ key: task.key, room: task.room, nodeUid: task.nodeUid, content: file && await file.text() })
    task.attachmentId = 'attachment-1'
  }
  function mount({ room = 'room-1', owner = 'alice', readonly = false, mapReady = true } = {}) {
    const modules = {
      '@/utils/auth': {
        getCurrentUser: () => ({ id: owner }), onAuthUserChange: () => () => {},
        verifyCliAccount: async id => id === owner
      },
      '@/utils/nodeAttachmentApi': { nodeAttachmentContentUrl: (room, id) => room + '/' + id }
    }
    function load(name) {
      if (modules[name]) return modules[name]
      const exports = {}
      compile(name)(load, exports, window, window.sessionStorage, window.localStorage, fetch, File)
      return (modules[name] = exports)
    }
    if (!paired.has(owner)) {
      load('@/utils/workbuddyCliClient').savePairing(owner, 'test-only-' + owner)
      paired.add(owner)
    }
    const component = load('pages/Edit/components/WorkbuddyCliPanel.vue').default
    const Panel = Vue.extend({ ...component, render: h => h('div') })
    const vm = new Panel({ propsData: { room, readonly, mapReady, publish } }).$mount()
    t.after(() => vm.$destroy())
    return vm
  }
  async function start() {
    const vm = mount()
    await vm.run(request)
    await tick()
    assert.equal(vm.active.id, jobId)
    assert.equal(vm.active.text, 'private-draft')
    const key = vm.active.key
    vm.$destroy()
    return key
  }
  return {
    mount, start, calls, writes,
    update: fields => { snapshot = { id: jobId, ...fields } },
    expire: () => { snapshot = null },
    stored: () => window.sessionStorage.dump() + window.localStorage.dump()
  }
}

test('切页回来继续查看原任务和待审批内容，不重新提交，也不在浏览器存储中保留正文或审批详情', async t => {
  const cli = fixture(t)
  const key = await cli.start()
  cli.update({ state: 'running', progress: '校验报告', permission: { id: 'approval-1', tool: 'Bash', detail: 'private-detail' } })
  const vm = cli.mount()
  await tick()
  await vm.open()
  await tick()
  assert.equal(vm.visible, true)
  assert.equal(vm.active?.key, key)
  assert.equal(vm.active.id, jobId)
  assert.equal(vm.active.progress, '校验报告')
  assert.equal(vm.active.permission.detail, 'private-detail')
  assert.equal(vm.approvalCount, 1)
  vm.dismiss()
  await vm.run(request)
  assert.equal(vm.visible, true)
  assert.equal(vm.tasks.length, 1)
  vm.$destroy()
  assert.deepEqual(cli.calls.filter(call => call.startsWith('POST')), ['POST /jobs'])
  assert.doesNotMatch(cli.stored(), /private-prompt|private-draft|private-detail/)
})

test('离开时完成的 D 节点任务仅挂载一次 HTML，重进导图仍能查看和下载', async t => {
  const cli = fixture(t)
  const key = await cli.start()
  cli.update({ state: 'done', report })
  const vm = cli.mount({ mapReady: false })
  await tick()
  assert.deepEqual(cli.writes, [], '协同数据尚未到达，不能提前插入重复附件')
  vm.mapReady = true
  await tick()
  assert.equal(vm.active?.published, true)
  vm.$destroy()
  const again = cli.mount()
  await tick()
  await again.open()
  await tick()
  assert.equal(again.active?.state, 'done')
  assert.equal(again.active.attachmentName, report.name)
  assert.equal(again.htmlDownload, 'room-1/attachment-1')
  assert.deepEqual(cli.writes, [{ key, room: 'room-1', nodeUid: 'origin-d', content: html }])
  assert.deepEqual(cli.calls.filter(call => call.startsWith('POST')), ['POST /jobs'])
  assert.doesNotMatch(cli.stored(), /private-file-content/)
})

test('其他账号或其他导图不显示、不查询、不挂载原任务', async t => {
  const cli = fixture(t)
  await cli.start()
  cli.update({ state: 'done', report })
  const before = cli.calls.length
  for (const change of [{ room: 'room-2' }, { owner: 'bob' }]) {
    const vm = cli.mount(change)
    await tick()
    assert.equal(vm.tasks.length, 0)
    vm.$destroy()
  }
  assert.deepEqual(cli.calls.slice(before).filter(call => call.includes('/jobs')), [])
  assert.deepEqual(cli.writes, [])
  const original = cli.mount()
  await tick()
  assert.equal(original.active?.id, jobId)
  assert.equal(cli.writes.length, 1)
})

test('返回时只有只读权限，不自动挂载本机完成的报告', async t => {
  const cli = fixture(t)
  await cli.start()
  cli.update({ state: 'done', report })
  const vm = cli.mount({ readonly: true })
  await tick()
  await vm.open()
  await tick()
  assert.deepEqual(cli.writes, [])
  assert.deepEqual(cli.calls.filter(call => call.startsWith('POST')), ['POST /jobs'])
})

test('两个标签页同时恢复同一份报告时只挂一次，均显示同一个附件', async t => {
  const pending = new Map()
  const locks = {
    request(name, write) {
      const next = (pending.get(name) || Promise.resolve()).then(write)
      pending.set(name, next)
      return next
    }
  }
  const cli = fixture(t, { locks })
  await cli.start()
  cli.update({ state: 'done', report })
  const first = cli.mount()
  const second = cli.mount()
  await tick()
  assert.equal(cli.writes.length, 1)
  assert.equal(first.htmlDownload, 'room-1/attachment-1')
  assert.equal(second.htmlDownload, first.htmlDownload)
})

test('CLI 已收到提交而页面先销毁，晚到的编号仍能用于找回', async t => {
  let release
  const submitGate = new Promise(resolve => { release = resolve })
  const cli = fixture(t, { submitGate })
  const original = cli.mount()
  const pending = original.run(request)
  await tick()
  assert.equal(cli.calls.at(-1), 'POST /jobs')
  original.$destroy()
  release()
  await pending
  const restored = cli.mount()
  await tick()
  assert.equal(restored.active?.id, jobId)
  assert.equal(restored.active.text, 'private-draft')
  assert.deepEqual(cli.calls.filter(call => call.startsWith('POST')), ['POST /jobs'])
})

test('提交中切页且在编号返回前已回到原导图，新面板立即接手晚到的任务', async t => {
  let release
  const submitGate = new Promise(resolve => { release = resolve })
  const cli = fixture(t, { submitGate })
  const original = cli.mount()
  const pending = original.run(request)
  await tick()
  original.$destroy()
  const restored = cli.mount()
  assert.equal(restored.tasks.length, 0)
  release()
  await pending
  await tick()
  assert.equal(restored.active?.id, jobId)
  assert.equal(restored.active.text, 'private-draft')
  assert.equal(restored.minimized, true)
  assert.deepEqual(cli.calls.filter(call => call.startsWith('POST')), ['POST /jobs'])
})

test('找回任务遇到 CLI 返回 404，只提示过期并清理索引，不重跑或挂载', async t => {
  const cli = fixture(t)
  await cli.start()
  cli.expire()
  const vm = cli.mount()
  await tick()
  assert.equal(vm.active?.state, 'expired')
  assert.match(vm.active.error, /过期/)
  vm.$destroy()
  const again = cli.mount()
  await tick()
  assert.equal(again.tasks.length, 0)
  assert.deepEqual(cli.writes, [])
  assert.deepEqual(cli.calls.filter(call => call.startsWith('POST')), ['POST /jobs'])
})
