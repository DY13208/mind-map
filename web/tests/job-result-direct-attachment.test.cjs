/* eslint-env node */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const babel = require('@babel/core')
const { File } = require('node:buffer')

// 用真实的插入命令和协同采集逻辑。只模拟画布、上传响应和协同传输。
function load(file, deps = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, file), 'utf8')
  const { code } = babel.transformSync(source, {
    babelrc: false, configFile: false,
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')]
  })
  const exports = {}
  new Function('require', 'exports', 'document', 'File', code)(
    name => deps[name] || {}, exports, { documentElement: {} }, File
  )
  return exports
}
const engine = '../../simple-mind-map/src/'
const Render = load(engine + 'core/render/Render.js', {
  '../../constants/constant': { CONSTANTS: { LAYOUT: {} } },
  '../../utils': load(engine + 'utils/index.js')
}).default
const Cooperate = load(engine + 'plugins/Cooperate.js', {
  '../utils/collabInsertCollect': require(engine + 'utils/collabInsertCollect.js'),
  '../utils/collabTrace': { createTraceId: () => 'test', collabTrace() {} }
}).default
const api = { maxAttachmentBytes: () => 1024 * 1024 }
const { writeJobResultToMap } = load('../src/utils/jobResultWriter.js', {
  './nodeAttachmentApi': api, './mindmapRunPrompt': load('../src/utils/mindmapRunPrompt.js')
})

function fixture() {
  const make = (uid, text) => {
    const nodeData = { data: { uid, text, expand: false }, children: [] }
    return {
      nodeData, children: [],
      getData: key => nodeData.data[key],
      setData: patch => Object.assign(nodeData.data, patch)
    }
  }
  const d = make('d', '【D：运行测试】')
  const other = make('other', '【D：运行测试】')
  const previous = { data: { uid: 'previous', text: '已有附件', attachmentId: 'old' } }
  d.nodeData.children.push(previous)
  const nodes = new Map([['d', d], ['other', other]])
  const rows = []
  const uploads = []
  const map = {
    opt: {}, command: {}, render() {},
    execCommand(command, ...args) {
      assert.equal(command, 'INSERT_MULTI_CHILD_NODE')
      assert.deepEqual(args[2], { preserveView: true })
      map.cooperate.onBeforeExecCommand(command, ...args)
      map.renderer.insertMultiChildNode(...args)
      for (const row of map.cooperate.collectV2CommandInsertRecords()) {
        rows.push(map.cooperate.v2InsertPayload(row))
      }
    }
  }
  map.renderer = Object.assign(Object.create(Render.prototype), {
    mindMap: map, activeNodeList: [other], findNodeByUid: uid => nodes.get(uid)
  })
  map.cooperate = Object.assign(Object.create(Cooperate.prototype), {
    mindMap: map, httpCollabMode: true, collabV2Adapter: {},
    isPersistAcked: () => false, isTombstonedUid: () => false, isGeneralizationUid: () => false
  })
  api.uploadNodeAttachment = async (roomKey, body) => {
    uploads.push({ roomKey, ...body })
    return { attachment: { roomKey, id: 'att-' + body.nodeUid, status: 'pending' } }
  }
  const direct = { uid: 'job-1', fileName: '测试输出.md', check() {} }
  const write = (markdown = '本次输出', overrides = {}) => writeJobResultToMap({
    mindMap: map, roomKey: 'room', nodeUid: 'd', markdown, directAttachment: { ...direct, ...overrides }
  })
  return { d, other, previous, map, nodes, write, rows, uploads }
}

function partialMap() {
  const f = fixture()
  const { d, other, map, nodes } = f
  nodes.delete('d')
  const branch = { data: { uid: 'branch', expand: false }, children: [] }
  map.renderer.renderTree = {
    data: { uid: 'root', expand: true }, children: [branch, other.nodeData]
  }
  map.cooperate.httpRoomKey = 'room'
  map.cooperate.httpFetchLocate = async (uid, options) => {
    assert.equal(uid, 'd')
    assert.equal(options.priority, 'low')
    return { ancestors: ['root', 'branch', 'd'] }
  }
  map.cooperate.hydrateNodeData = async tree => {
    if (tree === branch) branch.children.push(d.nodeData)
  }
  map.emit = (name, event) => {
    assert.equal(name, 'personal_expand_change')
    assert.deepEqual(event, { source: 'reveal' })
  }
  map.renderer.waitForRender = async () => {
    assert.equal(branch.data.expand, true)
    nodes.set('d', d)
  }
  return { ...f, branch, restore: (overrides = {}) => f.write('已生成', { restored: true, ...overrides }) }
}

