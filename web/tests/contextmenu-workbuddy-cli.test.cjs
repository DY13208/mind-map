const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const Vue = require('vue')

const sfc = compiler.parseComponent(fs.readFileSync(
  path.join(__dirname, '../src/pages/Edit/components/Contextmenu.vue'), 'utf8'
))
assert.deepEqual(compiler.compile(sfc.template.content).errors, [])
const compiled = compiler.compileToFunctions(sfc.template.content)
const { code } = babel.transformSync(sfc.script.content, {
  babelrc: false, configFile: false,
  plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')]
})
const mod = { exports: {} }
new Function('require', 'module', 'exports', 'navigator', code)(name => {
  if (name === 'vuex') return { mapState: () => ({}), mapMutations: () => ({}) }
  if (name === '@/utils/roomLocation') {
    return { roomFromLocation: () => 'room-test', isApprovalPublicationRoom: () => false }
  }
  return {}
}, mod, mod.exports, {})
const menu = mod.exports.default
const node = uid => ({ uid, getData: key => key === 'uid' ? uid : '' })

function fixture(overrides = {}) {
  const events = []
  const warnings = []
  const target = node('target')
  const live = node('target')
  const renderer = { activeNodeList: [node('other')], findNodeByUid: uid => uid === live.uid ? live : null }
  const vm = new Vue({
    ...compiled,
    data: () => ({
      ...menu.data(), isDark: false, isZenMode: false, editable: true, commandExecutor: null,
      type: 'node', isShow: true, node: target, selectedNodes: [target], mindMap: { renderer },
      ...overrides
    }),
    computed: menu.computed,
    methods: { ...menu.methods, $t: key => key }
  })
  vm.$bus = { $emit: (...args) => events.push(args) }
  vm.$message = { warning: text => warnings.push(text) }
  const list = vm._render().children[0]
  const button = list.children.find(item => item.data?.attrs?.['data-testid'] === 'run-node-workbuddy-cli')
  return { vm, events, warnings, live, button, renderer }
}

const single = fixture()
assert.equal(single.button.tag, 'button')
single.button.data.on.click({ stopPropagation() {} })
assert.equal(single.vm.isShow, false)
assert.equal(single.events.length, 1)
assert.equal(single.events[0][0], 'run_node_workbuddy_cli')
assert.equal(single.events[0][1], single.live, '右键节点更新后应传最新实例，不沿用旧对象或其他选区')
single.vm.runNodeCli()
assert.equal(single.events.length, 1)

for (const state of [
  { editable: false }, { isZenMode: true }, { commandExecutor() {} },
  { node: { ...node('summary'), isGeneralization: true } },
  { selectedNodes: [node('target'), node('other')] }, { type: 'svg', node: null, selectedNodes: [] }
]) {
  const blocked = fixture(state)
  assert.equal(blocked.button, undefined)
  blocked.vm.runNodeCli()
  assert.deepEqual(blocked.events, [])
}
const removed = fixture()
removed.renderer.findNodeByUid = () => null
removed.vm.runNodeCli()
assert.equal(removed.events.length, 0)
assert.equal(removed.warnings.length, 1)
console.log('WorkBuddy CLI node menu tests passed')
