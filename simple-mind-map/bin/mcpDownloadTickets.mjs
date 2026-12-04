import { randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'

const DEFAULT_TTL_SEC = 15 * 60
const MIN_TTL_SEC = 60
const MAX_TTL_SEC = 60 * 60
const MAX_TICKETS = 2048
const ID_RE = /^[a-f0-9]{48}$/

/** downloadId -> short-lived authorization-bound download record. */
const tickets = new Map()

function firstHeader(value) {
  return String(Array.isArray(value) ? value[0] : value || '')
    .split(',')[0]
    .trim()
}

function validOrigin(value) {
  try {
    const url = new URL(String(value || '').trim())
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return ''
    return url.origin
  } catch (_) {
    return ''
  }
}

/**
 * Prefer the public origin observed at the trusted reverse proxy. Explicit
 * configuration remains the fallback for direct MCP connections.
 */
export function downloadPublicBase(req, configured = process.env.MCP_PUBLIC_BASE_URL) {
  const forwardedHost = firstHeader(req?.headers?.['x-forwarded-host'])
  const forwardedProto = firstHeader(req?.headers?.['x-forwarded-proto'])
  if (forwardedHost && ['http', 'https'].includes(forwardedProto)) {
    const forwarded = validOrigin(`${forwardedProto}://${forwardedHost}`)
    if (forwarded) return forwarded
  }

  const explicit = validOrigin(configured)
  if (explicit) return explicit

  const host = firstHeader(req?.headers?.host)
  if (!host) return ''
  return validOrigin(`${req?.socket?.encrypted ? 'https' : 'http'}://${host}`)
}

function prune(now = Date.now()) {
  for (const [id, ticket] of tickets) {
    if (ticket.expiresAt <= now) tickets.delete(id)
  }
}

let sweeper
function ensureSweeper() {
  if (sweeper) return
  sweeper = setInterval(() => prune(), 60 * 1000)
  if (typeof sweeper.unref === 'function') sweeper.unref()
}

function safeName(value) {
  return String(value || 'attachment')
    .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
    .slice(0, 240) || 'attachment'
}

export function createAttachmentDownloadTicket({
  roomKey,
  attachmentId,
  fileName,
  mimeType,
  size,
  authorization,
  publicBaseUrl,
  ttlSec
} = {}) {
  const room = String(roomKey || '').trim()
  const attachment = String(attachmentId || '').trim()
  const auth = String(authorization || '').trim()
  const base = validOrigin(publicBaseUrl)
  if (!room || !attachment) throw Object.assign(new Error('缺少附件下载参数'), { code: 'DOWNLOAD_ARGUMENT_REQUIRED' })
  if (!auth) throw Object.assign(new Error('当前 MCP 连接缺少可用于下载的身份凭证'), { code: 'DOWNLOAD_AUTH_UNAVAILABLE' })
  if (!base) throw Object.assign(new Error('无法确定 MCP 的外部访问地址'), { code: 'DOWNLOAD_URL_UNAVAILABLE' })

  const requested = Number(ttlSec)
  const ttl = Math.min(MAX_TTL_SEC, Math.max(MIN_TTL_SEC,
    Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : DEFAULT_TTL_SEC))
  const downloadId = randomBytes(24).toString('hex')
  const expiresAt = Date.now() + ttl * 1000
  const name = safeName(fileName)
  prune()
  if (tickets.size >= MAX_TICKETS) {
    tickets.delete(tickets.keys().next().value)
  }
  tickets.set(downloadId, {
    downloadId,
    roomKey: room,
    attachmentId: attachment,
    fileName: name,
    mimeType: String(mimeType || 'application/octet-stream'),
    size: Number.isFinite(Number(size)) ? Number(size) : null,
    authorization: auth,
    expiresAt
  })
  ensureSweeper()

  const downloadPath = `/mcp-download/${downloadId}/${encodeURIComponent(name)}`
  return {
    ok: true,
    room_key: room,
    attachment_id: attachment,
    file_name: name,
    mime_type: String(mimeType || 'application/octet-stream'),
    size: Number.isFinite(Number(size)) ? Number(size) : null,
    download_url: `${base}${downloadPath}`,
    expires_at: new Date(expiresAt).toISOString(),
    ttl_sec: ttl,
    message: '下载地址短期有效；过期后再次调用本工具即可生成新地址。'
  }
}

export function getAttachmentDownloadTicket(downloadId, now = Date.now()) {
  const id = String(downloadId || '').trim()
  if (!ID_RE.test(id)) return null
  const ticket = tickets.get(id)
  if (!ticket) return null
  if (ticket.expiresAt <= now) {
    tickets.delete(id)
    return null
  }
  return ticket
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload)
  })
  res.end(payload)
}

function copyResponseHeaders(response) {
  const out = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
  for (const name of ['content-type', 'content-disposition', 'content-length', 'etag', 'last-modified']) {
    const value = response.headers.get(name)
    if (value) out[name] = value
  }
  return out
}

/** Stream the original bytes without placing binary data in an MCP JSON result. */
export async function handleAttachmentDownload(req, res, url, {
  apiBase,
  fetchImpl = fetch,
  timeoutMs = 120000
} = {}) {
  if (!['GET', 'HEAD'].includes(String(req.method || '').toUpperCase())) {
    sendJson(res, 405, { error: 'method_not_allowed' })
    return
  }
  const match = String(url?.pathname || '').match(/^\/mcp-download\/([a-f0-9]{48})(?:\/[^/]*)?$/)
  const ticket = match && getAttachmentDownloadTicket(match[1])
  if (!ticket) {
    sendJson(res, 404, { error: 'DOWNLOAD_TICKET_EXPIRED', message: '下载地址不存在或已过期，请重新调用下载工具' })
    return
  }

  const base = String(apiBase || '').replace(/\/+$/, '')
  if (!base) {
    sendJson(res, 503, { error: 'DOWNLOAD_UPSTREAM_UNAVAILABLE' })
    return
  }
  const upstreamUrl = `${base}/api/files/${encodeURIComponent(ticket.roomKey)}` +
    `/attachments/${encodeURIComponent(ticket.attachmentId)}/content?download=1`
  let response
  try {
    response = await fetchImpl(upstreamUrl, {
      method: 'GET',
      headers: { Authorization: ticket.authorization },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch (_) {
    sendJson(res, 502, { error: 'DOWNLOAD_UPSTREAM_UNAVAILABLE', message: '附件下载服务暂不可用' })
    return
  }
  if (!response.ok || !response.body) {
    if (response.body) await response.body.cancel().catch(() => {})
    sendJson(res, response.status === 401 || response.status === 403 ? 403 : response.status === 404 ? 404 : 502, {
      error: response.status === 401 || response.status === 403 ? 'DOWNLOAD_FORBIDDEN' : 'DOWNLOAD_FAILED'
    })
    return
  }

  res.writeHead(200, copyResponseHeaders(response))
  if (String(req.method).toUpperCase() === 'HEAD') {
    await response.body.cancel().catch(() => {})
    res.end()
    return
  }
  Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res)
}
