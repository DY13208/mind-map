const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const compiler = require('vue-template-compiler')
const { handleApi } = require('../../simple-mind-map/bin/adminMenus')
const read = file => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8')
const defs = read('constants/menuDefs.js').replace(/^export /gm, '')
const { MENU_GROUPS, canOpenMenuPath } = new Function(defs + '\nreturn { MENU_GROUPS, canOpenMenuPath }')()

function panel() {
  const source = compiler.parseComponent(read('pages/ProductShell/AdminMenusPage.vue'))
  assert.deepEqual(compiler.compile(source.template.content).errors, [])
  const pending = []
  const request = (url, options) => new Promise((resolve, reject) => pending.push({ url, options, resolve, reject }))
  const body = source.script.content.replace(/^import .*$/gm, '').replace('export default', 'return')
  const component = new Function('productRequest', 'MENU_GROUPS', body)(request, MENU_GROUPS)
  const vm = { ...component.data(), ...component.methods }
  for (const [key, getter] of Object.entries(component.computed)) {
    Object.defineProperty(vm, key, { get: () => getter.call(vm) })
  }
  return { vm, pending }
}

const a = { userId: 'a', menus: ['kb'] }
const b = { userId: 'b', menus: ['ai'] }

test('late responses cannot change the selected user, draft or write target', async () => {
  const { vm, pending } = panel()
  const first = vm.select(a)
  const second = vm.select(b)
  await vm.save()
  await vm.reset()
  assert.equal(pending.length, 2)
  pending[1].resolve(b)
  await second
  vm.draft.ai = false
  pending[0].resolve(a)
  await first
  assert.equal(vm.current.userId, 'b')
  assert.equal(vm.draft.ai, false)
  const write = vm.save()
  await vm.select(a)
  assert.equal(pending.length, 3)
  assert.equal(pending[2].url, '/api/admin/users/b/menus')
  assert.equal(JSON.parse(pending[2].options.body).menus.ai, false)
  pending[2].resolve({ ...b, menus: [] })
  await write
  assert.equal(vm.current.userId, 'b')
})

test('stale errors are ignored and a failed detail request leaves no editable user', async () => {
  const { vm, pending } = panel()
  const first = vm.select(a)
  const second = vm.select(b)
  pending[0].reject(new Error('stale'))
  await first
  assert.equal(vm.reading, true)
  assert.equal(vm.error, '')
  pending[1].reject(new Error('offline'))
  await second
  assert.equal(vm.current, null)
  await vm.save()
  assert.equal(pending.length, 2)
})

test('super admins are read-only in the list, detail and write API, including WeCom IDs', async () => {
  const db = { async query(sql) {
    if (sql.includes('from wecom_users')) return { rows: [{ user_id: 'a', wecom_userid: 'boss' }] }
    if (sql.includes('from user_menu_overrides')) return { rows: [{ user_id: 'a', menu_key: 'kb', visible: false }] }
    throw new Error('unexpected write')
  } }
  async function call(url, method = 'GET', id = 'root') {
    let result
    await handleApi({ url, method, authUser: { id } }, {}, url, {
      db, isSuperAdminUser: user => user.id === 'root' || user.wecomUserId === 'boss',
      readBody: async () => ({ menus: { kb: false } }),
      sendJson: (_, status, data) => { result = { status, data } }
    })
    return result
  }
  const url = '/api/admin/users/a/menus'
  assert.equal((await call(url, 'GET', 'other')).status, 403)
  assert.equal((await call('/api/admin/menu-matrix')).data.items[0].superAdmin, true)
  const { data } = await call(url)
  assert.equal(data.superAdmin, true)
  assert.ok(data.menus.includes('kb'))
  for (const endpoint of [url, url + '/reset']) {
    assert.equal((await call(endpoint, 'PUT')).data.code, 'TARGET_IS_SUPER_ADMIN')
  }
  const { vm, pending } = panel()
  vm.current = data
  assert.equal(vm.isCurrentSuperAdmin, true)
  await vm.save()
  await vm.reset()
  assert.equal(pending.length, 0)
})

test('hidden menu pages include aliases and nested routes, but exclude public shares and profile', () => {
  const user = { menus: ['favorites'] }
  for (const route of ['/files', '/my-maps/folder/7', '/files/folder/8', '/spaces/3', '/KB/search/',
    '/ai-tools', '/sop', '/cognee', '/mcp-access', '/admin/usage', '/admin/menus', '/admin/workbuddy']) {
    assert.equal(canOpenMenuPath(route, user), false, route)
    assert.equal(canOpenMenuPath(route, { superAdmin: true }), true, route)
  }
  for (const route of ['/files/favorites', '/my-maps/favorites', '/profile', '/kb/s/code', '/node-share/123']) {
    assert.equal(canOpenMenuPath(route, user), true, route)
  }
  assert.equal(canOpenMenuPath('/kb', { menus: ['kb'] }, false), false)
  assert.equal(canOpenMenuPath('/admin/menus', { menus: ['menus'] }), false)
  assert.equal(canOpenMenuPath('/files', { menus: null }), true)
})

test('the shell renders no child view on a denied direct link or after revocation', () => {
  const Vue = require('vue')
  const source = compiler.parseComponent(read('pages/ProductShell/components/ProductShellLayout.vue'))
  const context = {
    mobileViewport: {}, UserAvatar: {}, WcpdLogoMark: {}, ThemeModeToggle: {},
    AccessNotificationTrigger: {}, ProductNavigation: {}, shellTheme: { theme: 'light' },
    window: { matchMedia: () => ({ matches: false }) },
    resolveShellMode: () => 'embed', canOpenMenuPath,
    getCurrentUser: () => ({ menus: [] }),
    onAuthUserChange(fn) { context.update = fn; return () => {} }
  }
  const script = source.script.content.replace(/^import .*$/gm, '').replace('export default', 'return')
  const shell = new Function(...Object.keys(context), script)(...Object.values(context))
  const vm = new Vue({
    ...shell,
    ...compiler.compileToFunctions(source.template.content),
    beforeCreate() {
      this.$bus = { $on() {} }
      this.$route = { path: '/kb/search', name: 'FileKb' }
    }
  })
  function hasView() {
    const containsView = node => node.tag === 'router-view' || (node.children || []).some(containsView)
    return containsView(vm._render())
  }
  assert.equal(hasView(), false)
  context.update({ menus: ['kb'] })
  assert.equal(hasView(), true)
  context.update({ menus: [] })
  assert.equal(hasView(), false)
})
