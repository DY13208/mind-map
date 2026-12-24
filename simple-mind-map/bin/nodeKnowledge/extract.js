const JSZip = require('jszip')
const { kindOf, normalizeMime, MAX_EXTRACT_CHARS } = require('./limits')
const fs = require('fs')
const path = require('path')
const { AsyncLocalStorage } = require('node:async_hooks')
const extractionLimits = new AsyncLocalStorage()

const DOCLING_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp'])
const doclingRuntimes = new Map()
const APPROVAL_OCR_TIMEOUT_MS = 60 * 1000

function doclingUrl(sourceKind) {
  const approvalUrl = sourceKind === 'approval_request'
    ? String(process.env.APPROVAL_ATTACHMENT_DOCLING_URL || '').trim()
    : ''
  const generalUrl = String(process.env.NODE_KNOWLEDGE_OCR_URL || '').trim()
    ? ''
    : String(process.env.DOCLING_URL || '').trim()
  return (approvalUrl || generalUrl).replace(/\/+$/, '')
}

function shouldUseDocling(fileName, mimeType = '', sourceKind) {
  if (!doclingUrl(sourceKind)) return false
  const kind = kindOf(fileName, normalizeMime(mimeType, fileName))
  if (kind === 'pdf') return true
  const ext = path.extname(String(fileName || '')).toLowerCase().slice(1)
  return kind === 'image' && DOCLING_IMAGE_EXTENSIONS.has(ext)
}

function getDoclingRuntime(baseUrl) {
  if (doclingRuntimes.has(baseUrl)) return doclingRuntimes.get(baseUrl)
  const { doclingOcrConfig } = require('../../../services/file-kb/src/config')
  const { createDoclingClient } = require('../../../services/file-kb/src/docling/client')
  const settings = doclingOcrConfig(process.env)
  const runtime = {
    client: createDoclingClient({
      baseUrl,
      apiKey: String(process.env.DOCLING_API_KEY || ''),
      ocrMode: settings.doclingOcrMode,
      ocrEngine: settings.doclingOcrEngine,
      ocrLang: settings.doclingOcrLang,
      ocrForce: settings.doclingOcrForce,
      ocrMinCharsPerPage: settings.doclingOcrMinCharsPerPage,
      ocrTextlessPageRatio: settings.doclingOcrTextlessPagePct / 100,
      ocrMixedMinPages: settings.doclingOcrMixedMinPages,
      ocrDocumentTimeoutS: settings.doclingOcrDocumentTimeoutS,
      ocrTotalTimeoutMs: settings.doclingOcrTotalTimeoutMs,
      totalTimeoutMs: Number(process.env.KB_DOCLING_TOTAL_TIMEOUT_MS) || 30 * 60 * 1000,
      log: message => console.info('[nodeKnowledge]', message.replace(/^\[file-kb-worker\] /, 'Docling '))
    }),
    docToBlocks: require('../../../services/file-kb/src/structurer/blocks').docToBlocks
  }
  doclingRuntimes.set(baseUrl, runtime)
  return runtime
}

function clip(text, max = extractionLimits.getStore()?.maxChars || MAX_EXTRACT_CHARS) {
  const value = String(text || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .trim()
  if (value.length <= max) return value
  const context = extractionLimits.getStore()
  if (context) context.truncated = true
  return value.slice(0, Math.max(0, max - 1)) + '…'
}

function decodeTextBuffer(buffer) {
  let text = buffer.toString('utf8')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  // Reject buffers that look mostly binary.
  const sample = text.slice(0, 4000)
  const bad = (sample.match(/[^\x09\x0a\x0d\x20-\x7e\u0080-\uFFFF]/g) || [])
    .length
  if (bad > sample.length * 0.3) {
    const err = new Error('文本文件包含过多二进制内容')
    err.code = 'BINARY_TEXT'
    throw err
  }
  return clip(text)
}

function stripXml(xml) {
  return String(xml || '')
    .replace(/<w:tab[^/]*\/>/g, '\t')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

async function extractDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer)
  const doc = zip.file('word/document.xml')
  if (!doc) {
    const err = new Error('DOCX 缺少 document.xml')
    err.code = 'DOCX_INVALID'
    throw err
  }
  const xml = await doc.async('string')
  return clip(stripXml(xml))
}

