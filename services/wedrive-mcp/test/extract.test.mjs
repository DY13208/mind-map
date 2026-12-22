import test from 'node:test'
import assert from 'node:assert/strict'
import { extractText, sliceText, extensionOf, kindForExt } from '../src/extract.mjs'

test('extension detection prefers filename and falls back to mime', () => {
  assert.equal(extensionOf('报告.DOCX', ''), 'docx')
  assert.equal(extensionOf('', 'application/pdf'), 'pdf')
  assert.equal(kindForExt('xlsx'), 'spreadsheet')
  assert.equal(kindForExt('txt'), 'text')
})

test('plain text and html extraction', async () => {
  const txt = await extractText({ buffer: Buffer.from('你好\nworld'), fileName: 'a.txt' })
  assert.equal(txt.text, '你好\nworld')
  assert.equal(txt.kind, 'text')

  const html = await extractText({ buffer: Buffer.from('<p>Hello</p><p>World &amp; Co</p><script>x()</script>'), fileName: 'a.html' })
  assert.equal(html.text, 'Hello\nWorld & Co')
  assert.equal(html.kind, 'html')
})

test('unknown binary is reported as binary without throwing', async () => {
  const bin = await extractText({ buffer: Buffer.from([0, 1, 2, 3, 0, 255]), fileName: 'x.bin' })
  assert.equal(bin.kind, 'binary')
  assert.equal(bin.text, '')
  assert.ok(bin.note)
})

test('xlsx extraction reads every sheet', async () => {
  const XLSX = (await import('xlsx')).default || (await import('xlsx'))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['名称', '数量'], ['苹果', 3]]), '价格')
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })
  const out = await extractText({ buffer, fileName: '价格测算.xlsx' })
  assert.equal(out.kind, 'spreadsheet')
  assert.match(out.text, /## Sheet: 价格/)
  assert.match(out.text, /苹果,3/)
})

test('pptx extraction reads slide text in order', async () => {
  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  zip.file('ppt/slides/slide2.xml', '<p:sld><a:t>第二页</a:t></p:sld>')
  zip.file('ppt/slides/slide1.xml', '<p:sld><a:t>第一页</a:t><a:t>标题</a:t></p:sld>')
  const buffer = await zip.generateAsync({ type: 'nodebuffer' })
  const out = await extractText({ buffer, fileName: '汇报.pptx' })
  assert.equal(out.kind, 'presentation')
  assert.equal(out.text, '## Slide 1\n第一页\n标题\n\n## Slide 2\n第二页')
})

test('sliceText paginates safely', () => {
  const full = 'abcdefghij'
  assert.deepEqual(sliceText(full, { offset: 0, length: 4 }), {
    text: 'abcd', offset: 0, length: 4, total_chars: 10, truncated: true, next_offset: 4
  })
  assert.deepEqual(sliceText(full, { offset: 8, length: 4 }), {
    text: 'ij', offset: 8, length: 2, total_chars: 10, truncated: false, next_offset: null
  })
  assert.equal(sliceText(full, { offset: 99, length: 4 }).text, '')
  assert.equal(sliceText(full, { offset: 0, length: 999999, maxChars: 5 }).text, 'abcde')
})
