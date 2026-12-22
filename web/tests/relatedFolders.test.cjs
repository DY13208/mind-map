const test = require('node:test')
const assert = require('node:assert/strict')
const { createDirectoryRuntime, root, room } = require('./helpers/directoryRuntime.cjs')

test('related navigation preserves ancestors and never writes to virtual folders', async t => {
  const base = root + '/src/pages/ProductShell/'
  const runtime = createDirectoryRuntime({ overrides: {
    [base + 'creation-dialogs.less']: {},
    [root + '/src/utils/fileApi.js']: {
      getFileExport: async () => ({ tree: { root: {} } }),
      replaceFileTree: async () => {}
    }
  } })
  t.after(() => runtime.destroy())
  const folders = [
    { id: 'related-f-p', name: '项目', parentId: 'related', virtual: true, canManage: false, itemCount: 1 },
    { id: 'related-f-c', name: '营销', parentId: 'related-f-p', virtual: true, canManage: false, itemCount: 1 }
  ]
  const writes = []
  runtime.services.http.setProductHttp(async (path, options = {}) => {
    const url = new URL(path, 'http://test.invalid')
    if (options.method === 'POST') {
      writes.push(JSON.parse(options.body))
      return { room: room('copy') }
    }
    if (url.searchParams.get('scope') !== 'related') return { list: [], items: [] }
    assert.equal(url.searchParams.has('folderId'), false)
    const leaf = url.searchParams.get('relatedFolder') === 'related-f-c'
    return { relatedFolders: folders, list: leaf ? [room('source')] : [] }
  })
  const component = runtime.load(base + 'FilesPage.vue').default
  for (const [id, names, children] of [
    ['related', ['与我有关'], ['项目']],
    ['related-f-p', ['与我有关', '项目'], ['营销']],
    ['related-f-c', ['与我有关', '项目', '营销'], []]
  ]) {
    const path = '/files/folder/' + id
    const vm = new runtime.Vue({
      ...component, created: [], propsData: { mode: 'folder' },
      beforeCreate() {
        this.$route = { path, fullPath: path, params: { id }, query: {} }
        this.$bus = { $off() {}, $emit() {} }
        this.$message = { success() {}, error: assert.fail }
      }
    })
    try {
      await vm.load()
      assert.equal(vm.error, '')
      assert.deepEqual(vm.folderPath.map(f => f.name), names)
      assert.deepEqual(vm.filteredFolders.map(f => f.name), children)
      assert.equal(vm.canSelectFolder(vm.folder), false)
      assert.equal(vm.rooms.length, children.length ? 0 : 1)
      if (!children.length) await vm.duplicateRoom(vm.rooms[0])
    } finally {
      vm.$destroy()
    }
  }
  assert.deepEqual(writes, [{ title: 'source--副本', folderId: null }])
})