test('恢复任务只加载原 D 路径，临时展开祖先，保留选区并按相同 UID 去重', async () => {
  const { d, other, map, branch, rows, uploads, restore, write } = partialMap()
  await assert.rejects(write(), /原 D 节点/)
  assert.equal(branch.children.length, 0)
  const file = new File(['<html></html>'], '原件.html', { type: 'text/html' })
  const first = await restore({ file })
  assert.equal(first.attachmentId, 'att-job-1')
  assert.equal((await restore({ file })).attachmentId, first.attachmentId)
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].file, file)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].parent, 'd')
  assert.equal(d.getData('expand'), false)
  assert.equal(other.getData('expand'), false)
  assert.deepEqual(map.renderer.activeNodeList, [other])
})

test('已挂载的附件藏在折叠分支时直接确认，未重新展开或上传', async () => {
  const { d, branch, rows, uploads, restore } = partialMap()
  d.nodeData.children.push({ data: { uid: 'job-1', attachmentId: 'saved', attachmentName: '报告.html' } })
  const out = await restore()
  assert.equal(out.attachmentId, 'saved')
  assert.equal(out.nodes, 0)
  assert.equal(branch.data.expand, false)
  assert.equal(uploads.length, 0)
  assert.equal(rows.length, 0)
})

test('恢复中切图、账号切换、权限撤销以及节点已删除时终止挂载', async () => {
  const { map, branch, restore, rows, uploads } = partialMap()
  map.cooperate.httpRoomKey = 'other'
  await assert.rejects(restore(), /原导图/)
  assert.equal(branch.children.length, 0)
  map.cooperate.httpRoomKey = 'room'
  await assert.rejects(restore({ check() {
    if (branch.children.length) throw new Error('账号已切换')
  } }), /账号已切换/)
  assert.equal(branch.data.expand, false)
  map.cooperate.isTombstonedUid = uid => uid === 'job-1'
  await assert.rejects(restore(), /已删除/)
  map.cooperate.isTombstonedUid = () => false
  map.renderer.waitForRender = async () => { map.opt.readonly = true }
  await assert.rejects(restore(), /只读/)
  assert.equal(uploads.length, 0)
  assert.equal(rows.length, 0)
})

test('恢复时遇到类型变化、附件已移到其他隐藏分支或查无原节点，不重建结果', async () => {
  const { d, other, map, restore, branch, uploads, rows } = partialMap()
  d.setData({ text: 'P：已改计划' })
  await assert.rejects(restore(), /原 D 节点/)
  d.setData({ text: 'D：已改名' })
  other.nodeData.children.push({ data: { uid: 'job-1', attachmentId: 'moved' } })
  await assert.rejects(restore(), /已移动/)
  branch.children = []
  map.cooperate.httpFetchLocate = async () => null
  await assert.rejects(restore(), /原 D 节点/)
  assert.equal(branch.data.expand, false)
  assert.equal(uploads.length, 0)
  assert.equal(rows.length, 0)
})

test('D 节点自动挂载完整 Markdown，选区在另一个同名分支时 V2 仍提交正确父级和附件', async () => {
  const { d, other, previous, map, write, rows, uploads } = fixture()
  const markdown = '# 报告\n' + '中文'.repeat(7000) + '\n结尾'
  const out = await write(markdown)
  assert.deepEqual(out.insertedUids, ['job-1'])
  assert.deepEqual(out.ensuredUids, ['d', 'job-1'])
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].roomKey, 'room')
  assert.equal(uploads[0].nodeUid, 'job-1')
  assert.equal(uploads[0].fileName, '测试输出.md')
  assert.equal(uploads[0].mimeType, 'text/markdown')
  assert.equal(uploads[0].sourceKind, 'attachment')
  assert.equal(await uploads[0].file.text(), markdown)
  assert.equal(d.nodeData.children[0], previous)
  assert.equal(previous.data.attachmentId, 'old')
  assert.equal(d.nodeData.children.length, 2)
  assert.equal(other.nodeData.children.length, 0)
  assert.deepEqual(map.renderer.activeNodeList, [other])
  assert.equal(rows.length, 1)
  const [row] = rows
  assert.equal(row.parent, 'd')
  assert.equal(row.index, 1)
  assert.equal(row.uid, 'job-1')
  assert.match(row.text, /^运行输出 · \d\d-\d\d \d\d:\d\d · 运行结果\.md$/)
  assert.equal(row.data.attachmentId, 'att-job-1')
  assert.equal(row.data.attachmentName, '测试输出.md')
  assert.equal(row.data.attachmentStatus, 'pending')
  assert.equal(row.data.attachmentExtractedText, markdown.slice(0, 12000))
  assert.equal(row.data.note, undefined)
  assert.deepEqual(d.nodeData.children[1].children, [])
  assert.deepEqual((await write(markdown)).insertedUids, ['job-1'])
  assert.equal(uploads.length, 1)
  assert.equal(rows.length, 1)
  await write('第二份同名结果', { uid: 'job-2' })
  assert.deepEqual(rows.map(item => item.data.attachmentId), ['att-job-1', 'att-job-2'])
  assert.equal(d.nodeData.children[1].data.attachmentExtractedText, markdown.slice(0, 12000))
})

