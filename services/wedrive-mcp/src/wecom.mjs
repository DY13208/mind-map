// Minimal WeCom (企业微信) WeDrive API client.
// Docs: https://developer.work.weixin.qq.com/document/path/93654
//
// Auth is application-scoped: the corp secret is exchanged for access_token.
// WeDrive APIs no longer accept a `userid` operator parameter (it returns
// 40203 deprecated parameter); an app can only manage spaces it created
// itself via space_create. Client-created spaces (e.g. “全员”) answer 640008.
import { setTimeout as delay } from 'node:timers/promises'

const TOKEN_ERROR_CODES = new Set([40014, 42001])

export class WecomError extends Error {
  constructor(errcode, errmsg, { code, hint, httpStatus } = {}) {
    super(errmsg || `wecom error ${errcode}`)
    this.name = 'WecomError'
    this.errcode = errcode
    this.errcodeMsg = errmsg || ''
    this.code = code || errorCodeFor(errcode)
    this.hint = hint || ''
    this.httpStatus = httpStatus || 502
  }
}

export function errorCodeFor(errcode) {
  switch (Number(errcode)) {
    case 640008: return 'wedrive_permission_denied'
    case 40203: return 'wedrive_deprecated_param'
    case 640026: return 'wedrive_invalid_spaceid'
    case 60020: return 'wecom_ip_not_allowed'
    case 40014:
    case 42001: return 'wecom_token_invalid'
    case 48002: return 'wecom_api_forbidden'
    case 60011: return 'wecom_no_privilege'
    default: return 'wecom_api_error'
  }
}

export function errorHintFor(errcode) {
  switch (Number(errcode)) {
    case 640008:
      return '企业微信拒绝访问该微盘空间/文件（640008）。自建应用只能访问由本应用 space_create 创建的空间；客户端手动创建的空间（如“全员”）不支持通过 API 读取。'
    case 40203:
      return '微盘接口已弃用该参数（40203），请不要再传 userid。'
    case 640026:
      return 'spaceid 无效（640026），请确认是微盘空间的 spaceid（s. 开头）。'
    case 60020:
      return '服务器出口 IP 不在该自建应用的企业可信 IP 白名单中（60020）。'
    case 48002:
      return '应用没有调用该接口的权限（48002），请确认已在「协作-微盘-API-可调用接口的应用」中勾选该应用。'
    default:
      return ''
  }
}

function firstText(value) {
  return Array.isArray(value) ? String(value[0] || '') : String(value || '')
}

export class WecomClient {
  constructor({
    corpId,
    corpSecret,
    apiBase = 'https://qyapi.weixin.qq.com',
    fetchImpl = (...args) => globalThis.fetch(...args),
    now = () => Date.now(),
    tokenSkewMs = 5 * 60 * 1000,
    timeoutMs = 15000,
    maxFileBytes = 20 * 1024 * 1024,
    sleep = delay
  } = {}) {
    this.corpId = String(corpId || '').trim()
    this.corpSecret = String(corpSecret || '').trim()
    this.apiBase = String(apiBase || 'https://qyapi.weixin.qq.com').replace(/\/+$/, '')
    this.fetchImpl = fetchImpl
    this.now = now
    this.tokenSkewMs = tokenSkewMs
    this.timeoutMs = timeoutMs
    this.maxFileBytes = maxFileBytes
    this.sleep = sleep
    this.token = null
    this.tokenExpiresAt = 0
    this.tokenInflight = null
  }

  configured() {
    return Boolean(this.corpId && this.corpSecret)
  }