function extractHtml(buffer) {
  const raw = decodeTextBuffer(buffer)
  const text = String(raw || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
  return clip(text)
}

function compactXlsxCsv(csv) {
  return String(csv || '')
    .split(/\r?\n/)
    .map(line => line.replace(/(?:,\s*)+$/, ''))
    // XLSX uses the formatted worksheet range. Rows that only contain empty
    // cells otherwise become `,,,` and make a readable preview look broken.
    .filter(line => line.replace(/[\s,]/g, '').length > 0)
    .join('\n')
}

async function extractXlsx(buffer) {
  try {
    const XLSX = require('xlsx')
    const workbook = XLSX.read(buffer, { type: 'buffer', raw: false })
    const parts = []
    if (workbook.SheetNames.length > 10 && extractionLimits.getStore()) {
      extractionLimits.getStore().truncated = true
    }
    workbook.SheetNames.slice(0, 10).forEach(name => {
      const sheet = workbook.Sheets[name]
      if (!sheet) return
      const csv = compactXlsxCsv(XLSX.utils.sheet_to_csv(sheet))
      if (csv && csv.trim()) parts.push(`# ${name}\n${csv.trim()}`)
    })
    if (!parts.length) {
      const err = new Error('XLSX 无可提取文本')
      err.code = 'XLSX_EMPTY'
      throw err
    }
    return clip(parts.join('\n\n'))
  } catch (err) {
    if (err && /^XLSX_/.test(String(err.code || ''))) throw err
    // Fallback: sharedStrings only
    const zip = await JSZip.loadAsync(buffer)
    const shared = zip.file('xl/sharedStrings.xml')
    if (!shared) {
      const next = new Error(
        err && err.message
          ? `XLSX 解析失败：${err.message}`
          : 'XLSX 解析失败'
      )
      next.code = 'XLSX_PARSE_FAILED'
      throw next
    }
    const xml = await shared.async('string')
    return clip(stripXml(xml).replace(/\n{3,}/g, '\n\n'))
  }
}

async function extractPptx(buffer) {
  const JSZip = require('jszip')
  const zip = await JSZip.loadAsync(buffer)
  const slideNames = Object.keys(zip.files)
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const slides = []
  for (const name of slideNames) {
    const xml = await zip.file(name).async('string')
    const text = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/gi))
      .map(match => match[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))
      .join('')
      .trim()
    if (text) slides.push(text)
  }
  if (!slides.length) {
    const err = new Error('PPTX 无可提取文本')
    err.code = 'PPTX_EMPTY'
    throw err
  }
  return slides.map((text, index) => `第 ${index + 1} 页\n${text}`).join('\n\n')
}

let pdfjsLibPromise = null

function loadPdfJs() {
  if (!pdfjsLibPromise) {
    // pdfjs-dist is Apache-2.0. The legacy build is the Node-compatible entry.
    pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs')
  }
  return pdfjsLibPromise
}

function looksLikeGarbledPdfText(text) {
  const sample = String(text || '')
  if (!sample.trim()) return true
  const replacement = (sample.match(/\uFFFD/g) || []).length
  if (replacement > 0 && replacement / sample.length > 0.02) return true
  const controls = (sample.match(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g) || []).length
  if (controls / sample.length > 0.05) return true
  const usable = (sample.match(/[A-Za-z0-9\u4e00-\u9fff]/g) || []).length
  if (sample.length >= 12 && usable / sample.length < 0.2) return true
  return false
}

async function extractPdfText(buffer) {
  const pdfjs = await loadPdfJs()
  const data = Uint8Array.from(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || ''))
  let pdf
  try {
    pdf = await pdfjs.getDocument({
      data,
      disableWorker: true,
      isEvalSupported: false,
      useSystemFonts: true,
      verbosity: 0
    }).promise
  } catch (err) {
    const next = new Error('PDF 结构无效，无法提取文字')
    next.code = 'PDF_NO_TEXT'
    next.cause = err
    throw next
  }
  const pages = []
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      const line = (content.items || [])
        .map(item => String(item && item.str || ''))
        .join('')
        .trim()
      if (line) pages.push(line)
    }
  } finally {
    if (pdf && typeof pdf.destroy === 'function') await pdf.destroy().catch(() => {})
  }
  const text = clip(pages.join('\n').replace(/[^\S\n]+/g, ' ').trim())
  if (!text) {
    const err = new Error('PDF 未提取到文字（可能是扫描件，需 OCR）')
    err.code = 'PDF_NO_TEXT'
    throw err
  }
  if (looksLikeGarbledPdfText(text)) {
    const err = new Error('PDF 提取结果为乱码，未保存为可用正文')
    err.code = 'PDF_GARBLED'
    throw err
  }
  return text
}

