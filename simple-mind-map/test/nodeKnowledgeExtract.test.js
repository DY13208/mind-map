'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')

const CONFIG_PATH = require.resolve('../../services/file-kb/src/config')
const CLIENT_PATH = require.resolve('../../services/file-kb/src/docling/client')
const extract = require('../bin/nodeKnowledge/extract')

const OCR_CONFIG = {
  doclingOcr: false,
  doclingOcrMode: 'auto',
  doclingOcrEngine: 'rapidocr',
  doclingOcrLang: [],
  doclingOcrForce: true,
  doclingOcrMinCharsPerPage: 20,
  doclingOcrTextlessPagePct: 60,
  doclingOcrMixedMinPages: 1,
  doclingOcrDocumentTimeoutS: 1800,
  doclingOcrTotalTimeoutMs: 3600000
}

function stubDocling(convertFile) {
  require.cache[CONFIG_PATH] = {
    id: CONFIG_PATH,
    filename: CONFIG_PATH,
    loaded: true,
    exports: { doclingOcrConfig: () => ({ ...OCR_CONFIG }) }
  }
  require.cache[CLIENT_PATH] = {
    id: CLIENT_PATH,
    filename: CLIENT_PATH,
    loaded: true,
    exports: { createDoclingClient: () => ({ convertFile }) }
  }
}

async function extractWith(url, converted) {
  process.env.DOCLING_URL = url
  delete process.env.NODE_KNOWLEDGE_OCR_URL
  stubDocling(async () => converted)
  return extract.extractBuffer(Buffer.from('image-bytes'), {
    fileName: 'poster.png',
    mimeType: 'image/png'
  })
}

test.after(() => {
  delete process.env.DOCLING_URL
  delete process.env.NODE_KNOWLEDGE_OCR_URL
  delete require.cache[CONFIG_PATH]
  delete require.cache[CLIENT_PATH]
})

test('empty Docling image result explains that OCR is disabled', async () => {
  const result = await extractWith('http://docling-test-off', {
    json: { pages: { 1: {} }, texts: [], tables: [], pictures: [{ label: 'picture' }] },
    errors: [],
    ocr: { mode: 'off', fallback: false }
  })
  assert.equal(result.status, 'failed')
  assert.match(result.errorMessage, /Docling 未提取到可检索文字/)
  assert.match(result.errorMessage, /OCR 未启用（KB_DOCLING_OCR_MODE=off）/)
  assert.match(result.errorMessage, /texts=0/)
})

test('empty OCR fallback result says OCR ran but recognized nothing', async () => {
  const result = await extractWith('http://docling-test-empty-ocr', {
    json: { pages: { 1: {} }, texts: [], tables: [], pictures: [{ label: 'picture' }] },
    errors: [],
    ocr: { mode: 'auto', fallback: 'full', ok: true, engine: 'rapidocr', force: true }
  })
  assert.equal(result.status, 'failed')
  assert.match(result.errorMessage, /OCR 已执行但未识别到文字/)
  assert.match(result.errorMessage, /engine=rapidocr/)
})

test('body-less Docling texts are recovered instead of reported as empty', async () => {
  const result = await extractWith('http://docling-test-bodyless', {
    json: {
      body: { children: [{ $ref: '#/pictures/0' }] },
      pictures: [{ label: 'picture', captions: [], children: [] }],
      texts: [{ label: 'text', text: '恢复出的文字' }],
      tables: [],
      pages: { 1: {} }
    },
    errors: [],
    ocr: { mode: 'auto', fallback: false }
  })
  assert.equal(result.status, 'ready')
  assert.match(result.extractedText, /恢复出的文字/)
})
