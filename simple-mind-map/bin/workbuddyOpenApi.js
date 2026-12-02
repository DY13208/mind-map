const SUFFIX_PATTERNS = [
  /^\/users(?:\/[A-Za-z0-9._:-]+)*$/,
  /^\/info$/,
  /^\/license$/,
  /^\/metrics(?:\/[A-Za-z0-9._:-]+)*$/,
  /^\/dashboard(?:\/[A-Za-z0-9._:-]+)*$/,
  /^\/openapi\/(?:members|usage|models|groups|skills|skill-categories|experts|expert-categories|session-logs|observability|resources|license|connectors|connector-policies)(?:\/[A-Za-z0-9._:-]+)*$/
]

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
const BODY_LIMIT = 12 * 1024 * 1024
const RESPONSE_LIMIT = 2 * 1024 * 1024

function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('payload too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function enterpriseIdOf(value) {
  const id = String(value || process.env.WORKBUDDY_ENTERPRISE_ID || '').trim()
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return ''
  return id
}

function suffixOf(path, enterpriseId) {
  const input = String(path || '').trim()
  const prefix = `/enterprises/${enterpriseId}`
  const suffix = input.startsWith(prefix) ? input.slice(prefix.length) : input
  if (!suffix.startsWith('/') || suffix.includes('..') || suffix.includes('\\') || suffix.includes('?') || suffix.includes('#')) {
    return ''
  }
  if (!SUFFIX_PATTERNS.some(pattern => pattern.test(suffix))) return ''
  return suffix
}

function queryString(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) return ''
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key) || value === undefined || value === null || value === '') return
    for (const item of (Array.isArray(value) ? value.slice(0, 200) : [value])) {
      if (['string', 'number', 'boolean'].includes(typeof item)) params.append(key, String(item).slice(0, 2000))
    }
  })
  const text = params.toString()
  return text ? `?${text}` : ''
}

function apiBase() {
  return String(process.env.WORKBUDDY_API_BASE || 'https://api.copilot.tencent.com/api/v1').replace(/\/$/, '')
}

function filePart(file) {
  if (!file || typeof file !== 'object') return null
  const name = String(file.name || 'package.zip').replace(/[^\w.\-\u4e00-\u9fa5]/g, '_') || 'package.zip'
  const suppliedType = String(file.contentType || '')
  const contentType = /^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/.test(suppliedType) ? suppliedType.slice(0, 80) : 'application/zip'
  const buffer = Buffer.from(String(file.base64 || ''), 'base64')
  if (!buffer.length || buffer.length > 8 * 1024 * 1024) return null
  return { name, contentType, buffer }
}

function encodeMultipart(fields, file) {
  const boundary = `wb${Date.now().toString(16)}`
  const chunks = []
  Object.entries(fields || {}).forEach(([key, value]) => {
    if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(key) || value === undefined || value === null) return
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${String(value)}\r\n`
    ))
  })
  if (file) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="package"; filename="${file.name}"\r\nContent-Type: ${file.contentType}\r\n\r\n`
    ))
    chunks.push(file.buffer)
    chunks.push(Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`
  }
}

async function handleWorkbuddyOpenApiCall(req, res, deps) {
  if (!deps.isAllowedOrigin(req)) {
    deps.sendJson(req, res, 403, { error: '请求来源未获授权', code: 'origin_denied' })
    return
  }
  const user = await deps.authenticateRequest(req)
  const roomAcl = require('./roomAcl')
  if (!user || !roomAcl.isSuperAdminUser(user)) {
    deps.sendJson(req, res, 403, { error: '仅管理员可以调用 WorkBuddy 接口', code: 'FORBIDDEN' })
    return
  }
  const apiKey = String(process.env.WORKBUDDY_API_KEY || '').trim()
  if (!apiKey) {
    deps.sendJson(req, res, 503, { error: '接口密钥尚未配置', code: 'workbuddy_key_missing' })
    return
  }
  let payload = {}
  try {
    const raw = await readRawBody(req, BODY_LIMIT)
    payload = raw.length ? JSON.parse(raw.toString('utf8')) : {}
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('invalid body')
  } catch (err) {
    deps.sendJson(req, res, 400, { error: '请求体无效或过大', code: 'invalid_body' })
    return
  }
  const enterpriseId = enterpriseIdOf(payload.enterpriseId)
  const suffix = enterpriseId ? suffixOf(payload.path, enterpriseId) : ''
  const method = String(payload.method || 'GET').toUpperCase()
  if (!enterpriseId || !suffix || !METHODS.has(method)) {
    deps.sendJson(req, res, 400, { error: '企业 ID、接口路径或方法不正确', code: 'invalid_call' })
    return
  }
  const file = filePart(payload.file)
  let body
  let contentType = 'application/json'
  if (file || payload.multipart) {
    const packed = encodeMultipart(payload.fields || payload.body || {}, file)
    body = packed.body
    contentType = packed.contentType
  } else if (method !== 'GET' && method !== 'HEAD' && payload.body !== undefined && payload.body !== null) {
    body = JSON.stringify(payload.body)
  }
  const url = `${apiBase()}/enterprises/${enterpriseId}${suffix}${queryString(payload.query)}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)
  try {
    const started = Date.now()
    const response = await fetch(url, {
      method,
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(body ? { 'Content-Type': contentType } : {})
      },
      body,
      signal: controller.signal
    })
    const reader = response.body && response.body.getReader()
    const chunks = []
    let size = 0, truncated = false
    if (reader) {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const remaining = RESPONSE_LIMIT - size
        chunks.push(Buffer.from(value.subarray(0, remaining)))
        size += Math.min(value.byteLength, remaining)
        if (value.byteLength > remaining) { truncated = true; await reader.cancel(); break }
      }
    }
    const buffer = Buffer.concat(chunks)
    const text = buffer.subarray(0, RESPONSE_LIMIT).toString('utf8')
    let data = text
    try {
      data = JSON.parse(text)
    } catch (err) {
      data = text
    }
    deps.sendJson(req, res, 200, {
      status: response.status,
      truncated,
      data,
      durationMs: Date.now() - started,
      fetchedAt: new Date().toISOString()
    })
  } catch (err) {
    const timeout = err && err.name === 'AbortError'
    deps.sendJson(req, res, 502, {
      error: timeout ? 'WorkBuddy 接口超时' : 'WorkBuddy 接口暂不可用',
      code: timeout ? 'workbuddy_timeout' : 'workbuddy_unavailable'
    })
  } finally {
    clearTimeout(timer)
  }
}

module.exports = {
  handleWorkbuddyOpenApiCall,
  enterpriseIdOf,
  suffixOf,
  queryString,
  apiBase
}
