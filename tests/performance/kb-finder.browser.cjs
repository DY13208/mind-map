const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test, before, after } = require('node:test')
const { createHarness, repo } = require('./engine-harness.cjs')

const kbPath = 'web/src/features/knowledge-base'
const webModules = path.join(repo, 'web/node_modules')
const compiler = require(path.join(webModules, 'vue-template-compiler'))
const less = require(path.join(webModules, 'less'))
const { webkit } = require(path.join(repo, 'simple-mind-map/node_modules/@playwright/test'))

const contents = `
import Vue from 'vue'
import VueRouter from 'vue-router'
import ElementUI from 'element-ui'
import KbFilesTab from './web/src/features/knowledge-base/pages/KbFilesTab.vue'
Vue.use(VueRouter)
Vue.use(ElementUI)
Vue.prototype.$bus = new Vue()
const router = new VueRouter({ mode: 'abstract', routes: [{ path: '/kb/files', component: KbFilesTab }] })
new Vue({ el: '#app', router, render: h => h('router-view') })
router.push('/kb/files' + location.search)
`

const folder = (number, name, parentId) => ({
  id: '10000000-0000-0000-0000-' + String(number).padStart(12, '0'),
  name,
  parentId
})
const department = folder(1, '部门文件', null)
const project = folder(2, '项目归档', department.id)
const contracts = folder(3, '合同资料', project.id)
const signed = folder(4, '已签署', contracts.id)
const alternate = folder(5, '其他归档', null)
const folders = [department, project, contracts, signed, alternate]
const file = (number, name, folderId, content) => ({
  id: '20000000-0000-0000-0000-' + String(number).padStart(12, '0'),
  name,
  folderId,
  content,
  size: Buffer.byteLength(content),
  mimeType: 'text/plain',
  status: 'done'
})
const rootNote = file(1, '首页说明.txt', null, '根目录里的原文内容')
const oldNote = file(2, '旧稿.txt', signed.id, '旧稿的迟到响应')
const newNote = file(3, '定稿.txt', signed.id, '第 4 层目录里的独立原文')
const extraNote = file(4, '根目录备用.txt', null, '返回图标模式之后可打开的文本')
const files = [rootNote, oldNote, newNote, extraNote]
const requests = []
const deferred = new Map()
const fileView = ({ content, ...resource }) => resource

function handleRequest(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (!url.pathname.startsWith('/api/kb/')) return false
  requests.push(url.pathname + url.search)
  const json = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  if (req.method !== 'GET') {
    json(405, { code: 'read_only_fixture' })
    return true
  }
  if (url.pathname === '/api/kb/browser') {
    const parent = url.searchParams.get('folder_id') || null
    const cursor = url.searchParams.get('cursor')
    const childFolders = folders.filter(row => row.parentId === parent)
    const childFiles = files.filter(row => row.folderId === parent)
    // /browser advances from a folder batch into files on a context-bound cursor.
    if (!cursor && childFolders.length) {
      json(200, { items: childFolders.map(resource => ({ kind: 'folder', resource })), nextCursor: 'files:' + (parent || 'root') })
    } else if (cursor && cursor !== 'files:' + (parent || 'root')) {
      json(400, { code: 'bad_cursor' })
    } else {
      json(200, { items: childFiles.map(item => ({ kind: 'file', resource: fileView(item) })), nextCursor: null })
    }
    return true
  }
  if (url.pathname === '/api/kb/folders') {
    const parent = url.searchParams.get('parent_id')
    json(200, { items: folders.filter(row => row.parentId === (parent === 'root' ? null : parent)) })
    return true
  }
  if (url.pathname.startsWith('/api/kb/folders/')) {
    const row = folders.find(item => url.pathname.endsWith('/' + item.id))
    json(row ? 200 : 404, row || { code: 'missing' })
    return true
  }
  if (url.pathname === '/api/kb/files') {
    const parent = url.searchParams.get('folder_id') || null
    json(200, { items: files.filter(row => row.folderId === parent).map(fileView) })
    return true
  }
  const item = files.find(row => url.pathname === '/api/kb/files/' + row.id + '/raw')
  if (!item) {
    json(404, { code: 'missing' })
    return true
  }
  const sendRaw = () => {
    if (res.destroyed) return
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end(item.content)
  }
  const pending = deferred.get(item.id)
  if (!pending) sendRaw()
  else {
    deferred.delete(item.id)
    pending(sendRaw)
  }
  return true
}