test('有报告文件时上传原件，节点的后续任务上下文取自最终回答', async () => {
  const { write, rows, uploads } = fixture()
  const file = new File([Uint8Array.of(1, 2, 3, 4)], '结果.pdf', { type: 'application/pdf' })
  await write('报告要点', { file })
  assert.equal(uploads[0].file, file)
  assert.equal(uploads[0].fileName, '结果.pdf')
  assert.match(rows[0].text, / · 结果\.pdf$/)
  assert.equal(rows[0].data.attachmentName, '结果.pdf')
  assert.equal(rows[0].data.attachmentMimeType, 'application/pdf')
  assert.equal(rows[0].data.attachmentExtractedText, '报告要点')
})

test('长文件名只显示纯文本基名和后缀，空选区与懒加载均能向原父节点追加', async () => {
  const { map, d, write, rows } = fixture()
  map.renderer.activeNodeList = []
  d.setData({ childCount: 2 })
  map.cooperate.hydrateFromHttp = async parent => {
    parent.nodeData.children.push({ data: { uid: 'late', text: '已存在的其他文件' } })
  }
  const name = '目录/<b>&\u202e' + '示例'.repeat(40) + '.xlsx'
  await write('报告摘要', { file: new File(['test'], name) })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].index, 2)
  assert.doesNotMatch(rows[0].text, /目录|[<>&\u202e]/)
  assert.match(rows[0].text, /….*\.xlsx$/)
  assert.ok(rows[0].text.length < 80)
  assert.deepEqual(map.renderer.activeNodeList, [])
})

test('先检查房间、权限、D 类型和子节点冲突，原位置失效时不回退到其他选区', async () => {
  const { d, map, write, nodes, uploads, rows } = fixture()
  await assert.rejects(write('', {}), /没有可挂载/)
  await assert.rejects(write('内容', { check() { throw new Error('账号已变化') } }), /账号已变化/)
  map.opt.readonly = true
  await assert.rejects(write(), /只读/)
  map.opt.readonly = false
  await assert.rejects(write('内容', { uid: 'other' }), /已移动/)
  d.setData({ text: 'D1: 普通节点' })
  await assert.rejects(write(), /原 D 节点/)
  nodes.delete('d')
  await assert.rejects(write(), /原 D 节点/)
  assert.equal(uploads.length, 0)
  assert.equal(rows.length, 0)
})

test('上传失败、服务端没有返回有效附件或上传期间落点变化均不插空节点', async () => {
  const { d, nodes, write, rows, map } = fixture()
  api.uploadNodeAttachment = async () => { throw new Error('上传失败') }
  await assert.rejects(write(), /上传失败/)
  for (const attachment of [{}, { id: 'foreign', roomKey: 'elsewhere' }]) {
    api.uploadNodeAttachment = async () => ({ attachment })
    await assert.rejects(write(), /附件 ID/)
  }
  let sessionValid = true
  api.uploadNodeAttachment = async () => {
    sessionValid = false
    return { attachment: { id: 'test' } }
  }
  await assert.rejects(write('内容', {
    check() { if (!sessionValid) throw new Error('房间已切换') }
  }), /房间已切换/)
  api.uploadNodeAttachment = async () => {
    map.opt.readonly = true
    return { attachment: { id: 'test' } }
  }
  await assert.rejects(write(), /只读/)
  map.opt.readonly = false
  api.uploadNodeAttachment = async () => {
    nodes.delete('d')
    return { attachment: { id: 'test' } }
  }
  await assert.rejects(write(), /原 D 节点/)
  assert.equal(rows.length, 0)
  assert.equal(d.nodeData.children.length, 1)
})

test('上传后同一 UID 已被占用，或者插入时丢失附件引用，拒绝覆盖且不报成功', async () => {
  const { d, write, rows, map } = fixture()
  const saved = { uid: 'job-1', text: '用户已有的文件', attachmentId: 'other', attachmentName: '原件.pdf' }
  api.uploadNodeAttachment = async () => {
    d.nodeData.children.push({ data: saved })
    return { attachment: { id: 'test' } }
  }
  await assert.rejects(write(), /已被修改/)
  assert.equal(rows.length, 0)
  assert.equal(d.nodeData.children[1].data.attachmentId, 'other')
  api.uploadNodeAttachment = async () => ({ attachment: { id: 'test' } })
  map.execCommand = () => {
    d.nodeData.children.push({ data: { uid: 'job-2', text: '引用未保存' } })
  }
  await assert.rejects(write('第二次', { uid: 'job-2' }), /未正确挂载/)
})
