// The AI Tools shell must hide the redundant chat-upload helper without
// touching LibreChat's native composer attach control.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const sourcePath = path.join(__dirname, '../../web/src/pages/ProductShell/hideRedundantUploadPanel.js')
const source = fs.readFileSync(sourcePath, 'utf8')
const match = /export function hideRedundantUploadPanel\(doc\) \{([\s\S]*)\n\}\s*$/.exec(source)
assert.ok(match, 'hideRedundantUploadPanel export missing')
const hideRedundantUploadPanel = vm.runInNewContext(
  '(function hideRedundantUploadPanel(doc) {' + match[1] + '\n})',
  Object.create(null)
)

function el(tag, text = '', children = []) {
  const node = {
    tagName: tag.toUpperCase(),
    textContent: '',
    dataset: {},
    style: { display: '', setProperty(name, value) { if (name === 'display') this.display = value } },
    children,
    querySelectorAll(selector) {
      const tags = selector.split(',').map(part => part.trim().toUpperCase())
      const out = []
      const walk = current => {
        if (tags.includes(current.tagName)) out.push(current)
        for (const child of current.children || []) walk(child)
      }
      walk(this)
      return out
    }
  }
  node.textContent = text + children.map(child => child.textContent).join('')
  return node
}

const panel = el('section', '', [
  el('button', '选择文件'),
  el('button', '选择文件夹'),
  el('p', '支持多选、拖拽及文件夹。上传只用于聊天；原生附件卡片负责移除附件。'),
  el('button', '根据这些资料生成 WCPD 草案，先不修改。')
])
const composer = el('form', '', [el('button', '+'), el('textarea', '')])
const kb = el('div', '知识库选择文件与选择文件夹入口，不应被误伤')
const body = el('body', '', [composer, panel, kb])
body.parentElement = null
for (const child of body.children) child.parentElement = body
const doc = {
  querySelector: selector => selector === 'form' ? composer : null,
  querySelectorAll: selector => body.querySelectorAll(selector)
}

hideRedundantUploadPanel(doc)
assert.equal(panel.style.display, 'none')
assert.equal(panel.dataset.wcpdHiddenUploadPanel, '1')
assert.equal(composer.style.display, '')
assert.equal(kb.style.display, '')

const aiTools = fs.readFileSync(
  path.join(__dirname, '../../web/src/pages/ProductShell/AiToolsPage.vue'),
  'utf8'
)
assert.ok(aiTools.includes('hideRedundantUploadPanel'))
console.log('hide-upload-panel check passed')