  async requestJson(url, init = {}) {
    let res
    try {
      res = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) })
    } catch (err) {
      throw new WecomError(-1, `network error: ${err && err.message ? err.message : err}`, { code: 'wecom_network_error' })
    }
    let data
    const text = await res.text()
    try { data = text ? JSON.parse(text) : {} } catch (_) {
      throw new WecomError(-1, `invalid JSON from wecom (HTTP ${res.status})`, { code: 'wecom_bad_response', httpStatus: res.status })
    }
    if (!res.ok) {
      throw new WecomError(data.errcode || -1, data.errmsg || `HTTP ${res.status}`, { httpStatus: res.status })
    }
    return data
  }

  async getAccessToken(forceRefresh = false) {
    if (!this.configured()) throw new WecomError(-1, 'WECOM_CORP_ID / WECOM_SECRET are not configured', { code: 'wecom_unconfigured' })
    if (!forceRefresh && this.token && this.tokenExpiresAt - this.tokenSkewMs > this.now()) return this.token
    if (this.tokenInflight) return this.tokenInflight
    this.tokenInflight = (async () => {
      const url = `${this.apiBase}/cgi-bin/gettoken?corpid=${encodeURIComponent(this.corpId)}&corpsecret=${encodeURIComponent(this.corpSecret)}`
      const data = await this.requestJson(url)
      if (data.errcode || !data.access_token) {
        throw new WecomError(data.errcode ?? -1, data.errmsg || 'gettoken failed', { hint: data.hint })
      }
      this.token = data.access_token
      const expiresIn = Number(data.expires_in || 7200)
      this.tokenExpiresAt = this.now() + expiresIn * 1000
      return this.token
    })()
    try {
      return await this.tokenInflight
    } finally {
      this.tokenInflight = null
    }
  }

  // POST /cgi-bin/wedrive/<api>. Refreshes the token once on 40014/42001.
  async call(api, body = {}, { retryOnTokenError = true } = {}) {
    const token = await this.getAccessToken()
    const url = `${this.apiBase}/cgi-bin/wedrive/${api}?access_token=${encodeURIComponent(token)}`
    const data = await this.requestJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    })
    const code = Number(data.errcode || 0)
    if (code && TOKEN_ERROR_CODES.has(code) && retryOnTokenError) {
      await this.getAccessToken(true)
      return this.call(api, body, { retryOnTokenError: false })
    }
    if (code) throw new WecomError(code, data.errmsg || 'wecom error', { hint: data.hint })
    return data
  }

  async spaceInfo(spaceid) {
    const data = await this.call('space_info', { spaceid })
    return data.space_info || {}
  }

  async listFiles({ spaceid, fatherid, sort_type = 5, start = 0, limit = 100 } = {}) {
    const data = await this.call('file_list', {
      spaceid,
      fatherid: fatherid || spaceid,
      sort_type,
      start,
      limit
    })
    const raw = data.file_list || {}
    return {
      items: Array.isArray(raw.item) ? raw.item : [],
      next_start: data.next_start ?? null,
      has_more: Boolean(data.has_more)
    }
  }

  async fileInfo(fileid) {
    const data = await this.call('file_info', { fileid })
    return data.file_info || {}
  }

  // Returns { download_url, cookie_name, cookie_value }. Valid for 2 hours.
  async downloadTicket({ fileid, selected_ticket } = {}) {
    const body = {}
    if (selected_ticket) body.selected_ticket = selected_ticket
    else if (fileid) body.fileid = fileid
    else throw new WecomError(-1, 'fileid or selected_ticket is required', { code: 'wedrive_download_param_missing' })
    const data = await this.call('file_download', body)
    if (!data.download_url) throw new WecomError(-1, 'file_download returned no download_url', { code: 'wedrive_bad_response' })
    return {
      download_url: data.download_url,
      cookie_name: data.cookie_name || '',
      cookie_value: data.cookie_value || ''
    }
  }

  // Fetch the actual bytes. The download URL requires the cookie returned by file_download.
  async fetchBytes(ticket) {
    const headers = {}
    if (ticket.cookie_name && ticket.cookie_value) headers.Cookie = `${ticket.cookie_name}=${ticket.cookie_value}`
    let res
    try {
      res = await this.fetchImpl(ticket.download_url, { headers, redirect: 'follow', signal: AbortSignal.timeout(Math.max(this.timeoutMs, 60000)) })
    } catch (err) {
      throw new WecomError(-1, `download failed: ${err && err.message ? err.message : err}`, { code: 'wedrive_download_failed' })
    }
    if (!res.ok) {
      throw new WecomError(-1, `download failed with HTTP ${res.status}`, { code: 'wedrive_download_failed', httpStatus: 502 })
    }
    const declared = Number(firstText(res.headers && res.headers.get ? res.headers.get('content-length') : ''))
    if (Number.isFinite(declared) && declared > this.maxFileBytes) {
      throw new WecomError(-1, `file too large (${declared} bytes > ${this.maxFileBytes})`, { code: 'wedrive_file_too_large' })
    }
    const buffer = Buffer.from(await res.arrayBuffer())
    if (buffer.length > this.maxFileBytes) {
      throw new WecomError(-1, `file too large (${buffer.length} bytes > ${this.maxFileBytes})`, { code: 'wedrive_file_too_large' })
    }
    const contentType = firstText(res.headers && res.headers.get ? res.headers.get('content-type') : '')
    return { buffer, contentType }
  }
}

export const FILE_TYPE_NAMES = {
  1: 'folder',
  2: 'file',
  3: 'doc',
  4: 'sheet',
  5: 'form',
  6: 'slide'
}

export function describeFile(item = {}) {
  const type = Number(item.file_type || 0)
  return {
    fileid: item.fileid || '',
    file_name: item.file_name || '',
    spaceid: item.spaceid || '',
    fatherid: item.fatherid || '',
    file_size: Number(item.file_size || 0),
    ctime: Number(item.ctime || 0),
    mtime: Number(item.mtime || 0),
    file_type: type,
    file_type_name: FILE_TYPE_NAMES[type] || 'unknown',
    file_status: Number(item.file_status || 1),
    sha: item.sha || '',
    md5: item.md5 || '',
    ...(item.url ? { url: item.url } : {}),
    ...(type !== 2 ? { api_downloadable: false } : { api_downloadable: true })
  }
}