async function ocrViaHttp(buffer, mimeType, fileName) {
  const endpoint = String(process.env.NODE_KNOWLEDGE_OCR_URL || '').trim()
  if (!endpoint) {
    const err = new Error(
      '图片 OCR 未配置：请设置 NODE_KNOWLEDGE_OCR_URL，或改用已提取文字'
    )
    err.code = 'OCR_NOT_CONFIGURED'
    throw err
  }
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = setTimeout(() => {
    if (controller) controller.abort()
  }, Math.max(3000, Number(process.env.NODE_KNOWLEDGE_OCR_TIMEOUT_MS || 30000)))
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller ? controller.signal : undefined,
      headers: {
        'Content-Type': 'application/json',
        Authorization: process.env.NODE_KNOWLEDGE_OCR_TOKEN
          ? `Bearer ${process.env.NODE_KNOWLEDGE_OCR_TOKEN}`
          : undefined
      },
      body: JSON.stringify({
        fileName,
        mimeType,
        contentBase64: buffer.toString('base64')
      })
    })
    if (!res.ok) {
      const err = new Error(`OCR 服务失败 HTTP ${res.status}`)
      err.code = 'OCR_FAILED'
      throw err
    }
    const data = await res.json().catch(() => ({}))
    const text = clip(data.text || data.extractedText || data.result || '')
    if (!text) {
      const err = new Error('OCR 服务未返回文本')
      err.code = 'OCR_EMPTY'
      throw err
    }
    return text
  } finally {
    clearTimeout(timer)
  }
}

async function ocrImage(buffer,mimeType,fileName) {
 if(String(process.env.NODE_KNOWLEDGE_OCR_URL||'').trim())return ocrViaHttp(buffer,mimeType,fileName)
 throw Object.assign(new Error('图片 OCR 服务未配置'),{code:'OCR_NOT_CONFIGURED'})
}

async function extractWithDocling(source, options = {}) {
  const fileName = options.fileName || 'file'
  const mimeType = normalizeMime(options.mimeType, fileName)
  const ext = path.extname(fileName).toLowerCase().slice(1)
  const kind = kindOf(fileName, mimeType)
  try {
    const runtime = getDoclingRuntime(doclingUrl(options.sourceKind))
    const converted = await runtime.client.convertFile({
      ...(Buffer.isBuffer(source) ? { buffer: source } : { filePath: source }),
      fileName,
      mimeType,
      ext,
      signal: options.sourceKind === 'approval_request'
        ? AbortSignal.timeout(APPROVAL_OCR_TIMEOUT_MS)
        : undefined
    })
    const text = clip(runtime.docToBlocks(converted.json)
      .map(block => String(block.text || '').trim())
      .filter(Boolean)
      .join('\n'))
    if (!text) {
      const details = []
      if (Array.isArray(converted.errors) && converted.errors.length) {
        details.push(JSON.stringify(converted.errors).slice(0, 300))
      }
      const ocr = converted.ocr || {}
      if (ocr.mode === 'off') {
        details.push('OCR 未启用（KB_DOCLING_OCR_MODE=off），图片/扫描件无法提取文字')
      } else if (ocr.fallback && ocr.ok !== false) {
        details.push(`OCR 已执行但未识别到文字（mode=${ocr.mode || 'unknown'}，fallback=${ocr.fallback}，engine=${ocr.engine || '默认'}）`)
      } else if (!ocr.fallback) {
        details.push(`OCR 未产出可检索文字（mode=${ocr.mode || 'unknown'}）`)
      }
      if (converted.ocr && converted.ocr.ok === false && converted.ocr.error) {
        details.push(`OCR fallback 失败：${String(converted.ocr.error).slice(0, 300)}`)
      }
      const json = converted.json || {}
      const countOf = value => (Array.isArray(value) ? value.length : 0)
      details.push(
        `文档统计：texts=${countOf(json.texts)}，tables=${countOf(json.tables)}，pictures=${countOf(json.pictures)}，pages=${json.pages && typeof json.pages === 'object' ? Object.keys(json.pages).length : 0}`
      )
      throw new Error(`Docling 未提取到可检索文字${details.length ? `：${details.join('；')}` : ''}`)
    }
    return { kind, status: 'ready', extractedText: text, errorMessage: '' }
  } catch (error) {
    // Preserve the existing lightweight PDF path as a fallback when Docling is
    // unavailable. Its original error remains visible if it also finds no text.
    if (kind === 'pdf') {
      try {
        const fallbackBuffer = Buffer.isBuffer(source) ? source : await fs.promises.readFile(source)
        return { kind, status: 'ready', extractedText: await extractPdfText(fallbackBuffer), errorMessage: '' }
      } catch (fallbackError) {
        return {
          kind,
          status: 'failed',
          extractedText: '',
          errorMessage: `Docling 解析失败：${error.message || '未知错误'}；本地提取失败：${fallbackError.message || '未提取到文字'}`
        }
      }
    }
    return {
      kind,
      status: 'failed',
      extractedText: '',
      errorMessage: `Docling 解析失败：${error.message || '未知错误'}`
    }
  }
}

