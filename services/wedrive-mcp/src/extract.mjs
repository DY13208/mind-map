// Extract plain text from downloaded WeDrive files so MCP clients can read them.
// Heavy parsers are imported lazily: a text-only call never loads pdf/docx/xlsx.
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'log', 'html', 'htm', 'js', 'ts', 'css', 'ini'])
const MIME_EXT = {
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'application/json': 'json',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/x-zip-compressed': 'zip'
}

export function extensionOf(fileName = '', mime = '') {
  const name = String(fileName || '').trim()
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(name)
  if (match) return match[1].toLowerCase()
  const m = String(mime || '').split(';')[0].trim().toLowerCase()
  return MIME_EXT[m] || ''
}

export function kindForExt(ext) {
  if (TEXT_EXTS.has(ext)) return ext === 'html' || ext === 'htm' ? 'html' : 'text'
  if (ext === 'docx') return 'document'
  if (ext === 'xlsx' || ext === 'xls') return 'spreadsheet'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'pptx') return 'presentation'
  return 'binary'
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

function stripHtml(html) {
  return decodeEntities(String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function isProbablyText(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096))
  if (sample.includes(0)) return false
  let control = 0
  for (const byte of sample) {
    if (byte < 9 || (byte > 13 && byte < 32)) control += 1
  }
  return control / Math.max(1, sample.length) < 0.02
}

async function extractDocx(buffer) {
  const mammoth = await import('mammoth')
  const api = mammoth.default || mammoth
  const result = await api.extractRawText({ buffer })
  return String(result.value || '').replace(/\r\n/g, '\n').trim()
}

function extractXlsx(buffer, XLSX) {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false })
  const parts = []
  for (const sheetName of workbook.SheetNames || []) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) continue
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim()
    parts.push(`## Sheet: ${sheetName}\n${csv}`)
  }
  return parts.join('\n\n')
}

async function extractPdf(buffer) {
  // Import the library entry directly: pdf-parse's index.js runs a debug branch when
  // module.parent is undefined, which is the case under ESM.
  const pdfParse = require('pdf-parse/lib/pdf-parse.js')
  const result = await pdfParse(buffer)
  return String(result.text || '').replace(/\r\n/g, '\n').trim()
}

async function extractPptx(buffer) {
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(buffer)
  const slides = Object.keys(zip.files)
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)\.xml$/)[1]) - Number(b.match(/slide(\d+)\.xml$/)[1]))
  const parts = []
  for (const name of slides) {
    const xml = await zip.files[name].async('string')
    const texts = []
    const re = /<a:t>([\s\S]*?)<\/a:t>/g
    let m
    while ((m = re.exec(xml))) texts.push(decodeEntities(m[1]))
    if (texts.join('').trim()) parts.push(`## Slide ${slides.indexOf(name) + 1}\n${texts.join('\n')}`)
  }
  return parts.join('\n\n')
}

/**
 * Extract plain text from a downloaded file.
 * Returns { text, kind, parser, note? }. Never throws for unsupported types;
 * unsupported content returns { text: '', kind: 'binary', parser: 'none' }.
 */
export async function extractText({ buffer, fileName = '', mime = '' } = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || [])
  const ext = extensionOf(fileName, mime)
  const kind = kindForExt(ext)

  if (ext === 'docx') return { text: await extractDocx(buf), kind, parser: 'mammoth' }
  if (ext === 'xlsx' || ext === 'xls') {
    const XLSX = (await import('xlsx')).default || (await import('xlsx'))
    return { text: extractXlsx(buf, XLSX), kind, parser: 'xlsx' }
  }
  if (ext === 'pdf') return { text: await extractPdf(buf), kind, parser: 'pdf-parse' }
  if (ext === 'pptx') return { text: await extractPptx(buf), kind, parser: 'jszip' }
  if (ext === 'html' || ext === 'htm') return { text: stripHtml(buf.toString('utf8')), kind: 'html', parser: 'html-strip' }
  if (kind === 'text') return { text: buf.toString('utf8').replace(/^\uFEFF/, ''), kind, parser: 'utf8' }

  // Unknown extension: fall back to UTF-8 when the bytes look like text, else binary.
  if (!ext && isProbablyText(buf)) return { text: buf.toString('utf8').replace(/^\uFEFF/, ''), kind: 'text', parser: 'sniff-utf8' }
  return { text: '', kind: 'binary', parser: 'none', note: '暂不支持解析该文件类型，仅返回文件元信息。' }
}

/**
 * Slice long text for MCP responses.
 * Returns { text, offset, length, total_chars, truncated, next_offset }.
 */
export function sliceText(text, { offset = 0, length = 4000, maxChars = 20000 } = {}) {
  const full = String(text || '')
  const total = full.length
  const cap = Math.max(1, Math.min(Number(maxChars) || 20000, 200000))
  const want = Math.max(1, Math.min(Number(length) || 4000, cap))
  const start = Math.max(0, Math.min(Math.floor(Number(offset) || 0), total))
  const end = Math.min(start + want, total)
  const out = full.slice(start, end)
  const truncated = end < total
  return {
    text: out,
    offset: start,
    length: out.length,
    total_chars: total,
    truncated,
    next_offset: truncated ? end : null
  }
}
