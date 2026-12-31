const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Vue = require('vue')
const compiler = require('vue-template-compiler')
const babel = require('@babel/core')

function createTab(listBrowser) {
  const file = path.join(__dirname, '../src/features/knowledge-base/pages/KbFilesTab.vue')
  const source = compiler.parseComponent(fs.readFileSync(file, 'utf8'))
  const { code } = babel.transformSync(source.script.content, {
    babelrc: false, configFile: false, plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')]
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', code)(name => {
    if (name === '../services/kbApi') return { __esModule: true, default: { listBrowser }, DEFAULT_LIMIT: 50 }
    return {}
  }, mod, mod.exports)
  const { data, methods } = mod.exports.default
  return new Vue({
    data: () => data.call({ $route: { query: {} } }),
    methods
  })
}

const skills = { id: 'skills', name: '技能' }
const finance = { id: 'finance', name: '财务部' }

test('opening a matching folder lists children whose names do not match the search', async () => {
  const vm = createTab(async ({ folderId, q }) => {
    const rows = folderId === 'skills' ? [finance] : [skills]
    return { items: rows.filter(row => row.name.includes(q)).map(resource => ({ kind: 'folder', resource })) }
  })
  vm.q = '技能'
  await vm.load()
  assert.equal(vm.childFolders[0].name, '技能')
  vm.openChildFolder(vm.childFolders[0])
  await vm.$nextTick()
  assert.equal(vm.q, '')
  assert.equal(vm.childFolders[0].name, '财务部')
})

test('navigation cancels pending search but ordinary reload keeps the current search', async () => {
  const calls = []
  const vm = createTab(async ({ folderId, q }) => {
    calls.push([folderId, q])
    return { items: [] }
  })
  vm.q = '技能'
  vm.reload()
  vm.onFinderQuery('技')
  vm.openChildFolder(skills)
  await vm.$nextTick()
  vm.q = '财务'
  vm.stepNav(-1)
  await vm.$nextTick()
  vm.q = '技能'
  vm.stepNav(1)
  await vm.$nextTick()
  vm.q = '财务'
  vm.openPath([])
  await vm.$nextTick()
  await new Promise(resolve => setTimeout(resolve, 350))
  assert.deepEqual(calls, [['', '技能'], ['skills', ''], ['', '技'], ['skills', '财务'], ['', '']])
})

function attachFinder(vm) {
  const el = { scrollTop: 0, scrollLeft: 0 }
  vm.$refs.finder = {
    shown: [], columnEntries: [],
    clearSelection() {},
    primaryScroller: () => el,
    scrollToStart() { el.scrollTop = el.scrollLeft = 0 }
  }
  return el
}

test('back restores the search including later pages and scroll; forward restores the child', async () => {
  const vm = createTab(async ({ folderId, q, cursor }) => {
    if (folderId) return { items: [{ kind: 'folder', resource: finance }] }
    if (!q) return { items: [] }
    assert.equal(q, '技能')
    if (!cursor) return { items: [{ kind: 'file', resource: { id: 'doc', name: '技能说明' } }], nextCursor: 'page2' }
    return { items: [{ kind: 'folder', resource: skills }] }
  })
  const el = attachFinder(vm)
  vm.q = '技能'
  await vm.load()
  await vm.loadMore()
  el.scrollTop = 960
  vm.openPreview(vm.files[0])
  vm.previewVisible = false
  assert.equal(vm.q, '技能')
  assert.equal(el.scrollTop, 960)
  await vm.openChildFolder(skills)
  assert.equal(el.scrollTop, 0)
  el.scrollLeft = 175
  await vm.stepNav(-1)
  assert.equal(vm.q, '技能')
  assert.equal(vm.childFolders[0].name, '技能')
  assert.equal(vm.files[0].name, '技能说明')
  assert.equal(el.scrollTop, 960)
  await vm.stepNav(1)
  assert.equal(vm.folderId, 'skills')
  assert.equal(vm.q, '')
  assert.equal(vm.childFolders[0].name, '财务部')
  assert.equal(el.scrollLeft, 175)
  await vm.openPath([])
  assert.equal(vm.q, '')
  await vm.stepNav(-1)
  await vm.openChildFolder(finance)
  assert.equal(vm.navIndex, vm.navStack.length - 1)
})

test('a slow back request cannot overwrite the folder after forward', async () => {
  let finish
  const vm = createTab(({ folderId }) => folderId
    ? Promise.resolve({ items: [{ kind: 'folder', resource: finance }] })
    : new Promise(resolve => { finish = resolve }))
  vm.q = '技能'
  await vm.openChildFolder(skills)
  const back = vm.stepNav(-1)
  await vm.stepNav(1)
  finish({ items: [{ kind: 'folder', resource: skills }] })
  await back
  assert.equal(vm.folderId, 'skills')
  assert.equal(vm.childFolders[0].name, '财务部')
  assert.equal(vm.q, '')
})

test('if a later page fails during back, keep the first page and let the user retry', async () => {
  let fail = false
  const vm = createTab(async ({ folderId, cursor }) => {
    if (folderId) return { items: [] }
    if (!cursor) return { items: [{ kind: 'folder', resource: skills }], nextCursor: 'next' }
    if (fail) throw new Error('offline')
    return { items: [{ kind: 'file', resource: { id: 'doc', name: '技能说明' } }] }
  })
  vm.q = '技能'
  await vm.load()
  await vm.loadMore()
  await vm.openChildFolder(skills)
  fail = true
  await vm.stepNav(-1)
  assert.equal(vm.error, null)
  assert.equal(vm.moreError, 'offline')
  assert.equal(vm.childFolders[0].name, '技能')
  fail = false
  await vm.loadMore()
  assert.equal(vm.moreError, '')
  assert.equal(vm.files[0].name, '技能说明')
})