async function extractFile(filePath, options = {}) {
  const fileName = options.fileName || path.basename(filePath || 'file')
  if (shouldUseDocling(fileName, options.mimeType, options.sourceKind)) {
    return extractWithDocling(filePath, { ...options, fileName })
  }
  return extractBuffer(await fs.promises.readFile(filePath), { ...options, fileName })
}

async function extractBuffer(buffer, options = {}) {
  // A per-call budget keeps approval reads independent of knowledge-base reads
  // and of concurrently extracted attachments. Never mutate process.env here.
  if (options.maxExtractChars !== undefined) {
    const requested = Number(options.maxExtractChars)
    const maxChars = Number.isFinite(requested)
      ? Math.max(1000, Math.min(500000, Math.floor(requested))) : MAX_EXTRACT_CHARS
    const context = { maxChars, truncated: false }
    return extractionLimits.run(context, async () => {
      const result = await extractBuffer(buffer, { ...options, maxExtractChars: undefined })
      return { ...result, truncated: context.truncated }
    })
  }
  const fileName = options.fileName || 'file'
  const mimeType = normalizeMime(options.mimeType, fileName)
  const kind = kindOf(fileName, mimeType)
  if (kind === 'archive') {
    return {
      kind,
      status: 'ready',
      extractedText: '',
      errorMessage: ''
    }
  }
  if (shouldUseDocling(fileName, mimeType, options.sourceKind)) {
    return extractWithDocling(buffer, { ...options, fileName, mimeType })
  }
  if (kind === 'text') {
    return {
      kind,
      status: 'ready',
      extractedText: decodeTextBuffer(buffer),
      errorMessage: ''
    }
  }
  if (kind === 'html') {
    return {
      kind,
      status: 'ready',
      extractedText: extractHtml(buffer),
      errorMessage: ''
    }
  }
  if (kind === 'docx') {
    return {
      kind,
      status: 'ready',
      extractedText: await extractDocx(buffer),
      errorMessage: ''
    }
  }
  if (kind === 'xlsx') {
    return {
      kind,
      status: 'ready',
      extractedText: await extractXlsx(buffer),
      errorMessage: ''
    }
  }
  if (kind === 'pptx') {
    try {
      return { kind, status: 'ready', extractedText: await extractPptx(buffer), errorMessage: '' }
    } catch (err) {
      return { kind, status: 'failed', extractedText: '', errorMessage: err.message || 'PPTX 解析失败' }
    }
  }
  if (kind === 'doc') {
    return { kind, status: 'failed', extractedText: '', errorMessage: 'DOC 格式已保存，但暂不支持文本解析，请下载后使用本地 Office 打开' }
  }
  if (kind === 'pdf') {
    try {
      return {
        kind,
        status: 'ready',
        extractedText: await extractPdfText(buffer),
        errorMessage: ''
      }
    } catch (err) {
      if (err && (err.code === 'PDF_NO_TEXT' || err.code === 'PDF_GARBLED')) {
        // Fall through to OCR for scanned PDFs when configured.
        try {
          const text = await ocrImage(buffer, 'application/pdf', fileName)
          return {
            kind,
            status: 'ready',
            extractedText: text,
            errorMessage: ''
          }
        } catch (ocrErr) {
          return {
            kind,
            status: 'failed',
            extractedText: '',
            errorMessage: `${err.message}; ${ocrErr.message || 'OCR 处理失败'}`
          }
        }
      }
      throw err
    }
  }
  if (kind === 'image') {
    try {
      const text = await ocrImage(buffer, mimeType, fileName)
      return {
        kind,
        status: 'ready',
        extractedText: text,
        errorMessage: ''
      }
    } catch (err) {
      return {
        kind,
        status: 'failed',
        extractedText: '',
        errorMessage: (err && err.message) || '图片 OCR 失败'
      }
    }
  }
  return {
    kind: 'unsupported',
    status: 'failed',
    extractedText: '',
    errorMessage: `不支持的文件类型：${mimeType || fileName}`
  }
}

module.exports = {
  clip,
  decodeTextBuffer,
  extractHtml,
  extractDocx,
  extractXlsx,
  extractPptx,
  extractPdfText,
  extractFile,
  extractBuffer,
  shouldUseDocling,
  compactXlsxCsv,
  ocrViaHttp,
  ocrImage
}