async function loadCss() {
  const sources = [
    kbPath + '/components/KbFinderBrowser.vue',
    kbPath + '/components/KbSourcePreview.vue',
    kbPath + '/pages/KbFilesTab.vue',
    'web/src/pages/Edit/components/KnowledgeSourcePreview.vue'
  ]
  const styles = sources.flatMap(source => {
    const file = path.join(repo, source)
    return compiler.parseComponent(fs.readFileSync(file, 'utf8')).styles.map(style =>
      less.render(style.content.replace(/::v-deep\s*\{/g, '& {').replace(/::v-deep/g, ''), { filename: file }))
  })
  return (await Promise.all(styles)).map(style => style.css).join('\n')
}

let harness
let safari

before(async () => {
  const appCss = await loadCss()
  harness = await createHarness({ contents, handleRequest, html: `
    <!doctype html><html><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>${appCss}
        body { margin: 0 }
        .fixture { display: flex; height: 100vh }
      </style></head>
      <body><main class="fixture"><div id="app"></div></main><script src="/fixture.js"></script></body>
    </html>` })
  harness.context.setDefaultTimeout(3500)
})
after(async () => {
  if (safari) await safari.close()
  if (harness) await harness.close()
})

async function openColumns(page, tap) {
  const columnsTab = page.locator('[role="tab"][title="分栏"]')
  await (tap ? columnsTab.tap() : columnsTab.click())
  await page.locator('.finderColumns').waitFor()
}
const row = (page, name) => page.locator('.finderColRow').getByText(name, { exact: true })
const preview = page => page.locator('.finderColumns .finderPreview .knowledge-source-preview')
const dialogs = page => page.locator('.kb-quicklook-window:visible')

async function enterDeepPath(page, tap) {
  for (const folder of [department, project, contracts, signed]) {
    const target = row(page, folder.name)
    await (tap ? target.tap() : target.click())
  }
  await row(page, newNote.name).waitFor()
}

test('single-click shows file contents inside the existing desktop columns', async () => {
  const page = await harness.newPage('/desktop')
  try {
    await openColumns(page)
    if (await row(page, rootNote.name).count() === 0) {
      const more = page.locator('.finderLoadMore')
      if (await more.isVisible()) await more.click()
    }
    await row(page, rootNote.name).click()
    await preview(page).getByText(rootNote.content, { exact: true }).waitFor()
    assert.equal(await dialogs(page).count(), 0)
    const listBox = await row(page, rootNote.name).boundingBox()
    const previewBox = await preview(page).boundingBox()
    assert.ok(previewBox.x >= listBox.x + listBox.width, 'preview belongs in the right pane')
    assert.ok(previewBox.width >= 220 && previewBox.height > 100)
    // Other viewing modes still use the existing explicit open action.
    await page.locator('[role="tab"][title="图标"]').click()
    await page.getByRole('option', { name: new RegExp(extraNote.name) }).dblclick()
    await dialogs(page).getByText(extraNote.content, { exact: true }).waitFor()
  } finally {
    await page.close()
  }
})

test('columns drill into four levels without listing descendant folders at root', async () => {
  const page = await harness.newPage('/nesting')
  try {
    await openColumns(page)
    for (const folder of [project, contracts, signed]) assert.equal(await row(page, folder.name).count(), 0)
    const start = requests.length
    await enterDeepPath(page)
    for (const folder of [department, project, contracts, signed]) {
      assert.ok(requests.slice(start).some(url => new URL(url, 'http://test').searchParams.get('folder_id') === folder.id),
        'direct children must be fetched for ' + folder.name)
    }
    let rawStarted
    const oldResponse = new Promise(resolve => { rawStarted = resolve })
    deferred.set(oldNote.id, rawStarted)
    const [oldRequest] = await Promise.all([
      page.waitForRequest(request => request.url().endsWith(oldNote.id + '/raw')),
      row(page, oldNote.name).click()
    ])
    const replyOld = await oldResponse
    try {
      await row(page, newNote.name).click()
      await preview(page).getByText(newNote.content, { exact: true }).waitFor()
    } finally { replyOld() }
    const staleResponse = await oldRequest.response()
    if (staleResponse) await staleResponse.finished()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await preview(page).getByText(oldNote.content, { exact: true }).count(), 0)
    assert.equal(await preview(page).getByText(newNote.content, { exact: true }).count(), 1)
    await page.getByRole('navigation', { name: '文件夹路径' }).getByRole('button', { name: '全部文件' }).click()
    await row(page, alternate.name).click()
    assert.equal(await preview(page).count(), 0)
    assert.equal(await dialogs(page).count(), 0)
  } finally {
    deferred.delete(oldNote.id)
    await page.close()
  }
})

for (const [label, size] of [
  ['iPad', { width: 820, height: 1180 }],
  ['phone', { width: 390, height: 844 }]
]) {
  test(label + ' touch can open a deep file and leave the inline preview', async () => {
    safari ||= await webkit.launch()
    const context = await safari.newContext({ viewport: size, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    page.setDefaultTimeout(3500)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.goto(harness.baseUrl + '/touch')
      await openColumns(page, true)
      await enterDeepPath(page, true)
      await row(page, newNote.name).tap()
      await preview(page).getByText(newNote.content, { exact: true }).waitFor()
      assert.equal(await dialogs(page).count(), 0)
      const box = await preview(page).boundingBox()
      assert.ok(box.x >= -1 && box.x + box.width <= size.width + 1, 'preview should stay within the touch viewport')
      if (label === 'phone') {
        await page.getByRole('button', { name: '返回当前文件夹' }).tap()
        await row(page, newNote.name).waitFor({ state: 'visible' })
        assert.equal(await preview(page).count(), 0)
      }
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  })
}
